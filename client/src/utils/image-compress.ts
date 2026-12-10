export interface ImageCompressOptions {
  enabled: boolean;
  quality: number; // 0.5 ~ 0.95
  maxDimension: number; // 0 表示不限制尺寸
}

export interface ImageCompressResult {
  file: File;
  processed: boolean;
  originalBytes: number;
  finalBytes: number;
}

const COMPRESSIBLE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/bmp',
  'image/webp',
]);

function toWebpFilename(originalName: string): string {
  const clean = (originalName || 'image').trim();
  const base = clean.replace(/\.[^.]{1,8}$/, '') || 'image';
  return `${base}.webp`;
}

async function decodeImageSource(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      close: () => {
        try {
          bitmap.close();
        } catch {}
      },
    };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * 客户端原生 Canvas 压缩转 WebP 并自动剥离 EXIF/GPS 隐私元数据。
 * 自动跳过 GIF 动图、AVIF、ICO 与视频文件；若浏览器不支持 WebP 编码则安全回退原文件。
 */
export async function compressImageToWebp(
  file: File,
  options: ImageCompressOptions
): Promise<ImageCompressResult> {
  const originalBytes = file.size;
  if (!options.enabled) {
    return { file, processed: false, originalBytes, finalBytes: originalBytes };
  }

  const mime = (file.type || '').toLowerCase();
  if (!COMPRESSIBLE_MIMES.has(mime)) {
    return { file, processed: false, originalBytes, finalBytes: originalBytes };
  }

  // 极小图标（< 8KB）跳过转码避免反向膨胀
  if (originalBytes < 8 * 1024 && mime === 'image/webp') {
    return { file, processed: false, originalBytes, finalBytes: originalBytes };
  }

  let source: Awaited<ReturnType<typeof decodeImageSource>> | null = null;
  try {
    source = await decodeImageSource(file);
    let targetW = source.width;
    let targetH = source.height;
    if (targetW <= 0 || targetH <= 0) {
      return { file, processed: false, originalBytes, finalBytes: originalBytes };
    }

    const maxDim = Math.max(0, Number(options.maxDimension) || 0);
    let resized = false;
    if (maxDim > 0 && Math.max(targetW, targetH) > maxDim) {
      const ratio = maxDim / Math.max(targetW, targetH);
      targetW = Math.max(1, Math.round(targetW * ratio));
      targetH = Math.max(1, Math.round(targetH * ratio));
      resized = true;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { file, processed: false, originalBytes, finalBytes: originalBytes };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    source.draw(ctx, targetW, targetH);

    const quality = Math.min(0.95, Math.max(0.5, Number(options.quality) || 0.85));
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', quality);
    });
    // Explicitly release backing store memory immediately (important for bulk mobile uploads)
    canvas.width = 0;
    canvas.height = 0;

    if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
      return { file, processed: false, originalBytes, finalBytes: originalBytes };
    }

    // 若原图已是 WebP、未缩放且重编码反而更大，则保留原图
    if (mime === 'image/webp' && !resized && blob.size >= originalBytes) {
      return { file, processed: false, originalBytes, finalBytes: originalBytes };
    }

    // JPEG/PNG 经 Canvas 重绘可 100% 抹除 EXIF/GPS；仅当重绘后暴涨超过 20% 且非 JPEG 时回退
    if (mime !== 'image/jpeg' && mime !== 'image/jpg' && !resized && blob.size > originalBytes * 1.2) {
      return { file, processed: false, originalBytes, finalBytes: originalBytes };
    }

    const nextFile = new File([blob], toWebpFilename(file.name), {
      type: 'image/webp',
      lastModified: Date.now(),
    });
    return {
      file: nextFile,
      processed: true,
      originalBytes,
      finalBytes: nextFile.size,
    };
  } catch {
    return { file, processed: false, originalBytes, finalBytes: originalBytes };
  } finally {
    source?.close();
  }
}
