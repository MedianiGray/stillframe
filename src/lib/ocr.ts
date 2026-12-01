import { t, tp } from './i18n';
import { createWorker, PSM } from 'tesseract.js';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import { dropNoise, fallbackParagraphs, groupParagraphs, type OcrLineBox } from './paragraphs';
import { cropToBand, detectColumns, type Band } from './columns';

// 聚段规则搬到了 `paragraphs.ts`（纯函数，量化脚本要单独加载），
// 这里原名转出，调用方与测试都不用改导入路径。
export { groupParagraphs } from './paragraphs';

/**
 * 在缩略图上找栏：整图取像素太重（2000×1500 就是 12MB），先缩到 900 宽再数墨。
 * 栏的位置是按比例的，缩图上的切口能原样换算回原图坐标。
 */
function detectColumnsFromCanvas(canvas: HTMLCanvasElement): Band[] {
  const whole: Band[] = [{ x0: 0, x1: canvas.width }];
  const scale = canvas.width > 900 ? 900 / canvas.width : 1;
  const probe = document.createElement('canvas');
  probe.width = Math.max(1, Math.round(canvas.width * scale));
  probe.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return whole;
  ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
  const { data } = ctx.getImageData(0, 0, probe.width, probe.height);
  const bands = detectColumns({ width: probe.width, height: probe.height, data });
  if (bands.length <= 1) return whole;
  return bands.map((band) => ({
    x0: Math.round(band.x0 / scale),
    x1: Math.round(band.x1 / scale),
  }));
}

type OcrWorker = Awaited<ReturnType<typeof createWorker>>;

interface CacheEntry {
  lang: string;
  worker: OcrWorker;
}

let cache: CacheEntry | null = null;
let progressHandler: ((progress: number, status: string) => void) | null = null;

const FAST_CDN = 'https://tessdata.projectnaptha.com/4.0.0_fast';
const BEST_CDN = 'https://tessdata.projectnaptha.com/4.0.0';

export interface OcrOptions {
  lang: string;
  langPath: string;
  onProgress?: (progress: number, status: string) => void;
  /** 桌面壳离线取字：返回 gz 字节的 base64；拿不到再回落到网络 fetch。 */
  loadGzBase64?: (lang: string) => Promise<string | null>;
}

/** 相对路径补成绝对 URL：Worker 内按 Worker 脚本位置解析相对路径，会指错目录，这里统一在主线程算好。 */
function toAbsolute(base: string): string {
  if (/^(https?|blob|file):/i.test(base)) return base.replace(/\/+$/, '');
  return new URL(base, window.location.href).href.replace(/\/+$/, '');
}

/** 随站点分发的内置语言包目录，兼容子路径部署（GitHub Pages 的 /stillframe/）。 */
function bundledTessdata(): string {
  return new URL('tessdata', document.baseURI).href.replace(/\/+$/, '');
}

/**
 * 本地识别引擎（worker 脚本 + WASM 核心），不再从 jsdelivr 拉取，内网/离线可完整运行。
 * corePath 给目录，Worker 内按 SIMD 能力自行选 simd-lstm 或 lstm 核心。
 */
function localEngine(): { workerPath: string; corePath: string } {
  const dir = new URL('tesseract', document.baseURI).href.replace(/\/+$/, '');
  return { workerPath: `${dir}/worker.min.js`, corePath: dir };
}

/** 探测语言包目录的超时：弱网下不该为一个 HEAD 白等半分钟。 */
const PROBE_TIMEOUT_MS = 3000;

