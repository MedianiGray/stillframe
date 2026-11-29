import { describe, expect, it } from 'vitest';
import type { Annotation } from '../src/lib/types';
import {
  annotationBounds,
  clampAnnotation,
  hitTest,
  measureLine,
  translateAnnotation,
} from '../src/lib/hittest';

const rect: Annotation = { id: 'r1', kind: 'rect', color: '#F00', weight: 3, rect: { x: 100, y: 100, w: 200, h: 100 } };
const arrow: Annotation = {
  id: 'a1',
  kind: 'arrow',
  color: '#F00',
  weight: 3,
  from: { x: 0, y: 0 },
  to: { x: 100, y: 0 },
};
const pen: Annotation = {
  id: 'p1',
  kind: 'pen',
  color: '#F00',
  weight: 2,
  points: [
    { x: 10, y: 10 },
    { x: 60, y: 10 },
    { x: 60, y: 60 },
  ],
};
const text: Annotation = { id: 't1', kind: 'text', color: '#fff', size: 20, pos: { x: 50, y: 50 }, text: '两行\n文字' };
const step: Annotation = { id: 's1', kind: 'step', color: '#fff', pos: { x: 300, y: 300 }, index: 1 };

describe('hitTest', () => {
  it('矩形只有描边附近算命中，框正中留给画笔', () => {
    expect(hitTest([rect], { x: 100, y: 150 })).toBe('r1');
    expect(hitTest([rect], { x: 102, y: 148 }, 4)).toBe('r1');
    expect(hitTest([rect], { x: 200, y: 150 }, 6)).toBeNull();
    expect(hitTest([rect], { x: 60, y: 150 }, 6)).toBeNull();
  });

  it('箭头按线段距离命中，端点外也有效', () => {
    expect(hitTest([arrow], { x: 50, y: 3 })).toBe('a1');
    expect(hitTest([arrow], { x: 50, y: 12 })).toBeNull();
    expect(hitTest([arrow], { x: -3, y: 2 })).toBe('a1');
  });

  it('画笔沿折线采样命中，抬笔的空隙不算', () => {
    expect(hitTest([pen], { x: 35, y: 12 })).toBe('p1');
    expect(hitTest([pen], { x: 35, y: 30 })).toBeNull();
  });

  it('文字按字宽估算出的框命中', () => {
    expect(hitTest([text], { x: 55, y: 60 })).toBe('t1');
    expect(hitTest([text], { x: 500, y: 60 })).toBeNull();
  });

  it('序号圆点按圆内命中', () => {
    expect(hitTest([step], { x: 310, y: 300 })).toBe('s1');
    expect(hitTest([step], { x: 330, y: 300 })).toBeNull();
  });

  it('多个重叠时取后画的那个', () => {
    const later: Annotation = { ...rect, id: 'r2', rect: { x: 100, y: 100, w: 200, h: 100 } };
    expect(hitTest([rect, later], { x: 100, y: 150 })).toBe('r2');
  });
});

describe('translateAnnotation', () => {
  it('矩形整块平移，尺寸不变', () => {
    expect(translateAnnotation(rect, 10, -5)).toMatchObject({ rect: { x: 110, y: 95, w: 200, h: 100 } });
  });

  it('画笔每个点一起动', () => {
    const moved = translateAnnotation(pen, 5, 5);
    expect(moved.kind === 'pen' && moved.points[0]).toEqual({ x: 15, y: 15 });
  });

  it('id 不变，撤销栈里是"改了一个"而不是"删了再加"', () => {
    expect(translateAnnotation(arrow, 1, 1).id).toBe('a1');
  });
});

describe('clampAnnotation', () => {
  it('拖出左上角贴边停住', () => {
    const moved = clampAnnotation(translateAnnotation(rect, -500, -500), 1280, 720);
    expect(annotationBounds(moved)).toMatchObject({ x: 0, y: 0, w: 200, h: 100 });
  });

  it('拖出右下角不丢，右缘贴画面边界', () => {
    const moved = clampAnnotation(translateAnnotation(rect, 2000, 900), 1280, 720);
    const b = annotationBounds(moved);
    expect(b.x + b.w).toBe(1280);
    expect(b.y + b.h).toBe(720);
  });

  it('本来就合法时原样返回', () => {
    expect(clampAnnotation(rect, 1280, 720)).toBe(rect);
  });
});

describe('measureLine', () => {
  it('汉字按整字号，西文按 0.55 字号', () => {
    expect(measureLine('标注', 20)).toBe(40);
    expect(measureLine('abc', 20)).toBeCloseTo(33, 5);
    expect(measureLine('', 20)).toBe(0);
  });
});
