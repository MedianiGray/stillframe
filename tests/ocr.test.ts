import { describe, expect, it } from 'vitest';
import { planPreprocess } from '../src/lib/ocr';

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
