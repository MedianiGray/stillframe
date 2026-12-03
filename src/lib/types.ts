export type ToolMode = 'snap' | 'scroll' | 'record' | 'ocr' | 'translate';

export type ViewId = 'capture' | 'library' | 'settings';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export type AnnotationShape =
  | { id: string; kind: 'rect'; color: string; weight: number; rect: Rect }
  | { id: string; kind: 'ellipse'; color: string; weight: number; rect: Rect }
  | { id: string; kind: 'arrow'; color: string; weight: number; from: Point; to: Point }
  | { id: string; kind: 'pen'; color: string; weight: number; points: Point[] }
  | { id: string; kind: 'highlight'; color: string; rect: Rect }
  | { id: string; kind: 'mosaic'; rect: Rect; block: number }
  | { id: string; kind: 'text'; color: string; size: number; pos: Point; text: string; lineHeight?: number }
  | { id: string; kind: 'step'; color: string; pos: Point; index: number };

/**
 * 旋转是后加的外挂字段：绕「这条标注未旋转时的外框中心」转，单位是度。
 * 不把几何直接烘进坐标——矩形转了 30° 之后还要能改回 0°，角度留着才可逆。
 */
export type Annotation = AnnotationShape & { rotate?: number };

export type AnnotationKind = AnnotationShape['kind'];

export interface ShotMeta {
  id: string;
  kind: 'image' | 'video';
  createdAt: number;
  width: number;
  height: number;
  bytes: number;
  text?: string;
  thumb?: string;
}

export interface ShotRecord extends ShotMeta {
  blob: Blob;
}

export interface CaptureResult {
  canvas: HTMLCanvasElement;
  stream: MediaStream;
  /** device pixel ratio between captured pixels and CSS pixels */
  scale: number;
}
