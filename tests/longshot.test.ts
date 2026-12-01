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
    options?: { hint?: number; threshold?: number; radius?: number; top?: number; bottom?: number },
  ) => { overlap: number; accepted: boolean };
  rowSignature: (image: { width: number; height: number; data: Uint8ClampedArray }) => unknown;
  detectFixedTop: (signatures: unknown[], options?: { maxRatio?: number; tolerance?: number }) => number;
  detectFixedBottom: (signatures: unknown[], options?: { maxRatio?: number; tolerance?: number }) => number;
  detectFixedTopPerFrame: (signatures: unknown[], options?: { maxRatio?: number; tolerance?: number }) => number[];
  stitchPlan: (
    heights: number[],
    overlaps: number[],
    options?: { top?: number | number[]; bottom?: number },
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

/** 把一帧顶部若干行换成一块固定条带（模拟"页面中途弹出的横幅"）。 */
function withBand(
  frame: { width: number; height: number; data: Uint8ClampedArray },
  from: number,
  height: number,
  color: [number, number, number],
) {
  const width = frame.width;
  const data = new Uint8ClampedArray(frame.data);
  for (let y = from; y < from + height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
    }
  }
  return { width, height: frame.height, data };
}

/** 造一张"白底 + 每 30 行一条文字带"的文档页：底色占多数，方便验证底栏不被留白混淆。 */
function docPage(totalRows: number, width = 120) {
  const data = new Uint8ClampedArray(totalRows * width * 4);
  for (let y = 0; y < totalRows; y += 1) {
    const ink = y % 30 < 12;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const v = ink ? (x % 17 < 9 ? 40 : 250) : 250;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  return { width, data };
}

/** 把一帧的底部若干行涂成同一个固定底栏（cookie 条、客服按钮那种）。 */
function withFooter(frame: { width: number; height: number; data: Uint8ClampedArray }, footerHeight: number) {
  const width = frame.width;
  const data = new Uint8ClampedArray(frame.data);
  for (let y = frame.height - footerHeight; y < frame.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 220;
      data[i + 1] = 40;
      data[i + 2] = 30;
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
  it('固定底栏能识别出来，且只算真有内容的那一段', () => {
    const page = docPage(600);
    const frames = [0, 225, 450].map((y) => withFooter(slice(page, y, 300), 40));
    const sigs = frames.map((frame) => api.rowSignature(frame));
    expect(api.detectFixedBottom(sigs)).toBe(40);
  });

  it('白底带字的底栏（跟页面同色）也认得出，不因为它和白底一样就放过', () => {
    // cookie 说明、版权条常常是白底黑字，跟页面底色同一个白。早前只比对第一行均值，
    // 那行正好是内边距的纯白，于是被判成「留白」，结果这张条每屏都留在拼接结果里。
    const page = docPage(600);
    const frames = [0, 225, 450].map((y) => {
      const frame = slice(page, y, 300);
      const width = frame.width;
      const data = new Uint8ClampedArray(frame.data);
      for (let y2 = 260; y2 < 300; y2 += 1) {
        const isText = y2 % 8 < 3; // 字行：白底上一段深色"字"
        for (let x = 0; x < width; x += 1) {
          const i = (y2 * width + x) * 4;
          const v = isText && x > 8 && x < 70 ? 20 : 250;
          data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
        }
      }
      return { width, height: frame.height, data };
    });
    expect(api.detectFixedBottom(frames.map((frame) => api.rowSignature(frame)))).toBe(40);
  });

  it('页面底部只是留白时不会把留白当成固定底栏', () => {
    // 真实情况是只有最后一屏的页尾有留白：这一带的像素与其他帧不同，
    // 帧帧相同的前提不成立，也就不该被当成固定底栏切掉。
    const page = docPage(800);
    const frames = [0, 225, 450].map((y) => {
      const frame = slice(page, y, 300);
      if (y !== 450) return frame;
      const data = new Uint8ClampedArray(frame.data);
      for (let y2 = 240; y2 < 300; y2 += 1) {
        for (let x = 0; x < frame.width; x += 1) {
          const i = (y2 * frame.width + x) * 4;
          data[i] = 250; data[i + 1] = 250; data[i + 2] = 250; data[i + 3] = 255;
        }
      }
      return { width: frame.width, height: frame.height, data };
    });
    expect(api.detectFixedBottom(frames.map((frame) => api.rowSignature(frame)))).toBe(0);
  });

  it('带固定底栏的两屏量重叠时不拿底栏比对', () => {
    const page = fakePage(500);
    // 底栏占掉每帧最后 40 行，正文其实是前 260 行：prev 正文 = 全局 0–259，
    // next 从全局 160 起，两屏正文重叠 100 行
    const prev = withFooter(slice(page, 0, 300), 40);
    const next = withFooter(slice(page, 160, 300), 40);
    const found = api.findOverlapSignatures(api.rowSignature(prev), api.rowSignature(next), {
      bottom: 40,
      hint: 100,
      radius: 60,
      threshold: 6,
    });
    expect(found.accepted).toBe(true);
    expect(Math.abs(found.overlap - 100)).toBeLessThanOrEqual(2);
  });

  it('拼接时底栏只在末帧照画，前面各帧从底部切掉', () => {
    const { frames, height } = api.stitchPlan([300, 300, 180], [100, 80], { bottom: 40 });
    expect(frames.map((f) => [f.srcY, f.srcH, f.destY])).toEqual([
      [0, 260, 0],
      [100, 160, 260],
      [80, 100, 420],
    ]);
    expect(height).toBe(520);
  });
  it('中途弹出的横幅让吸顶区逐帧变高，逐帧版能各帧认各自的', () => {
    const page = fakePage(700);
    const frames = [0, 225, 450].map((y, i) => {
      const base = withHeader(slice(page, y, 300), 44);
      // 第 2、3 帧开始多一条 40px 的横幅，压在原头部下面
      return i === 0 ? base : withBand(base, 44, 40, [250, 180, 10]);
    });
    const tops = api.detectFixedTopPerFrame(frames.map((frame) => api.rowSignature(frame)));
    expect(tops[0]).toBe(44);
    expect(tops[1]).toBe(84);
    expect(tops[2]).toBe(84);
  });

  it('吸顶高度没有变化时，逐帧版与整段版结果一致', () => {
    const page = fakePage(600);
    const frames = [0, 225, 450].map((y) => withHeader(slice(page, y, 300), 44));
    const sigs = frames.map((frame) => api.rowSignature(frame));
    expect(api.detectFixedTopPerFrame(sigs)).toEqual([44, 44, 44]);
    expect(api.detectFixedTop(sigs)).toBe(44);
  });

  it('拼接接受逐帧吸顶高度：每帧从自己的头部之后接', () => {
    const { frames, height } = api.stitchPlan([300, 300, 300], [100, 100], { top: [0, 84, 84] });
    expect(frames.map((f) => [f.srcY, f.srcH, f.destY])).toEqual([
      [0, 300, 0],
      [184, 116, 300],
      [184, 116, 416],
    ]);
    expect(height).toBe(532);
  });
});
