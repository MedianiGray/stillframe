/**
 * 图库归档：`.stillframe` 文件 = 一个 ZIP，装 `manifest.json` + `media/*`。
 *
 * 为什么自己做 ZIP 而不是引一个库：只用到「存储」与「读出」，一个 CRC32 表加上
 * 两段头解析就够，不值得为它多加 30KB 依赖，更不值得为它多一条升级维护义务。
 * 写出的条目一律不压缩——PNG 与 WebM 本身已经压过，再走 deflate 只费 CPU 不省体积；
 * 读的时候额外支持 deflate，别人用普通压缩工具重新打包过的归档也能读。
 *
 * 安全口径：ZIP 里的名字来自外部文件，一律当成不可信输入。条目只认 `media/<id>.<ext>`，
 * id 必须匹配 `[A-Za-z0-9_-]`，带 `..`、绝对路径、反斜杠的一律丢弃——不做出「导入一个
 * 归档就把文件写到任意目录」这种口子。
 */

import { t, tp } from './i18n';

export const ARCHIVE_FORMAT = 1;
const MANIFEST = 'manifest.json';
const MEDIA_PREFIX = 'media/';
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ArchiveItem {
  id: string;
  kind: 'image' | 'video';
  createdAt: number;
  width: number;
  height: number;
  bytes: number;
  text?: string;
  thumb?: string;
  mime: string;
  path: string;
}

export interface ArchiveManifest {
  app: 'stillframe';
  format: number;
  exportedAt: number;
  items: ArchiveItem[];
}

export interface ArchiveShot {
  id: string;
  kind: 'image' | 'video';
  createdAt: number;
  width: number;
  height: number;
  bytes: number;
  text?: string;
  thumb?: string;
  blob: Blob;
}

export interface ReadArchiveResult {
  manifest: ArchiveManifest;
  shots: ArchiveShot[];
  /** manifest 里列了、但归档里没有对应文件（或文件坏了）的条目数 */
  missing: number;
}

// ---------------------------------------------------------------- CRC32

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------- 写入

const encoder = new TextEncoder();

function dosStamp(date: Date): { time: number; date: number } {
  // ZIP 的 DOS 时间从 1980 年起算，年份按 7 位存；超出范围夹住而不是溢出。
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function extOf(mime: string, kind: 'image' | 'video'): string {
  if (mime.includes('jpeg')) return 'jpg';
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('mp4')) return 'mp4';
  if (mime.includes('webm')) return 'webm';
  return kind === 'video' ? 'webm' : 'png';
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
  crc: number;
  time: number;
  date: number;
}

function localHeader(entry: ZipEntry): Uint8Array {
  const name = encoder.encode(entry.name);
  const out = new Uint8Array(30 + name.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true); // 需要 2.0
  view.setUint16(6, 0x0800, true); // 文件名 UTF-8
  view.setUint16(8, 0, true); // 存储，不压缩
  view.setUint16(10, entry.time, true);
  view.setUint16(12, entry.date, true);
  view.setUint32(14, entry.crc, true);
  view.setUint32(18, entry.data.length, true);
  view.setUint32(22, entry.data.length, true);
  view.setUint16(26, name.length, true);
  view.setUint16(28, 0, true);
  out.set(name, 30);
  return out;
}

function centralHeader(entry: ZipEntry, offset: number): Uint8Array {
  const name = encoder.encode(entry.name);
  const out = new Uint8Array(46 + name.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true); // 生成方版本
  view.setUint16(6, 20, true); // 需要 2.0
  view.setUint16(8, 0x0800, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, entry.time, true);
  view.setUint16(14, entry.date, true);
  view.setUint32(16, entry.crc, true);
  view.setUint32(20, entry.data.length, true);
  view.setUint32(24, entry.data.length, true);
  view.setUint16(28, name.length, true);
  view.setUint16(30, 0, true); // extra
  view.setUint16(32, 0, true); // comment
  view.setUint16(34, 0, true); // 起始磁盘
  view.setUint16(36, 0, true); // 内部属性
  view.setUint32(38, 0, true); // 外部属性
  view.setUint32(42, offset, true);
  out.set(name, 46);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * 把若干张记录打成归档。名字用 `<id>.<ext>`，扩展名从 blob 的 MIME 推。
 * `exportedAt` 由调用方给，测试里才能钉死时间。
 *
 * 返回的 Blob 类型是 application/zip，下载时文件名写成 `*.stillframe`。
 */
export async function buildArchiveAsync(shots: ArchiveShot[], exportedAt = Date.now()): Promise<Blob> {
  const entries: ZipEntry[] = [];
  const items: ArchiveItem[] = [];

  for (const shot of shots) {
    if (!ID_RE.test(shot.id)) continue;
    const mime = shot.blob.type || (shot.kind === 'video' ? 'video/webm' : 'image/png');
    const path = `${MEDIA_PREFIX}${shot.id}.${extOf(mime, shot.kind)}`;
    const data = new Uint8Array(await shot.blob.arrayBuffer());
    const stamp = dosStamp(new Date(shot.createdAt));
    entries.push({ name: path, data, crc: crc32(data), ...stamp });
    items.push({
      id: shot.id,
      kind: shot.kind,
      createdAt: shot.createdAt,
      width: shot.width,
      height: shot.height,
      bytes: data.length,
      ...(shot.text ? { text: shot.text } : {}),
      ...(shot.thumb ? { thumb: shot.thumb } : {}),
      mime,
      path,
    });
  }

  const manifest: ArchiveManifest = { app: 'stillframe', format: ARCHIVE_FORMAT, exportedAt, items };
  const manifestBytes = encoder.encode(JSON.stringify(manifest, null, 2));
  const manifestStamp = dosStamp(new Date(exportedAt));
  const all: ZipEntry[] = [
    { name: MANIFEST, data: manifestBytes, crc: crc32(manifestBytes), ...manifestStamp },
    ...entries,
  ];

  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of all) {
    const header = localHeader(entry);
    chunks.push(header, entry.data);
    central.push(centralHeader(entry, offset));
    offset += header.length + entry.data.length;
  }
  const centralBytes = concat(central);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, all.length, true);
  view.setUint16(10, all.length, true);
  view.setUint32(12, centralBytes.length, true);
  view.setUint32(16, offset, true);
  view.setUint16(20, 0, true);

  return new Blob([...chunks, centralBytes, eocd] as BlobPart[], { type: 'application/zip' });
}

