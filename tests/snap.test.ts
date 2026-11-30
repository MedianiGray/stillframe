import { describe, expect, it } from 'vitest';
import { constrainPoint, constrainToAxis, constrainToOctant, constrainToSquare } from '../src/lib/snap';

describe('标注修饰键约束', () => {
  it('Alt 吸附直线：位移更大的一侧保留，另一侧归零', () => {
    expect(constrainToAxis({ x: 0, y: 0 }, { x: 100, y: 10 })).toEqual({ x: 100, y: 0 });
    expect(constrainToAxis({ x: 0, y: 0 }, { x: 10, y: 100 })).toEqual({ x: 0, y: 100 });
  });

  it('Shift 等比：短边补齐到长边，方向不变', () => {
    expect(constrainToSquare({ x: 0, y: 0 }, { x: 50, y: 120 })).toEqual({ x: 120, y: 120 });
    expect(constrainToSquare({ x: 100, y: 100 }, { x: 50, y: 20 })).toEqual({ x: 20, y: 20 });
  });

  it('Shift 等比在零位移时不把点弹走', () => {
    expect(constrainToSquare({ x: 7, y: 9 }, { x: 7, y: 9 })).toEqual({ x: 7, y: 9 });
  });

  it('45° 网格：水平、垂直与对角线都落在自身角度上', () => {
    const flat = constrainToOctant({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(flat.x).toBeCloseTo(100, 5);
    expect(flat.y).toBeCloseTo(0, 5);

    const diagonal = constrainToOctant({ x: 0, y: 0 }, { x: 100, y: 100 });
    expect(diagonal.x).toBeCloseTo(100, 5);
    expect(diagonal.y).toBeCloseTo(100, 5);

    // (100,90) 的极角是 42°，吸附到 45°，长度保持 √(100²+90²)=134.536 → 两轴各 95.131
    const nearFortyFive = constrainToOctant({ x: 0, y: 0 }, { x: 100, y: 90 });
    expect(nearFortyFive.x).toBeCloseTo(95.131, 2);
    expect(nearFortyFive.y).toBeCloseTo(95.131, 2);
  });

  it('按工具分流：箭头 Alt 走轴、矩形 Shift 走等比、无修饰键原样返回', () => {
    expect(constrainPoint({ x: 0, y: 0 }, { x: 80, y: 30 }, 'arrow', { alt: true })).toEqual({ x: 80, y: 0 });
    expect(constrainPoint({ x: 0, y: 0 }, { x: 80, y: 30 }, 'rect', { shift: true })).toEqual({ x: 80, y: 80 });
    expect(constrainPoint({ x: 0, y: 0 }, { x: 80, y: 30 }, 'rect', {})).toEqual({ x: 80, y: 30 });
    // 形状工具不响应 Alt，避免和 QQ 的「Alt 只作用于线条」语义冲突
    expect(constrainPoint({ x: 0, y: 0 }, { x: 80, y: 30 }, 'ellipse', { alt: true })).toEqual({ x: 80, y: 30 });
  });
});
