import { describe, expect, it } from 'vitest';
import '../extension/longshot.js';

type LongShotApi = {
  findOverlap: (
    prev: { width: number; height: number; data: Uint8ClampedArray },
    next: { width: number; height: number; data: Uint8ClampedArray },
    options?: { hint?: number; threshold?: number; radius?: number },
  ) => { overlap: number; accepted: boolean };
  planScroll: (docH: number, viewH: number, options?: { maxShots?: number }) => { positions: number[]; truncated: boolean };
  findOverlapSignatures: (
    a: unknown,
    b: unknown,
    options?: { hint?: number; threshold?: number; radius?: number; top?: number },
  ) => { overlap: number; accepted: boolean };
  rowSignature: (image: { width: number; height: number; data: Uint8ClampedArray }) => unknown;
  detectFixedTop: (signatures: unknown[], options?: { maxRatio?: number; tolerance?: number }) => number;
  stitchPlan: (
    heights: number[],
    overlaps: number[],
    options?: { top?: number },
  ) => { frames: { srcY: number; srcH: number; destY: number }[]; height: number };
};

const api = (globalThis as unknown as { LongShot: LongShotApi }).LongShot;

/** 造一张"每行花纹不同"的假图：同 seed 的行内容一致，便于构造已知重叠。 */
function fakePage(totalRows: number, width = 120) {
  const data = new Uint8ClampedArray(totalRows * width * 4);
  for (let y = 0; y < totalRows; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const v = (y * 13 + x * 7) % 251;
      data[i] = v;
      data[i + 1] = (v * 3) % 251;
      data[i + 2] = (v * 5) % 251;
      data[i + 3] = 255;
    }
  }
  return { width, data };
}

/** 从整页里切一段当作"某一屏"。 */
function slice(page: { width: number; data: Uint8ClampedArray }, from: number, height: number) {
  const width = page.width;
  const data = new Uint8ClampedArray(height * width * 4);
  data.set(page.data.subarray(from * width * 4, (from + height) * width * 4));
  return { width, height, data };
}

/** 把一帧的顶部若干行涂成同一个固定头部（带花纹，免得被当成空白行跳过）。 */
function withHeader(frame: { width: number; height: number; data: Uint8ClampedArray }, headerHeight: number) {
  const width = frame.width;
  const data = new Uint8ClampedArray(frame.data);
  for (let y = 0; y < headerHeight; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 12;
      data[i + 1] = 34;
      data[i + 2] = 56;
      data[i + 3] = 255;
    }
  }
  return { width, height: frame.height, data };
}

describe('整页长截的拼接计算', () => {
  it('已知重叠的两屏能对上', () => {
    const page = fakePage(400);
    const prev = slice(page, 0, 300);
    const next = slice(page, 200, 300); // 重叠 100 行
    const found = api.findOverlap(prev, next, { hint: 100, radius: 40, threshold: 6 });
    expect(found.accepted).toBe(true);
    expect(Math.abs(found.overlap - 100)).toBeLessThanOrEqual(2);
  });

  it('完全不相干的两屏不硬拼', () => {
    const page = fakePage(400);
    const prev = slice(page, 0, 300);
    const other = fakePage(300, 120);
    const found = api.findOverlap(prev, other, { hint: 60, radius: 30, threshold: 3 });
    expect(found.accepted).toBe(false);
  });

  it('滚动位置按 3/4 屏步进，最后一屏贴底', () => {
    const plan = api.planScroll(2000, 600);
    expect(plan.positions[0]).toBe(0);
    expect(plan.positions[1]).toBe(450);
    expect(plan.positions.at(-1)).toBe(1400);
  });

  it('帧数超上限要截断并报出来', () => {
    const plan = api.planScroll(20000, 600, { maxShots: 6 });
    expect(plan.positions).toHaveLength(6);
    expect(plan.truncated).toBe(true);
  });

  it('拼接高度扣掉重叠，落点首尾相接', () => {
    const { frames, height } = api.stitchPlan([300, 300, 200], [100, 80]);
    expect(frames.map((f) => [f.srcY, f.srcH, f.destY])).toEqual([
      [0, 300, 0],
      [100, 200, 300],
      [80, 120, 500],
    ]);
    expect(height).toBe(620);
  });

  it('奇数像素的错位也能精修对上（粗扫不得跳过真位）', () => {
    const page = fakePage(400);
    const prev = slice(page, 0, 300);
    const next = slice(page, 200, 300);
    // hint 给偏 3px，粗扫步进会落在偶/奇数错位上，精修必须回到 100
    const found = api.findOverlap(prev, next, { hint: 103, radius: 60, threshold: 6 });
    expect(found.accepted).toBe(true);
    expect(found.overlap).toBe(100);
  });

  it('签名复用与直接吃图结果一致', () => {
    const page = fakePage(400);
    const prev = slice(page, 0, 300);
    const next = slice(page, 200, 300);
    const direct = api.findOverlap(prev, next, { hint: 100, radius: 40, threshold: 6 });
    const viaSig = api.findOverlapSignatures(api.rowSignature(prev), api.rowSignature(next), {
      hint: 100, radius: 40, threshold: 6,
    });
    expect(viaSig).toEqual(direct);
  });

  it('吸顶头部能识别出来，且只算真有内容的那一段', () => {
    const page = fakePage(600);
    const frames = [0, 225, 450].map((y) => withHeader(slice(page, y, 300), 44));
    const sigs = frames.map((frame) => api.rowSignature(frame));
    expect(api.detectFixedTop(sigs)).toBe(44);
  });

  it('没有固定头部的页面不会误判', () => {
    const page = fakePage(600);
    const sigs = [0, 225, 450].map((y) => api.rowSignature(slice(page, y, 300)));
    expect(api.detectFixedTop(sigs)).toBe(0);
  });

  it('带固定头部时，重叠要在头部下面找', () => {
    // 下一帧比上一帧往下滚了 100 行；它顶部 40 行被 header 盖住，
    // 所以两帧"肉眼可见"的公共部分只有 300-40-100=160 行
    const page = fakePage(600);
    const prev = withHeader(slice(page, 0, 300), 40);
    const next = withHeader(slice(page, 100, 300), 40);
    const found = api.findOverlapSignatures(api.rowSignature(prev), api.rowSignature(next), {
      top: 40,
      hint: 160,
      radius: 40,
      threshold: 6,
    });
    expect(found.accepted).toBe(true);
    expect(found.overlap).toBe(160);
  });

  it('拼接时首帧留一条头部，后续帧从头部之后接', () => {
    const { frames, height } = api.stitchPlan([300, 300], [100], { top: 40 });
    expect(frames.map((f) => [f.srcY, f.srcH, f.destY])).toEqual([
      [0, 300, 0],
      [140, 160, 300],
    ]);
    expect(height).toBe(460);
  });
});
