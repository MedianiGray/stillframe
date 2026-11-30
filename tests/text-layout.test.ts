import { describe, expect, it } from 'vitest';
import { clampTextPoint, LINE_RATIOS, textBlockHeight, textLineOffsets } from '../src/lib/text';

describe('文字标注行距', () => {
  it('标准行距按 1.28 倍字号递增', () => {
    expect(textLineOffsets('一\n二\n三', 20)).toEqual([0, 25.6, 51.2]);
  });

  it('紧、宽两档确实拉开差距，不是同一个数', () => {
    const tight = textLineOffsets('a\nb', 20, LINE_RATIOS.tight)[1];
    const normal = textLineOffsets('a\nb', 20, LINE_RATIOS.normal)[1];
    const loose = textLineOffsets('a\nb', 20, LINE_RATIOS.loose)[1];
    expect(tight).toBeCloseTo(22.4, 5);
    expect(normal).toBeCloseTo(25.6, 5);
    expect(loose).toBeCloseTo(32, 5);
    expect(tight).toBeLessThan(normal);
    expect(normal).toBeLessThan(loose);
  });

  it('单行文字的高度就是一个字号', () => {
    expect(textBlockHeight('单行', 36)).toBe(36);
    expect(textBlockHeight('一\n二\n三', 20)).toBeCloseTo(71.2, 5);
  });

  it('落点贴边时把整块文字拉回画面内', () => {
    const bounds = { width: 1000, height: 600 };
    const clamped = clampTextPoint({ x: 1200, y: 700 }, '这是一行比较长的说明文字', 18, LINE_RATIOS.normal, bounds);
    // 12 个全角字 × 18px × 0.62 ≈ 133.92，右侧只留得下这么多
    expect(clamped.x).toBeCloseTo(1000 - 12 * 18 * 0.62, 1);
    expect(clamped.y).toBeCloseTo(600 - 18, 5);
  });

  it('文字比画面还宽时贴左边界，不出现负坐标', () => {
    const longText = '长'.repeat(140);
    const clamped = clampTextPoint({ x: 500, y: 10 }, longText, 18, LINE_RATIOS.normal, { width: 1000, height: 600 });
    expect(clamped.x).toBe(0);
    expect(clamped.y).toBe(10);
  });

  it('画面内正常落点不被挪动', () => {
    const point = { x: 40, y: 50 };
    expect(clampTextPoint(point, '短句', 18, LINE_RATIOS.normal, { width: 900, height: 500 })).toEqual(point);
  });
});
