import db from '../db/appDatabase';
import syncScheduler from '../sync/syncScheduler';
import { extractPhotoMetadata } from '../utils/exifMetadata';
import { generateImageVariants } from '../utils/imageCompression';

// Custom event target for notifying UI when local data changes
const eventTarget = new EventTarget();
const REPOSITORY_CHANGE_EVENT = 'pinpic_repo_changed';

export const notifyRepositoryChanged = () => {
  eventTarget.dispatchEvent(new Event(REPOSITORY_CHANGE_EVENT));
};

const blobUrlCache = new Map();

/**
 * Revokes an existing object URL from memory and removes it from the cache
 */
export const revokeBlobUrl = (key) => {
  if (key == null || key === '') return;
  const k = String(key);
  [k, `prev:${k}`, `thumb:${k}`].forEach((cacheKey) => {
    const url = blobUrlCache.get(cacheKey);
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
      blobUrlCache.delete(cacheKey);
    }
  });
};

/**
 * Revokes all cached object URLs (e.g. on logout)
 */
export const clearBlobUrlCache = () => {
  blobUrlCache.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  });
  blobUrlCache.clear();
};

const NEW_LOCAL_SYNC_FIELDS = {
  localVersion: 1,
  syncStatus: 'PENDING',
};

const withPendingVersion = (existing, patch = {}) => ({
  ...patch,
  localVersion: (Number(existing?.localVersion) || 0) + 1,
  syncStatus: 'PENDING',
});

/**
 * Helper to resolve photo display URL:
 * Prefers local fileBlob ObjectURL (cached in IndexedDB) -> photoUrl (from cloud) -> previewUrl
 */
const blobToCachedUrl = (blob, cacheKey) => {
  if (!blob) return null;
  if (cacheKey && blobUrlCache.has(cacheKey)) {
    return blobUrlCache.get(cacheKey);
  }
  try {
    const url = URL.createObjectURL(blob);
    if (cacheKey) blobUrlCache.set(cacheKey, url);
    return url;
  } catch (err) {
    console.warn('Failed to create object URL from blob:', err);
    return null;
  }
};

export const resolvePhotoUrl = (photo) => {
  if (!photo) return null;
  // 1. Prefer local binary Blob cached/stored in IndexedDB
  if (photo.fileBlob) {
    const key = String(photo.localPhotoId || photo.globalPhotoId || '');
    const url = blobToCachedUrl(photo.fileBlob, key);
    if (url) return url;
  }
  // 2. Fall back to temporary previewUrl (e.g. freshly selected file before save)
  if (photo.previewUrl) return photo.previewUrl;
  // 3. Fall back to permanent public photoUrl from cloud if provided
  return photo.photoUrl || null;
};

/**
 * Resolves the best Preview URL (<=1080px WebP) for gallery grids / cards,
 * falling back to Original.
 */
export const resolvePreviewUrl = (photo) => {
  if (!photo) return null;
  if (photo.previewBlob) {
    const key = String(photo.localPhotoId || photo.globalPhotoId || '');
    const url = blobToCachedUrl(photo.previewBlob, key ? `prev:${key}` : '');
    if (url) return url;
  }
  if (photo.previewPhotoUrl) return photo.previewPhotoUrl;
  return resolvePhotoUrl(photo);
};

/**
 * Resolves the best Thumbnail URL (<=256px WebP) for map marker icons,
 * falling back to Preview then Original.
 */
export const resolveThumbnailUrl = (photo) => {
  if (!photo) return null;
  if (photo.thumbnailBlob) {
    const key = String(photo.localPhotoId || photo.globalPhotoId || '');
    const url = blobToCachedUrl(photo.thumbnailBlob, key ? `thumb:${key}` : '');
    if (url) return url;
  }
  if (photo.thumbnailPhotoUrl) return photo.thumbnailPhotoUrl;
  return resolvePreviewUrl(photo);
};

const LOCAL_ID_PREFIX = 'local:';
const GLOBAL_ID_PREFIX = 'global:';

export const formatCanonicalPhotoId = (p) => {
  if (!p) return null;
  if (p.globalPhotoId != null) return `${GLOBAL_ID_PREFIX}${p.globalPhotoId}`;
  if (p.localPhotoId != null) return `${LOCAL_ID_PREFIX}${p.localPhotoId}`;
  return null;
};

export const formatCanonicalClusterId = (c) => {
  if (!c) return null;
  if (c.globalClusterId != null) return `${GLOBAL_ID_PREFIX}${c.globalClusterId}`;
  if (c.localClusterId != null) return `${LOCAL_ID_PREFIX}${c.localClusterId}`;
  return null;
};

const parseNamespacedId = (id) => {
  if (id == null || id === '') return null;
  const raw = String(id).trim();
  if (!raw) return null;
  if (raw.startsWith(LOCAL_ID_PREFIX)) {
    const num = Number(raw.slice(LOCAL_ID_PREFIX.length));
    return Number.isFinite(num) ? { kind: 'local', value: num } : null;
  }
  if (raw.startsWith(GLOBAL_ID_PREFIX)) {
    const strVal = raw.slice(GLOBAL_ID_PREFIX.length);
    if (!strVal) return null;
    const isInt = /^\d+$/.test(strVal);
    return { kind: 'global', strValue: strVal, numValue: isInt ? Number(strVal) : null };
  }
  const isInt = /^\d+$/.test(raw);
  return { kind: 'legacy', strValue: raw, numValue: isInt ? Number(raw) : null };
};

