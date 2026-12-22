import Dexie from 'dexie';
import { DEFAULT_CLUSTER_RADIUS, normalizeClusterRadius } from '../domain/map/MapClusteringSystem';

export const db = new Dexie('PinPicDatabase');

db.version(1).stores({
  photos: '++localPhotoId, globalPhotoId, clusterId, userId, visibility, takenAt',
  clusters: '++localClusterId, globalClusterId, visibility',
  syncOperations: 'operationId, entityType, entityId, operation, status, createdAt',
  syncMetadata: 'key',
});

db.version(2).stores({
  photos: '++localPhotoId, globalPhotoId, clusterId, userId, visibility, takenAt, isDeleted',
  clusters: '++localClusterId, globalClusterId, visibility, isDeleted',
});

db.version(3).stores({
  photos: '++localPhotoId, globalPhotoId, clusterId, globalClusterId, userId, visibility, takenAt, isDeleted',
  clusters: '++localClusterId, globalClusterId, visibility, isDeleted',
});

db.version(4).stores({
  settings: 'key',
});

db.version(5).stores({
  photos: '++localPhotoId, globalPhotoId, clusterId, globalClusterId, userId, visibility, takenAt, revision, isDeleted',
  clusters: '++localClusterId, globalClusterId, visibility, revision, isDeleted',
  syncOperations: 'operationId, entityType, entityId, operation, status, createdAt',
  syncMetadata: 'key',
  settings: 'key',
});

db.version(6).stores({
  photos: '++localPhotoId, globalPhotoId, clusterId, globalClusterId, userId, visibility, takenAt, revision, isDeleted',
  clusters: '++localClusterId, globalClusterId, visibility, revision, isDeleted',
  syncOperations: 'operationId, entityType, entityId, operation, status, createdAt',
  syncMetadata: 'key',
  settings: 'key',
  collections: 'id, type, title, *photoIds, createdAt, updatedAt, isDeleted',
});

db.version(7)
  .stores({
    photos:
      '++localPhotoId, globalPhotoId, clusterId, globalClusterId, userId, visibility, takenAt, revision, isDeleted, syncStatus',
    clusters:
      '++localClusterId, globalClusterId, visibility, revision, isDeleted, syncStatus',
    syncOperations: null,
    syncMetadata: 'key',
    settings: 'key',
    collections: 'id, type, title, *photoIds, createdAt, updatedAt, isDeleted',
  })
  .upgrade(async (tx) => {
    const pendingPhotoIds = new Set();
    const pendingClusterIds = new Set();

    try {
      const oldOps = await tx.table('syncOperations').toArray();
      for (const op of oldOps) {
        if (op.status === 'PENDING' || op.status === 'FAILED') {
          const id = Number(op.entityId);
          if (Number.isNaN(id)) continue;
          if (op.entityType === 'PHOTOS') pendingPhotoIds.add(id);
          if (op.entityType === 'CLUSTER') pendingClusterIds.add(id);
        }
      }
    } catch (_) {
      // syncOperations table may not exist or may already be empty
    }

    await tx
      .table('photos')
      .toCollection()
      .modify((photo) => {
        if (pendingPhotoIds.has(photo.localPhotoId)) {
          photo.localVersion = Math.max(Number(photo.localVersion) || 0, 1);
          photo.syncStatus = 'PENDING';
        } else {
          photo.localVersion = Number(photo.localVersion) || 0;
          photo.syncStatus = photo.syncStatus || 'SYNCED';
        }
      });

    await tx
      .table('clusters')
      .toCollection()
      .modify((cluster) => {
        if (pendingClusterIds.has(cluster.localClusterId)) {
          cluster.localVersion = Math.max(Number(cluster.localVersion) || 0, 1);
          cluster.syncStatus = 'PENDING';
        } else {
          cluster.localVersion = Number(cluster.localVersion) || 0;
          cluster.syncStatus = cluster.syncStatus || 'SYNCED';
        }
      });
  });

