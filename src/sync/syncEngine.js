import db, { getSyncMetadata, setSyncMetadata, clearLocalDatabase } from '../db/appDatabase';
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

/**
 * Helper to download an image binary Blob from a URL (e.g. presigned S3 URL)
 */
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

export const syncEngine = {
  /**
   * Cancel any in-progress sync execution (e.g. on user logout)
   */
  cancelSync: () => {
    console.log('[SyncEngine] Cancelling in-progress sync...');
    syncGeneration += 1;
    isSyncCancelled = true;
    pushFailureCount = 0;
    nextPushRetryAt = 0;
  },

  /**
   * Main sync workflow: Push pending local changes, then Pull cloud updates
   */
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
      const deviceId = await deviceService.getOrRegisterDeviceId(effectiveUserId);
      if (isStaleRun(runGeneration)) return false;

      // Phase 1: Push phase (respects exponential backoff after transient failures)
      if (Date.now() < nextPushRetryAt) {
        const waitSec = Math.ceil((nextPushRetryAt - Date.now()) / 1000);
        console.log(`[SyncEngine] Push phase in backoff; retrying in ~${waitSec}s.`);
      } else {
        try {
          await syncEngine.pushLocalChanges(deviceId, runGeneration);
          pushFailureCount = 0;
          nextPushRetryAt = 0;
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

      // Phase 4: Download and cache image binary Blobs into IndexedDB for any cloud photos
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

  /**
   * Phase 1: Push pending local changes to backend /api/sync/push in 4 ordered stages:
   *   1. Clusters add/update
   *   2. Photos add/update
   *   3. Photos delete
   *   4. Clusters delete
   * Each batch sends at most 50 entries and snapshots localVersion so concurrent
   * local edits stay PENDING instead of being marked SYNCED or deleted.
   */
  pushLocalChanges: async (deviceId, runGeneration = syncGeneration) => {
    const BATCH_SIZE = 50;
    const isCancelledOrLoggedOut = () => isStaleRun(runGeneration);

    const reconcileBatch = async (
      table,
      snapshot,
      { isDelete = false, isPhoto = false, idMappings = [] } = {}
    ) => {
      if (snapshot.size === 0 || isCancelledOrLoggedOut()) return;

      const globalIdByLocalId = new Map();
      for (const mapping of idMappings || []) {
        if (mapping?.localId != null && mapping?.globalId != null) {
          const numericId = Number(mapping.localId);
          if (!Number.isNaN(numericId)) {
            const globalId =
              typeof mapping.globalId === 'number'
                ? mapping.globalId
                : /^\d+$/.test(String(mapping.globalId))
                  ? Number(mapping.globalId)
                  : mapping.globalId;
            globalIdByLocalId.set(numericId, globalId);
          }
        }
      }

      const globalIdField = isPhoto ? 'globalPhotoId' : 'globalClusterId';
      const tablesToLock = !isPhoto && !isDelete ? [table, db.photos] : [table];
      const mappedLocalPhotoIds = new Set();

      await db.transaction('rw', tablesToLock, async () => {
        for (const [localId, snapshotVersion] of snapshot.entries()) {
          const current = await table.get(localId);
          if (!current) continue;

          const mappedGlobalId = globalIdByLocalId.get(Number(localId));
          const currentVersion = Number(current.localVersion) || 0;

          if (currentVersion === snapshotVersion) {
            if (isDelete) {
              if (isPhoto) {
                revokeBlobUrl(localId);
                if (current.globalPhotoId) revokeBlobUrl(current.globalPhotoId);
              }
              await table.delete(localId);
            } else {
              const patch = { syncStatus: 'SYNCED' };
              if (isPhoto) {
                patch.clearLocation = false;
                patch.clearCluster = false;
              }
              if (mappedGlobalId) {
                patch[globalIdField] = mappedGlobalId;
              }
              await table.update(localId, patch);
            }
          } else if (!isDelete && mappedGlobalId) {
            // User edited the row during push: save the assigned globalId
            // while keeping syncStatus as 'PENDING' so retry performs an UPDATE.
            await table.update(localId, { [globalIdField]: mappedGlobalId });
          }

          if (!isDelete && mappedGlobalId) {
            if (isPhoto) {
              mappedLocalPhotoIds.add(Number(localId));
            } else {
              // Propagate newly assigned globalClusterId to local photos in this cluster
              // without modifying their localVersion or syncStatus.
              await db.photos
                .where('clusterId')
                .equals(Number(localId))
                .modify({ globalClusterId: mappedGlobalId });
            }
          }
        }
      });

      return mappedLocalPhotoIds;
    };

    // Stage 1: Clusters add/update
    while (!isCancelledOrLoggedOut()) {
      const pendingClusters = await db.clusters
        .where('syncStatus')
        .equals('PENDING')
        .toArray();
      const batch = pendingClusters.filter((c) => !c.isDeleted).slice(0, BATCH_SIZE);
      if (batch.length === 0) break;

      const snapshot = new Map();
      const clustersToSend = [];

      for (const cluster of batch) {
        snapshot.set(cluster.localClusterId, Number(cluster.localVersion) || 0);

        let thumbGlobalId = null;
        if (cluster.thumbnailId) {
          const thumbPhoto = await db.photos.get(cluster.thumbnailId);
          thumbGlobalId = thumbPhoto?.globalPhotoId || null;
        }

        clustersToSend.push({
          localId: String(cluster.localClusterId),
          globalClusterId: cluster.globalClusterId || null,
          location: cluster.location
            ? {
                latitude: cluster.location.latitude,
                longitude: cluster.location.longitude,
                locationName: cluster.location.locationName,
              }
            : null,
          thumbnailPhotoGlobalId: thumbGlobalId,
          photoCount: cluster.photoCount || 0,
          visibility: cluster.visibility || 'PRIVATE',
          publicPhotoCount: cluster.publicPhotoCount || 0,
          privatePhotoCount: cluster.privatePhotoCount || 0,
          isDeleted: false,
        });
      }

      console.log(`[SyncEngine] Stage 1: Pushing ${clustersToSend.length} cluster upsert(s)...`);
      const pushRes = await withPushRetry(
        () => syncApi.pushMutations({ deviceId, clusters: clustersToSend, photos: [] }),
        isCancelledOrLoggedOut
      );
      await reconcileBatch(db.clusters, snapshot, {
        isDelete: false,
        isPhoto: false,
        idMappings: pushRes?.clusterIdMappings || [],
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
        let fileBlob = photo.fileBlob;
        const previewBlob = photo.previewBlob || null;
        const thumbnailBlob = photo.thumbnailBlob || null;

        const needsOriginal = !photoUrl && Boolean(fileBlob);
        const needsPreview = !previewPhotoUrl && Boolean(previewBlob);
        const needsThumbnail = !thumbnailPhotoUrl && Boolean(thumbnailBlob);

        if (needsOriginal || needsPreview || needsThumbnail) {
          try {
            console.log(`[SyncEngine] Initiating presigned S3 upload for photo ${localId} (${photo.photoName})...`);
            const initRes = await photoApi.initiateUpload(photo.photoName || 'photo.jpg');
            if (!initRes?.presignedUrl || !initRes?.photoUrl) {
              throw new Error('Invalid presigned upload response from server');
            }

            // 1. Upload original first and persist photoUrl immediately so it is never re-uploaded/orphaned
            if (needsOriginal) {
              await photoApi.uploadToS3(initRes.presignedUrl, fileBlob);
              photoUrl = initRes.photoUrl;
              await db.photos.update(localId, { photoUrl });
            }

            // 2. Upload missing variants independently; failures retry only the missing variant next sync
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
                }
              });
              if (Object.keys(variantUpdates).length > 0) {
                await db.photos.update(localId, variantUpdates);
              }
            }

            console.log(`[SyncEngine] S3 upload step completed for photo ${localId}, photoUrl: ${photoUrl}`);
          } catch (err) {
            console.error(`[SyncEngine] S3 upload failed for photo ${localId}:`, err);
            skippedPhotoIds.add(localId);
            continue;
          }
        }

        if (isCancelledOrLoggedOut()) return;

        let globalClusterId = photo.globalClusterId || null;
        if (photo.clusterId) {
          const cluster = await db.clusters.get(photo.clusterId);
          globalClusterId = cluster?.globalClusterId || globalClusterId;
        }

        snapshot.set(localId, Number(photo.localVersion) || 0);
        photosToSend.push({
          localId: String(localId),
          globalPhotoId: photo.globalPhotoId || null,
          globalClusterId,
          name: photo.photoName,
          photoUrl,
          previewUrl: previewPhotoUrl,
          thumbnailUrl: thumbnailPhotoUrl,
          takenAt: photo.takenAt,
          editedAt: photo.editedAt,
          location: photo.location
            ? {
                latitude: photo.location.latitude,
                longitude: photo.location.longitude,
                locationName: photo.location.locationName,
              }
            : null,
          isLocationEdited: Boolean(photo.isLocationEdited),
          isDateEdited: Boolean(photo.isDateEdited),
          originalLatitude: photo.originalLatitude ?? null,
          originalLongitude: photo.originalLongitude ?? null,
          originalLocationName: photo.originalLocationName ?? null,
          originalTakenAt: photo.originalTakenAt ?? null,
          clearLocation: Boolean(photo.clearLocation),
          clearCluster: Boolean(photo.clearCluster),
          visibility: photo.visibility || 'PRIVATE',
          size: fileBlob?.size || null,
          previewSize: previewBlob?.size || null,
          thumbnailSize: thumbnailBlob?.size || null,
          isDeleted: false,
        });
      }

      if (photosToSend.length === 0) {
        continue;
      }

      console.log(`[SyncEngine] Stage 2: Pushing ${photosToSend.length} photo upsert(s)...`);
      const pushRes = await withPushRetry(
        () => syncApi.pushMutations({ deviceId, clusters: [], photos: photosToSend }),
        isCancelledOrLoggedOut
      );
      const mappedLocalPhotoIds = await reconcileBatch(db.photos, snapshot, {
        isDelete: false,
        isPhoto: true,
        idMappings: pushRes?.photoIdMappings || [],
      });

      if (mappedLocalPhotoIds?.size > 0) {
        for (const mappedPhotoId of mappedLocalPhotoIds) {
          const photo = await db.photos.get(mappedPhotoId);
          if (!photo?.clusterId) continue;
          const cluster = await db.clusters.get(photo.clusterId);
          if (cluster && !cluster.isDeleted && cluster.globalClusterId && Number(cluster.thumbnailId) === mappedPhotoId) {
            clustersNeedingThumbnailSync.add(cluster.localClusterId);
          }
        }
      }
    }

    // Follow-up: sync thumbnailPhotoGlobalId for clusters whose thumbnail photo just received a globalPhotoId
    if (!isCancelledOrLoggedOut() && clustersNeedingThumbnailSync.size > 0) {
      const thumbnailUpdates = [];
      for (const localClusterId of clustersNeedingThumbnailSync) {
        const cluster = await db.clusters.get(localClusterId);
        if (!cluster || cluster.isDeleted || !cluster.globalClusterId || !cluster.thumbnailId) continue;
        const thumbPhoto = await db.photos.get(cluster.thumbnailId);
        if (!thumbPhoto?.globalPhotoId) continue;
        thumbnailUpdates.push({
          localId: String(cluster.localClusterId),
          globalClusterId: cluster.globalClusterId,
          thumbnailPhotoGlobalId: thumbPhoto.globalPhotoId,
          isDeleted: false,
        });
      }

      if (thumbnailUpdates.length > 0) {
        console.log(`[SyncEngine] Syncing thumbnailPhotoGlobalId for ${thumbnailUpdates.length} cluster(s)...`);
        await withPushRetry(
          () => syncApi.pushMutations({ deviceId, clusters: thumbnailUpdates, photos: [] }),
          isCancelledOrLoggedOut
        );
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
        if (!photo.globalPhotoId) {
          revokeBlobUrl(localId);
          await db.photos.delete(localId);
          continue;
        }

        snapshot.set(localId, Number(photo.localVersion) || 0);
        photosToSend.push({
          globalPhotoId: photo.globalPhotoId,
          isDeleted: true,
        });
      }

      if (photosToSend.length === 0) continue;

      console.log(`[SyncEngine] Stage 3: Pushing ${photosToSend.length} photo delete(s)...`);
      await withPushRetry(
        () => syncApi.pushMutations({ deviceId, clusters: [], photos: photosToSend }),
        isCancelledOrLoggedOut
      );
      await reconcileBatch(db.photos, snapshot, { isDelete: true, isPhoto: true });
    }

    // Stage 4: Clusters delete
    while (!isCancelledOrLoggedOut()) {
      const pendingClusters = await db.clusters
        .where('syncStatus')
        .equals('PENDING')
        .toArray();
      const batch = pendingClusters.filter((c) => Boolean(c.isDeleted)).slice(0, BATCH_SIZE);
      if (batch.length === 0) break;

      const snapshot = new Map();
      const clustersToSend = [];

      for (const cluster of batch) {
        const localId = cluster.localClusterId;
        if (!cluster.globalClusterId) {
          await db.clusters.delete(localId);
          continue;
        }

        snapshot.set(localId, Number(cluster.localVersion) || 0);
        clustersToSend.push({
          globalClusterId: cluster.globalClusterId,
          isDeleted: true,
        });
      }

      if (clustersToSend.length === 0) continue;

      console.log(`[SyncEngine] Stage 4: Pushing ${clustersToSend.length} cluster delete(s)...`);
      await withPushRetry(
        () => syncApi.pushMutations({ deviceId, clusters: clustersToSend, photos: [] }),
        isCancelledOrLoggedOut
      );
      await reconcileBatch(db.clusters, snapshot, { isDelete: true, isPhoto: false });
    }

    console.log('[SyncEngine] All pending push stages completed.');
  },

  /**
   * Phase 2: Pull cloud deltas via /api/sync/deltas with Echo Suppression (Strategy 2)
   */
  pullCloudChanges: async (deviceId, userId, runGeneration = syncGeneration) => {
    const effectiveUserId = resolveStoredUserId(userId);
    if (!effectiveUserId) {
      console.warn('[SyncEngine] Deferring pull until authenticated userId is resolved.');
      return;
    }

    // Backfill any previously pulled rows saved under 'unknown'
    try {
      if (!isStaleRun(runGeneration)) {
        const backfilled = await db.photos
          .where('userId')
          .equals('unknown')
          .modify({ userId: effectiveUserId });
        if (backfilled > 0) {
          console.log(`[SyncEngine] Backfilled ${backfilled} photo(s) from 'unknown' to userId ${effectiveUserId}.`);
          notifyRepositoryChanged();
        }
      }
    } catch (err) {
      console.warn('[SyncEngine] Failed to backfill unknown userId rows:', err);
    }

    const pullBatchSize = 100;
    let anyChangesApplied = false;
    let hasResetOnce = false;

    while (true) {
      if (isStaleRun(runGeneration)) {
        console.log('[SyncEngine] Pull cancelled due to logout/unauthorized.');
        break;
      }

      let currentCursor = Number(await getSyncMetadata('sync_revision_cursor', 0));
      console.log(`[SyncEngine] Pulling cloud deltas since revision cursor: ${currentCursor}...`);

      let pullResponse;
      try {
        pullResponse = await syncApi.pullDeltas({
          cursor: currentCursor,
          limit: pullBatchSize,
          deviceId,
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
        console.log('[SyncEngine] No new cloud deltas to pull.');
        break;
      }

      console.log(`[SyncEngine] Received ${clusters.length} cluster deltas, ${photos.length} photo deltas.`);

      // Pre-download image blobs for non-echo, non-deleted photos that are new or changed URL
      const externalPhotosWithUrls = photos.filter((p) => !p.isEcho && !p.isDeleted && p.photoUrl);
      const existingByGlobalPhotoId = new Map();
      if (externalPhotosWithUrls.length > 0) {
        const existingRows = await db.photos
          .where('globalPhotoId')
          .anyOf(externalPhotosWithUrls.map((p) => p.photoId))
          .toArray();
        existingRows.forEach((row) => existingByGlobalPhotoId.set(row.globalPhotoId, row));
      }

      const photosNeedingDownload = externalPhotosWithUrls.filter((p) => {
        const existing = existingByGlobalPhotoId.get(p.photoId);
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
            if (blob) downloadedBlobs.set(p.photoId, blob);
          })
        );
      }

      // Re-check cancellation right before committing to IndexedDB
      if (isStaleRun(runGeneration)) {
        console.log('[SyncEngine] Pull cancelled before DB commit; discarding downloaded deltas.');
        break;
      }

      // ATOMIC TRANSACTION: Commit all deltas & cursor in IndexedDB
      await db.transaction('rw', [db.photos, db.clusters, db.syncMetadata], async () => {
        const pendingClusterThumbnails = new Map();

        // 1. Process Clusters
        for (const c of clusters) {
          const existing = await db.clusters.where('globalClusterId').equals(c.clusterId).first();

          if (c.isDeleted) {
            if (existing) {
              await db.clusters.delete(existing.localClusterId);
              await db.photos
                .where('clusterId')
                .equals(existing.localClusterId)
                .modify({ clusterId: null, globalClusterId: null });
              anyChangesApplied = true;
            }
          } else if (c.isEcho) {
            // ECHO: This device pushed this cluster. Only advance its revision!
            if (existing) {
              await db.clusters.update(existing.localClusterId, { revision: c.revision });
            }
          } else {
            // EXTERNAL CHANGE
            const thumbPhoto =
              c.thumbnailPhotoId != null
                ? await db.photos.where('globalPhotoId').equals(c.thumbnailPhotoId).first()
                : null;

            const clusterData = {
              globalClusterId: c.clusterId,
              location: c.location,
              photoCount: c.photoCount || 0,
              visibility: c.visibility || 'PRIVATE',
              publicPhotoCount: c.publicPhotoCount || 0,
              privatePhotoCount: c.privatePhotoCount || 0,
              revision: c.revision,
              ...(thumbPhoto ? { thumbnailId: thumbPhoto.localPhotoId } : {}),
            };

            let localClusterId;
            let shouldResolveThumb = false;
            if (existing) {
              if (existing.syncStatus === 'PENDING') {
                await db.clusters.update(existing.localClusterId, { revision: c.revision });
              } else {
                await db.clusters.update(existing.localClusterId, {
                  ...clusterData,
                  syncStatus: 'SYNCED',
                });
                shouldResolveThumb = true;
              }
              localClusterId = existing.localClusterId;
            } else {
              localClusterId = await db.clusters.add({
                ...clusterData,
                thumbnailId: thumbPhoto ? thumbPhoto.localPhotoId : null,
                localVersion: 0,
                syncStatus: 'SYNCED',
              });
              shouldResolveThumb = true;
            }
            if (shouldResolveThumb && c.thumbnailPhotoId != null && !thumbPhoto) {
              pendingClusterThumbnails.set(localClusterId, c.thumbnailPhotoId);
            }
            anyChangesApplied = true;

            // Link any local photos that match this globalClusterId
            await db.photos
              .where('globalClusterId')
              .equals(c.clusterId)
              .modify({ clusterId: localClusterId });
          }
        }

        // 2. Process Photos
        for (const p of photos) {
          const existing = await db.photos.where('globalPhotoId').equals(p.photoId).first();

          if (p.isDeleted) {
            if (existing) {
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
          } else if (p.isEcho) {
            // ECHO: This device pushed this photo.
            // Do NOT overwrite local previewUrl or fileBlob! Only update revision:
            if (existing) {
              await db.photos.update(existing.localPhotoId, { revision: p.revision });
            }
          } else {
            // EXTERNAL CHANGE
            let clusterLocalId = null;
            if (p.clusterId) {
              const cluster = await db.clusters.where('globalClusterId').equals(p.clusterId).first();
              clusterLocalId = cluster ? cluster.localClusterId : null;
            }

            const blob = downloadedBlobs.get(p.photoId);

            if (existing) {
              const updates = {
                revision: p.revision,
              };
              if (existing.syncStatus !== 'PENDING') {
                if (p.name && existing.photoName !== p.name) updates.photoName = p.name;
                if (p.clusterId !== undefined) {
                  updates.globalClusterId = p.clusterId || null;
                  updates.clusterId = clusterLocalId;
                }
                if (p.location !== undefined) updates.location = p.location || null;
                if (p.isLocationEdited !== undefined) updates.isLocationEdited = Boolean(p.isLocationEdited);
                if (p.isDateEdited !== undefined) updates.isDateEdited = Boolean(p.isDateEdited);
                if (p.originalLatitude !== undefined) updates.originalLatitude = p.originalLatitude;
                if (p.originalLongitude !== undefined) updates.originalLongitude = p.originalLongitude;
                if (p.originalLocationName !== undefined) updates.originalLocationName = p.originalLocationName;
                if (p.originalTakenAt !== undefined) updates.originalTakenAt = p.originalTakenAt;
                if (p.takenAt) updates.takenAt = p.takenAt;
                if (p.visibility && existing.visibility !== p.visibility) updates.visibility = p.visibility;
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
                if (p.editedAt) updates.editedAt = p.editedAt;
                updates.syncStatus = 'SYNCED';
              }

              await db.photos.update(existing.localPhotoId, updates);
              anyChangesApplied = true;
            } else {
              await db.photos.add({
                globalPhotoId: p.photoId,
                clusterId: clusterLocalId,
                globalClusterId: p.clusterId || null,
                userId: effectiveUserId,
                photoName: p.name || 'Photo',
                photoUrl: p.photoUrl || null,
                previewPhotoUrl: p.previewUrl || null,
                thumbnailPhotoUrl: p.thumbnailUrl || null,
                takenAt: p.takenAt || new Date().toISOString(),
                editedAt: p.editedAt || new Date().toISOString(),
                location: p.location || null,
                isLocationEdited: Boolean(p.isLocationEdited),
                isDateEdited: Boolean(p.isDateEdited),
                originalLatitude: p.originalLatitude ?? null,
                originalLongitude: p.originalLongitude ?? null,
                originalLocationName: p.originalLocationName ?? null,
                originalTakenAt: p.originalTakenAt ?? null,
                visibility: p.visibility || 'PRIVATE',
                fileBlob: blob || null,
                revision: p.revision,
                localVersion: 0,
                syncStatus: 'SYNCED',
              });
              anyChangesApplied = true;
            }
          }
        }

        // 2b. Second pass: resolve cluster thumbnailId for photos pulled in the same batch
        for (const [localClusterId, globalThumbId] of pendingClusterThumbnails.entries()) {
          const thumbPhoto = await db.photos.where('globalPhotoId').equals(globalThumbId).first();
          if (thumbPhoto) {
            await db.clusters.update(localClusterId, { thumbnailId: thumbPhoto.localPhotoId });
          }
        }

        // 3. Atomically update revision cursor in the SAME transaction
        const nextCursor = Number(pullResponse?.nextCursor || currentCursor);
        await setSyncMetadata('sync_revision_cursor', nextCursor);
      });

      if (!pullResponse?.hasMore) {
        break;
      }
    }

    if (anyChangesApplied) {
      notifyRepositoryChanged();
    }
  },

  /**
   * Phase 4: Download and cache image binary Blobs into IndexedDB (db.photos)
   * for any photos that were synced from the cloud but don't have fileBlob stored locally yet.
   * Downloads blobs from permanent public photoUrl or in-memory URLs.
   * Ephemeral download URLs are NEVER permanently stored in IndexedDB.
   */
  cachePendingPhotosBlobs: async (inMemoryUrlMap = null, runGeneration = syncGeneration) => {
    if (isStaleRun(runGeneration)) return;
    try {
      // Find active photos missing any of their local binary blobs (Original, Preview, Thumbnail)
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

      console.log(`[SyncEngine] Caching ${unCachedPhotos.length} image blob(s) into IndexedDB...`);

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

            if (isStaleRun(runGeneration)) return;

            if (Object.keys(updates).length > 0) {
              await db.photos.update(photo.localPhotoId, updates);
              cachedCount++;
            }
          })
        );
      }

      if (cachedCount > 0 && !isStaleRun(runGeneration)) {
        console.log(`[SyncEngine] Successfully cached ${cachedCount} image blob(s) into IndexedDB.`);
        notifyRepositoryChanged();
      }
    } catch (err) {
      console.warn('[SyncEngine] Error during photo blob caching:', err);
    }
  },
};

export default syncEngine;
