import { t } from './i18n';
import type { Rect } from './types';

export function canvasFromSource(
  source: CanvasImageSource,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('canvasFailed'));
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * 本地图片文件 → 画布。
 *
 * 为什么要这个入口：此前只能从屏幕抓帧进编辑台，手里已有的 PNG/JPEG 要么先打开
 * 再截一遍，要么去外面的工具改。QQ 截图支持直接把图片拖进来，这里补齐。
 * 用 `createImageBitmap` 而不是 `new Image()`：前者不依赖 DOM 挂载、也在 WebView2 里有，
 * 而且顺手把 EXIF 方向处理掉了。
 */
export async function canvasFromFile(file: File): Promise<HTMLCanvasElement> {
  if (!file.type.startsWith('image/')) throw new Error(t('notImage'));
  const bitmap = await createImageBitmap(file);
  try {
    return canvasFromSource(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close?.();
  }
}

export function cropCanvas(source: HTMLCanvasElement, rect: Rect): HTMLCanvasElement {
  const x = Math.max(0, Math.round(rect.x));  const y = Math.max(0, Math.round(rect.y));
  const w = Math.max(1, Math.round(Math.min(rect.w, source.width - x)));
  const h = Math.max(1, Math.round(Math.min(rect.h, source.height - y)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('canvasFailed'));
  ctx.drawImage(source, x, y, w, h, 0, 0, w, h);
  return canvas;
}

export function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  return canvasFromSource(source, source.width, source.height);
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: 'png' | 'jpeg' = 'png',
  quality = 0.92,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(t('exportImageFailed')));
      },
      format === 'jpeg' ? 'image/jpeg' : 'image/png',
      quality,
    );
  });
}

export function canvasToDataUrl(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png');
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function copyBlobToClipboard(blob: Blob): Promise<void> {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error(t('clipboardUnsupported'));
  }
  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

export function timestampName(prefix: string, ext: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${prefix}-${stamp}.${ext}`;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t('fileReadFailed')));
    reader.readAsDataURL(blob);
  });
}

export function makeThumbnail(source: HTMLCanvasElement, maxEdge = 320): string {
  const ratio = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const thumb = canvasFromSource(
    source,
    Math.max(1, Math.round(source.width * ratio)),
    Math.max(1, Math.round(source.height * ratio)),
  );
  return thumb.toDataURL('image/jpeg', 0.72);
}
