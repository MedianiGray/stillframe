import type { Annotation, Point, Rect } from './types';
import { rectCenter, rotatePoint } from './transform';

/**
 * 标注选中与微调的几何计算，全部是纯函数，方便单测（不依赖 canvas / DOM）。
 *
 * QQ 截图里画完一个框、箭头、文字，鼠标按上去能拖着挪位置，方向键还能一格一格推。
 * 我们此前只能"画完就定死，画错重画"，这里补上命中测试与平移两件事。
 */

/** 命中容差：调用方按"屏幕 6px"换算成图片像素传进来（1920 宽的图上约 14px）。 */
export const DEFAULT_HIT_TOLERANCE = 6;

const STEP_RADIUS = 15;

export function annotationBounds(item: Annotation): Rect {
  switch (item.kind) {
    case 'rect':
    case 'ellipse':
    case 'highlight':
    case 'mosaic': {
      const r = item.rect;
      return {
        x: Math.min(r.x, r.x + r.w),
        y: Math.min(r.y, r.y + r.h),
        w: Math.abs(r.w),
        h: Math.abs(r.h),
      };
    }
    case 'arrow': {
      return {
        x: Math.min(item.from.x, item.to.x),
        y: Math.min(item.from.y, item.to.y),
        w: Math.abs(item.to.x - item.from.x),
        h: Math.abs(item.to.y - item.from.y),
      };
    }
    case 'pen': {
      if (!item.points.length) return { x: 0, y: 0, w: 0, h: 0 };
      const xs = item.points.map((p) => p.x);
      const ys = item.points.map((p) => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    case 'text': {
      const lines = item.text.split('\n');
      const widest = Math.max(1, ...lines.map((line) => measureLine(line, item.size)));
      const step = item.size * (item.lineHeight ?? 1.28);
      return { x: item.pos.x, y: item.pos.y, w: widest, h: step * lines.length };
    }
    case 'step':
      return {
        x: item.pos.x - STEP_RADIUS,
        y: item.pos.y - STEP_RADIUS,
        w: STEP_RADIUS * 2,
        h: STEP_RADIUS * 2,
      };
    default:
      return { x: 0, y: 0, w: 0, h: 0 };
  }
}

/** 估算一行文字画出来有多宽：汉字按一个字号，西文按 0.55 字号（与渲染用的字重无关，只要够选中）。 */
export function measureLine(line: string, size: number): number {
  let width = 0;
  for (const ch of line) {
    width += /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? size : size * 0.55;
  }
  return width;
}

export function hitAnnotation(item: Annotation, point: Point, tolerance = DEFAULT_HIT_TOLERANCE): boolean {
  // 旋转是绕自身外框中心转的，命中就先把指针反向转回这条标注的局部坐标里再算，
  // 这样各个分支的几何判断一行都不用改，画出来的和点得着的永远是同一套形状。
  const p = item.rotate ? rotatePoint(point, rectCenter(annotationBounds(item)), -item.rotate) : point;
  switch (item.kind) {
    case 'rect': {
      const b = annotationBounds(item);
      const outer = expand(b, tolerance);
      const inner = shrink(b, tolerance);
      if (!inside(outer, p)) return false;
      // 线框按"描边附近"算命中；内缩后仍在内层，说明是在框中间，不该抢画笔
      return inner === null || !inside(inner, p);
    }
    case 'ellipse': {
      const b = annotationBounds(item);
      const rx = Math.max(1, b.w / 2);
      const ry = Math.max(1, b.h / 2);
      const dx = (p.x - (b.x + rx)) / rx;
      const dy = (p.y - (b.y + ry)) / ry;
      const radius = Math.hypot(dx, dy);
      const distance = Math.abs(radius - 1) * Math.min(rx, ry);
      return distance <= tolerance;
    }
    case 'highlight':
    case 'mosaic':
      // 填充类：点在块里就算点中
      return inside(annotationBounds(item), p);
    case 'arrow':
      return distanceToSegment(p, item.from, item.to) <= tolerance;
    case 'pen': {
      if (item.points.length === 1) return distance(p, item.points[0]) <= tolerance;
      for (let i = 1; i < item.points.length; i += 1) {
        if (distanceToSegment(p, item.points[i - 1], item.points[i]) <= tolerance) return true;
      }
      return false;
    }
    case 'text':
      return inside(expand(annotationBounds(item), tolerance), p);
    case 'step':
      return distance(p, item.pos) <= STEP_RADIUS + tolerance;
    default:
      return false;
  }
}

/** 取最上面那个命中的标注（后画的在上层，和绘制顺序一致）。 */
export function hitTest(annotations: Annotation[], point: Point, tolerance = DEFAULT_HIT_TOLERANCE): string | null {
  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    if (hitAnnotation(annotations[i], point, tolerance)) return annotations[i].id;
  }
  return null;
}

/**
 * 平移一个标注。方向键微调与拖拽共用同一套算术，避免两处各写一遍挪坐标。
 * id 保持不变，撤销栈里就是"改了一个"而不是"删了再加一个"。
 */
export function translateAnnotation(item: Annotation, dx: number, dy: number): Annotation {
  switch (item.kind) {
    case 'rect':
    case 'ellipse':
    case 'highlight':
    case 'mosaic':
      return { ...item, rect: { ...item.rect, x: item.rect.x + dx, y: item.rect.y + dy } };
    case 'arrow':
      return {
        ...item,
        from: { x: item.from.x + dx, y: item.from.y + dy },
        to: { x: item.to.x + dx, y: item.to.y + dy },
      };
    case 'pen':
      return { ...item, points: item.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    case 'text':
      return { ...item, pos: { x: item.pos.x + dx, y: item.pos.y + dy } };
    case 'step':
      return { ...item, pos: { x: item.pos.x + dx, y: item.pos.y + dy } };
    default:
      return item;
  }
}

/** 把标注推回画面内：拖到边缘时不该整条消失，贴边停住即可。 */
export function clampAnnotation(item: Annotation, width: number, height: number): Annotation {
  const b = annotationBounds(item);
  let dx = 0;
  let dy = 0;
  if (b.x < 0) dx = -b.x;
  else if (b.x + b.w > width) dx = Math.min(0, width - (b.x + b.w));
  if (b.y < 0) dy = -b.y;
  else if (b.y + b.h > height) dy = Math.min(0, height - (b.y + b.h));
  if (dx === 0 && dy === 0) return item;
  return translateAnnotation(item, dx, dy);
}

function expand(rect: Rect, by: number): Rect {
  return { x: rect.x - by, y: rect.y - by, w: rect.w + by * 2, h: rect.h + by * 2 };
}

/** 内缩到负数就返回 null（太小的框没有"框中间"可言）。 */
function shrink(rect: Rect, by: number): Rect | null {
  const w = rect.w - by * 2;
  const h = rect.h - by * 2;
  if (w <= 0 || h <= 0) return null;
  return { x: rect.x + by, y: rect.y + by, w, h };
}

function inside(rect: Rect, p: Point): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lengthSq = vx * vx + vy * vy;
  if (lengthSq === 0) return distance(p, a);
  let t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}
