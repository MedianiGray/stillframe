import { describe, expect, it } from 'vitest';
import '../extension/longshot.js';

type LongShotApi = {
  findOverlap: (
    prev: { width: number; height: number; data: Uint8ClampedArray },
    next: { width: number; height: number; data: Uint8ClampedArray },
    options?: { hint?: number; threshold?: number; radius?: number },
  ) => { overlap: number; accepted: boolean };
  planScroll: (docH: number, viewH: number, options?: { maxShots?: number }) => { positions: number[]; truncated: boolean };
  stitchPlan: (heights: number[], overlaps: number[]) => { frames: { srcY: number; srcH: number; destY: number }[]; height: number };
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
});