async function probe(base: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/eng.traineddata.gz`, { method: 'HEAD', signal: controller.signal });
    return response.ok;
  } catch {
    // 跨域/离线/超时都按不可用处理，继续试下一个。
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 语言包目录解析：随站点分发的 ./tessdata 排第一（同源、一定最快），
 * 其次用户配置，再走 fast CDN（体积小、加载快），最后回落到 best CDN 兜底。
 * 只发 HEAD，且每个探测都有超时，离线时不会把首帧拖成半分钟。
 */
async function resolveLangPath(preferred: string): Promise<string> {
  const candidates = [bundledTessdata(), preferred, FAST_CDN, BEST_CDN];
  const seen = new Set<string>();
  for (const base of candidates) {
    const trimmed = toAbsolute(base);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    if (await probe(trimmed)) return trimmed;
  }
  return toAbsolute(preferred);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** gzip 头两个字节是 1F 8B；服务器自动解压过就不再走 DecompressionStream。 */
function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** 流式 gunzip：主线程解压，避免把大 gz 丢进 Worker 再卡一道结构化克隆。 */
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const blob = new Blob([bytes as unknown as BlobPart]);
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

interface PreloadOptions {
  langPath: string;
  loadGzBase64?: (lang: string) => Promise<string | null>;
  onProgress?: (progress: number, label: string) => void;
}

/**
 * 预取语言包并写进 tesseract.js 的 IndexedDB 缓存（idb-keyval 默认 store，
 * 键 `./<lang>.traineddata`）。Worker 启动时先读缓存，命中就不再发网络请求，
 * 桌面壳因此能完全离线取字。已缓存的语言直接跳过，不重复下载。
 */
export async function preloadLanguages(langCodes: string[], options: PreloadOptions): Promise<void> {
  const resolvedBase = await resolveLangPath(options.langPath);
  const total = langCodes.length || 1;

  for (let index = 0; index < langCodes.length; index += 1) {
    const code = langCodes[index];
    const cacheKey = `./${code}.traineddata`;
    const cached = await idbGet(cacheKey).catch(() => undefined);
    if (cached instanceof Uint8Array && cached.length > 0) {
      options.onProgress?.((index + 1) / total, tp('ocrPackReady', { code }));
      continue;
    }

    options.onProgress?.(index / total, tp('ocrPackRead', { code }));
    let gz: Uint8Array | null = null;
    if (options.loadGzBase64) {
      const base64 = await options.loadGzBase64(code).catch(() => null);
      if (base64) gz = base64ToBytes(base64);
    }

    if (!gz) {
      options.onProgress?.(index / total, tp('ocrPackDownload', { code }));
      const response = await fetch(`${resolvedBase}/${code}.traineddata.gz`);
      if (!response.ok) throw new Error(tp('ocrPackFail', { code, status: response.status }));
      gz = new Uint8Array(await response.arrayBuffer());
    }

    options.onProgress?.(index / total, tp('ocrPackUnzip', { code }));
    // 有些静态服务器（含 vite dev/preview）会对 .gz 直接发 Content-Encoding: gzip，
    // 浏览器已替我们解压过一层，再解一次就会失败。按 gzip magic 判断要不要解。
    const bytes = isGzip(gz) ? await gunzip(gz) : gz;
    await idbSet(cacheKey, bytes);
    options.onProgress?.((index + 1) / total, tp('ocrPackReady', { code }));
  }
}

async function getWorker(options: OcrOptions): Promise<OcrWorker> {
  progressHandler = options.onProgress ?? null;
  if (cache && cache.lang === options.lang) return cache.worker;

  if (cache) {
    await cache.worker.terminate().catch(() => undefined);
    cache = null;
  }

  const langCodes = options.lang.split('+').filter(Boolean);
  await preloadLanguages(langCodes, {
    langPath: options.langPath,
    loadGzBase64: options.loadGzBase64,
    onProgress: (value, label) => options.onProgress?.(value, label),
  });

  const langPath = await resolveLangPath(options.langPath);
  const engine = localEngine();
  const worker = await createWorker(options.lang, 1, {
    workerPath: engine.workerPath,
    corePath: engine.corePath,
    langPath,
    gzip: true,
    // 默认会用 blob 包一层再 importScripts：blob worker 的来源不是本页面 origin，
    // 内网/离线部署时这一步直接被判跨域，报 "Failed to fetch"。这里直连同源脚本。
    workerBlobURL: false,
    logger: (message: { status: string; progress: number }) => {
      progressHandler?.(message.progress ?? 0, message.status ?? '');
    },
  }).catch((cause: unknown) => {
    // 引擎启动失败时把底层原因留在控制台：worker 里的报错到了主线程只剩一句话
    console.debug('[ocr] createWorker 失败', { langPath, workerPath: engine.workerPath, corePath: engine.corePath, cause });
    throw cause;
  });


  cache = { lang: options.lang, worker };
  return worker;
}

export interface OcrResult {
  text: string;
  confidence: number;
  /** 按版面间距聚出来的段落，对应升级项目书 G7。 */
  paragraphs: string[];
}

/**
 * 超大画布先缩到最长边 maxEdge 再出 PNG：既降低识别开销，也规避大画布结构化克隆在 WebView 里卡住。
 * 上限取 2400 —— 1080p/1440p 屏的整窗截图不再降采样，小字号中文不会被压糊；只有 4K 以上才缩。
 * 反向也补一刀：框选区往往只有几百像素宽，12px 左右的字直接喂给 tesseract 会漏笔画，
 * 长边不足 1200 时放大 2 倍再识别（实测同一块区域「日常」不会再读成「日党」，置信度 82 → 89）。
 */
export async function toOcrBlob(image: HTMLCanvasElement, maxEdge = 2400): Promise<Blob> {
  const longest = Math.max(image.width, image.height);
  // 屏幕截图里的字本来就小（正文常常 12–16px），tesseract 在 20–30px 的字高上
  // 才稳：把小图放大到长边 3200 再识别，"Stillframe" 不再被读成 "Shuframe"，
  // 词与词之间的空格也能切对。超过 maxEdge 的依旧缩到 2400，别把 4K 图撑爆。
  const upscaleCap = 3200;
  const scale =
    longest > maxEdge ? maxEdge / longest : Math.max(1, Math.min(2, upscaleCap / longest));

  const exportFrom = (canvas: HTMLCanvasElement) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(t('ocrExportFailed')))), 'image/png');
    });

  if (Math.abs(scale - 1) < 0.01) return exportFrom(invertIfDark(image));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('zoomCanvasFailed'));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return exportFrom(invertIfDark(canvas));
}

/**
 * 版面切分档：文档页（浅底、成片正文）用"整块文字"，UI 截图（深底、零散标签）
 * 用自动切页。实测同一张中文文档页，整块档字符错误率 1.2%，自动档 43.6%——
 * 自动档会把段落互相串行；反过来在深色 UI 截图上整块档会冒出一堆边角噪声。
 */
/** 版面预案：反色与否、整块档还是自动档。抽成纯函数，阈值单独有测试钉住。 */
export interface OcrProbe {
  /** 原图平均亮度 0–255。 */
  luma: number;
  /** 偏离底色的像素占比 0–1。 */
  inkRatio: number;
}

export function planPreprocess(probe: OcrProbe): { invert: boolean; psm: 'block' | 'auto' } {
  const invert = probe.luma < 110;
  const shownLuma = invert ? 255 - probe.luma : probe.luma;
  // 浅底 + 成片正文 → 整块；深色界面 / 极稀疏 / 极满都退回自动档
  const block = shownLuma >= 140 && probe.inkRatio >= 0.05 && probe.inkRatio <= 0.55;
  return { invert, psm: block ? 'block' : 'auto' };
}

/** 深色界面截图先反色：tesseract 对浅底深字最稳，深色主题里的灰字几乎读不出来。 */
function invertIfDark(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const probe = document.createElement('canvas');
  probe.width = Math.max(8, Math.min(96, canvas.width));
  probe.height = Math.max(8, Math.round((canvas.height / canvas.width) * probe.width));
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  pctx?.drawImage(canvas, 0, 0, probe.width, probe.height);
  if (!pctx) return canvas;
  const { data } = pctx.getImageData(0, 0, probe.width, probe.height);
  if (!data.length) return canvas;
  let luma = 0;
  for (let i = 0; i < data.length; i += 4) luma += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  luma /= data.length / 4;
  if (luma >= 110) return canvas;
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return canvas;
  ctx.filter = 'invert(1)';
  ctx.drawImage(canvas, 0, 0);
  ctx.filter = 'none';
  return out;
}

async function pickPsm(image: HTMLCanvasElement | Blob): Promise<PSM> {
  let canvas: HTMLCanvasElement;
  let revoke = false;
  if (image instanceof HTMLCanvasElement) {
    canvas = image;
  } else {
    const bmp = await createImageBitmap(image);
    canvas = document.createElement('canvas');
    const scale = Math.min(1, 96 / Math.max(1, bmp.width));
    canvas.width = Math.max(8, Math.round(bmp.width * scale));
    canvas.height = Math.max(8, Math.round(bmp.height * scale));
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    revoke = true;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return PSM.AUTO;
  const probe = document.createElement('canvas');
  probe.width = Math.max(8, Math.min(96, canvas.width));
  probe.height = Math.max(8, Math.round((canvas.height / canvas.width) * probe.width));
  probe.getContext('2d')?.drawImage(canvas, 0, 0, probe.width, probe.height);
  const { data } = probe.getContext('2d')?.getImageData(0, 0, probe.width, probe.height) ?? { data: new Uint8ClampedArray() };
  if (!data.length) return revoke ? PSM.AUTO : PSM.SINGLE_BLOCK;

  let luma = 0;
  const hist = new Uint32Array(26);
  const buckets = new Uint8Array((data.length / 4) | 0);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    luma += l;
    const b = Math.min(25, Math.floor(l / 10));
    hist[b] += 1;
    buckets[p] = b;
  }
  const pixels = buckets.length;
  luma /= pixels;
  // 出现最多的亮度档视作底色，偏离底色两档以上算"墨"
  let bg = 0;
  for (let i = 1; i < hist.length; i += 1) if (hist[i] > hist[bg]) bg = i;
  let ink = 0;
  for (let p = 0; p < pixels; p += 1) if (Math.abs(buckets[p] - bg) >= 2) ink += 1;
  const inkRatio = ink / pixels;

  // 浅底 + 成片正文 → 整块；其他（深色界面、极稀疏、极满）都退回自动档
  if (luma >= 140 && inkRatio >= 0.05 && inkRatio <= 0.55) return PSM.SINGLE_BLOCK;
  return PSM.AUTO;
}

type RawLine = {
  text?: string;
  confidence?: number;
  bbox?: { x0?: number; y0?: number; y1?: number };
};

const collectLines = (
  result: Awaited<ReturnType<OcrWorker['recognize']>>,
  offsetX = 0,
  offsetY = 0,
): OcrLineBox[] =>
  ((result.data as unknown as { lines?: RawLine[] }).lines ?? []).map((line) => ({
    text: line.text ?? '',
    confidence: line.confidence ?? 0,
    x0: (line.bbox?.x0 ?? 0) + offsetX,
    y0: (line.bbox?.y0 ?? 0) + offsetY,
    y1: (line.bbox?.y1 ?? 0) + offsetY,
  }));

/** 一块画面的行级识别：按栏切开、各栏分别识别，再把行坐标拼回去。 */
async function recognizeRegion(
  image: HTMLCanvasElement | Blob,
  options: OcrOptions,
): Promise<{ lines: OcrLineBox[]; confidence: number; text: string }> {
  const worker = await getWorker(options);
  progressHandler = options.onProgress ?? null;
  const psm = await pickPsm(image);
  await worker
    .setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' })
    .catch((error) => console.warn('[ocr] 设置版面档失败', error));

  // 多栏截图先按竖向空白切栏，各栏分别识别再把行坐标拼回去。
  // 不切的话 tesseract 会把同一水平带的左右两栏拼成一条 line，段级无从挽回（见 docs/UPGRADE-PLAN §5.4）。
  const bands = image instanceof HTMLCanvasElement ? detectColumnsFromCanvas(image) : [{ x0: 0, x1: 0 }];
  const lines: OcrLineBox[] = [];
  const confidences: number[] = [];
  let text = '';

  if (bands.length > 1) {
    for (const band of bands) {
      const crop = cropToBand(image as HTMLCanvasElement, band);
      const result = await worker.recognize(crop as Parameters<OcrWorker['recognize']>[0]);
      lines.push(...collectLines(result, band.x0));
      confidences.push(result.data.confidence ?? 0);
      text += `${(result.data.text ?? '').trim()}\n\n`;
    }
  } else {
    const result = await worker.recognize(image as Parameters<OcrWorker['recognize']>[0]);
    lines.push(...collectLines(result));
    confidences.push(result.data.confidence ?? 0);
    text = result.data.text ?? '';
  }

  return {
    lines,
    confidence: confidences.length === 0 ? 0 : Math.min(...confidences),
    text: text.replace(/\n{3,}/g, '\n\n').trim(),
  };
}

/** 行结果 → 面板要的文本 + 段落。 */
function assemble(lines: OcrLineBox[], confidence: number, text: string): OcrResult {
  const rawLines = dropNoise(
    lines.filter((line) => line.text.trim().length > 0 && line.y1 > line.y0),
  );
  const paragraphs = groupParagraphs(rawLines);
  return {
    text,
    confidence,
    paragraphs: paragraphs.length > 0 ? paragraphs : fallbackParagraphs(text),
  };
}

export async function recognize(
  image: HTMLCanvasElement | Blob,
  options: OcrOptions,
): Promise<OcrResult> {
  const region = await recognizeRegion(image, options);
  return assemble(region.lines, region.confidence, region.text);
}

/** 一条横带：从原图 srcY 起、高 srcH。 */
export interface OcrTile {
  srcY: number;
  srcH: number;
}

/**
 * 长图分块：整张图先缩到最长边 2400 再识别，900×5880 的整页长图会被压到 0.41 倍，
 * 14px 正文只剩 5.7px —— 实测识别结果为空（0 字）。分块后每块保持原始像素，
 * 块间留 8% 重叠供去重，识别完再按行拼回一张。
 *
 * 只对「又高又窄」的长图分块（高 ≥ 2 倍宽）：4K 整屏截图仍走原来的整图缩放，
 * 不拿已经验收过的 4K 取字去换不确定性。
 */
export function planTiles(
  width: number,
  height: number,
  options: { maxEdge?: number; maxAspect?: number; overlapRatio?: number } = {},
): OcrTile[] {
  const maxEdge = options.maxEdge ?? 2400;
  const maxAspect = options.maxAspect ?? 2;
  const overlapRatio = options.overlapRatio ?? 0.08;
  if (!(width > 0) || !(height > 0)) return [{ srcY: 0, srcH: Math.max(1, height) }];
  if (height <= maxEdge || height / width < maxAspect) return [{ srcY: 0, srcH: height }];

  const band = maxEdge;
  const overlap = Math.round(band * overlapRatio);
  const step = Math.max(1, band - overlap);
  const tiles: OcrTile[] = [];
  for (let y = 0; y < height; y += step) {
    tiles.push({ srcY: y, srcH: Math.min(band, height - y) });
    if (y + band >= height) break;
  }
  return tiles;
}

const lineKey = (text: string) => text.replace(/[\s|丨]/g, '');

/**
 * 分块结果拼回一张：块间重叠区里同一行会被识别两遍，按「文字相同且判定为重复」只留一次。
 * 行坐标已在调用方换成原图坐标，这里只做去重与排序。
 */
export function mergeTileLines(tiles: { tile: OcrTile; lines: OcrLineBox[] }[]): OcrLineBox[] {
  const out: OcrLineBox[] = [];
  const counts = new Map<string, number>();
  let prevEnd = 0;
  for (const { tile, lines } of tiles) {
    for (const line of lines) {
      const key = lineKey(line.text);
      const inOverlap = tile.srcY > 0 && line.y0 < prevEnd;
      const seen = counts.get(key) ?? 0;
      // 重叠区里已有同一行文字 → 这是上一块留下的尾巴，丢掉；其余照收
      if (inOverlap && key.length > 0 && seen > 0) {
        counts.set(key, seen - 1);
        continue;
      }
      out.push(line);
      if (key.length > 0) counts.set(key, seen + 1);
    }
    prevEnd = tile.srcY + tile.srcH;
  }
  return out.sort((a, b) => a.y0 - b.y0);
}

/**
 * 面板入口：长图自动分块识别，其余画面照旧整图识别。
 * `toOcrBlob` 那套缩放规则只在单块时生效，分块时每块保持原始像素。
 */
export async function recognizeImage(
  image: HTMLCanvasElement,
  options: OcrOptions,
): Promise<OcrResult> {
  const tiles = planTiles(image.width, image.height);
  if (tiles.length <= 1) {
    const blob = await toOcrBlob(image);
    return recognize(blob, options);
  }

  const onProgress = options.onProgress;
  const results: { tile: OcrTile; lines: OcrLineBox[] }[] = [];
  const confidences: number[] = [];
  for (const [index, tile] of tiles.entries()) {
    const slice = document.createElement('canvas');
    slice.width = image.width;
    slice.height = tile.srcH;
    const ctx = slice.getContext('2d');
    if (!ctx) throw new Error(t('zoomCanvasFailed'));
    ctx.drawImage(image, 0, tile.srcY, image.width, tile.srcH, 0, 0, image.width, tile.srcH);
    const region = await recognizeRegion(slice, {
      ...options,
      onProgress: onProgress
        ? (value, status) => onProgress((index + value) / tiles.length, status)
        : undefined,
    });
    results.push({
      tile,
      lines: region.lines.map((line) => ({ ...line, y0: line.y0 + tile.srcY, y1: line.y1 + tile.srcY })),
    });
    confidences.push(region.confidence);
  }

  const merged = mergeTileLines(results);
  // 行文本按纵向顺序重排，复制出去能直接对行；段落由 assemble 重新聚
  const text = merged.map((line) => line.text.trim()).filter(Boolean).join('\n');
  return assemble(merged, confidences.length ? Math.min(...confidences) : 0, text);
}

export async function disposeWorker(): Promise<void> {
  if (!cache) return;
  await cache.worker.terminate().catch(() => undefined);
  cache = null;
}
