import { t } from './i18n';
export interface StitchResult {
  canvas: HTMLCanvasElement;
  overlap: number;
  confidence: number;
}

interface RowSignatures {
  data: Float32Array;
  rows: number;
  /** 每一行的列向标准差：用来判断这行到底是「有字的行」还是「纯色空白行」。 */
  spread: Float32Array;
  /** 每一行的均值：认「固定 chrome」时要拿它跟页面底色比，退掉贴底色的空白。 */
  mean: Float32Array;
}

function rowSignatures(canvas: HTMLCanvasElement, cols = 96): RowSignatures {
  const rows = canvas.height;
  const tmp = document.createElement('canvas');
  tmp.width = cols;
  tmp.height = rows;
  const ctx = tmp.getContext('2d');
  if (!ctx) throw new Error(t('canvasFailed'));
  ctx.drawImage(canvas, 0, 0, cols, rows);
  const pixels = ctx.getImageData(0, 0, cols, rows).data;
  const data = new Float32Array(rows * cols);
  const spread = new Float32Array(rows);
  const rowMean = new Float32Array(rows);
  for (let y = 0; y < rows; y += 1) {
    let sum = 0;
    for (let x = 0; x < cols; x += 1) {
      const i = (y * cols + x) * 4;
      const lum = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
      data[y * cols + x] = lum;
      sum += lum;
    }
    const mean = sum / cols;
    let variance = 0;
    for (let x = 0; x < cols; x += 1) {
      const d = data[y * cols + x] - mean;
      variance += d * d;
    }
    spread[y] = Math.sqrt(variance / cols);
    rowMean[y] = mean;
  }
  return { data, rows, spread, mean: rowMean };
}

/**
 * 两屏顶部「逐行一模一样」的前缀有多长：吸顶导航、粘住的工具栏都落在这段里。
 * 与扩展那边的 `prefixMatch` 同一套判据（网页端自己拼时也得跳过它，
 * 否则每屏顶上的导航会被当成正文，重叠直接对不上——实测就报「拼不起来」）。
 */
function prefixBand(a: RowSignatures, b: RowSignatures, cols: number, maxRatio = 0.35, tolerance = 8): number {
  const rows = Math.min(a.rows, b.rows);
  const cap = Math.max(0, Math.min(rows - 1, Math.round(maxRatio * rows)));
  let band = 0;
  for (let r = 0; r < cap; r += 1) {
    let differs = false;
    for (let c = 0; c < cols; c += 1) {
      if (Math.abs(a.data[r * cols + c] - b.data[r * cols + c]) > tolerance) { differs = true; break; }
    }
    if (differs) break;
    band = r + 1;
  }
  if (!band) return 0;
  // 顶部空白每屏都一样，会被算进固定区：把尾部贴页面底色的平坦行退掉
  const hist = new Map<number, number>();
  for (let r = band; r < rows; r += 1) {
    if (a.spread[r] >= 1.5) continue;
    const bucket = Math.round(a.mean[r] / 10);
    hist.set(bucket, (hist.get(bucket) ?? 0) + 1);
  }
  let bestBucket: number | null = null;
  let bestCount = 0;
  for (const [bucket, count] of hist) {
    if (count > bestCount) { bestBucket = bucket; bestCount = count; }
  }
  const bg = bestBucket === null ? -1 : bestBucket * 10;
  while (band > 0 && bg >= 0) {
    const r = band - 1;
    if (a.spread[r] < 1.5 && Math.abs(a.mean[r] - bg) < 14) band -= 1;
    else break;
  }
  return band;
}

/**
 * 逐屏认吸顶高度：取「与前一屏、与后一屏前缀的较大者」，
 * 这样页面中途弹出常驻横幅、固定区变高时，变化前后各屏都拿到自己的值。
 */
export function detectFixedTops(canvases: HTMLCanvasElement[], options: { maxRatio?: number } = {}): number[] {
  const cols = 96;
  const sigs = canvases.map((canvas) => rowSignatures(canvas, cols));
  if (sigs.length < 2) return canvases.map(() => 0);
  return sigs.map((sig, i) => {
    let band = 0;
    if (i > 0) band = Math.max(band, prefixBand(sigs[i - 1], sig, cols, options.maxRatio));
    if (i < sigs.length - 1) band = Math.max(band, prefixBand(sig, sigs[i + 1], cols, options.maxRatio));
    return band;
  });
}

