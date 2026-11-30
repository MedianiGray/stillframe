import type { Point } from './types';

/**
 * 文字标注的行距档位。QQ 的文字工具能调字号，行距随字号按固定倍数走；
 * 这里把倍数显式化成三档，渲染与面板共用同一份常量，避免两边各写一个魔术数。
 */
export const LINE_RATIOS = {
  tight: 1.12,
  normal: 1.28,
  loose: 1.6,
} as const;

export type LineRatio = (typeof LINE_RATIOS)[keyof typeof LINE_RATIOS];

export const LINE_LABELS: Array<{ id: LineRatio; label: string; tip: string }> = [
  { id: LINE_RATIOS.tight, label: '紧', tip: '行距紧凑 1.12 倍' },
  { id: LINE_RATIOS.normal, label: '标', tip: '行距标准 1.28 倍' },
  { id: LINE_RATIOS.loose, label: '宽', tip: '行距宽松 1.6 倍' },
];

/** 每一行相对首行的纵向偏移（图像像素坐标）；纯函数，单测直接对数字。 */
export function textLineOffsets(text: string, size: number, ratio: LineRatio = LINE_RATIOS.normal): number[] {
  const lines = text.split('\n');
  const step = size * ratio;
  return lines.map((_line, index) => index * step);
}

/** 文字块占用的高度，用于在画布边缘处避免文字跑出画面。 */
export function textBlockHeight(text: string, size: number, ratio: LineRatio = LINE_RATIOS.normal): number {
  const count = Math.max(1, text.split('\n').length);
  return size * ratio * (count - 1) + size;
}

export interface TextPlacement {
  /** 修正后的落点，保证整块文字留在画面内 */
  point: Point;
}

export function clampTextPoint(
  point: Point,
  text: string,
  size: number,
  ratio: LineRatio,
  bounds: { width: number; height: number },
): Point {
  const longest = text.split('\n').reduce((acc, line) => Math.max(acc, line.length), 0);
  const blockWidth = longest * size * 0.62;
  const blockHeight = textBlockHeight(text, size, ratio);
  return {
    x: Math.max(0, Math.min(point.x, bounds.width - blockWidth)),
    y: Math.max(0, Math.min(point.y, bounds.height - blockHeight)),
  };
}