/**
 * Unambiguously resolves photo records from IndexedDB for a list of IDs.
 * Supports namespaced IDs ("local:12", "global:42") and legacy unprefixed IDs.
 * For legacy unprefixed IDs, checks globalPhotoId (both number and string forms) first
 * and only falls back to localPhotoId if no globalPhotoId matched that ID.
 */
export const resolvePhotosByIds = async (photoIds = [], { includeDeleted = false } = {}) => {
  const list = Array.from(photoIds || []).filter((id) => id != null && id !== '');
  if (list.length === 0) return [];

  const parsedList = list.map(parseNamespacedId).filter(Boolean);
  if (parsedList.length === 0) return [];

  const localQueryIds = new Set();
  const globalQueryKeys = new Set();
  const legacyItems = [];

  for (const item of parsedList) {
    if (item.kind === 'local') {
      localQueryIds.add(item.value);
    } else if (item.kind === 'global') {
      globalQueryKeys.add(item.strValue);
      if (item.numValue != null) globalQueryKeys.add(item.numValue);
    } else {
      legacyItems.push(item);
      globalQueryKeys.add(item.strValue);
      if (item.numValue != null) {
        globalQueryKeys.add(item.numValue);
        localQueryIds.add(item.numValue);
      }
    }
  }

  const [byGlobal, byLocal] = await Promise.all([
    globalQueryKeys.size > 0
      ? db.photos.where('globalPhotoId').anyOf(Array.from(globalQueryKeys)).toArray()
      : [],
    localQueryIds.size > 0
      ? db.photos.where('localPhotoId').anyOf(Array.from(localQueryIds)).toArray()
      : [],
  ]);

  const byGlobalStr = new Map();
  for (const p of byGlobal) {
    if (p && p.globalPhotoId != null) {
      byGlobalStr.set(String(p.globalPhotoId), p);
    }
  }
  const byLocalNum = new Map();
  for (const p of byLocal) {
    if (p && p.localPhotoId != null) {
      byLocalNum.set(Number(p.localPhotoId), p);
    }
  }

  const matched = new Map();
  const addMatch = (photo) => {
    if (!photo) return;
    if (!includeDeleted && photo.isDeleted) return;
    if (!matched.has(photo.localPhotoId)) {
      matched.set(photo.localPhotoId, photo);
    }
  };

  for (const item of parsedList) {
    if (item.kind === 'local') {
      addMatch(byLocalNum.get(item.value));
    } else if (item.kind === 'global') {
      addMatch(byGlobalStr.get(item.strValue));
    } else {
      // Legacy unprefixed ID: match globalPhotoId first (matches formatPhotoRecord)
      const globalMatch = byGlobalStr.get(item.strValue);
      if (globalMatch) {
        addMatch(globalMatch);
      } else if (item.numValue != null) {
        addMatch(byLocalNum.get(item.numValue));
      }
    }
  }

  return Array.from(matched.values());
};

export const formatPhotoRecord = (p) => ({
  ...p,
  name: p.photoName || p.name || 'Photo',
  photoId: p.globalPhotoId != null ? p.globalPhotoId : `${LOCAL_ID_PREFIX}${p.localPhotoId}`,
  clusterId:
    p.globalClusterId != null
      ? p.globalClusterId
      : p.clusterId != null
        ? `${LOCAL_ID_PREFIX}${p.clusterId}`
        : null,
  photoUrl: resolvePhotoUrl(p),
  displayPreviewUrl: resolvePreviewUrl(p),
  displayThumbnailUrl: resolveThumbnailUrl(p),
});