/** 裁掉顶部若干行：固定 chrome 不该跟着每屏复制一遍。 */
function cropTop(source: HTMLCanvasElement, rows: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = Math.max(1, source.height - rows);
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error(t('canvasFailed'));
  ctx.drawImage(source, 0, rows, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/**
 * Find how many trailing rows of `top` repeat at the head of `bottom`.
 *
 * 两个坑决定了这里必须「跳过空白行」：
 * 1. 深色界面上大片纯色，空白行两侧差恒为 0，会把任何一个 overlap 的均分稀释到 0，
 *    于是算法系统性偏向最小 overlap（实测在 540 高的视口里会判成 26px）。
 * 2. 只有真带内容的行才有区分度，只看这些行才不会让「凑巧对上几行空白」胜出。
 * 同时要求有效行数达到下限，避免只拿两三行就下结论。
 */
export function findOverlap(
  top: HTMLCanvasElement,
  bottom: HTMLCanvasElement,
  options: { min?: number; max?: number; tolerance?: number } = {},
): { overlap: number; confidence: number } {
  const cols = 96;
  const a = rowSignatures(top, cols);
  const b = rowSignatures(bottom, cols);
  const limit = Math.min(a.rows, b.rows);
  const minOverlap = options.min ?? 24;
  const maxOverlap = options.max ?? Math.min(limit, 2400);
  const tolerance = options.tolerance ?? 12;
  // 行内标准差低于这个值就当作空白行：纯色背景、留白段落都落在这一档。
  const blank = 6;

  let best: { overlap: number; score: number } = { overlap: 0, score: Number.POSITIVE_INFINITY };

  for (let overlap = minOverlap; overlap <= maxOverlap; overlap += 1) {
    const step = overlap > 600 ? 3 : 1;
    let sum = 0;
    let counted = 0;
    for (let row = 0; row < overlap; row += step) {
      const topIndex = a.rows - overlap + row;
      const bottomIndex = row;
      if (Math.max(a.spread[topIndex], b.spread[bottomIndex]) < blank) continue;
      const topRow = topIndex * cols;
      const bottomRow = bottomIndex * cols;
      let lineSum = 0;
      for (let x = 0; x < cols; x += 1) {
        lineSum += Math.abs(a.data[topRow + x] - b.data[bottomRow + x]);
      }
      sum += lineSum / cols;
      counted += 1;
    }
    // 有效行太少就是不可信：1/8 的 overlap 至少得有一行带内容。
    if (counted < Math.max(8, Math.floor(overlap / 8))) continue;
    const score = sum / counted;
    if (score < best.score) best = { overlap, score };
  }

  if (best.overlap === 0 || best.score > tolerance) {
    return { overlap: 0, confidence: 0 };
  }
  return { overlap: best.overlap, confidence: Math.max(0, 1 - best.score / tolerance) };
}

export function stitchVertical(
  top: HTMLCanvasElement,
  bottom: HTMLCanvasElement,
  options: { overlap?: number; autoDetect?: boolean } = {},
): StitchResult {
  let overlap = options.overlap ?? 0;
  let confidence = 0;

  if (options.autoDetect !== false) {
    const detected = findOverlap(top, bottom);
    overlap = detected.overlap;
    confidence = detected.confidence;
  }

  const height = top.height + bottom.height - overlap;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(top.width, bottom.width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('canvasFailed'));
  ctx.drawImage(top, 0, 0);
  ctx.drawImage(bottom, 0, top.height - overlap);
  return { canvas, overlap, confidence };
}

/** 顺时针 / 逆时针 90°，用于把横向拼接转成纵向算法复用。 */
function rotate90(source: HTMLCanvasElement, clockwise: boolean): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.height;
  out.height = source.width;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error(t('canvasFailed'));
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((clockwise ? Math.PI : -Math.PI) / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

/**
 * 长截图工具的方向开关里「水平」那一档：把两张图转成竖向求重叠，
 * 拼完再转回来，重叠量即列重叠像素数。
 */
export function stitchHorizontal(
  left: HTMLCanvasElement,
  right: HTMLCanvasElement,
  options: { overlap?: number; autoDetect?: boolean } = {},
): StitchResult {
  const a = rotate90(left, false);
  const b = rotate90(right, false);
  const result = stitchVertical(a, b, options);
  return { canvas: rotate90(result.canvas, true), overlap: result.overlap, confidence: result.confidence };
}

/**
 * 一串帧按顺序接成一张：每接一次都自动量重叠，任何一对判不出重叠就停在那一对。
 * 网页里没法替别人的页面滚屏，用户自己截的几屏只能这样合——所以这条要和扩展的
 * 逐屏抓帧共用同一套算法，别再各写一份。
 */
export function stitchSequence(
  canvases: HTMLCanvasElement[],
  options: { autoDetect?: boolean; fixedTops?: number[] } = {},
): { canvas: HTMLCanvasElement | null; overlaps: number[]; failedAt: number; tops: number[] } {
  if (canvases.length === 0) return { canvas: null, overlaps: [], failedAt: 0, tops: [] };
  const auto = options.autoDetect !== false;
  // 吸顶导航每屏都在：先逐屏认出它有多高，从第二屏起把顶部这段切掉再量重叠。
  // 第一屏保留导航，结果里只出现一条。
  const tops = options.fixedTops ?? detectFixedTops(canvases);
  let merged = canvases[0];
  const overlaps: number[] = [];
  for (let i = 1; i < canvases.length; i += 1) {
    const bottom = tops[i] > 0 ? cropTop(canvases[i], tops[i]) : canvases[i];
    const stitched = stitchVertical(merged, bottom, { autoDetect: auto });
    if (auto && stitched.overlap === 0) {
      return { canvas: null, overlaps, failedAt: i + 1, tops };
    }
    overlaps.push(stitched.overlap);
    merged = stitched.canvas;
  }
  return { canvas: merged, overlaps, failedAt: 0, tops };
}
