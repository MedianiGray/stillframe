import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { archiveName, buildArchiveAsync, readArchive, type ArchiveShot } from '../src/lib/archive';

function shot(id: string, kind: 'image' | 'video', bytes: number[], type: string): ArchiveShot {
  return {
    id,
    kind,
    createdAt: Date.UTC(2026, 11, 3, 6, 30) / 1,
    width: 800,
    height: 600,
    bytes: bytes.length,
    text: kind === 'image' ? '第 140 行' : undefined,
    blob: new Blob([new Uint8Array(bytes)], { type }),
  };
}

/** 手搓一个 method=8（deflate-raw）的 ZIP，验证读取端不只认「不压缩」。 */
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

function zipDeflated(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const deflated = new Uint8Array(deflateRawSync(Buffer.from(entry.data)));
    const crc = crc32(entry.data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, deflated.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, deflated.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    locals.push(local, deflated);
    centrals.push(central);
    offset += local.length + deflated.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  return new Uint8Array(Buffer.concat([...locals, ...centrals, eocd].map((part) => Buffer.from(part))));
}

describe('图库归档', () => {
  it('导出再导入，字节、类型、取字文本与时间都原样回来', async () => {
    const shots = [
      shot('abc123', 'image', [137, 80, 78, 71, 1, 2, 3, 4], 'image/png'),
      shot('clip-9', 'video', [26, 69, 223, 163, 9, 9], 'video/webm'),
    ];
    const blob = await buildArchiveAsync(shots, Date.UTC(2026, 11, 3, 7, 0));
    expect(blob.type).toBe('application/zip');

    const read = await readArchive(blob);
    expect(read.manifest.app).toBe('stillframe');
    expect(read.manifest.format).toBe(1);
    expect(read.manifest.exportedAt).toBe(Date.UTC(2026, 11, 3, 7, 0));
    expect(read.missing).toBe(0);
    expect(read.shots).toHaveLength(2);

    const image = read.shots.find((item) => item.id === 'abc123')!;
    const original = shots[0];
    expect(image.kind).toBe('image');
    expect(image.text).toBe('第 140 行');
    expect(image.blob.type).toBe('image/png');
    expect(new Uint8Array(await image.blob.arrayBuffer())).toEqual(
      new Uint8Array(await original.blob.arrayBuffer()),
    );

    const clip = read.shots.find((item) => item.id === 'clip-9')!;
    expect(clip.kind).toBe('video');
    expect(clip.blob.size).toBe(6);
    expect(clip.width).toBe(800);
  });

  it('导入前会丢掉文件名不安全的条目（路径穿越 / 非法 id）', async () => {
    const manifest = {
      app: 'stillframe',
      format: 1,
      exportedAt: 1,
      items: [
        {
          id: 'ok-1',
          kind: 'image',
          createdAt: 5,
          width: 1,
          height: 1,
          bytes: 3,
          mime: 'image/png',
          path: 'media/../../ok-1.png',
        },
      ],
    };
    const zip = zipDeflated([
      { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest)) },
      { name: 'media/../../ok-1.png', data: new Uint8Array([1, 2, 3]) },
    ]);
    await expect(readArchive(new Blob([zip] as BlobPart[]))).rejects.toThrow(/没有可导入的条目/);
  });

  it('读得动别人用 deflate 重新打包过的归档', async () => {
    const manifest = {
      app: 'stillframe',
      format: 1,
      exportedAt: 1,
      items: [
        {
          id: 'zz9',
          kind: 'image',
          createdAt: 5,
          width: 10,
          height: 20,
          bytes: 4,
          mime: 'image/png',
          path: 'media/zz9.png',
        },
      ],
    };
    const zip = zipDeflated([
      { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest)) },
      { name: 'media/zz9.png', data: new Uint8Array([7, 7, 7, 7]) },
    ]);
    const read = await readArchive(new Blob([zip] as BlobPart[], { type: 'application/zip' }));
    expect(read.shots).toHaveLength(1);
    expect(read.shots[0].id).toBe('zz9');
    expect(read.shots[0].blob.size).toBe(4);
    expect(read.missing).toBe(0);
  });

  it('不是 ZIP、不是本应用、版本过新，三种情况都要明确拒绝', async () => {
    await expect(readArchive(new Blob(['not a zip at all'] as BlobPart[]))).rejects.toThrow(/不是有效的归档/);

    const mk = (manifest: unknown) =>
      new Blob(
        [
          zipDeflated([
            { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest)) },
          ]),
        ] as BlobPart[],
      );

    await expect(
      readArchive(mk({ app: 'other', format: 1, exportedAt: 1, items: [] })),
    ).rejects.toThrow(/不是 Stillframe 的归档/);
    await expect(
      readArchive(mk({ app: 'stillframe', format: 9, exportedAt: 1, items: [] })),
    ).rejects.toThrow(/比当前应用新/);
    await expect(
      readArchive(mk({ app: 'stillframe', format: 1, exportedAt: 1 })),
    ).rejects.toThrow(/缺少 items/);

    // 归档里没有 manifest.json：不能当空包糊过去
    const noManifest = zipDeflated([{ name: 'media/a.png', data: new Uint8Array([1]) }]);
    await expect(readArchive(new Blob([noManifest] as BlobPart[]))).rejects.toThrow(/没有 manifest/);
  });

  it('空归档可读，且不会炸', async () => {
    const blob = await buildArchiveAsync([], 1700000000000);
    const read = await readArchive(blob);
    expect(read.shots).toHaveLength(0);
    expect(read.missing).toBe(0);
  });

  it('归档名按本地时间拼，能直接当下载文件名', () => {
    expect(archiveName(new Date(2026, 11, 3, 14, 30))).toBe('stillframe-20261203-1430.stillframe');
    expect(archiveName(new Date(2026, 0, 9, 8, 5))).toBe('stillframe-20260109-0805.stillframe');
  });
});
