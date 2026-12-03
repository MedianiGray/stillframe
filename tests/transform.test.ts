import { describe, expect, it } from 'vitest';
import type { Annotation } from '../src/lib/types';
import { hitAnnotation, translateAnnotation } from '../src/lib/hittest';
import {
  OPPOSITE_CORNER,
  normalizeDeg,
  rectCenter,
  rectCorners,
  reorderAnnotation,
  rotatePoint,
  scaleAnnotation,
  snapDeg,
} from '../src/lib/transform';

const rect: Annotation = {
  id: 'r1',
  kind: 'rect',
  color: '#fff',
  weight: 2,
  rect: { x: 0, y: 0, w: 100, h: 50 },
};

describe('rotatePoint / 角度归一', () => {
  it('绕原点转 90°，x 轴上的点落到 y 轴', () => {
    const p = rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, 90);
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(10, 6);
  });

  it('0° 与 360° 都是原地不动', () => {
    expect(rotatePoint({ x: 3, y: 4 }, { x: 1, y: 1 }, 0)).toEqual({ x: 3, y: 4 });
    const full = rotatePoint({ x: 3, y: 4 }, { x: 1, y: 1 }, 360);
    expect(full.x).toBeCloseTo(3, 6);
    expect(full.y).toBeCloseTo(4, 6);
  });

  it('归一到 (-180, 180]，-0 显示成 0', () => {
    expect(normalizeDeg(0)).toBe(0);
    expect(normalizeDeg(-180)).toBe(180);
    expect(normalizeDeg(540)).toBe(180);
    expect(normalizeDeg(-270)).toBe(90);
    expect(Object.is(normalizeDeg(-360), -0)).toBe(false);
    expect(normalizeDeg(-360)).toBe(0);
  });

  it('Shift 吸附到 15° 整数倍', () => {
    expect(snapDeg(7)).toBe(0);
    expect(snapDeg(8)).toBe(15);
    expect(snapDeg(-22)).toBe(-15);
    expect(snapDeg(179, 45)).toBe(180);
  });
});

describe('hitAnnotation 认旋转后的形状', () => {
  it('转 90° 之后，原来框外的位置点得中，框内的反而点不中', () => {
    const turned: Annotation = { ...rect, rotate: 90 };
    // 90° 后外框变成中心 (50,25) 的 50×100 竖条：左边线落在 x=50、y 从 -25 到 75
    expect(hitAnnotation(turned, { x: 50, y: -25 }, 3)).toBe(true);
    // 同一点在没转的形状上完全在外框之外
    expect(hitAnnotation(rect, { x: 50, y: -25 }, 3)).toBe(false);
  });

  it('文字标注旋转后，命中范围跟着转', () => {
    const text: Annotation = {
      id: 't1',
      kind: 'text',
      color: '#fff',
      size: 20,
      pos: { x: 0, y: 0 },
      text: '甲乙',
      rotate: 90,
    };
    // 未旋转时文字块约 40×25.6、中心 (20,12.8)；转 90° 后中心不变、纵向拉长到 ±20
    expect(hitAnnotation(text, { x: 20, y: 30 }, 2)).toBe(true);
    // 反方向拉出来 20px 之外就不该再算命中
    expect(hitAnnotation(text, { x: 20, y: 45 }, 2)).toBe(false);
  });
});