db.version(8)
  .stores({
    photos:
      '++localPhotoId, globalPhotoId, clusterId, globalClusterId, userId, visibility, takenAt, revision, isDeleted, syncStatus',
    clusters:
      '++localClusterId, globalClusterId, visibility, revision, isDeleted, syncStatus',
    syncMetadata: 'key',
    settings: 'key',
    collections: 'id, type, title, *photoIds, createdAt, updatedAt, isDeleted',
  })
  .upgrade(async (tx) => {
    await tx
      .table('photos')
      .toCollection()
      .modify((photo) => {
        if (photo.visibility === 'FRIENDS') {
          photo.visibility = 'PRIVATE';
        }
      });

    await tx
      .table('clusters')
      .toCollection()
      .modify((cluster) => {
        const publicCount = Number(cluster.publicPhotoCount) || 0;
        const privateCount = Number(cluster.privatePhotoCount) || 0;
        const legacyFriendCount = Number(cluster.friendPhotoCount) || 0;

        if (legacyFriendCount > 0 || cluster.visibility === 'FRIENDS') {
          cluster.privatePhotoCount = privateCount + legacyFriendCount;
          cluster.visibility = publicCount > 0 ? 'PUBLIC' : 'PRIVATE';
        }

        delete cluster.friendPhotoCount;
      });
  });

db.version(9)
  .stores({
    photos:
      '++localPhotoId, globalPhotoId, clusterId, globalClusterId, userId, visibility, takenAt, revision, isDeleted, syncStatus',
    clusters:
      '++localClusterId, globalClusterId, visibility, revision, isDeleted, syncStatus',
    syncMetadata: 'key',
    settings: 'key',
    collections: 'id, type, title, *photoIds, createdAt, updatedAt, isDeleted',
  })
  .upgrade(async (tx) => {
    await tx
      .table('photos')
      .toCollection()
      .modify((photo) => {
        if (photo.isLocationEdited === undefined) photo.isLocationEdited = false;
        if (photo.isDateEdited === undefined) photo.isDateEdited = false;
        if (photo.originalLatitude === undefined) photo.originalLatitude = null;
        if (photo.originalLongitude === undefined) photo.originalLongitude = null;
        if (photo.originalLocationName === undefined) photo.originalLocationName = null;
        if (photo.originalTakenAt === undefined) photo.originalTakenAt = null;
      });
  });

export const CLUSTER_RADIUS_SETTING_KEY = 'clusterRadius';

/**
 * Metadata helpers
 */
export const getSyncMetadata = async (key, defaultValue = null) => {
  try {
    const record = await db.syncMetadata.get(key);
    return record ? record.value : defaultValue;
  } catch (err) {
    console.error(`Error reading sync metadata [${key}]:`, err);
    return defaultValue;
  }
};

export const setSyncMetadata = async (key, value) => {
  try {
    await db.syncMetadata.put({ key, value });
  } catch (err) {
    console.error(`Error writing sync metadata [${key}]:`, err);
  }
};

/**
 * Local application settings helpers
 */
export const getSetting = async (key, defaultValue = null) => {
  try {
    const record = await db.settings.get(key);
    return record ? record.value : defaultValue;
  } catch (err) {
    console.error(`Error reading setting [${key}]:`, err);
    return defaultValue;
  }
};

export const setSetting = async (key, value) => {
  try {
    await db.settings.put({ key, value });
  } catch (err) {
    console.error(`Error writing setting [${key}]:`, err);
  }
};

export const getClusterRadius = async () => {
  const saved = await getSetting(CLUSTER_RADIUS_SETTING_KEY, DEFAULT_CLUSTER_RADIUS);
  return normalizeClusterRadius(saved);
};

export const setClusterRadius = async (radius) => {
  const normalized = normalizeClusterRadius(radius);
  await setSetting(CLUSTER_RADIUS_SETTING_KEY, normalized);
  return normalized;
};

/**
 * Clears all user-specific data from local database (used on logout)
 */
export const clearLocalDatabase = async () => {
  try {
    if (!db.isOpen()) {
      await db.open().catch(() => {});
    }

    const tableList =
      db.tables?.length > 0
        ? db.tables
        : [db.photos, db.clusters, db.syncMetadata, db.settings].filter(Boolean);

    await Promise.all(
      tableList.map(async (table) => {
        try {
          await table.clear();
        } catch (err) {
          console.warn(`Failed to clear table ${table?.name}:`, err);
        }
      })
    );
    console.log('Local PinPic database cleared.');
  } catch (err) {
    console.error('Failed to clear local database:', err);
  }
};

export default db;
