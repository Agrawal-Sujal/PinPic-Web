import { zip } from 'fflate';
import db from '../db/appDatabase';
import { downloadImageBlob } from '../sync/syncEngine';
import { notifyRepositoryChanged } from '../data/localPhotoRepository';

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/x-adobe-dng': 'dng',
};

const KNOWN_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'heic',
  'heif',
  'gif',
  'avif',
  'bmp',
  'tif',
  'tiff',
  'dng',
]);

const sanitizeFilenameBase = (name) => {
  const cleaned = String(name || 'photo')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'photo';
};

const getExtensionFromUrl = (url) => {
  if (!url || typeof url !== 'string' || url.startsWith('blob:') || url.startsWith('data:')) {
    return null;
  }
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([a-zA-Z0-9]+)$/);
    if (match) {
      const ext = match[1].toLowerCase();
      if (KNOWN_EXTENSIONS.has(ext)) return ext;
    }
  } catch {
    const clean = url.split('?')[0].split('#')[0];
    const match = clean.match(/\.([a-zA-Z0-9]+)$/);
    if (match) {
      const ext = match[1].toLowerCase();
      if (KNOWN_EXTENSIONS.has(ext)) return ext;
    }
  }
  return null;
};

const getExtensionFromName = (name) => {
  if (!name || typeof name !== 'string') return null;
  const match = name.trim().match(/\.([a-zA-Z0-9]+)$/);
  if (match) {
    const ext = match[1].toLowerCase();
    if (KNOWN_EXTENSIONS.has(ext)) return ext;
  }
  return null;
};

const getExtensionFromBlob = (blob) => {
  if (!blob?.type) return null;
  return MIME_TO_EXT[blob.type.toLowerCase()] || null;
};

const resolveFilename = (record, blob, usedNames) => {
  const rawName = record.photoName || record.name || `photo_${record.localPhotoId}`;
  const nameExt = getExtensionFromName(rawName);
  const baseWithoutExt = nameExt
    ? rawName.replace(new RegExp(`\\.${nameExt}$`, 'i'), '')
    : rawName;
  const safeBase = sanitizeFilenameBase(baseWithoutExt);

  const ext =
    getExtensionFromBlob(blob) ||
    getExtensionFromUrl(record.photoUrl) ||
    nameExt ||
    'jpg';

  let candidate = `${safeBase}.${ext}`;
  let counter = 1;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${safeBase} (${counter}).${ext}`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
};

const triggerBrowserDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Delay revocation slightly so browsers start reading the blob before cleanup
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }, 5000);
};

const createZipBlob = (entries) =>
  new Promise((resolve, reject) => {
    // Store-only (level: 0) preserves exact original bytes without re-compressing images
    zip(entries, { level: 0 }, (err, data) => {
      if (err) reject(err);
      else resolve(new Blob([data], { type: 'application/zip' }));
    });
  });

const formatZipFilename = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `pinpic-photos-${y}-${m}-${d}.zip`;
};

const resolveSelectedRecords = async (selectedIds) => {
  const idSet = new Set(Array.from(selectedIds || []).map((id) => String(id)));
  if (idSet.size === 0) return [];

  const allPhotos = await db.photos.toArray();
  return allPhotos.filter((p) => {
    if (p.isDeleted) return false;
    const matchesGlobal = p.globalPhotoId != null && idSet.has(String(p.globalPhotoId));
    const matchesLocal = p.localPhotoId != null && idSet.has(String(p.localPhotoId));
    return matchesGlobal || matchesLocal;
  });
};

/**
 * Download selected photos locally with original quality and full embedded metadata.
 * 1. Checks IndexedDB for each photo's raw fileBlob.
 * 2. Downloads & caches any missing originals from their cloud photoUrl first.
 * 3. Triggers a direct file download (1 photo) or creates a store-only local ZIP (2+ photos).
 *
 * @param {Iterable<string|number>} selectedIds
 * @param {Object} [options]
 * @param {Function} [options.onProgress] - ({ phase: 'fetching' | 'zipping', current, total })
 * @returns {Promise<{ downloadedCount: number, failedCount: number, newlyCachedCount: number, isZip: boolean }>}
 */
export const downloadSelectedPhotos = async (selectedIds, { onProgress } = {}) => {
  const records = await resolveSelectedRecords(selectedIds);
  if (records.length === 0) {
    return { downloadedCount: 0, failedCount: 0, newlyCachedCount: 0, isZip: false };
  }

  const readyItems = [];
  const missingRecords = [];

  for (const record of records) {
    if (record.fileBlob && record.fileBlob.size > 0) {
      readyItems.push({ record, blob: record.fileBlob });
    } else {
      missingRecords.push(record);
    }
  }

  let newlyCachedCount = 0;
  let failedCount = 0;

  if (missingRecords.length > 0) {
    const CONCURRENCY_LIMIT = 4;
    let completed = 0;
    const total = missingRecords.length;

    if (onProgress) {
      onProgress({ phase: 'fetching', current: 0, total });
    }

    for (let i = 0; i < total; i += CONCURRENCY_LIMIT) {
      const chunk = missingRecords.slice(i, i + CONCURRENCY_LIMIT);
      await Promise.all(
        chunk.map(async (record) => {
          const sourceUrl = record.photoUrl || record.previewUrl || null;
          let blob = null;
          if (sourceUrl) {
            blob = await downloadImageBlob(sourceUrl);
          }

          if (blob && blob.size > 0) {
            if (record.photoUrl && record.localPhotoId != null) {
              try {
                await db.photos.update(record.localPhotoId, { fileBlob: blob });
                newlyCachedCount += 1;
              } catch (err) {
                console.warn('[downloadPhotos] Failed to cache downloaded blob:', err);
              }
            }
            readyItems.push({ record, blob });
          } else {
            failedCount += 1;
          }

          completed += 1;
          if (onProgress) {
            onProgress({ phase: 'fetching', current: completed, total });
          }
        })
      );
    }

    if (newlyCachedCount > 0) {
      notifyRepositoryChanged();
    }
  }

  if (readyItems.length === 0) {
    return { downloadedCount: 0, failedCount, newlyCachedCount, isZip: false };
  }

  const usedNames = new Set();

  if (readyItems.length === 1) {
    const { record, blob } = readyItems[0];
    const filename = resolveFilename(record, blob, usedNames);
    triggerBrowserDownload(blob, filename);
    return { downloadedCount: 1, failedCount, newlyCachedCount, isZip: false };
  }

  if (onProgress) {
    onProgress({ phase: 'zipping', current: 0, total: readyItems.length });
  }

  const zipEntries = {};
  for (let i = 0; i < readyItems.length; i += 1) {
    const { record, blob } = readyItems[i];
    const filename = resolveFilename(record, blob, usedNames);
    const buffer = await blob.arrayBuffer();
    zipEntries[filename] = new Uint8Array(buffer);
    if (onProgress) {
      onProgress({ phase: 'zipping', current: i + 1, total: readyItems.length });
    }
  }

  const zipBlob = await createZipBlob(zipEntries);
  triggerBrowserDownload(zipBlob, formatZipFilename());

  return {
    downloadedCount: readyItems.length,
    failedCount,
    newlyCachedCount,
    isZip: true,
  };
};

export default downloadSelectedPhotos;