// ---------------------------------------------------------------- 读取

function findEocd(bytes: Uint8Array): number {
  // EOCD 在文件尾部，最长后缀 22 + 65535 字节注释。
  const start = Math.max(0, bytes.length - 22 - 0xffff);
  for (let at = bytes.length - 22; at >= start; at -= 1) {
    if (
      bytes[at] === 0x50 &&
      bytes[at + 1] === 0x4b &&
      bytes[at + 2] === 0x05 &&
      bytes[at + 3] === 0x06
    ) {
      return at;
    }
  }
  return -1;
}

interface CentralRecord {
  name: string;
  method: number;
  crc: number;
  compressed: number;
  uncompressed: number;
  localOffset: number;
}

function readCentral(bytes: Uint8Array, eocd: number): CentralRecord[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out: CentralRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error(t('arcBadCentral'));
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    out.push({
      name,
      method: view.getUint16(at + 10, true),
      crc: view.getUint32(at + 16, true),
      compressed: view.getUint32(at + 20, true),
      uncompressed: view.getUint32(at + 24, true),
      localOffset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function extract(bytes: Uint8Array, record: CentralRecord): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(record.localOffset, true) !== 0x04034b50) throw new Error(t('arcBadLocal'));
  const nameLen = view.getUint16(record.localOffset + 26, true);
  const extraLen = view.getUint16(record.localOffset + 28, true);
  const start = record.localOffset + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + record.compressed);
  let data: Uint8Array;
  if (record.method === 0) {
    data = raw;
  } else if (record.method === 8) {
    const stream = new Blob([raw] as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    data = new Uint8Array(await new Response(stream).arrayBuffer());
  } else {
    throw new Error(tp('arcUnsupportedMethod', { method: record.method }));
  }
  if (data.length !== record.uncompressed || crc32(data) !== record.crc) {
    throw new Error(t('arcBadCrc'));
  }
  return data;
}

function safePath(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  if (!path.startsWith(MEDIA_PREFIX)) return null;
  if (path.includes('..') || path.includes('\\') || path.startsWith('/')) return null;
  return path;
}

/**
 * 读一个归档。返回的 shots 只含合法条目；manifest 里列了但文件缺失/坏掉的，
 * 记在 `missing` 里而不是整包失败——一张坏图不该让另外九十九张一起进不来。
 */
export async function readArchive(blob: Blob): Promise<ReadArchiveResult> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 22) throw new Error(t('arcNotArchive'));
  const eocd = findEocd(bytes);
  if (eocd < 0) throw new Error(t('arcNotArchive'));
  const records = readCentral(bytes, eocd);
  const byName = new Map(records.map((record) => [record.name, record]));

  const manifestRecord = byName.get(MANIFEST);
  if (!manifestRecord) throw new Error(t('arcNoManifest'));
  const manifestBytes = await extract(bytes, manifestRecord);
  let manifest: ArchiveManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as ArchiveManifest;
  } catch {
    throw new Error(t('arcBadManifest'));
  }
  if (manifest?.app !== 'stillframe' || typeof manifest.format !== 'number') {
    throw new Error(t('arcNotStillframe'));
  }
  if (manifest.format > ARCHIVE_FORMAT) {
    throw new Error(t('arcTooNew'));
  }
  if (!Array.isArray(manifest.items)) throw new Error(t('arcNoItems'));

  const shots: ArchiveShot[] = [];
  let missing = 0;
  for (const item of manifest.items) {
    const path = safePath(item?.path);
    if (!path || !ID_RE.test(String(item?.id ?? ''))) {
      missing += 1;
      continue;
    }
    const record = byName.get(path);
    if (!record) {
      missing += 1;
      continue;
    }
    let data: Uint8Array;
    try {
      data = await extract(bytes, record);
    } catch {
      missing += 1;
      continue;
    }
    const kind: 'image' | 'video' = item.kind === 'video' ? 'video' : 'image';
    shots.push({
      id: item.id,
      kind,
      createdAt: Number(item.createdAt) || 0,
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      bytes: data.length,
      ...(typeof item.text === 'string' && item.text ? { text: item.text } : {}),
      ...(typeof item.thumb === 'string' && item.thumb ? { thumb: item.thumb } : {}),
      blob: new Blob([data] as BlobPart[], { type: item.mime || (kind === 'video' ? 'video/webm' : 'image/png') }),
    });
  }

  if (shots.length === 0 && missing > 0) throw new Error(t('arcEmpty'));
  return { manifest, shots, missing };
}

/** 归档文件名：`stillframe-20261203-1430.stillframe`，按本地时间。 */
export function archiveName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `stillframe-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.stillframe`;
}
