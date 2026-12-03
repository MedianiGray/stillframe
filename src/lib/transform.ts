import type { Annotation, Point, Rect } from './types';

/**
 * 标注的自由变换：旋转与缩放。
 *
 * 两条约定，整条链路（绘制、命中、选中框）都按它来：
 * 1. 旋转是「外挂角度」，绕**未旋转时**外框中心转，几何坐标不动——这样角度能随时改回 0，
 *    也能在撤销栈里被当成一个字段的改动静默回退。
 * 2. 缩放是**烘进几何**的：矩形改长宽、箭头改两点、笔迹改每个点。缩放之后不存在「原尺寸」，
 *    因为用户拉角点就是要它变成那么大。
 *
 * 这里全是纯函数，不碰 canvas，单测直接算坐标。
 */

const rad = (deg: number) => (deg * Math.PI) / 180;

export function rotatePoint(point: Point, center: Point, deg: number): Point {
  if (!deg) return point;
  const a = rad(deg);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

export function rectCenter(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

/** 角度归一到 (-180, 180]，顺带把 -0 变成 0，界面上不会出现「-0°」。 */
export function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return Object.is(d, -0) ? 0 : d;
}

/** Shift 吸附到 15° 的整数倍，摆正一张歪掉的图比对着拉准得多。 */
export function snapDeg(deg: number, step = 15): number {
  return normalizeDeg(Math.round(deg / step) * step);
}

function around(point: Point, anchor: Point, sx: number, sy: number): Point {
  return { x: anchor.x + (point.x - anchor.x) * sx, y: anchor.y + (point.y - anchor.y) * sy };
}

function scaleRect(rect: Rect, anchor: Point, sx: number, sy: number): Rect {
  const a = around({ x: rect.x, y: rect.y }, anchor, sx, sy);
  return { x: a.x, y: a.y, w: rect.w * sx, h: rect.h * sy };
}

/**
 * 以 `anchor` 为不动的那个点缩放一条标注。缩放系数为负会把几何翻过来，
 * 这里不拦——翻面在某些画法里是有意的；调用方只需保证别缩到 0。
 */
export function scaleAnnotation(item: Annotation, anchor: Point, sx: number, sy: number): Annotation {
  switch (item.kind) {
    case 'rect':
    case 'ellipse':
    case 'highlight':
    case 'mosaic':
      return { ...item, rect: scaleRect(item.rect, anchor, sx, sy) };
    case 'arrow':
      return { ...item, from: around(item.from, anchor, sx, sy), to: around(item.to, anchor, sx, sy) };
    case 'pen':
      return { ...item, points: item.points.map((p) => around(p, anchor, sx, sy)) };
    case 'text':
      // 文字不能横向拉伸（画布没有负字距），字号跟纵向走，位置两个方向都跟。
      return {
        ...item,
        pos: around(item.pos, anchor, sx, sy),
        size: Math.max(6, item.size * Math.abs(sy)),
      };
    case 'step':
      // 序号圆点的半径是固定的，只挪位置，不然放大后编号会盖住画面。
      return { ...item, pos: around(item.pos, anchor, sx, sy) };
    default:
      return item;
  }
}

export type ReorderDirection = 'front' | 'back' | 'forward' | 'backward';

/**
 * 调层序。「后画的盖住先画的」是绘制顺序，也是命中顺序，所以调层序 = 在数组里挪位置。
 * 已经到顶/到底时原样返回（同一个引用），调用方据此判断「没变，不用进撤销栈」。
 */
export function reorderAnnotation(
  list: Annotation[],
  id: string,
  direction: ReorderDirection,
): Annotation[] {
  const at = list.findIndex((item) => item.id === id);
  if (at < 0) return list;
  const target =
    direction === 'front'
      ? list.length - 1
      : direction === 'back'
        ? 0
        : direction === 'forward'
          ? Math.min(list.length - 1, at + 1)
          : Math.max(0, at - 1);
  if (target === at) return list;
  const next = list.slice();
  const [item] = next.splice(at, 1);
  next.splice(target, 0, item);
  return next;
}

/** 外框四角，顺序固定为 左上 / 右上 / 右下 / 左下，命中手柄时按下标取对角当锚点。 */
export function rectCorners(rect: Rect): Point[] {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h },
    { x: rect.x, y: rect.y + rect.h },
  ];
}

export const OPPOSITE_CORNER = [2, 3, 0, 1] as const;
