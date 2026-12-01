import { describe, expect, it } from 'vitest';
import { mergeTileLines, planPreprocess, planTiles } from '../src/lib/ocr';

describe('取字的版面预案', () => {
  it('浅底成片正文走整块档，不反色', () => {
    expect(planPreprocess({ luma: 245, inkRatio: 0.12 })).toEqual({ invert: false, psm: 'block' });
  });

  it('深色界面先反色，再按反色后的亮度判档', () => {
    expect(planPreprocess({ luma: 28, inkRatio: 0.06 })).toEqual({ invert: true, psm: 'block' });
  });

  it('灰底看不清底色是谁，退回自动档', () => {
    expect(planPreprocess({ luma: 128, inkRatio: 0.3 })).toEqual({ invert: false, psm: 'auto' });
  });

  it('太空或太满都不当正文页，退回自动档', () => {
    expect(planPreprocess({ luma: 250, inkRatio: 0.02 })).toEqual({ invert: false, psm: 'auto' });
    expect(planPreprocess({ luma: 250, inkRatio: 0.7 })).toEqual({ invert: false, psm: 'auto' });
  });
});

describe('长图分块（整页长截后取字）', () => {
  it('矮图不分块，整图照旧', () => {
    expect(planTiles(900, 700)).toEqual([{ srcY: 0, srcH: 700 }]);
  });

  it('4K 整屏（16:9）也不分块：只切又高又窄的长图', () => {
    expect(planTiles(3840, 2160)).toEqual([{ srcY: 0, srcH: 2160 }]);
  });

  it('900×5880 的长页切成 3 块，末块贴底', () => {
    const tiles = planTiles(900, 5880);
    expect(tiles.length).toBe(3);
    expect(tiles[0]).toEqual({ srcY: 0, srcH: 2400 });
    expect(tiles[1].srcY).toBe(2208); // 2400 − 8% 重叠
    const last = tiles[tiles.length - 1];
    expect(last.srcY + last.srcH).toBe(5880);
  });

  it('块间留重叠，相邻两块不会漏掉中间一行', () => {
    const tiles = planTiles(900, 5880);
    for (let i = 1; i < tiles.length; i += 1) {
      const prevEnd = tiles[i - 1].srcY + tiles[i - 1].srcH;
      expect(tiles[i].srcY).toBeLessThan(prevEnd);
    }
  });

  it('分块结果拼回：重叠区同一行只留一次', () => {
    const tiles = planTiles(900, 5880);
    const line = (text: string, y0: number) => ({ text, confidence: 90, x0: 0, y0, y1: y0 + 18 });
    // A、B 在第一块；B 落在重叠区，第二块又识别了一遍；C 同理跨二、三块
    const merged = mergeTileLines([
      { tile: tiles[0], lines: [line('A', 10), line('B', 2360)] },
      { tile: tiles[1], lines: [line('B', 2360), line('C', 4450)] },
      { tile: tiles[2], lines: [line('C', 4450), line('D', 5800)] },
    ]);
    expect(merged.map((item) => item.text)).toEqual(['A', 'B', 'C', 'D']);
    expect(merged.map((item) => item.y0)).toEqual([10, 2360, 4450, 5800]);
  });

  it('重叠区里文字真不一样就不能误删', () => {
    const tiles = planTiles(900, 5880);
    const merged = mergeTileLines([
      { tile: tiles[0], lines: [{ text: '甲', confidence: 90, x0: 0, y0: 2310, y1: 2326 }] },
      { tile: tiles[1], lines: [{ text: '乙', confidence: 90, x0: 0, y0: 2310, y1: 2326 }] },
    ]);
    expect(merged.map((line) => line.text)).toEqual(['甲', '乙']);
  });
});
