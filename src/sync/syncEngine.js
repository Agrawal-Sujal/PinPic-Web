import db, { getSyncMetadata, clearLocalDatabase } from '../db/appDatabase';
import { syncApi } from '../api/syncApi';
import { photoApi } from '../api/photoApi';
import { deviceService } from '../services/deviceService';
import { notifyRepositoryChanged, revokeBlobUrl, clearBlobUrlCache } from '../data/localPhotoRepository';

let isSyncRunning = false;
let isSyncCancelled = false;
let syncGeneration = 0;
let pushFailureCount = 0;
let nextPushRetryAt = 0;

const PUSH_RETRY_DELAYS_MS = [500, 1500];
const PUSH_MAX_BACKOFF_MS = 60000;
const PULL_DOWNLOAD_CONCURRENCY = 4;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeNumericId = (id) => {
  if (id == null || id === '') return null;
  if (typeof id === 'number') return Number.isFinite(id) ? id : null;
  const s = String(id).trim();
  return /^\d+$/.test(s) ? Number(s) : s;
};

const globalIdKeys = (id) => {
  if (id == null || id === '') return [];
  const s = String(id).trim();
  if (!s) return [];
  return /^\d+$/.test(s) ? [Number(s), s] : [s];
};

const findByGlobalId = async (table, field, id) => {
  const keys = globalIdKeys(id);
  if (keys.length === 0) return null;
  return (await table.where(field).anyOf(keys).first()) || null;
};

const normalizeUtcIso = (value) => {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  // Already has timezone suffix (Z or ±HH:MM / ±HHMM)
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) return s;
  // Date-only string YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00.000Z`;
  // LocalDateTime-like string without timezone suffix -> treat as UTC
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) {
    return `${s.replace(' ', 'T')}Z`;
  }
  return s;
};

const isRetryablePushError = (err) => {
  const status = err?.response?.status;
  if (status != null && status >= 400 && status < 500 && status !== 429) {
    return false;
  }
  return true;
};

const withPushRetry = async (operation, isCancelledOrLoggedOut) => {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      if (isCancelledOrLoggedOut() || !isRetryablePushError(err) || attempt >= PUSH_RETRY_DELAYS_MS.length) {
        throw err;
      }
      const delay = PUSH_RETRY_DELAYS_MS[attempt++];
      console.warn(`[SyncEngine] Push failed (attempt ${attempt}), retrying in ${delay}ms...`, err?.message || err);
      await sleep(delay);
      if (isCancelledOrLoggedOut()) {
        throw err;
      }
    }
  }
};

const resolveStoredUserId = (userId = null) => {
  if (userId != null && userId !== '' && userId !== 'unknown') return userId;
  try {
    const saved = localStorage.getItem('pinpic_user');
    if (saved) {
      const parsed = JSON.parse(saved);
      const id = parsed?.userId || parsed?.id || null;
      if (id != null && id !== '' && id !== 'unknown') return id;
    }
  } catch (_) {}
  return null;
};

const isStaleRun = (runGeneration) =>
  isSyncCancelled ||
  (runGeneration != null && runGeneration !== syncGeneration) ||
  !localStorage.getItem('pinpic_jwt_token');