describe('scaleAnnotation', () => {
  it('以左上角为锚点放大两倍，矩形右下角跟着走', () => {
    const scaled = scaleAnnotation(rect, { x: 0, y: 0 }, 2, 2);
    expect(scaled).toMatchObject({ rect: { x: 0, y: 0, w: 200, h: 100 } });
  });

  it('负系数会翻面：几何照乘，外框由 annotationBounds 归一，不报错也不归零', () => {
    const scaled = scaleAnnotation(rect, { x: 100, y: 0 }, -1, 1);
    expect(scaled).toMatchObject({ rect: { x: 200, y: 0, w: -100, h: 50 } });
    // 翻面之后命中仍按归一后的外框算：原矩形左边界变成了 x=100
    expect(hitAnnotation({ ...scaled, kind: 'highlight' }, { x: 100, y: 25 }, 2)).toBe(true);
  });

  it('文字只缩字号，不允许横向拉伸', () => {
    const text: Annotation = {
      id: 't1',
      kind: 'text',
      color: '#fff',
      size: 20,
      pos: { x: 10, y: 10 },
      text: 'abc',
    };
    const scaled = scaleAnnotation(text, { x: 0, y: 0 }, 3, 1.5);
    expect(scaled).toMatchObject({ size: 30 });
    expect(scaled.kind === 'text' && scaled.pos).toEqual({ x: 30, y: 15 });
  });

  it('序号圆点只挪位置，半径固定', () => {
    const step: Annotation = { id: 's1', kind: 'step', color: '#fff', pos: { x: 10, y: 10 }, index: 1 };
    expect(scaleAnnotation(step, { x: 0, y: 0 }, 2, 2)).toMatchObject({ pos: { x: 20, y: 20 } });
  });

  it('平移保留旋转角', () => {
    const turned: Annotation = { ...rect, rotate: 30 };
    expect(translateAnnotation(turned, 5, 5)).toMatchObject({ rotate: 30 });
  });
});

describe('reorderAnnotation', () => {
  const list: Annotation[] = ['a', 'b', 'c'].map((id, i) => ({
    id,
    kind: 'rect' as const,
    color: '#fff',
    weight: 1,
    rect: { x: i * 10, y: 0, w: 5, h: 5 },
  }));
  const ids = (rows: Annotation[]) => rows.map((row) => row.id);

  it('上移一层 / 下移一层', () => {
    expect(ids(reorderAnnotation(list, 'a', 'forward'))).toEqual(['b', 'a', 'c']);
    expect(ids(reorderAnnotation(list, 'c', 'backward'))).toEqual(['a', 'c', 'b']);
  });

  it('置顶 / 置底', () => {
    expect(ids(reorderAnnotation(list, 'a', 'front'))).toEqual(['b', 'c', 'a']);
    expect(ids(reorderAnnotation(list, 'c', 'back'))).toEqual(['c', 'a', 'b']);
  });

  it('已经在顶（底）时返回同一个引用，调用方据此判断不用进撤销栈', () => {
    expect(reorderAnnotation(list, 'c', 'forward')).toBe(list);
    expect(reorderAnnotation(list, 'a', 'backward')).toBe(list);
    expect(reorderAnnotation(list, 'nope', 'front')).toBe(list);
  });

  it('原数组不被就地改动', () => {
    reorderAnnotation(list, 'a', 'front');
    expect(ids(list)).toEqual(['a', 'b', 'c']);
  });
});

describe('选中框手柄几何', () => {
  it('四角顺序固定为 TL / TR / BR / BL，对角表两两互指', () => {
    const corners = rectCorners({ x: 0, y: 0, w: 10, h: 20 });
    expect(corners).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 20 },
      { x: 0, y: 20 },
    ]);
    expect(OPPOSITE_CORNER).toEqual([2, 3, 0, 1]);
    for (let i = 0; i < 4; i += 1) {
      expect(OPPOSITE_CORNER[OPPOSITE_CORNER[i]]).toBe(i);
    }
  });

  it('拖右下角时锚点是左上角，缩放后那个角原地不动', () => {
    const bounds = { x: 10, y: 10, w: 40, h: 20 };
    const anchor = rectCorners(bounds)[OPPOSITE_CORNER[2]];
    expect(anchor).toEqual({ x: 10, y: 10 });
    const scaled = scaleAnnotation(
      { id: 'r', kind: 'rect', color: '#fff', weight: 1, rect: bounds },
      anchor,
      1.5,
      2,
    );
    expect(scaled).toMatchObject({ rect: { x: 10, y: 10, w: 60, h: 40 } });
  });
});