export const localPhotoRepository = {
  /**
   * Subscribe to database changes (emitted after local mutations or background sync updates)
   */
  subscribe: (callback) => {
    const handler = () => callback();
    eventTarget.addEventListener(REPOSITORY_CHANGE_EVENT, handler);
    return () => eventTarget.removeEventListener(REPOSITORY_CHANGE_EVENT, handler);
  },

  /**
   * Retrieve all photos for current user, sorted newest first
   */
  getAllPhotos: async (userId = null) => {
    let photos = await db.photos.toArray();
    photos = photos.filter((p) => !p.isDeleted);
    if (userId != null && userId !== '') {
      photos = photos.filter((p) => String(p.userId) === String(userId));
    }
    photos.sort((a, b) => new Date(b.takenAt || 0) - new Date(a.takenAt || 0));
    return photos.map(formatPhotoRecord);
  },

  /**
   * Retrieve a single photo by localPhotoId
   */
  getPhotoById: async (photoId) => {
    const matches = await resolvePhotosByIds(photoId != null ? [photoId] : []);
    return matches.length > 0 ? formatPhotoRecord(matches[0]) : null;
  },

  /**
   * Retrieve all photos belonging to a specific cluster
   */
  getPhotosOfCluster: async (clusterId) => {
    const parsed = parseNamespacedId(clusterId);
    if (!parsed) return [];

    let photos = [];
    if (parsed.kind === 'local') {
      photos = await db.photos.where('clusterId').equals(parsed.value).toArray();
    } else if (parsed.kind === 'global') {
      const keys = parsed.numValue != null ? [parsed.numValue, parsed.strValue] : [parsed.strValue];
      photos = await db.photos.where('globalClusterId').anyOf(keys).toArray();
    } else {
      const keys = parsed.numValue != null ? [parsed.numValue, parsed.strValue] : [parsed.strValue];
      photos = await db.photos.where('globalClusterId').anyOf(keys).toArray();
      if (photos.length === 0 && parsed.numValue != null) {
        photos = await db.photos.where('clusterId').equals(parsed.numValue).toArray();
      }
    }
    const active = photos.filter((p) => !p.isDeleted);
    return active.map(formatPhotoRecord);
  },

  /**
   * Retrieve clusters with thumbnail photo resolved, matching Android getUnMergedCluster()
   */
  getUnMergedClusters: async () => {
    const allClusters = await db.clusters.toArray();
    const clusters = allClusters.filter((c) => !c.isDeleted);
    if (clusters.length === 0) return [];

    const activeClusters = await Promise.all(
      clusters.map(async (c) => {
        const byLocalId = new Map();
        const localRows = await db.photos.where('clusterId').equals(c.localClusterId).toArray();
        localRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
        if (c.globalClusterId != null) {
          const gStr = String(c.globalClusterId);
          const gKeys = /^\d+$/.test(gStr) ? [Number(gStr), gStr] : [gStr];
          const globalRows = await db.photos.where('globalClusterId').anyOf(gKeys).toArray();
          globalRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
        }
        const clusterPhotos = Array.from(byLocalId.values()).filter((p) => !p.isDeleted);

        // Do not render empty clusters (all photos deleted)
        if (clusterPhotos.length === 0) return null;

        let thumbPhoto = c.thumbnailId
          ? clusterPhotos.find((p) => p.localPhotoId === c.thumbnailId)
          : null;
        if (!thumbPhoto) {
          thumbPhoto = clusterPhotos[0];
        }

        const thumbUrl = resolveThumbnailUrl(thumbPhoto);
        const formattedPhotos = clusterPhotos.map(formatPhotoRecord);

        return {
          ...c,
          clusterId: c.globalClusterId != null ? c.globalClusterId : `${LOCAL_ID_PREFIX}${c.localClusterId}`,
          thumbnail: thumbPhoto
            ? {
                ...thumbPhoto,
                photoId: thumbPhoto.globalPhotoId != null ? thumbPhoto.globalPhotoId : `${LOCAL_ID_PREFIX}${thumbPhoto.localPhotoId}`,
                photoUrl: thumbUrl,
                displayThumbnailUrl: thumbUrl,
              }
            : null,
          thumbnailUrl: thumbUrl,
          photos: formattedPhotos,
          photoCount: formattedPhotos.length,
        };
      })
    );

    return activeClusters.filter(Boolean);
  },

  /**
   * Save a single photo and mark it pending for sync
   */
  savePhoto: async (photoData) => {
    const now = new Date().toISOString();
    let localId;

    await db.transaction('rw', [db.photos], async () => {
      const cleanData = photoData || {};
      localId = await db.photos.add({
        ...cleanData,
        globalPhotoId: cleanData.globalPhotoId || null,
        fileBlob: cleanData.file || cleanData.fileBlob || null,
        photoUrl: cleanData.photoUrl || null,
        visibility: cleanData.visibility || 'PRIVATE',
        takenAt: cleanData.takenAt || now,
        editedAt: cleanData.editedAt || now,
        ...NEW_LOCAL_SYNC_FIELDS,
      });
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return localId;
  },

  /**
   * Save a cluster and mark it pending for sync
   */
  saveCluster: async (clusterData) => {
    let localId;

    await db.transaction('rw', [db.clusters], async () => {
      localId = await db.clusters.add({
        globalClusterId: clusterData.globalClusterId || null,
        location: clusterData.location || null,
        thumbnailId: clusterData.thumbnailId || null,
        photoCount: clusterData.photoCount || 0,
        visibility: clusterData.visibility || 'PRIVATE',
        publicPhotoCount: clusterData.publicPhotoCount || 0,
        privatePhotoCount: clusterData.privatePhotoCount || 0,
        ...NEW_LOCAL_SYNC_FIELDS,
      });
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return localId;
  },

  /**
   * Save multiple photos into a cluster, updating cluster thumbnail and counts
   */
  savePhotosWithCluster: async ({ photos, location, dateStr, userId, visibility = 'PRIVATE' }) => {
    const now = new Date().toISOString();
    let clusterLocalId;
    const insertedPhotoIds = [];

    // Pre-generate compressed variants outside the IndexedDB transaction
    const preparedPhotos = await Promise.all(
      (photos || []).map(async (p) => {
        const blob = p.file || p.fileBlob || null;
        if (!blob) {
          return { photo: p, blob: null, previewBlob: null, thumbnailBlob: null };
        }
        try {
          const variants = await generateImageVariants(blob);
          return {
            photo: p,
            blob,
            previewBlob: variants.previewBlob || null,
            thumbnailBlob: variants.thumbnailBlob || null,
          };
        } catch (err) {
          console.warn('[localPhotoRepository] Variant generation skipped:', err);
          return { photo: p, blob, previewBlob: null, thumbnailBlob: null };
        }
      })
    );

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      // 1. Create cluster
      const isPublic = visibility === 'PUBLIC';
      const isPrivate = visibility === 'PRIVATE';
      const globalClusterId = null;

      clusterLocalId = await db.clusters.add({
        globalClusterId,
        location,
        photoCount: preparedPhotos.length,
        visibility,
        publicPhotoCount: isPublic ? preparedPhotos.length : 0,
        privatePhotoCount: isPrivate ? preparedPhotos.length : 0,
        ...NEW_LOCAL_SYNC_FIELDS,
      });

      // 2. Insert photos linked to cluster (do not persist ephemeral blob: previewUrl)
      for (let i = 0; i < preparedPhotos.length; i++) {
        const { photo: p, blob, previewBlob, thumbnailBlob } = preparedPhotos[i];
        const photoLocalId = await db.photos.add({
          globalPhotoId: p.globalPhotoId || null,
          photoName: p.name || p.file?.name || `Photo ${i + 1}`,
          clusterId: clusterLocalId,
          globalClusterId,
          userId: userId || 'unknown',
          takenAt: p.takenAt || dateStr || now,
          editedAt: now,
          location,
          visibility,
          fileBlob: blob,
          previewBlob,
          thumbnailBlob,
          photoUrl: p.photoUrl || null,
          previewPhotoUrl: null,
          thumbnailPhotoUrl: null,
          ...NEW_LOCAL_SYNC_FIELDS,
        });

        insertedPhotoIds.push(photoLocalId);
      }

      // 3. Set cluster thumbnail to first photo
      if (insertedPhotoIds.length > 0) {
        await db.clusters.update(clusterLocalId, {
          thumbnailId: insertedPhotoIds[0],
        });
      }
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return { clusterId: clusterLocalId, photoIds: insertedPhotoIds };
  },

  /**
   * Import multiple photos at once with automatic EXIF GPS location detection,
   * matching Android ImportPhotosUseCase.
   *
   * @param {File[]} files - Array of File objects selected by user
   * @param {Object} options
   * @param {Function} [options.onProgress] - Callback (current, total)
   * @param {string} [options.userId] - Current user ID
   * @param {string} [options.visibility] - Default 'PRIVATE'
   */
  importPhotos: async (files, { onProgress, onSummary, userId, visibility = 'PRIVATE' } = {}) => {
    if (!files || files.length === 0) return [];

    const insertedPhotoIds = [];
    let pinnedCount = 0;
    const total = files.length;

    for (let index = 0; index < total; index++) {
      const file = files[index];
      try {
        let latitude = null;
        let longitude = null;
        let takenAt = null;

        // 1. Try extracting EXIF/XMP GPS coordinates and taken date
        try {
          const metadata = await extractPhotoMetadata(file);
          if (metadata.latitude !== null && metadata.longitude !== null) {
            latitude = metadata.latitude;
            longitude = metadata.longitude;
          }
          if (metadata.takenAt) {
            takenAt = metadata.takenAt;
          }
        } catch (exifErr) {
          console.warn('[localPhotoRepository] EXIF parse skipped for', file.name, exifErr);
        }

        // Fallback for takenAt: file lastModified, or current time
        const now = new Date().toISOString();
        if (!takenAt) {
          takenAt = file.lastModified ? new Date(file.lastModified).toISOString() : now;
        }

        // 2. Resolve location (matching Android: if lat & lon exist, create Location; else null)
        const location =
          latitude !== null && longitude !== null
            ? {
                latitude,
                longitude,
                locationName: 'Unknown Location',
              }
            : null;

        const photoName = file.name || `Photo ${index + 1}`;
        const variants = await generateImageVariants(file);

        // 3. Database persistence marked pending for sync (do not persist ephemeral blob: previewUrl)
        if (location) {
          // Photo has location: create 1-photo cluster and link photo (matching Android ImportPhotosUseCase)
          await db.transaction('rw', [db.photos, db.clusters], async () => {
            const isPublic = visibility === 'PUBLIC';
            const isPrivate = visibility === 'PRIVATE';

            const clusterId = await db.clusters.add({
              globalClusterId: null,
              location,
              photoCount: 1,
              visibility,
              publicPhotoCount: isPublic ? 1 : 0,
              privatePhotoCount: isPrivate ? 1 : 0,
              ...NEW_LOCAL_SYNC_FIELDS,
            });

            const photoId = await db.photos.add({
              globalPhotoId: null,
              photoName,
              clusterId,
              globalClusterId: null,
              userId: userId || 'unknown',
              takenAt,
              editedAt: now,
              location,
              visibility,
              fileBlob: file,
              previewBlob: variants.previewBlob,
              thumbnailBlob: variants.thumbnailBlob,
              photoUrl: null,
              previewPhotoUrl: null,
              thumbnailPhotoUrl: null,
              ...NEW_LOCAL_SYNC_FIELDS,
            });

            await db.clusters.update(clusterId, { thumbnailId: photoId });

            insertedPhotoIds.push(photoId);
            pinnedCount += 1;
          });
        } else {
          // Photo does not have location: save directly without cluster
          await db.transaction('rw', [db.photos], async () => {
            const photoId = await db.photos.add({
              globalPhotoId: null,
              photoName,
              clusterId: null,
              globalClusterId: null,
              userId: userId || 'unknown',
              takenAt,
              editedAt: now,
              location: null,
              visibility,
              fileBlob: file,
              previewBlob: variants.previewBlob,
              thumbnailBlob: variants.thumbnailBlob,
              photoUrl: null,
              previewPhotoUrl: null,
              thumbnailPhotoUrl: null,
              ...NEW_LOCAL_SYNC_FIELDS,
            });

            insertedPhotoIds.push(photoId);
          });
        }
      } catch (err) {
        console.error('[localPhotoRepository] Error importing photo:', file.name, err);
      } finally {
        if (onProgress) {
          onProgress(index + 1, total);
        }
      }
    }

    if (onSummary) {
      onSummary({ importedCount: insertedPhotoIds.length, pinnedCount });
    }
    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return insertedPhotoIds;
  },

  /**
   * Update visibility for multiple photos and recalculate affected cluster stats
   */
  updatePhotosVisibility: async (photoIds, newVisibility) => {
    if (!photoIds || photoIds.length === 0) return true;
    const now = new Date().toISOString();

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      const allPhotos = await resolvePhotosByIds(photoIds);

      const affectedClusterIds = new Set();

      for (const photo of allPhotos) {
        await db.photos.update(
          photo.localPhotoId,
          withPendingVersion(photo, {
            visibility: newVisibility,
            editedAt: now,
          })
        );

        if (photo.clusterId) affectedClusterIds.add(photo.clusterId);
      }

      // Recalculate cluster visibility and counts for all affected clusters
      for (const clusterId of affectedClusterIds) {
        const cluster = await db.clusters.get(clusterId);
        if (!cluster || cluster.isDeleted) continue;

        const allClusterPhotos = await db.photos.where('clusterId').equals(clusterId).toArray();
        const clusterPhotos = allClusterPhotos.filter((p) => !p.isDeleted);
        const publicCount = clusterPhotos.filter((p) => p.visibility === 'PUBLIC').length;
        const privateCount = clusterPhotos.filter((p) => p.visibility === 'PRIVATE').length;

        const calculatedVisibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';

        await db.clusters.update(
          clusterId,
          withPendingVersion(cluster, {
            visibility: calculatedVisibility,
            photoCount: clusterPhotos.length,
            publicPhotoCount: publicCount,
            privatePhotoCount: privateCount,
          })
        );
      }
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return true;
  },

  /**
   * Update a single photo's details: name, location (including clearing location),
   * visibility (PRIVATE/PUBLIC), and takenAt date/time.
   * Tracks sticky safety flags (isLocationEdited, isDateEdited) and preserves the
   * original unedited values on the first edit.
   */
  updatePhotoDetails: async (photoId, { name, location, visibility, takenAt } = {}) => {
    const now = new Date().toISOString();

    const isLocDifferent = (a, b) => {
      if (!a && !b) return false;
      if (!a || !b) return true;
      const latA = a.latitude != null ? Number(a.latitude) : null;
      const latB = b.latitude != null ? Number(b.latitude) : null;
      const lngA = a.longitude != null ? Number(a.longitude) : null;
      const lngB = b.longitude != null ? Number(b.longitude) : null;
      if (latA == null || latB == null) {
        if (latA !== latB) return true;
      } else if (Math.abs(latA - latB) >= 1e-6) {
        return true;
      }
      if (lngA == null || lngB == null) {
        if (lngA !== lngB) return true;
      } else if (Math.abs(lngA - lngB) >= 1e-6) {
        return true;
      }
      const nameA = (a.locationName || '').trim();
      const nameB = (b.locationName || '').trim();
      return nameA !== nameB;
    };

    const isDateDifferent = (a, b) => {
      if (!a && !b) return false;
      if (!a || !b) return true;
      const tA = new Date(a).getTime();
      const tB = new Date(b).getTime();
      if (Number.isNaN(tA) && Number.isNaN(tB)) return false;
      if (Number.isNaN(tA) || Number.isNaN(tB)) return true;
      return Math.abs(tA - tB) >= 1000;
    };

    const recalcClusterStats = async (clusterId) => {
      const cluster = await db.clusters.get(clusterId);
      if (!cluster) return;
      const allInCluster = await db.photos.where('clusterId').equals(clusterId).toArray();
      const remaining = allInCluster.filter((p) => !p.isDeleted);
      if (remaining.length === 0) {
        if (cluster.globalClusterId) {
          await db.clusters.update(clusterId, withPendingVersion(cluster, { isDeleted: true }));
        } else {
          await db.clusters.delete(clusterId);
        }
      } else {
        const publicCount = remaining.filter((p) => p.visibility === 'PUBLIC').length;
        const privateCount = remaining.filter((p) => p.visibility === 'PRIVATE').length;
        const calculatedVisibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';
        const thumbExists = remaining.some((p) => p.localPhotoId === cluster.thumbnailId);
        await db.clusters.update(
          clusterId,
          withPendingVersion(cluster, {
            photoCount: remaining.length,
            publicPhotoCount: publicCount,
            privatePhotoCount: privateCount,
            visibility: calculatedVisibility,
            thumbnailId: thumbExists ? cluster.thumbnailId : remaining[0].localPhotoId,
          })
        );
      }
    };

    let updatedPhoto = null;

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      const matches = await resolvePhotosByIds(photoId != null ? [photoId] : [], {
        includeDeleted: true,
      });
      const existing = matches[0] || null;
      if (!existing || existing.isDeleted) {
        throw new Error('Photo not found');
      }

      const oldClusterId = existing.clusterId || null;
      const oldLocation = existing.location || null;
      const oldTakenAt = existing.takenAt || null;
      const nextVisibility = visibility || existing.visibility || 'PRIVATE';
      const nextName = name !== undefined ? name : existing.photoName;
      const nextTakenAt = takenAt !== undefined ? takenAt : oldTakenAt;
      const nextLocation = location !== undefined ? location : oldLocation;

      const locationChanged = location !== undefined && isLocDifferent(oldLocation, nextLocation);
      const dateChanged = takenAt !== undefined && isDateDifferent(oldTakenAt, nextTakenAt);

      const patch = {
        photoName: nextName,
        visibility: nextVisibility,
        takenAt: nextTakenAt,
        location: nextLocation,
        editedAt: now,
      };

      // Sticky location edit flag + preserve original location on first edit
      if (locationChanged) {
        if (!existing.isLocationEdited) {
          patch.originalLatitude = oldLocation?.latitude ?? null;
          patch.originalLongitude = oldLocation?.longitude ?? null;
          patch.originalLocationName = oldLocation?.locationName ?? null;
        }
        patch.isLocationEdited = true;
      }

      // Sticky date edit flag + preserve original takenAt on first edit
      if (dateChanged) {
        if (!existing.isDateEdited) {
          patch.originalTakenAt = oldTakenAt ?? null;
        }
        patch.isDateEdited = true;
      }

      // Cluster updates when location changed
      let nextClusterId = oldClusterId;
      let nextGlobalClusterId = existing.globalClusterId || null;

      if (locationChanged) {
        if (!nextLocation) {
          // User cleared location completely
          nextClusterId = null;
          nextGlobalClusterId = null;
          patch.clusterId = null;
          patch.globalClusterId = null;
          patch.clearLocation = true;
          patch.clearCluster = true;
        } else if (oldClusterId) {
          const oldCluster = await db.clusters.get(oldClusterId);
          const allInOld = await db.photos.where('clusterId').equals(oldClusterId).toArray();
          const activeInOld = allInOld.filter((p) => !p.isDeleted);

          if (oldCluster && activeInOld.length <= 1) {
            // Only photo in this cluster: update cluster location in place
            await db.clusters.update(
              oldClusterId,
              withPendingVersion(oldCluster, {
                location: nextLocation,
                visibility: nextVisibility,
                photoCount: 1,
                publicPhotoCount: nextVisibility === 'PUBLIC' ? 1 : 0,
                privatePhotoCount: nextVisibility === 'PRIVATE' ? 1 : 0,
              })
            );
            patch.clearLocation = false;
            patch.clearCluster = false;
          } else {
            // Shared cluster: move photo into a new 1-photo cluster
            const newClusterId = await db.clusters.add({
              globalClusterId: null,
              location: nextLocation,
              thumbnailId: existing.localPhotoId,
              photoCount: 1,
              visibility: nextVisibility,
              publicPhotoCount: nextVisibility === 'PUBLIC' ? 1 : 0,
              privatePhotoCount: nextVisibility === 'PRIVATE' ? 1 : 0,
              ...NEW_LOCAL_SYNC_FIELDS,
            });
            nextClusterId = newClusterId;
            nextGlobalClusterId = null;
            patch.clusterId = newClusterId;
            patch.globalClusterId = null;
            patch.clearLocation = false;
            patch.clearCluster = false;
          }
        } else {
          // Previously had no location/cluster -> create a new 1-photo cluster
          const newClusterId = await db.clusters.add({
            globalClusterId: null,
            location: nextLocation,
            thumbnailId: existing.localPhotoId,
            photoCount: 1,
            visibility: nextVisibility,
            publicPhotoCount: nextVisibility === 'PUBLIC' ? 1 : 0,
            privatePhotoCount: nextVisibility === 'PRIVATE' ? 1 : 0,
            ...NEW_LOCAL_SYNC_FIELDS,
          });
          nextClusterId = newClusterId;
          nextGlobalClusterId = null;
          patch.clusterId = newClusterId;
          patch.globalClusterId = null;
          patch.clearLocation = false;
          patch.clearCluster = false;
        }
      }

      await db.photos.update(existing.localPhotoId, withPendingVersion(existing, patch));

      // Recalculate old cluster if photo moved out or visibility changed in place
      if (oldClusterId && oldClusterId !== nextClusterId) {
        await recalcClusterStats(oldClusterId);
      } else if (oldClusterId && nextVisibility !== existing.visibility) {
        await recalcClusterStats(oldClusterId);
      }

      updatedPhoto = await db.photos.get(existing.localPhotoId);
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return updatedPhoto
      ? {
          ...updatedPhoto,
          name: updatedPhoto.photoName || updatedPhoto.name || 'Photo',
          photoId:
            updatedPhoto.globalPhotoId != null
              ? updatedPhoto.globalPhotoId
              : `${LOCAL_ID_PREFIX}${updatedPhoto.localPhotoId}`,
          clusterId:
            updatedPhoto.globalClusterId != null
              ? updatedPhoto.globalClusterId
              : updatedPhoto.clusterId != null
                ? `${LOCAL_ID_PREFIX}${updatedPhoto.clusterId}`
                : null,
          photoUrl: resolvePhotoUrl(updatedPhoto),
          displayPreviewUrl: resolvePreviewUrl(updatedPhoto),
          displayThumbnailUrl: resolveThumbnailUrl(updatedPhoto),
        }
      : null;
  },

  /**
   * Delete photos and clean up associated clusters
   * Uses soft-delete (isDeleted: true) locally so syncEngine can retrieve globalPhotoId
   * and push the DELETE operation to the backend before the record is permanently purged.
   */
  deletePhotos: async (photoIds) => {
    if (!photoIds || photoIds.length === 0) return true;

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      const allPhotos = await resolvePhotosByIds(photoIds);

      const affectedClusterIds = new Set();

      for (const photo of allPhotos) {
        if (photo.clusterId) affectedClusterIds.add(photo.clusterId);

        // Revoke any temporary object URL and release memory
        if (photo.localPhotoId) revokeBlobUrl(photo.localPhotoId);
        if (photo.globalPhotoId) revokeBlobUrl(photo.globalPhotoId);
        if (photo._createdBlobUrl) {
          try {
            URL.revokeObjectURL(photo._createdBlobUrl);
          } catch (_) {}
        }

        // Soft delete photo locally (preserves record until synced to backend)
        // Immediately release fileBlob from IndexedDB to free local storage
        await db.photos.update(
          photo.localPhotoId,
          withPendingVersion(photo, {
            isDeleted: true,
            fileBlob: null,
            previewBlob: null,
            thumbnailBlob: null,
          })
        );
      }

      // Cleanup affected clusters (union local + globalClusterId links)
      for (const clusterId of affectedClusterIds) {
        const cluster = await db.clusters.get(clusterId);
        if (!cluster) continue;
        const byLocalId = new Map();
        const localRows = await db.photos.where('clusterId').equals(clusterId).toArray();
        localRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
        if (cluster.globalClusterId != null) {
          const gStr = String(cluster.globalClusterId);
          const gKeys = /^\d+$/.test(gStr) ? [Number(gStr), gStr] : [gStr];
          const globalRows = await db.photos.where('globalClusterId').anyOf(gKeys).toArray();
          globalRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
        }
        const remainingPhotos = Array.from(byLocalId.values()).filter((p) => !p.isDeleted);

        if (remainingPhotos.length === 0) {
          if (cluster.globalClusterId != null) {
            await db.clusters.update(
              clusterId,
              withPendingVersion(cluster, { isDeleted: true })
            );
          } else {
            // Never synced to cloud, safe to remove immediately
            await db.clusters.delete(clusterId);
          }
        } else {
          // Recalculate cluster stats with remaining active photos and keep valid thumbnail
          const publicCount = remainingPhotos.filter((p) => p.visibility === 'PUBLIC').length;
          const privateCount = remainingPhotos.filter((p) => p.visibility === 'PRIVATE').length;
          const calculatedVisibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';
          const thumbExists = remainingPhotos.some((p) => p.localPhotoId === cluster.thumbnailId);

          await db.clusters.update(
            clusterId,
            withPendingVersion(cluster, {
              photoCount: remainingPhotos.length,
              publicPhotoCount: publicCount,
              privatePhotoCount: privateCount,
              visibility: calculatedVisibility,
              thumbnailId: thumbExists ? cluster.thumbnailId : remainingPhotos[0].localPhotoId,
            })
          );
        }
      }
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return true;
  },

  /**
   * Add new photo files directly into an existing cluster (or create a new cluster if localClusterId is null).
   */
  addNewPhotosToCluster: async ({
    localClusterId = null,
    photos = [],
    location = null,
    dateStr = null,
    userId = null,
    visibility = 'PRIVATE',
  }) => {
    if (!photos || photos.length === 0) return { clusterId: localClusterId, photoIds: [] };

    if (!localClusterId) {
      return localPhotoRepository.savePhotosWithCluster({
        photos,
        location,
        dateStr,
        userId,
        visibility,
      });
    }

    const now = new Date().toISOString();
    const insertedPhotoIds = [];

    // Pre-generate compressed variants outside the IndexedDB transaction
    const preparedPhotos = await Promise.all(
      photos.map(async (p) => {
        const blob = p.file || p.fileBlob || null;
        if (!blob) {
          return { photo: p, blob: null, previewBlob: null, thumbnailBlob: null };
        }
        try {
          const variants = await generateImageVariants(blob);
          return {
            photo: p,
            blob,
            previewBlob: variants.previewBlob || null,
            thumbnailBlob: variants.thumbnailBlob || null,
          };
        } catch (err) {
          console.warn('[localPhotoRepository] Variant generation skipped:', err);
          return { photo: p, blob, previewBlob: null, thumbnailBlob: null };
        }
      })
    );

    let resolvedClusterId = localClusterId;

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      const targetCluster = await db.clusters.get(localClusterId);
      if (!targetCluster || targetCluster.isDeleted) {
        // Fallback: create a new cluster if target was deleted concurrently
        const isPublic = visibility === 'PUBLIC';
        resolvedClusterId = await db.clusters.add({
          globalClusterId: null,
          location,
          photoCount: preparedPhotos.length,
          visibility,
          publicPhotoCount: isPublic ? preparedPhotos.length : 0,
          privatePhotoCount: isPublic ? 0 : preparedPhotos.length,
          ...NEW_LOCAL_SYNC_FIELDS,
        });
      }

      const activeCluster = await db.clusters.get(resolvedClusterId);
      const clusterLocation = activeCluster?.location || location;
      const globalClusterId = activeCluster?.globalClusterId ?? null;

      for (let i = 0; i < preparedPhotos.length; i++) {
        const { photo: p, blob, previewBlob, thumbnailBlob } = preparedPhotos[i];
        const photoLocalId = await db.photos.add({
          globalPhotoId: p.globalPhotoId || null,
          photoName: p.name || p.file?.name || `Photo ${i + 1}`,
          clusterId: resolvedClusterId,
          globalClusterId,
          userId: userId || 'unknown',
          takenAt: p.takenAt || dateStr || now,
          editedAt: now,
          location: clusterLocation,
          visibility,
          fileBlob: blob,
          previewBlob,
          thumbnailBlob,
          photoUrl: p.photoUrl || null,
          previewPhotoUrl: null,
          thumbnailPhotoUrl: null,
          ...NEW_LOCAL_SYNC_FIELDS,
        });
        insertedPhotoIds.push(photoLocalId);
      }

      // Recalculate cluster stats
      const byLocalId = new Map();
      const localRows = await db.photos.where('clusterId').equals(resolvedClusterId).toArray();
      localRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
      if (globalClusterId != null) {
        const gStr = String(globalClusterId);
        const gKeys = /^\d+$/.test(gStr) ? [Number(gStr), gStr] : [gStr];
        const globalRows = await db.photos.where('globalClusterId').anyOf(gKeys).toArray();
        globalRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
      }
      const remaining = Array.from(byLocalId.values()).filter((p) => !p.isDeleted);
      const publicCount = remaining.filter((p) => p.visibility === 'PUBLIC').length;
      const privateCount = remaining.filter((p) => p.visibility === 'PRIVATE').length;
      const calculatedVisibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';
      const thumbExists = remaining.some((p) => p.localPhotoId === activeCluster.thumbnailId);

      await db.clusters.update(
        resolvedClusterId,
        withPendingVersion(activeCluster, {
          photoCount: remaining.length,
          publicPhotoCount: publicCount,
          privatePhotoCount: privateCount,
          visibility: calculatedVisibility,
          thumbnailId: thumbExists
            ? activeCluster.thumbnailId
            : remaining[0]?.localPhotoId ?? insertedPhotoIds[0] ?? null,
        })
      );
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return { clusterId: resolvedClusterId, photoIds: insertedPhotoIds };
  },

  /**
   * Move existing gallery photos into a target cluster, updating their location to match
   * and marking location as edited when moving from a different location.
   */
  movePhotosToCluster: async (photoIds = [], targetLocalClusterId = null, fallbackLocation = null) => {
    if (!photoIds || photoIds.length === 0) return { clusterId: targetLocalClusterId, movedCount: 0 };

    const now = new Date().toISOString();
    const isLocDifferent = (a, b) => {
      if (!a && !b) return false;
      if (!a || !b) return true;
      return (
        Math.abs(Number(a.latitude) - Number(b.latitude)) >= 1e-6 ||
        Math.abs(Number(a.longitude) - Number(b.longitude)) >= 1e-6
      );
    };

    const recalcClusterStats = async (clusterId) => {
      const cluster = await db.clusters.get(clusterId);
      if (!cluster) return;
      const byLocalId = new Map();
      const localRows = await db.photos.where('clusterId').equals(clusterId).toArray();
      localRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
      if (cluster.globalClusterId != null) {
        const gStr = String(cluster.globalClusterId);
        const gKeys = /^\d+$/.test(gStr) ? [Number(gStr), gStr] : [gStr];
        const globalRows = await db.photos.where('globalClusterId').anyOf(gKeys).toArray();
        globalRows.forEach((p) => byLocalId.set(p.localPhotoId, p));
      }
      const remaining = Array.from(byLocalId.values()).filter((p) => !p.isDeleted);
      if (remaining.length === 0) {
        if (cluster.globalClusterId != null) {
          await db.clusters.update(clusterId, withPendingVersion(cluster, { isDeleted: true }));
        } else {
          await db.clusters.delete(clusterId);
        }
      } else {
        const publicCount = remaining.filter((p) => p.visibility === 'PUBLIC').length;
        const privateCount = remaining.filter((p) => p.visibility === 'PRIVATE').length;
        const calculatedVisibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';
        const thumbExists = remaining.some((p) => p.localPhotoId === cluster.thumbnailId);
        await db.clusters.update(
          clusterId,
          withPendingVersion(cluster, {
            photoCount: remaining.length,
            publicPhotoCount: publicCount,
            privatePhotoCount: privateCount,
            visibility: calculatedVisibility,
            thumbnailId: thumbExists ? cluster.thumbnailId : remaining[0].localPhotoId,
          })
        );
      }
    };

    let resolvedClusterId = targetLocalClusterId;
    let movedCount = 0;

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      const photos = await resolvePhotosByIds(photoIds);
      if (photos.length === 0) return;

      let targetCluster = resolvedClusterId ? await db.clusters.get(resolvedClusterId) : null;
      if (!targetCluster || targetCluster.isDeleted) {
        if (!fallbackLocation) {
          throw new Error('Target cluster not found');
        }
        resolvedClusterId = await db.clusters.add({
          globalClusterId: null,
          location: fallbackLocation,
          thumbnailId: photos[0].localPhotoId,
          photoCount: 0,
          visibility: 'PRIVATE',
          publicPhotoCount: 0,
          privatePhotoCount: 0,
          ...NEW_LOCAL_SYNC_FIELDS,
        });
        targetCluster = await db.clusters.get(resolvedClusterId);
      }

      const targetLocation = targetCluster.location || fallbackLocation;
      const targetGlobalClusterId = targetCluster.globalClusterId ?? null;
      const affectedClusterIds = new Set([resolvedClusterId]);

      for (const photo of photos) {
        if (photo.clusterId === resolvedClusterId) continue;
        if (photo.clusterId != null) affectedClusterIds.add(photo.clusterId);

        const oldLocation = photo.location || null;
        const locationChanged = isLocDifferent(oldLocation, targetLocation);

        const patch = {
          clusterId: resolvedClusterId,
          globalClusterId: targetGlobalClusterId,
          location: targetLocation,
          clearLocation: false,
          clearCluster: false,
          editedAt: now,
        };

        if (locationChanged) {
          if (!photo.isLocationEdited) {
            patch.originalLatitude = oldLocation?.latitude ?? null;
            patch.originalLongitude = oldLocation?.longitude ?? null;
            patch.originalLocationName = oldLocation?.locationName ?? null;
          }
          patch.isLocationEdited = true;
        }

        await db.photos.update(photo.localPhotoId, withPendingVersion(photo, patch));
        movedCount += 1;
      }

      for (const cid of affectedClusterIds) {
        await recalcClusterStats(cid);
      }
    });

    notifyRepositoryChanged();
    syncScheduler.scheduleSync();
    return { clusterId: resolvedClusterId, movedCount };
  },

  /**
   * Update the cover thumbnail of an existing leaf cluster.
   */
  updateClusterThumbnail: async (localClusterId, thumbnailPhotoId) => {
    if (!localClusterId || thumbnailPhotoId == null) return false;
    let updated = false;

    await db.transaction('rw', [db.photos, db.clusters], async () => {
      const cluster = await db.clusters.get(localClusterId);
      if (!cluster || cluster.isDeleted) return;

      const matches = await resolvePhotosByIds([thumbnailPhotoId]);
      const targetPhoto = matches[0];
      if (!targetPhoto || targetPhoto.isDeleted) return;

      await db.clusters.update(
        localClusterId,
        withPendingVersion(cluster, {
          thumbnailId: targetPhoto.localPhotoId,
        })
      );
      updated = true;
    });

    if (updated) {
      notifyRepositoryChanged();
      syncScheduler.scheduleSync();
    }
    return updated;
  },
};

export default localPhotoRepository;