export const downloadImageBlob = async (url) => {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[SyncEngine] HTTP ${res.status} when fetching image from ${url}`);
      return null;
    }
    const blob = await res.blob();
    return blob && blob.size > 0 ? blob : null;
  } catch (err) {
    console.warn('[SyncEngine] Error downloading image blob:', err);
    return null;
  }
};

const getClusterPhotosUnion = async (cluster) => {
  const byLocalId = new Map();
  const byLocal = await db.photos.where('clusterId').equals(cluster.localClusterId).toArray();
  byLocal.forEach((p) => byLocalId.set(p.localPhotoId, p));
  if (cluster.globalClusterId != null) {
    const keys = globalIdKeys(cluster.globalClusterId);
    if (keys.length > 0) {
      const byGlobal = await db.photos.where('globalClusterId').anyOf(keys).toArray();
      byGlobal.forEach((p) => byLocalId.set(p.localPhotoId, p));
    }
  }
  return Array.from(byLocalId.values());
};

const recalculateOrDeleteClustersAfterPull = async (clusterIds) => {
  const uniqueIds = Array.from(new Set(Array.from(clusterIds || []).filter((id) => id != null)));
  for (const localClusterId of uniqueIds) {
    const cluster = await db.clusters.get(localClusterId);
    if (!cluster || cluster.isDeleted || cluster.syncStatus === 'PENDING') continue;
    const allPhotos = await getClusterPhotosUnion(cluster);
    const activePhotos = allPhotos.filter((p) => !p.isDeleted);
    if (activePhotos.length === 0) {
      await db.clusters.delete(localClusterId);
    } else {
      const publicCount = activePhotos.filter((p) => p.visibility === 'PUBLIC').length;
      const privateCount = activePhotos.length - publicCount;
      const visibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';
      const thumbValid =
        cluster.thumbnailId != null &&
        activePhotos.some((p) => p.localPhotoId === cluster.thumbnailId);
      const nextThumbId = thumbValid ? cluster.thumbnailId : activePhotos[0].localPhotoId;
      if (
        cluster.photoCount !== activePhotos.length ||
        cluster.publicPhotoCount !== publicCount ||
        cluster.privatePhotoCount !== privateCount ||
        cluster.visibility !== visibility ||
        cluster.thumbnailId !== nextThumbId
      ) {
        await db.clusters.update(localClusterId, {
          photoCount: activePhotos.length,
          publicPhotoCount: publicCount,
          privatePhotoCount: privateCount,
          visibility,
          thumbnailId: nextThumbId,
        });
      }
    }
  }
};

export const syncEngine = {
  cancelSync: () => {
    console.log('[SyncEngine] Cancelling in-progress sync...');
    syncGeneration += 1;
    isSyncCancelled = true;
    pushFailureCount = 0;
    nextPushRetryAt = 0;
  },

  executeSync: async (userId = null) => {
    if (isSyncRunning) {
      console.log('[SyncEngine] Sync already in progress. Skipping.');
      return false;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      console.log('[SyncEngine] Browser is offline. Sync deferred.');
      return false;
    }

    const token = localStorage.getItem('pinpic_jwt_token');
    if (!token) {
      console.log('[SyncEngine] User not authenticated. Sync deferred.');
      return false;
    }

    const effectiveUserId = resolveStoredUserId(userId);
    const runGeneration = ++syncGeneration;
    isSyncRunning = true;
    isSyncCancelled = false;
    try {
      console.log('[SyncEngine] Starting synchronization cycle...');
      const rawDeviceId = await deviceService.getOrRegisterDeviceId(effectiveUserId);
      const deviceId = rawDeviceId != null ? String(rawDeviceId).trim() : '';
      if (isStaleRun(runGeneration)) return false;

      if (!deviceId) {
        console.warn('[SyncEngine] Sync deferred: deviceId unavailable.');
        return false;
      }

      // Phase 1: Push phase (respects exponential backoff after transient failures)
      if (Date.now() < nextPushRetryAt) {
        const waitSec = Math.ceil((nextPushRetryAt - Date.now()) / 1000);
        console.log(`[SyncEngine] Push phase in backoff; retrying in ~${waitSec}s.`);
      } else {
        try {
          const pushOutcome = await syncEngine.pushLocalChanges(deviceId, runGeneration);
          if (pushOutcome?.hadFailures) {
            pushFailureCount += 1;
            const backoffMs = Math.min(PUSH_MAX_BACKOFF_MS, 2000 * (2 ** (pushFailureCount - 1)));
            nextPushRetryAt = Date.now() + backoffMs;
          } else {
            pushFailureCount = 0;
            nextPushRetryAt = 0;
          }
        } catch (pushErr) {
          if (isStaleRun(runGeneration)) return false;
          pushFailureCount += 1;
          const backoffMs = Math.min(PUSH_MAX_BACKOFF_MS, 2000 * (2 ** (pushFailureCount - 1)));
          nextPushRetryAt = Date.now() + backoffMs;
          console.error(
            `[SyncEngine] Push phase failed (failure #${pushFailureCount}); backing off for ${backoffMs}ms.`,
            pushErr
          );
        }
      }
      if (isStaleRun(runGeneration)) return false;

      // Phase 2: Pull phase
      await syncEngine.pullCloudChanges(deviceId, effectiveUserId, runGeneration);
      if (isStaleRun(runGeneration)) return false;

      // Phase 3: Download and cache image binary Blobs into IndexedDB for any cloud photos
      await syncEngine.cachePendingPhotosBlobs(null, runGeneration);

      console.log('[SyncEngine] Synchronization cycle completed successfully.');
      return true;
    } catch (err) {
      if (isStaleRun(runGeneration)) {
        console.log('[SyncEngine] Sync was cancelled.');
        return false;
      }
      console.error('[SyncEngine] Error during synchronization:', err);
      return false;
    } finally {
      if (runGeneration === syncGeneration) {
        isSyncRunning = false;
      }
    }
  },

  pushLocalChanges: async (deviceId, runGeneration = syncGeneration) => {
    const BATCH_SIZE = 50;
    const isCancelledOrLoggedOut = () => isStaleRun(runGeneration);
    let hadFailures = false;

    const reconcileBatch = async (
      table,
      snapshot,
      { isDelete = false, isPhoto = false, idMappings = [], rejectedLocalIds = new Set() } = {}
    ) => {
      if (snapshot.size === 0 || isCancelledOrLoggedOut()) return new Set();

      const mappingByLocalId = new Map();
      for (const mapping of idMappings || []) {
        if (mapping?.localId != null && mapping?.globalId != null) {
          const numericId = Number(mapping.localId);
          if (!Number.isNaN(numericId)) {
            mappingByLocalId.set(numericId, {
              globalId: normalizeNumericId(mapping.globalId),
              revision: mapping.revision != null ? Number(mapping.revision) : null,
            });
          }
        }
      }

      const globalIdField = isPhoto ? 'globalPhotoId' : 'globalClusterId';
      const tablesToLock = !isPhoto && !isDelete ? [table, db.photos] : [table];
      const mappedLocalPhotoIds = new Set();

      await db.transaction('rw', tablesToLock, async () => {
        for (const [localId, snapshotVersion] of snapshot.entries()) {
          if (rejectedLocalIds.has(Number(localId))) continue;
          const current = await table.get(localId);
          if (!current) continue;

          const mapping = mappingByLocalId.get(Number(localId));
          const mappedGlobalId = mapping?.globalId ?? null;
          const currentVersion = Number(current.localVersion) || 0;

          // Never mark a newly created row SYNCED if the server omitted its globalId mapping
          if (!isDelete && mappedGlobalId == null && current[globalIdField] == null) {
            console.warn(`[SyncEngine] Missing globalId mapping for ${isPhoto ? 'photo' : 'cluster'} localId=${localId}; keeping PENDING`);
            hadFailures = true;
            continue;
          }

          if (currentVersion === snapshotVersion) {
            if (isDelete) {
              if (isPhoto) {
                revokeBlobUrl(localId);
                if (current.globalPhotoId != null) revokeBlobUrl(current.globalPhotoId);
              }
              await table.delete(localId);
            } else {
              const patch = { syncStatus: 'SYNCED' };
              if (isPhoto) {
                patch.clearLocation = false;
                patch.clearCluster = false;
              }
              if (mappedGlobalId != null) {
                patch[globalIdField] = mappedGlobalId;
              }
              if (mapping?.revision != null && Number.isFinite(mapping.revision)) {
                patch.revision = mapping.revision;
              }
              await table.update(localId, patch);
            }
          } else if (!isDelete && mappedGlobalId != null) {
            const patch = { [globalIdField]: mappedGlobalId };
            if (mapping?.revision != null && Number.isFinite(mapping.revision)) {
              patch.revision = mapping.revision;
            }
            await table.update(localId, patch);
          }

          if (!isDelete && mappedGlobalId != null) {
            if (isPhoto) {
              mappedLocalPhotoIds.add(Number(localId));
            } else {
              await db.photos
                .where('clusterId')
                .equals(Number(localId))
                .modify((p) => {
                  if (!p.isDeleted && !p.clearCluster) {
                    p.globalClusterId = mappedGlobalId;
                  }
                });
            }
          }
        }
      });

      return mappedLocalPhotoIds;
    };

    // Stage 1: Clusters add/update
    const skippedClusterIds = new Set();
    while (!isCancelledOrLoggedOut()) {
      const pendingClusters = await db.clusters
        .where('syncStatus')
        .equals('PENDING')
        .toArray();
      const batch = pendingClusters
        .filter((c) => !c.isDeleted && !skippedClusterIds.has(c.localClusterId))
        .slice(0, BATCH_SIZE);
      if (batch.length === 0) break;

      const snapshot = new Map();
      const clustersToSend = [];

      for (const cluster of batch) {
        snapshot.set(cluster.localClusterId, Number(cluster.localVersion) || 0);

        let thumbGlobalId = null;
        let thumbLocalId = null;
        if (cluster.thumbnailId != null) {
          const thumbPhoto = await db.photos.get(cluster.thumbnailId);
          if (thumbPhoto && !thumbPhoto.isDeleted) {
            thumbGlobalId = thumbPhoto.globalPhotoId ?? null;
            if (thumbGlobalId == null) thumbLocalId = String(thumbPhoto.localPhotoId);
          }
        }

        clustersToSend.push({
          localId: String(cluster.localClusterId),
          globalClusterId: cluster.globalClusterId ?? null,
          location: cluster.location
            ? {
                latitude: cluster.location.latitude,
                longitude: cluster.location.longitude,
                locationName: cluster.location.locationName,
              }
            : null,
          thumbnailPhotoGlobalId: thumbGlobalId,
          thumbnailPhotoLocalId: thumbLocalId,
          photoCount: cluster.photoCount || 0,
          visibility: cluster.visibility || 'PRIVATE',
          publicPhotoCount: cluster.publicPhotoCount || 0,
          privatePhotoCount: cluster.privatePhotoCount || 0,
          isDeleted: false,
          revision: cluster.globalClusterId != null ? (cluster.revision ?? null) : null,
        });
      }

      console.log(`[SyncEngine] Stage 1: Pushing ${clustersToSend.length} cluster upsert(s)...`);
      const pushRes = await withPushRetry(
        () => syncApi.pushMutations({ deviceId: String(deviceId), clusters: clustersToSend, photos: [] }),
        isCancelledOrLoggedOut
      );
      const rejectedClusterIds = new Set();
      for (const r of pushRes?.rejectedClusters || []) {
        console.warn('[SyncEngine] Server rejected cluster upsert:', r);
        const numId = Number(r?.localId);
        if (!Number.isNaN(numId)) {
          rejectedClusterIds.add(numId);
          skippedClusterIds.add(numId);
        }
        hadFailures = true;
      }
      await reconcileBatch(db.clusters, snapshot, {
        isDelete: false,
        isPhoto: false,
        idMappings: pushRes?.clusterIdMappings || [],
        rejectedLocalIds: rejectedClusterIds,
      });
    }

    // Stage 2: Photos add/update
    const skippedPhotoIds = new Set();
    const clustersNeedingThumbnailSync = new Set();
    while (!isCancelledOrLoggedOut()) {
      const pendingPhotos = await db.photos
        .where('syncStatus')
        .equals('PENDING')
        .toArray();
      const batch = pendingPhotos
        .filter((p) => !p.isDeleted && !skippedPhotoIds.has(p.localPhotoId))
        .slice(0, BATCH_SIZE);
      if (batch.length === 0) break;

      const snapshot = new Map();
      const photosToSend = [];

      for (const photo of batch) {
        const localId = photo.localPhotoId;
        let photoUrl = photo.photoUrl;
        let previewPhotoUrl = photo.previewPhotoUrl || null;
        let thumbnailPhotoUrl = photo.thumbnailPhotoUrl || null;
        const fileBlob = photo.fileBlob;
        const previewBlob = photo.previewBlob || null;
        const thumbnailBlob = photo.thumbnailBlob || null;

        const needsOriginal = !photoUrl && Boolean(fileBlob);
        const needsPreview = !previewPhotoUrl && Boolean(previewBlob);
        const needsThumbnail = !thumbnailPhotoUrl && Boolean(thumbnailBlob);

        let variantUploadFailed = false;
        if (needsOriginal || needsPreview || needsThumbnail) {
          try {
            console.log(`[SyncEngine] Initiating presigned S3 upload for photo ${localId} (${photo.photoName})...`);
            const initRes = await photoApi.initiateUpload(photo.photoName || 'photo.jpg');
            if (!initRes?.presignedUrl || !initRes?.photoUrl) {
              throw new Error('Invalid presigned upload response from server');
            }

            if (needsOriginal) {
              await photoApi.uploadToS3(initRes.presignedUrl, fileBlob);
              photoUrl = initRes.photoUrl;
              await db.photos.update(localId, { photoUrl });
            }

            const variantTasks = [];
            const variantUpdates = {};
            if (needsPreview && initRes.previewPresignedUrl) {
              variantTasks.push(
                photoApi.uploadToS3(initRes.previewPresignedUrl, previewBlob).then(() => {
                  previewPhotoUrl = initRes.previewUrl || null;
                  variantUpdates.previewPhotoUrl = previewPhotoUrl;
                })
              );
            }
            if (needsThumbnail && initRes.thumbnailPresignedUrl) {
              variantTasks.push(
                photoApi.uploadToS3(initRes.thumbnailPresignedUrl, thumbnailBlob).then(() => {
                  thumbnailPhotoUrl = initRes.thumbnailUrl || null;
                  variantUpdates.thumbnailPhotoUrl = thumbnailPhotoUrl;
                })
              );
            }

            if (variantTasks.length > 0) {
              const results = await Promise.allSettled(variantTasks);
              results.forEach((result) => {
                if (result.status === 'rejected') {
                  console.warn(`[SyncEngine] Variant upload failed for photo ${localId}:`, result.reason);
                  variantUploadFailed = true;
                }
              });
              if (Object.keys(variantUpdates).length > 0) {
                await db.photos.update(localId, variantUpdates);
              }
            }
          } catch (err) {
            console.error(`[SyncEngine] S3 upload failed for photo ${localId}:`, err);
            skippedPhotoIds.add(localId);
            hadFailures = true;
            continue;
          }
        }

        if (variantUploadFailed) {
          skippedPhotoIds.add(localId);
          hadFailures = true;
          continue;
        }

        if (isCancelledOrLoggedOut()) return { hadFailures };

        // Re-read after upload in case user deleted the photo mid-upload
        const latestPhoto = await db.photos.get(localId);
        if (!latestPhoto || latestPhoto.isDeleted) continue;

        let globalClusterId = null;
        if (!latestPhoto.clearCluster && latestPhoto.clusterId != null) {
          const cluster = await db.clusters.get(latestPhoto.clusterId);
          globalClusterId = cluster?.globalClusterId ?? null;
        }

        snapshot.set(localId, Number(latestPhoto.localVersion) || 0);
        photosToSend.push({
          localId: String(localId),
          globalPhotoId: latestPhoto.globalPhotoId ?? null,
          globalClusterId,
          name: latestPhoto.photoName,
          photoUrl,
          previewUrl: previewPhotoUrl,
          thumbnailUrl: thumbnailPhotoUrl,
          takenAt: latestPhoto.takenAt,
          editedAt: latestPhoto.editedAt,
          location: latestPhoto.location
            ? {
                latitude: latestPhoto.location.latitude,
                longitude: latestPhoto.location.longitude,
                locationName: latestPhoto.location.locationName,
              }
            : null,
          isLocationEdited: Boolean(latestPhoto.isLocationEdited),
          isDateEdited: Boolean(latestPhoto.isDateEdited),
          originalLatitude: latestPhoto.originalLatitude ?? null,
          originalLongitude: latestPhoto.originalLongitude ?? null,
          originalLocationName: latestPhoto.originalLocationName ?? null,
          originalTakenAt: latestPhoto.originalTakenAt ?? null,
          clearLocation: Boolean(latestPhoto.clearLocation),
          clearCluster: Boolean(latestPhoto.clearCluster),
          visibility: latestPhoto.visibility || 'PRIVATE',
          size: fileBlob?.size || null,
          previewSize: previewBlob?.size || null,
          thumbnailSize: thumbnailBlob?.size || null,
          isDeleted: false,
          revision: latestPhoto.globalPhotoId != null ? (latestPhoto.revision ?? null) : null,
        });
      }

      if (photosToSend.length === 0) {
        continue;
      }

      console.log(`[SyncEngine] Stage 2: Pushing ${photosToSend.length} photo upsert(s)...`);
      const pushRes = await withPushRetry(
        () => syncApi.pushMutations({ deviceId: String(deviceId), clusters: [], photos: photosToSend }),
        isCancelledOrLoggedOut
      );
      const rejectedPhotoIds = new Set();
      for (const r of pushRes?.rejectedPhotos || []) {
        console.warn('[SyncEngine] Server rejected photo upsert:', r);
        const numId = Number(r?.localId);
        if (!Number.isNaN(numId)) {
          rejectedPhotoIds.add(numId);
          skippedPhotoIds.add(numId);
        }
        hadFailures = true;
      }
      const mappedLocalPhotoIds = await reconcileBatch(db.photos, snapshot, {
        isDelete: false,
        isPhoto: true,
        idMappings: pushRes?.photoIdMappings || [],
        rejectedLocalIds: rejectedPhotoIds,
      });

      if (mappedLocalPhotoIds?.size > 0) {
        for (const mappedPhotoId of mappedLocalPhotoIds) {
          const photo = await db.photos.get(mappedPhotoId);
          if (!photo?.clusterId) continue;
          const cluster = await db.clusters.get(photo.clusterId);
          if (cluster && !cluster.isDeleted && cluster.globalClusterId != null && Number(cluster.thumbnailId) === mappedPhotoId) {
            clustersNeedingThumbnailSync.add(cluster.localClusterId);
          }
        }
      }
    }

    // Follow-up: sync thumbnailPhotoGlobalId with full cluster metadata & durable retry on failure
    if (!isCancelledOrLoggedOut() && clustersNeedingThumbnailSync.size > 0) {
      const thumbnailUpdates = [];
      for (const localClusterId of clustersNeedingThumbnailSync) {
        const cluster = await db.clusters.get(localClusterId);
        if (!cluster || cluster.isDeleted || cluster.globalClusterId == null || cluster.thumbnailId == null) continue;
        const thumbPhoto = await db.photos.get(cluster.thumbnailId);
        if (!thumbPhoto?.globalPhotoId) continue;
        thumbnailUpdates.push({
          localId: String(cluster.localClusterId),
          globalClusterId: cluster.globalClusterId,
          location: cluster.location
            ? {
                latitude: cluster.location.latitude,
                longitude: cluster.location.longitude,
                locationName: cluster.location.locationName,
              }
            : null,
          thumbnailPhotoGlobalId: thumbPhoto.globalPhotoId,
          photoCount: cluster.photoCount || 0,
          visibility: cluster.visibility || 'PRIVATE',
          publicPhotoCount: cluster.publicPhotoCount || 0,
          privatePhotoCount: cluster.privatePhotoCount || 0,
          isDeleted: false,
          revision: cluster.revision ?? null,
        });
      }

      if (thumbnailUpdates.length > 0) {
        try {
          console.log(`[SyncEngine] Syncing thumbnailPhotoGlobalId for ${thumbnailUpdates.length} cluster(s)...`);
          await withPushRetry(
            () => syncApi.pushMutations({ deviceId: String(deviceId), clusters: thumbnailUpdates, photos: [] }),
            isCancelledOrLoggedOut
          );
        } catch (err) {
          console.warn('[SyncEngine] Cluster thumbnail follow-up push failed; marking PENDING for retry:', err);
          hadFailures = true;
          for (const localClusterId of clustersNeedingThumbnailSync) {
            const c = await db.clusters.get(localClusterId);
            if (c && !c.isDeleted) {
              await db.clusters.update(localClusterId, {
                localVersion: (Number(c.localVersion) || 0) + 1,
                syncStatus: 'PENDING',
              });
            }
          }
        }
      }
    }

    // Stage 3: Photos delete
    while (!isCancelledOrLoggedOut()) {
      const pendingPhotos = await db.photos
        .where('syncStatus')
        .equals('PENDING')
        .toArray();
      const batch = pendingPhotos.filter((p) => Boolean(p.isDeleted)).slice(0, BATCH_SIZE);
      if (batch.length === 0) break;

      const snapshot = new Map();
      const photosToSend = [];

      for (const photo of batch) {
        const localId = photo.localPhotoId;
        if (photo.globalPhotoId == null) {
          revokeBlobUrl(localId);
          await db.photos.delete(localId);
          continue;
        }

        snapshot.set(localId, Number(photo.localVersion) || 0);
        photosToSend.push({
          localId: String(localId),
          globalPhotoId: photo.globalPhotoId,
          isDeleted: true,
        });
      }

      if (photosToSend.length === 0) continue;

      console.log(`[SyncEngine] Stage 3: Pushing ${photosToSend.length} photo delete(s)...`);
      await withPushRetry(
        () => syncApi.pushMutations({ deviceId: String(deviceId), clusters: [], photos: photosToSend }),
        isCancelledOrLoggedOut
      );
      await reconcileBatch(db.photos, snapshot, { isDelete: true, isPhoto: true });
    }

    // Stage 4: Clusters delete (only empty clusters should ever be deleted)
    const skippedClusterDeleteIds = new Set();
    while (!isCancelledOrLoggedOut()) {
      const pendingClusters = await db.clusters
        .where('syncStatus')
        .equals('PENDING')
        .toArray();
      const batch = pendingClusters
        .filter((c) => Boolean(c.isDeleted) && !skippedClusterDeleteIds.has(c.localClusterId))
        .slice(0, BATCH_SIZE);
      if (batch.length === 0) break;

      const snapshot = new Map();
      const clustersToSend = [];

      for (const cluster of batch) {
        const localId = cluster.localClusterId;
        const activePhotos = (await getClusterPhotosUnion(cluster)).filter((p) => !p.isDeleted);
        if (activePhotos.length > 0) {
          // Guard: never delete a cluster that still has active photos
          await db.clusters.update(localId, {
            isDeleted: false,
            photoCount: activePhotos.length,
            syncStatus: 'PENDING',
          });
          skippedClusterDeleteIds.add(localId);
          continue;
        }
        if (cluster.globalClusterId == null) {
          await db.clusters.delete(localId);
          continue;
        }

        snapshot.set(localId, Number(cluster.localVersion) || 0);
        clustersToSend.push({
          localId: String(localId),
          globalClusterId: cluster.globalClusterId,
          isDeleted: true,
        });
      }

      if (clustersToSend.length === 0) continue;

      console.log(`[SyncEngine] Stage 4: Pushing ${clustersToSend.length} cluster delete(s)...`);
      const pushRes = await withPushRetry(
        () => syncApi.pushMutations({ deviceId: String(deviceId), clusters: clustersToSend, photos: [] }),
        isCancelledOrLoggedOut
      );
      const rejectedIds = new Set();
      for (const r of pushRes?.rejectedClusters || []) {
        console.warn('[SyncEngine] Server rejected cluster delete:', r);
        const numId = Number(r?.localId);
        if (!Number.isNaN(numId) && r?.reason !== 'CLUSTER_DELETED' && r?.reason !== 'CLUSTER_NOT_FOUND') {
          rejectedIds.add(numId);
          skippedClusterDeleteIds.add(numId);
          hadFailures = true;
        }
      }
      await reconcileBatch(db.clusters, snapshot, {
        isDelete: true,
        isPhoto: false,
        rejectedLocalIds: rejectedIds,
      });
    }

    console.log('[SyncEngine] All pending push stages completed.');
    return { hadFailures };
  },

  pullCloudChanges: async (deviceId, userId, runGeneration = syncGeneration) => {
    const effectiveUserId = resolveStoredUserId(userId);
    if (!effectiveUserId) {
      console.warn('[SyncEngine] Deferring pull until authenticated userId is resolved.');
      return;
    }

    try {
      if (!isStaleRun(runGeneration)) {
        const backfilled = await db.photos
          .where('userId')
          .equals('unknown')
          .modify({ userId: effectiveUserId });
        if (backfilled > 0) {
          notifyRepositoryChanged();
        }
      }
    } catch (err) {
      console.warn('[SyncEngine] Failed to backfill unknown userId rows:', err);
    }

    const pullBatchSize = 100;
    let anyChangesApplied = false;
    let hasResetOnce = false;
    // Lifted across pagination pages so cluster thumbnails and cleanup resolve after all pages arrive
    const pendingClusterThumbnails = new Map();
    const affectedLocalClusterIds = new Set();
    let pullCompletedCleanly = false;

    while (true) {
      if (isStaleRun(runGeneration)) {
        console.log('[SyncEngine] Pull cancelled due to logout/unauthorized.');
        break;
      }

      const currentCursor = Number(await getSyncMetadata('sync_revision_cursor', 0));
      console.log(`[SyncEngine] Pulling cloud deltas since revision cursor: ${currentCursor}...`);

      let pullResponse;
      try {
        pullResponse = await syncApi.pullDeltas({
          cursor: currentCursor,
          limit: pullBatchSize,
          deviceId: String(deviceId),
        });
      } catch (err) {
        console.error('[SyncEngine] Delta pull request failed:', err);
        break;
      }

      if (isStaleRun(runGeneration)) break;

      if (pullResponse?.resetRequired) {
        console.warn('[SyncEngine] Reset required by server. Clearing local database cache...');
        await clearLocalDatabase();
        clearBlobUrlCache();
        pendingClusterThumbnails.clear();
        affectedLocalClusterIds.clear();
        if (hasResetOnce) {
          console.error('[SyncEngine] Server requested reset twice in one sync cycle. Aborting pull.');
          break;
        }
        hasResetOnce = true;
        continue;
      }

      const clusters = pullResponse?.clusters || [];
      const photos = pullResponse?.photos || [];

      if (clusters.length === 0 && photos.length === 0) {
        const nextEmptyCursor = Number(pullResponse?.nextCursor ?? currentCursor);
        if (nextEmptyCursor > currentCursor) {
          await db.syncMetadata.put({ key: 'sync_revision_cursor', value: nextEmptyCursor });
        }
        if (pullResponse?.hasMore && nextEmptyCursor > currentCursor) {
          continue;
        }
        if (!pullResponse?.hasMore) {
          pullCompletedCleanly = true;
        }
        console.log('[SyncEngine] No new cloud deltas to pull.');
        break;
      }

      console.log(`[SyncEngine] Received ${clusters.length} cluster deltas, ${photos.length} photo deltas.`);

      // Pre-download image blobs for non-echo, non-deleted photos that are new or changed URL
      const externalPhotosWithUrls = photos.filter((p) => !p.isEcho && !p.isDeleted && p.photoUrl);
      const existingByGlobalPhotoId = new Map();
      if (externalPhotosWithUrls.length > 0) {
        const queryKeys = externalPhotosWithUrls.flatMap((p) => globalIdKeys(p.photoId));
        const existingRows = await db.photos
          .where('globalPhotoId')
          .anyOf(queryKeys)
          .toArray();
        existingRows.forEach((row) => existingByGlobalPhotoId.set(String(row.globalPhotoId), row));
      }

      const photosNeedingDownload = externalPhotosWithUrls.filter((p) => {
        const existing = existingByGlobalPhotoId.get(String(p.photoId));
        if (!existing) return true;
        return existing.photoUrl !== p.photoUrl || !existing.fileBlob;
      });

      const downloadedBlobs = new Map();
      for (let i = 0; i < photosNeedingDownload.length; i += PULL_DOWNLOAD_CONCURRENCY) {
        if (isStaleRun(runGeneration)) break;
        const chunk = photosNeedingDownload.slice(i, i + PULL_DOWNLOAD_CONCURRENCY);
        await Promise.all(
          chunk.map(async (p) => {
            const blob = await downloadImageBlob(p.photoUrl);
            if (blob) downloadedBlobs.set(String(p.photoId), blob);
          })
        );
      }

      if (isStaleRun(runGeneration)) {
        console.log('[SyncEngine] Pull cancelled before DB commit; discarding downloaded deltas.');
        break;
      }

      await db.transaction('rw', [db.photos, db.clusters, db.syncMetadata], async () => {
        // 1. Process Clusters
        for (const c of clusters) {
          const globalClusterId = normalizeNumericId(c.clusterId);
          const existing = await findByGlobalId(db.clusters, 'globalClusterId', globalClusterId);

          if (c.isDeleted) {
            for (const [locId, thumbGId] of pendingClusterThumbnails.entries()) {
              if (existing && locId === existing.localClusterId) {
                pendingClusterThumbnails.delete(locId);
              } else if (thumbGId == null) {
                pendingClusterThumbnails.delete(locId);
              }
            }
            if (existing) {
              if (existing.syncStatus === 'PENDING') {
                await db.clusters.update(existing.localClusterId, { revision: c.revision });
              } else {
                await db.clusters.delete(existing.localClusterId);
                await db.photos
                  .where('clusterId')
                  .equals(existing.localClusterId)
                  .modify((p) => {
                    if (!p.isDeleted) {
                      p.clusterId = null;
                      p.globalClusterId = null;
                    }
                  });
                anyChangesApplied = true;
              }
            }
          } else if (c.isEcho) {
            if (existing) {
              await db.clusters.update(existing.localClusterId, { revision: c.revision });
            }
          } else {
            const explicitThumbCleared = c.thumbnailCleared === true || c.thumbnailPhotoId == null;
            const thumbPhoto =
              c.thumbnailPhotoId != null
                ? await findByGlobalId(db.photos, 'globalPhotoId', c.thumbnailPhotoId)
                : null;

            const clusterData = {
              globalClusterId,
              location: c.location ?? null,
              photoCount: c.photoCount || 0,
              visibility: c.visibility || 'PRIVATE',
              publicPhotoCount: c.publicPhotoCount || 0,
              privatePhotoCount: c.privatePhotoCount || 0,
              revision: c.revision,
            };

            let localClusterId;
            let shouldResolveThumb = false;
            if (existing) {
              if (existing.syncStatus === 'PENDING') {
                await db.clusters.update(existing.localClusterId, { revision: c.revision });
              } else {
                const nextThumbId = explicitThumbCleared
                  ? null
                  : thumbPhoto && !thumbPhoto.isDeleted
                    ? thumbPhoto.localPhotoId
                    : existing.thumbnailId;
                await db.clusters.update(existing.localClusterId, {
                  ...clusterData,
                  thumbnailId: nextThumbId,
                  syncStatus: 'SYNCED',
                });
                shouldResolveThumb = true;
              }
              localClusterId = existing.localClusterId;
            } else {
              localClusterId = await db.clusters.add({
                ...clusterData,
                thumbnailId: thumbPhoto && !thumbPhoto.isDeleted ? thumbPhoto.localPhotoId : null,
                localVersion: 0,
                syncStatus: 'SYNCED',
              });
              shouldResolveThumb = true;
            }

            if (shouldResolveThumb && c.thumbnailPhotoId != null && !thumbPhoto) {
              pendingClusterThumbnails.set(localClusterId, normalizeNumericId(c.thumbnailPhotoId));
            } else if (shouldResolveThumb && explicitThumbCleared) {
              pendingClusterThumbnails.delete(localClusterId);
            }
            anyChangesApplied = true;

            const refreshed = await db.clusters.get(localClusterId);
            if (refreshed && !refreshed.isDeleted) {
              const keys = globalIdKeys(globalClusterId);
              if (keys.length > 0) {
                await db.photos
                  .where('globalClusterId')
                  .anyOf(keys)
                  .modify((p) => {
                    if (!p.isDeleted && !(p.syncStatus === 'PENDING' && p.clearCluster)) {
                      p.clusterId = localClusterId;
                    }
                  });
              }
              affectedLocalClusterIds.add(localClusterId);
            }
          }
        }

        // 2. Process Photos
        for (const p of photos) {
          const globalPhotoId = normalizeNumericId(p.photoId);
          const existing = await findByGlobalId(db.photos, 'globalPhotoId', globalPhotoId);

          if (p.isDeleted) {
            if (existing) {
              if (existing.syncStatus === 'PENDING') {
                await db.photos.update(existing.localPhotoId, { revision: p.revision });
              } else {
                if (existing.clusterId != null) {
                  affectedLocalClusterIds.add(existing.clusterId);
                }
                revokeBlobUrl(existing.localPhotoId);
                revokeBlobUrl(existing.globalPhotoId);
                if (existing._createdBlobUrl) {
                  try {
                    URL.revokeObjectURL(existing._createdBlobUrl);
                  } catch (_) {}
                }
                await db.photos.delete(existing.localPhotoId);
                anyChangesApplied = true;
              }
            }
          } else if (p.isEcho) {
            if (existing) {
              await db.photos.update(existing.localPhotoId, { revision: p.revision });
            }
          } else {
            const clusterCleared = p.clusterCleared === true;
            const locationCleared = p.locationCleared === true;
            const origLocCleared = p.originalLocationCleared === true;
            const origTakenCleared = p.originalTakenAtCleared === true;

            let clusterLocalId = null;
            const normalizedClusterGlobalId =
              !clusterCleared && p.clusterId != null ? normalizeNumericId(p.clusterId) : null;
            if (normalizedClusterGlobalId != null) {
              const cluster = await findByGlobalId(db.clusters, 'globalClusterId', normalizedClusterGlobalId);
              clusterLocalId = cluster && !cluster.isDeleted ? cluster.localClusterId : null;
            }

            const blob = downloadedBlobs.get(String(p.photoId));

            if (existing) {
              const updates = { revision: p.revision };
              if (existing.syncStatus !== 'PENDING') {
                const oldClusterId = existing.clusterId;
                if (p.name) updates.photoName = p.name;
                updates.globalClusterId = clusterCleared ? null : normalizedClusterGlobalId;
                updates.clusterId = clusterCleared ? null : clusterLocalId;
                updates.location = locationCleared ? null : (p.location ?? null);
                if (p.isLocationEdited !== undefined) updates.isLocationEdited = Boolean(p.isLocationEdited);
                if (p.isDateEdited !== undefined) updates.isDateEdited = Boolean(p.isDateEdited);
                updates.originalLatitude = origLocCleared ? null : (p.originalLatitude ?? null);
                updates.originalLongitude = origLocCleared ? null : (p.originalLongitude ?? null);
                updates.originalLocationName = origLocCleared ? null : (p.originalLocationName ?? null);
                updates.originalTakenAt = origTakenCleared ? null : normalizeUtcIso(p.originalTakenAt);
                if (p.takenAt) updates.takenAt = normalizeUtcIso(p.takenAt);
                if (p.editedAt) updates.editedAt = normalizeUtcIso(p.editedAt);
                if (p.visibility) updates.visibility = p.visibility;
                updates.clearLocation = false;
                updates.clearCluster = false;

                if (p.photoUrl && existing.photoUrl !== p.photoUrl) {
                  updates.photoUrl = p.photoUrl;
                  updates.fileBlob = blob || null;
                  revokeBlobUrl(existing.localPhotoId);
                  revokeBlobUrl(existing.globalPhotoId);
                } else if (blob) {
                  updates.fileBlob = blob;
                  revokeBlobUrl(existing.localPhotoId);
                  revokeBlobUrl(existing.globalPhotoId);
                }
                if (p.previewUrl && existing.previewPhotoUrl !== p.previewUrl) {
                  updates.previewPhotoUrl = p.previewUrl;
                  updates.previewBlob = null;
                  revokeBlobUrl(existing.localPhotoId);
                  revokeBlobUrl(existing.globalPhotoId);
                }
                if (p.thumbnailUrl && existing.thumbnailPhotoUrl !== p.thumbnailUrl) {
                  updates.thumbnailPhotoUrl = p.thumbnailUrl;
                  updates.thumbnailBlob = null;
                  revokeBlobUrl(existing.localPhotoId);
                  revokeBlobUrl(existing.globalPhotoId);
                }
                updates.syncStatus = 'SYNCED';

                if (oldClusterId != null && oldClusterId !== updates.clusterId) {
                  affectedLocalClusterIds.add(oldClusterId);
                }
                if (updates.clusterId != null) {
                  affectedLocalClusterIds.add(updates.clusterId);
                }
              }

              await db.photos.update(existing.localPhotoId, updates);
              anyChangesApplied = true;
            } else {
              await db.photos.add({
                globalPhotoId,
                clusterId: clusterLocalId,
                globalClusterId: clusterCleared ? null : normalizedClusterGlobalId,
                userId: effectiveUserId,
                photoName: p.name || 'Photo',
                photoUrl: p.photoUrl || null,
                previewPhotoUrl: p.previewUrl || null,
                thumbnailPhotoUrl: p.thumbnailUrl || null,
                takenAt: normalizeUtcIso(p.takenAt) || new Date().toISOString(),
                editedAt: normalizeUtcIso(p.editedAt) || new Date().toISOString(),
                location: locationCleared ? null : (p.location ?? null),
                isLocationEdited: Boolean(p.isLocationEdited),
                isDateEdited: Boolean(p.isDateEdited),
                originalLatitude: origLocCleared ? null : (p.originalLatitude ?? null),
                originalLongitude: origLocCleared ? null : (p.originalLongitude ?? null),
                originalLocationName: origLocCleared ? null : (p.originalLocationName ?? null),
                originalTakenAt: origTakenCleared ? null : normalizeUtcIso(p.originalTakenAt),
                visibility: p.visibility || 'PRIVATE',
                fileBlob: blob || null,
                revision: p.revision,
                localVersion: 0,
                syncStatus: 'SYNCED',
              });
              if (clusterLocalId != null) {
                affectedLocalClusterIds.add(clusterLocalId);
              }
              anyChangesApplied = true;
            }
          }
        }

        // 2b. Resolve pending cluster thumbnails across pagination pages
        for (const [localClusterId, globalThumbId] of pendingClusterThumbnails.entries()) {
          const thumbPhoto = await findByGlobalId(db.photos, 'globalPhotoId', globalThumbId);
          if (!thumbPhoto || thumbPhoto.isDeleted) continue;
          const cluster = await db.clusters.get(localClusterId);
          if (cluster && !cluster.isDeleted && cluster.syncStatus !== 'PENDING') {
            await db.clusters.update(localClusterId, { thumbnailId: thumbPhoto.localPhotoId });
          }
          pendingClusterThumbnails.delete(localClusterId);
        }

        // 3. Atomically persist cursor directly (throws on failure so transaction rolls back)
        const nextCursor = Number(pullResponse?.nextCursor ?? currentCursor);
        await db.syncMetadata.put({ key: 'sync_revision_cursor', value: nextCursor });
      });

      const nextCursor = Number(pullResponse?.nextCursor ?? currentCursor);
      if (pullResponse?.hasMore && nextCursor <= currentCursor) {
        console.warn(`[SyncEngine] Pull cursor did not advance (${currentCursor} -> ${nextCursor}); stopping loop.`);
        break;
      }

      if (!pullResponse?.hasMore) {
        pullCompletedCleanly = true;
        break;
      }
    }

    // Recalculate counts/visibility/thumbnail or delete empty clusters only after all pages complete
    if (pullCompletedCleanly && !isStaleRun(runGeneration) && affectedLocalClusterIds.size > 0) {
      await db.transaction('rw', [db.photos, db.clusters], async () => {
        await recalculateOrDeleteClustersAfterPull(affectedLocalClusterIds);
      });
    }

    if (anyChangesApplied) {
      notifyRepositoryChanged();
    }
  },

  cachePendingPhotosBlobs: async (inMemoryUrlMap = null, runGeneration = syncGeneration) => {
    if (isStaleRun(runGeneration)) return;
    try {
      const unCachedPhotos = await db.photos
        .filter(
          (p) =>
            !p.isDeleted &&
            ((!p.fileBlob &&
              (Boolean(p.photoUrl) ||
                Boolean(inMemoryUrlMap?.has(p.localPhotoId) || inMemoryUrlMap?.has(p.globalPhotoId)))) ||
              (!p.previewBlob && Boolean(p.previewPhotoUrl)) ||
              (!p.thumbnailBlob && Boolean(p.thumbnailPhotoUrl)))
        )
        .toArray();

      if (unCachedPhotos.length === 0) return;

      const CONCURRENCY_LIMIT = 4;
      let cachedCount = 0;

      for (let i = 0; i < unCachedPhotos.length; i += CONCURRENCY_LIMIT) {
        if (isStaleRun(runGeneration)) break;
        const chunk = unCachedPhotos.slice(i, i + CONCURRENCY_LIMIT);
        await Promise.all(
          chunk.map(async (photo) => {
            const updates = {};
            const tasks = [];

            if (!photo.fileBlob) {
              const url =
                photo.photoUrl ||
                inMemoryUrlMap?.get(photo.localPhotoId) ||
                inMemoryUrlMap?.get(photo.globalPhotoId) ||
                null;
              if (url) {
                tasks.push(
                  downloadImageBlob(url).then((blob) => {
                    if (blob) updates.fileBlob = blob;
                  })
                );
              }
            }

            if (!photo.previewBlob && photo.previewPhotoUrl) {
              tasks.push(
                downloadImageBlob(photo.previewPhotoUrl).then((blob) => {
                  if (blob) updates.previewBlob = blob;
                })
              );
            }

            if (!photo.thumbnailBlob && photo.thumbnailPhotoUrl) {
              tasks.push(
                downloadImageBlob(photo.thumbnailPhotoUrl).then((blob) => {
                  if (blob) updates.thumbnailBlob = blob;
                })
              );
            }

            if (tasks.length === 0) return;
            await Promise.all(tasks);

            if (isStaleRun(runGeneration) || Object.keys(updates).length === 0) return;

            // Guard against resurrecting blobs onto a photo deleted while downloading
            let wrote = false;
            await db.transaction('rw', [db.photos], async () => {
              const current = await db.photos.get(photo.localPhotoId);
              if (!current || current.isDeleted) return;
              await db.photos.update(photo.localPhotoId, updates);
              wrote = true;
            });
            if (wrote) cachedCount++;
          })
        );
      }

      if (cachedCount > 0 && !isStaleRun(runGeneration)) {
        notifyRepositoryChanged();
      }
    } catch (err) {
      console.warn('[SyncEngine] Error during photo blob caching:', err);
    }
  },
};

export default syncEngine;
