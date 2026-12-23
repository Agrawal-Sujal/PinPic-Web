export const PREVIEW_MAX_DIMENSION = 1080;
export const PREVIEW_QUALITY = 0.8;
export const THUMBNAIL_MAX_DIMENSION = 256;
export const THUMBNAIL_QUALITY = 0.75;

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        // Fallback to JPEG if browser lacks WebP encoding
        if (mimeType === 'image/webp') {
          canvas.toBlob((jpgBlob) => resolve(jpgBlob || null), 'image/jpeg', quality);
        } else {
          resolve(null);
        }
      },
      mimeType,
      quality
    );
  });
}

function fitWithin(width, height, maxDim) {
  const largest = Math.max(width, height);
  if (largest <= maxDim) {
    return { width, height };
  }
  const ratio = maxDim / largest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

/**
 * Generates both compressed variants in a single chained pass on the client:
 *   Original -> Preview (<=1080px WebP q0.80) -> Thumbnail (<=256px WebP q0.75)
 *
 * Returns { previewBlob, thumbnailBlob } or nulls on failure.
 */
export async function generateImageVariants(fileOrBlob) {
  if (!fileOrBlob || !(fileOrBlob instanceof Blob)) {
    return { previewBlob: null, thumbnailBlob: null };
  }

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(fileOrBlob, { imageOrientation: 'from-image' });
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (!srcW || !srcH) {
      return { previewBlob: null, thumbnailBlob: null };
    }

    // 1. Scale Original -> Preview (<= 1080px)
    const previewDims = fitWithin(srcW, srcH, PREVIEW_MAX_DIMENSION);
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = previewDims.width;
    previewCanvas.height = previewDims.height;
    const pCtx = previewCanvas.getContext('2d');
    pCtx.drawImage(bitmap, 0, 0, previewDims.width, previewDims.height);

    // Release full-size decoded bitmap immediately
    bitmap.close();
    bitmap = null;

    const previewBlob = await canvasToBlob(previewCanvas, 'image/webp', PREVIEW_QUALITY);

    // 2. Chain-scale Preview -> Thumbnail (<= 256px)
    const thumbDims = fitWithin(previewDims.width, previewDims.height, THUMBNAIL_MAX_DIMENSION);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbDims.width;
    thumbCanvas.height = thumbDims.height;
    const tCtx = thumbCanvas.getContext('2d');
    tCtx.drawImage(previewCanvas, 0, 0, thumbDims.width, thumbDims.height);

    const thumbnailBlob = await canvasToBlob(thumbCanvas, 'image/webp', THUMBNAIL_QUALITY);

    return { previewBlob, thumbnailBlob };
  } catch (err) {
    console.warn('[imageCompression] Failed to generate image variants:', err);
    return { previewBlob: null, thumbnailBlob: null };
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch (_) {}
    }
  }
}
