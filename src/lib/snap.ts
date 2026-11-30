import type { Point } from './types';

/**
 * 标注拖拽的修饰键约束，对齐 QQ 9.9.38 的两条文案：
 * 「按住Alt键吸附直线」——线条工具吸附到水平或垂直轴；
 * 「按住Shift键等比」——矩形/椭圆变正方、正圆，线条吸附到 45° 网格。
 *
 * 全部是纯函数，面板只负责把 event.altKey / event.shiftKey 传进来；
 * 这样约束逻辑可以单测，不依赖 canvas 与 DOM。
 */

const EPS = 1.5;

/** 线条吸附到水平或垂直：取位移较大的那一侧，另一侧归零。 */
export function constrainToAxis(start: Point, point: Point): Point {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return { ...start };
  if (Math.abs(dx) >= Math.abs(dy)) return { x: point.x, y: start.y };
  return { x: start.x, y: point.y };
}

/** 等比：把点推到 |dx| = |dy| = 较大边，保留拖拽方向。 */
export function constrainToSquare(start: Point, point: Point): Point {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return { ...start };
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = dx === 0 ? 1 : Math.sign(dx);
  const sy = dy === 0 ? 1 : Math.sign(dy);
  return { x: start.x + side * sx, y: start.y + side * sy };
}

/** 吸附到 45° 网格（水平/垂直/对角线八个方向），箭头与画笔的 Shift 行为。 */
export function constrainToOctant(start: Point, point: Point): Point {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < EPS) return { ...start };
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(angle) * len, y: start.y + Math.sin(angle) * len };
}

export interface DragMods {
  alt?: boolean;
  shift?: boolean;
}

/**
 * 统一入口：按工具类型与修饰键决定落点。
 * 线条工具（arrow / pen）Alt 走轴吸附、Shift 走 45° 网格；
 * 形状工具（rect / ellipse / highlight / mosaic）Shift 走等比。
 */
export function constrainPoint(start: Point, point: Point, kind: string, mods: DragMods = {}): Point {
  const lineTool = kind === 'arrow' || kind === 'pen';
  if (lineTool) {
    if (mods.alt) return constrainToAxis(start, point);
    if (mods.shift) return constrainToOctant(start, point);
    return point;
  }
  if (mods.shift) return constrainToSquare(start, point);
  return point;
}
