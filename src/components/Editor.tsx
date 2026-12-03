import { errText } from '../lib/errors';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { Annotation, AnnotationKind, Point, Rect } from '../lib/types';
import { drawAnnotations, rectFromPoints, snapAngle, squareRect } from '../lib/annotate';
import { annotationBounds, clampAnnotation, distance, hitTest, translateAnnotation } from '../lib/hittest';
import {
  OPPOSITE_CORNER,
  normalizeDeg,
  rectCenter,
  rectCorners,
  reorderAnnotation,
  rotatePoint,
  scaleAnnotation,
  snapDeg,
} from '../lib/transform';
import { canvasToBlob, copyBlobToClipboard, makeThumbnail, timestampName } from '../lib/image';
import { putShot } from '../lib/storage';
import { describeSave, saveBlob } from '../lib/save';
import { applyFilter } from '../lib/filters';
import type { QqFilterId } from '../lib/qqspec';
import { useQqText, useT } from '../lib/i18n';
import { useToast } from './Toasts';
import { QqToolbar } from './QqToolbar';
import type { Settings } from '../lib/settings';

interface EditorProps {
  image: HTMLCanvasElement;
  settings: Settings;
  onClose: () => void;
  onSaved: () => void;
  onPin: (dataUrl: string, width: number, height: number) => void;
  /** 从工具栏继续做长截图 / 识图 / 翻译 / 录屏，都会把当前成图带过去。 */
  onLong?: (image: HTMLCanvasElement) => void;
  onOcr?: (image: HTMLCanvasElement) => void;
  onTranslate?: (image: HTMLCanvasElement) => void;
  onRecord?: () => void;
  /** 贴图已满 20 张，工具栏的「钉在桌面上」置灰。 */
  pinFull?: boolean;
}

interface TextDraft {
  point: Point;
  screenX: number;
  screenY: number;
  value: string;
  /** 双击已有文字时带上原标注 id，提交走"改"而不是"新加"。 */
  editingId?: string;
}

/**
 * 一次缩放手柄拖动要记住的全部现场：几何都在开始那一刻冻住，
 * 之后每帧都从「原始形状 + 总位移」重算，而不是在上一帧结果上累加——
 * 累加会让手抖放大成误差，来回拉几次尺寸就漂了。
 */
interface XformState {
  id: string;
  kind: 'rotate' | 'scale';
  corner: number;
  start: Point;
  bounds: Rect;
  center: Point;
  startDeg: number;
  origin: Annotation[];
  moved: boolean;
  next: Annotation[];
}

let seq = 0;
const nextId = () => {
  seq += 1;
  return `a${seq}`;
};

export function Editor({ image, settings, onClose, onSaved, onPin, onLong, onOcr, onTranslate, onRecord, pinFull = false }: EditorProps) {
  const toast = useToast();
  const qq = useQqText();
  const tt = useT();
  const [tool, setTool] = useState<AnnotationKind>('rect');
  const [color, setColor] = useState('#FB3838');
  const [weight, setWeight] = useState(3);
  const [mosaicBlock, setMosaicBlock] = useState(12);
  const [fontSize, setFontSize] = useState(18);
  const [lineHeight, setLineHeight] = useState(1.28);
  const [filter, setFilter] = useState<QqFilterId>('none');
  const [history, setHistory] = useState<Annotation[][]>([[]]);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 拖动过程中的预览列表；松手才进撤销栈，中途不给历史里刷垃圾帧。 */
  const [moving, setMoving] = useState<Annotation[] | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const textPendingRef = useRef<{ point: Point; screenX: number; screenY: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ start: Point; kind: AnnotationKind } | null>(null);
  const moveRef = useRef<{ id: string; start: Point; origin: Annotation[]; moved: boolean; next: Annotation[] } | null>(
    null,
  );
  const xformRef = useRef<XformState | null>(null);
  /** 选中框手柄的图片坐标，绘制时写、按下时读——保证「看到哪就点到哪」。 */
  const handlesRef = useRef<{ center: Point; corners: Point[]; rotate: Point; unit: number } | null>(null);

  const annotations = history[index];
  const viewAnnotations = moving ?? annotations;
  /** QQ 的滤镜作用在底图上，标注永远画在滤镜之上。 */
  const base = useMemo(() => (filter === 'none' ? image : applyFilter(image, filter)), [filter, image]);

  /**
   * 底图预览走画布直绘，不再提前 `toDataURL`：
   * 4K 截图 encode 一次 PNG 要临时吃掉几百兆（编码缓冲 + base64 串 + 解码回纹理），
   * 而这张预览只需要屏幕上那点像素。画布按显示尺寸绘制，切滤镜也只是重画一次。
   */
  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas) return;
    const w = box.w || image.width;
    const h = box.h || image.height;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(base, 0, 0, w, h);
  }, [base, image, box]);

  const commit = useCallback(
    (next: Annotation[]) => {
      setHistory((prev) => [...prev.slice(0, index + 1), next]);
      setIndex((prev) => prev + 1);
    },
    [index],
  );

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const update = () => {
      const cw = Math.max(120, wrap.clientWidth - 96);
      const ch = Math.max(120, wrap.clientHeight - 118);
      const ratio = Math.min(cw / image.width, ch / image.height, 1);
      setBox({ w: Math.round(image.width * ratio), h: Math.round(image.height * ratio) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [image]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    /**
     * 标注层按「屏幕上真实像素」建画布，不再跟原图一样大。
     * 4K 图在原尺寸叠一张 3840×2160 的画布要多占 33 MB 显存，合成器还要按 4K 铺瓦片；
     * 而这一层只是给人看的预览，导出走 `compose()` 另有全尺寸画布，画质不受影响。
     * 坐标仍是图片坐标系：用 setTransform 把绘制按缩放比映射过去，指针命中本来就走 boundingRect。
     */
    const boxW = box.w || image.width;
    const boxH = box.h || image.height;
    const dpr = window.devicePixelRatio || 1;
    const backW = Math.max(1, Math.round(boxW * dpr));
    const backH = Math.max(1, Math.round(boxH * dpr));
    if (canvas.width !== backW || canvas.height !== backH) {
      canvas.width = backW;
      canvas.height = backH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const sx = backW / image.width;
    const sy = backH / image.height;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    ctx.clearRect(0, 0, image.width, image.height);
    const list = draft ? [...viewAnnotations, draft] : viewAnnotations;
    drawAnnotations(ctx, list, { mosaicSource: base });
    // 选中态：虚线框 + 四角缩放点 + 上方旋转点。
    // 整组跟着 rotate 一起转，屏幕上看到的手柄位置就是 handleDown 里算命中的那几个点。
    const selected = selectedId ? list.find((item) => item.id === selectedId) : null;
    if (selected) {
      const b = annotationBounds(selected);
      // 这些尺寸是按屏幕看的，换算回图片坐标再画，免得 4K 缩到 960px 时线细得看不见
      const unit = image.width / boxW;
      const deg = selected.rotate ?? 0;
      const center = rectCenter(b);
      const gap = 4 * unit;
      const tick = 6 * unit;
      const corners = rectCorners({ x: b.x - gap, y: b.y - gap, w: b.w + gap * 2, h: b.h + gap * 2 });
      const rotateAt = { x: center.x, y: b.y - gap - 26 * unit };
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.translate(-center.x, -center.y);
      ctx.strokeStyle = '#12B7F5';
      ctx.fillStyle = '#12B7F5';
      ctx.lineWidth = 1.5 * unit;
      ctx.setLineDash([6 * unit, 4 * unit]);
      ctx.strokeRect(b.x - gap, b.y - gap, b.w + gap * 2, b.h + gap * 2);
      ctx.setLineDash([]);
      for (const corner of corners) ctx.fillRect(corner.x - tick / 2, corner.y - tick / 2, tick, tick);
      // 旋转点的引线：从顶边中点拉出来，不然那个圆点看着像灰尘
      ctx.beginPath();
      ctx.moveTo(center.x, b.y - gap);
      ctx.lineTo(rotateAt.x, rotateAt.y + 5 * unit);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rotateAt.x, rotateAt.y, 5 * unit, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      handlesRef.current = {
        center,
        corners: corners.map((corner) => rotatePoint(corner, center, deg)),
        rotate: rotatePoint(rotateAt, center, deg),
        unit,
      };
    } else {
      handlesRef.current = null;
    }
  }, [viewAnnotations, draft, base, image, selectedId, box]);

  const toImagePoint = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(image.width, ((event.clientX - rect.left) / rect.width) * image.width)),
        y: Math.max(0, Math.min(image.height, ((event.clientY - rect.top) / rect.height) * image.height)),
      };
    },
    [image],
  );

  /** 屏幕 6px 换算成图片像素：1920 宽的图在高分屏上显示得很小，容差得跟着缩放走。 */
  const hitTolerance = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return 6;
    const rect = canvas.getBoundingClientRect();
    return 6 * (image.width / Math.max(1, rect.width));
  }, [image]);

  const startXform = useCallback(
    (kind: 'rotate' | 'scale', start: Point, id: string, corner = 0) => {
      const target = viewAnnotations.find((item) => item.id === id);
      if (!target) return;
      const bounds = annotationBounds(target);
      xformRef.current = {
        id,
        kind,
        corner,
        start,
        bounds,
        center: rectCenter(bounds),
        startDeg: target.rotate ?? 0,
        origin: viewAnnotations,
        moved: false,
        next: viewAnnotations,
      };
      setMoving(viewAnnotations);
    },
    [viewAnnotations],
  );

  /**
   * 手柄拖动的每一帧：从冻结的原始形状重算，不叠加上一帧。
   * 旋转只改 rotate 字段；缩放把系数烘进几何，并把「旋转后锚点会飘」的那段位移补回去，
   * 这样被拖的那个角始终钉在指针下面。
   */
  const applyXform = useCallback(
    (state: XformState, point: Point, shift: boolean): Annotation[] => {
      const target = state.origin.find((item) => item.id === state.id);
      if (!target) return state.origin;

      if (state.kind === 'rotate') {
        const a0 = Math.atan2(state.start.y - state.center.y, state.start.x - state.center.x);
        const a1 = Math.atan2(point.y - state.center.y, point.x - state.center.x);
        const raw = state.startDeg + ((a1 - a0) * 180) / Math.PI;
        const deg = shift ? snapDeg(raw) : normalizeDeg(raw);
        return state.origin.map((item) => (item.id === state.id ? { ...item, rotate: deg } : item));
      }

      const localStart = rotatePoint(state.start, state.center, -state.startDeg);
      const localNow = rotatePoint(point, state.center, -state.startDeg);
      const anchor = rectCorners(state.bounds)[OPPOSITE_CORNER[state.corner] ?? 0];
      const dx0 = localStart.x - anchor.x;
      const dy0 = localStart.y - anchor.y;
      let sx = Math.abs(dx0) < 0.5 ? 1 : (localNow.x - anchor.x) / dx0;
      let sy = Math.abs(dy0) < 0.5 ? 1 : (localNow.y - anchor.y) / dy0;
      if (shift) {
        // Shift 等比：取两轴的平均，符号各自保留（负号是翻面，不去拦）
        const uniform = (Math.abs(sx) + Math.abs(sy)) / 2;
        sx = (sx < 0 ? -1 : 1) * uniform;
        sy = (sy < 0 ? -1 : 1) * uniform;
      }
      const clampScale = (v: number) => (Math.abs(v) < 0.02 ? (v < 0 ? -0.02 : 0.02) : v);
      sx = clampScale(sx);
      sy = clampScale(sy);

      let scaled = scaleAnnotation(target, anchor, sx, sy);
      if (state.startDeg) {
        const before = rotatePoint(anchor, state.center, state.startDeg);
        const after = rotatePoint(anchor, rectCenter(annotationBounds(scaled)), state.startDeg);
        scaled = translateAnnotation(scaled, before.x - after.x, before.y - after.y);
      }
      return state.origin.map((item) => (item.id === state.id ? scaled : item));
    },
    [],
  );

  const startMove = useCallback(
    (target: Annotation, point: Point) => {
      moveRef.current = { id: target.id, start: point, origin: viewAnnotations, moved: false, next: viewAnnotations };
      setSelectedId(target.id);
      setMoving(viewAnnotations);
    },
    [viewAnnotations],
  );

  const handleDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toImagePoint(event);
    const tolerance = hitTolerance();

    // ⓪ 手柄最先判：它们贴在选中框外沿，落在「拖整条」的判定圈里，
    //    顺序放低了就永远点不到，缩放和旋转等于没做。
    const handles = handlesRef.current;
    if (selectedId && handles) {
      const grab = 8 * handles.unit;
      if (distance(point, handles.rotate) <= grab * 1.4) {
        startXform('rotate', point, selectedId);
        return;
      }
      const corner = handles.corners.findIndex((c) => distance(point, c) <= grab);
      if (corner >= 0) {
        startXform('scale', point, selectedId, corner);
        return;
      }
    }

    // ① 先判"是不是想挪已有的标注"：已选中且点在它的框里，或点在某条标注的描边上。
    //    这一步放在所有工具之前——画完想微调时，手指落点往往就压在刚画的框上。
    const selected = selectedId ? viewAnnotations.find((item) => item.id === selectedId) : null;
    if (selected) {
      const b = annotationBounds(selected);
      const near =
        point.x >= b.x - tolerance &&
        point.x <= b.x + b.w + tolerance &&
        point.y >= b.y - tolerance &&
        point.y <= b.y + b.h + tolerance;
      if (near) {
        startMove(selected, point);
        return;
      }
    }
    const hitId = hitTest(viewAnnotations, point, tolerance);
    if (hitId) {
      const target = viewAnnotations.find((item) => item.id === hitId);
      if (target) {
        startMove(target, point);
        return;
      }
    }

    if (tool === 'text') {
      // 只记落点，真正挂输入框放到 handleUp：按下就挂的话，同一次 click 的默认
      // 焦点切换会把输入框 blur 掉，draft 当场被清空，文字工具等于不可用。
      textPendingRef.current = { point, screenX: event.clientX, screenY: event.clientY };
      return;
    }

    if (tool === 'step') {
      const stepCount = annotations.filter((item) => item.kind === 'step').length + 1;
      const item: Annotation = { id: nextId(), kind: 'step', color, pos: point, index: stepCount };
      commit([...annotations, item]);
      setSelectedId(item.id);
      return;
    }

    setSelectedId(null);
    dragRef.current = { start: point, kind: tool };
    if (tool === 'pen') {
      setDraft({ id: 'draft', kind: 'pen', color, weight, points: [point] });
    }
  };

  const handleMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const xform = xformRef.current;
    if (xform) {
      const next = applyXform(xform, toImagePoint(event), event.shiftKey);
      xform.next = next;
      xform.moved = true;
      setMoving(next);
      return;
    }

    const move = moveRef.current;
    if (move) {
      const point = toImagePoint(event);
      const dx = point.x - move.start.x;
      const dy = point.y - move.start.y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) move.moved = true;
      const next = move.origin.map((item) =>
        item.id === move.id
          ? clampAnnotation(translateAnnotation(item, dx, dy), image.width, image.height)
          : item,
      );
      move.next = next;
      setMoving(next);
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;
    const point = toImagePoint(event);
    // Shift 等比：矩形 / 椭圆 / 荧光 / 马赛克都变正方形（分别得到正方形、正圆、方块）
    const rect: Rect = event.shiftKey ? squareRect(drag.start, point) : rectFromPoints(drag.start, point);
    // Alt 吸附：箭头吸到 0/45/90°，要画垂直指示线时不用手抖
    const arrowTo = event.altKey ? snapAngle(drag.start, point) : point;

    switch (drag.kind) {
      case 'pen':
        setDraft((prev) =>
          prev && prev.kind === 'pen'
            ? { ...prev, points: [...prev.points, point] }
            : { id: 'draft', kind: 'pen', color, weight, points: [drag.start, point] },
        );
        break;
      case 'rect':
        setDraft({ id: 'draft', kind: 'rect', color, weight, rect });
        break;
      case 'ellipse':
        setDraft({ id: 'draft', kind: 'ellipse', color, weight, rect });
        break;
      case 'arrow':
        setDraft({ id: 'draft', kind: 'arrow', color, weight, from: drag.start, to: arrowTo });
        break;
      case 'highlight':
        setDraft({ id: 'draft', kind: 'highlight', color, rect });
        break;
      case 'mosaic':
        setDraft({ id: 'draft', kind: 'mosaic', rect, block: mosaicBlock });
        break;
      default:
        break;
    }
  };

  /**
   * 改选中那条标注的某个字段。工具条上的颜色、线宽、马赛克粒度、字号都先落在这条路径上：
   * 选中了就当场改它，没选中才只改"下一次要画"的默认值。
   */
  const updateSelected = (fn: (item: Annotation) => Annotation) => {
    const target = selectedId ? annotations.find((item) => item.id === selectedId) : null;
    if (!target) return;
    commit(annotations.map((item) => (item.id === target.id ? fn(item) : item)));
  };

  /**
   * 双击已有标注：文字进改写，其余（矩形/箭头/马赛克/序号/高亮）先选中，
   * 选中之后工具条的颜色、线宽、Delete 才作用到这一条上，而不是只对下一笔生效。
   */
  const handleDoubleClick = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    const point = toImagePoint(event as unknown as ReactPointerEvent<HTMLCanvasElement>);
    const hitId = hitTest(viewAnnotations, point, hitTolerance());
    const target = hitId ? viewAnnotations.find((item) => item.id === hitId) : null;
    if (!target) return;
    if (target.kind !== 'text') {
      setSelectedId(target.id);
      return;
    }
    setSelectedId(target.id);
    // 延到下一轮宏任务再挂：dblclick 自己的默认焦点切换在本轮事件末尾执行，
    // 当场挂出来的输入框会被那一刻的 blur 直接提交掉（和单击时同一个坑）。
    window.setTimeout(() => {
      setTextDraft({
        point: target.pos,
        screenX: event.clientX,
        screenY: event.clientY,
        value: target.text,
        editingId: target.id,
      });
    }, 0);
  };

  const handleUp = () => {
    const xform = xformRef.current;
    if (xform) {
      xformRef.current = null;
      setMoving(null);
      // 一次拖动只算一步撤销：中途的每一帧都不进历史
      if (xform.moved) commit(xform.next);
      return;
    }

    const pending = textPendingRef.current;
    if (pending) {
      textPendingRef.current = null;
      setTextDraft({ ...pending, value: '' });
      return;
    }

    const move = moveRef.current;
    if (move) {
      moveRef.current = null;
      setMoving(null);
      // 松手才提交：一次拖动在撤销栈里只算一步
      if (move.moved) commit(move.next);
      return;
    }

    const current = draft;
    dragRef.current = null;
    setDraft(null);
    if (!current) return;

    if (current.kind === 'mosaic') {
      if (current.rect.w < 4 || current.rect.h < 4) return;
    } else if ('rect' in current) {
      if (current.rect.w < 3 || current.rect.h < 3) return;
    } else if (current.kind === 'pen') {
      if (current.points.length < 2) return;
    }
    const { id: _draftId, ...rest } = current;
    const item = { ...rest, id: nextId() } as Annotation;
    commit([...annotations, item]);
    // 画完自动选中：下一步常常是"挪两下"，不用再点一次描边
    setSelectedId(item.id);
  };

  const commitTextDraft = (draft: TextDraft) => {
    const value = draft.value.trim();
    setTextDraft(null);
    if (draft.editingId) {
      // 双击改写：只换文字，颜色/字号/行距/位置都留原样。
      // 清空等于删掉这条，和"删字就删框"的直觉一致。
      const next = value
        ? annotations.map((item) => (item.id === draft.editingId && item.kind === 'text' ? { ...item, text: value } : item))
        : annotations.filter((item) => item.id !== draft.editingId);
      if (next.length !== annotations.length || value) commit(next);
      if (!value) setSelectedId(null);
      return;
    }
    if (!value) return;
    const item: Annotation = {
      id: nextId(),
      kind: 'text',
      color,
      size: fontSize,
      pos: draft.point,
      text: value,
      lineHeight,
    };
    commit([...annotations, item]);
    setSelectedId(item.id);
  };

  const compose = useCallback((): HTMLCanvasElement => {
    const out = document.createElement('canvas');
    out.width = image.width;
    out.height = image.height;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error(tt('edExportCanvasFailed'));
    ctx.drawImage(base, 0, 0);
    drawAnnotations(ctx, annotations, { mosaicSource: base });
    return out;
  }, [annotations, base, image]);

  /** 只负责入图库；是否落盘由 handleSave 按「自动保存」开关决定。 */
  const persist = useCallback(
    async (blob: Blob, filename: string) => {
      await putShot({
        id: `img_${Date.now()}`,
        kind: 'image',
        createdAt: Date.now(),
        width: image.width,
        height: image.height,
        bytes: blob.size,
        blob,
        thumb: makeThumbnail(base, 240),
      });
      onSaved();
    },
    [base, image, onSaved],
  );

  const copyOut = useCallback(async () => {
    const blob = await canvasToBlob(compose(), 'png');
    await copyBlobToClipboard(blob);
  }, [compose]);

  const handleFinish = useCallback(async () => {
    setBusy(tt('edCopying'));
    try {
      await copyOut();
      toast(qq.copyDone, 'ok');
      onClose();
    } catch (error) {
      toast(errText(error, tt('edCopyFailed')), 'warn');
    } finally {
      setBusy(null);
    }
  }, [copyOut, onClose, toast]);

  const handleSave = async () => {
    setBusy(tt('edSaving'));
    try {
      const format = settings.imageFormat;
      const ext = format === 'jpeg' ? 'jpg' : 'png';
      const filename = timestampName('stillframe', ext);
      const blob = await canvasToBlob(compose(), format, settings.jpegQuality);
      // 自动保存开关就是 QQ 的「自动保存」：桌面端直接静默落盘，不弹系统对话框。
      const mode = settings.autoSaveEnabled ? 'auto' : 'manual';
      const result = await saveBlob(blob, filename, mode);
      if (result.via !== 'canceled') await persist(blob, filename);
      toast(result.ok ? tt('edSavedToLibrary', { say: describeSave(result) }) : describeSave(result), result.ok ? 'ok' : 'warn');
    } catch (error) {
      toast(errText(error, tt('edSaveFailed')), 'warn');
    } finally {
      setBusy(null);
    }
  };

  /** 连按方向键时把同一秒内的微调合并成一步，不然撤销栈会被几十条 1px 位移塞满。 */
  const nudgeRef = useRef<{ id: string; at: number } | null>(null);
  const commitNudge = useCallback(
    (next: Annotation[], id: string) => {
      const now = Date.now();
      const last = nudgeRef.current;
      if (last && last.id === id && now - last.at < 350 && index === history.length - 1) {
        setHistory((prev) => [...prev.slice(0, index), next]);
        nudgeRef.current = { id, at: now };
        return;
      }
      commit(next);
      nudgeRef.current = { id, at: now };
    },
    [commit, history.length, index],
  );

  useEffect(() => {
    // 撤销/重做之后选中的那条可能已经不存在了，别留个幽灵虚线框
    if (selectedId && !annotations.some((item) => item.id === selectedId)) setSelectedId(null);
  }, [annotations, selectedId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      // 文字输入框里在打字，方向键/删除键是给输入法的，别抢
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'Escape') {
        // 先退出"选中"，再退编辑器：撤掉选中比误关掉整个编辑台便宜
        if (selectedId) {
          setSelectedId(null);
          return;
        }
        onClose();
        return;
      }
      if (
        selectedId &&
        !textDraft &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        const next = annotations.map((item) =>
          item.id === selectedId
            ? clampAnnotation(translateAnnotation(item, dx, dy), image.width, image.height)
            : item,
        );
        commitNudge(next, selectedId);
        return;
      }
      const keyTarget = event.target as HTMLElement | null;
      if (keyTarget && (keyTarget.tagName === 'INPUT' || keyTarget.tagName === 'TEXTAREA')) return;
      if (selectedId && (event.key === ']' || event.key === '[')) {
        // Ctrl+] / Ctrl+[ 上下挪一层，Alt 加成一次到底/到顶。
        // 这也是「先画错的挡住了后画对的」时唯一能救回来的路（QQ 里没有图层树）。
        const dir = event.key === ']' ? (event.altKey ? 'front' : 'forward') : event.altKey ? 'back' : 'backward';
        if (event.ctrlKey || event.metaKey || event.altKey) {
          event.preventDefault();
          const next = reorderAnnotation(annotations, selectedId, dir);
          if (next !== annotations) commit(next);
          return;
        }
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault();
        const next = annotations.filter((item) => item.id !== selectedId);
        if (next.length !== annotations.length) {
          commit(next);
          setSelectedId(null);
        }
        return;
      }
      if (event.key === 'Enter' && !textDraft) {
        event.preventDefault();
        void handleFinish();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void handleSave();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) setIndex((prev) => Math.min(history.length - 1, prev + 1));
        else setIndex((prev) => Math.max(0, prev - 1));
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        // Ctrl+Y 重做：和 Ctrl+Shift+Z 等价，照顾 Windows 习惯。
        event.preventDefault();
        setIndex((prev) => Math.min(history.length - 1, prev + 1));
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const size = { w: image.width, h: image.height };
  const selectedItem = selectedId ? annotations.find((item) => item.id === selectedId) ?? null : null;
  const layerAt = selectedItem ? annotations.findIndex((item) => item.id === selectedItem.id) + 1 : 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-ink-950">
      <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center p-6 pb-10">
        <div
          className="relative shadow-stage ring-1 ring-white/10"
          style={{ width: box.w || image.width, height: box.h || image.height }}
        >
          <canvas
            ref={baseRef}
            aria-label={tt('edPreviewAlt')}
            className="absolute inset-0 h-full w-full"
          />
          <canvas
            ref={canvasRef}
            data-testid="annotation-canvas"
            className="absolute inset-0 h-full w-full touch-none"
            style={{ cursor: tool === 'text' || tool === 'step' ? 'crosshair' : 'crosshair' }}
            onPointerDown={handleDown}
            onDoubleClick={handleDoubleClick}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
          />
        </div>

        <div className="pointer-events-none absolute left-4 top-3 flex items-center gap-2 font-mono text-[10px] tracking-wider text-muted">
          <span className="border border-white/10 bg-black/40 px-1.5 py-0.5 text-paper/70">{qq.windowCaptureTab}</span>
          <span>
            {size.w} × {size.h}
          </span>
          <span className="text-muted">{qq.operTip}</span>
          <span className="border border-white/10 bg-black/40 px-1.5 py-0.5 text-paper/70" title={tt('edMoveHint')}>
            {tt('edMoveHintCompact')}
          </span>
          {selectedItem ? (
            <span
              data-testid="ed-selection-info"
              className="border border-[#12B7F5]/40 bg-black/40 px-1.5 py-0.5 text-[#12B7F5]"
            >
              {tt('edLayerInfo', {
                i: layerAt,
                n: annotations.length,
                w: Math.round(annotationBounds(selectedItem).w),
                h: Math.round(annotationBounds(selectedItem).h),
                deg: Math.round(selectedItem.rotate ?? 0),
              })}
            </span>
          ) : null}
        </div>

        {textDraft ? (
          <div
            className="absolute z-30"
            style={{
              left: Math.min(textDraft.screenX, window.innerWidth - 320),
              top: Math.min(textDraft.screenY, window.innerHeight - 120),
            }}
          >
            <textarea
              autoFocus
              rows={2}
              value={textDraft.value}
              placeholder={tt('edTextPlaceholder')}
              className="w-[280px] resize-none border border-[#12B7F5] bg-ink-900 px-2 py-1.5 text-[13px] leading-5 text-paper outline-none"
              onChange={(event) => setTextDraft({ ...textDraft, value: event.target.value })}
              onKeyDown={(event) => {
                // 输入框里的按键一律不再往编辑台传：否则方向键去微调标注、
                // Enter 直接"完成截图"，文字还没落地整张就发出去了。
                event.stopPropagation();
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setTextDraft(null);
                  return;
                }
                // Shift+Enter 换行（QQ 的多行标注），Enter 提交。
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  if (textDraft.value.trim()) commitTextDraft(textDraft);
                  else setTextDraft(null);
                }
              }}
              onBlur={() => commitTextDraft(textDraft)}
            />
          </div>
        ) : null}

        <div className="absolute bottom-4 right-4 z-20">
          <QqToolbar
            state={{
              tool,
              color,
              weight,
              mosaicBlock,
              fontSize,
              lineHeight,
              filter,
              count: annotations.length,
              canUndo: index > 0,
              canRedo: index < history.length - 1,
            }}
            actions={{
              onTool: setTool,
              onColor: (color: string) => {
                setColor(color);
                updateSelected((item) => (item.kind === 'mosaic' ? item : { ...item, color }));
              },
              onWeight: (weight: number) => {
                setWeight(weight);
                updateSelected((item) => (item.kind === 'mosaic' || item.kind === 'highlight' ? item : { ...item, weight }));
              },
              onMosaicBlock: (block: number) => {
                setMosaicBlock(block);
                updateSelected((item) => (item.kind === 'mosaic' ? { ...item, block } : item));
              },
              onFontSize: (size: number) => {
                setFontSize(size);
                updateSelected((item) => (item.kind === 'text' ? { ...item, size } : item));
              },
              onLineHeight: (ratio: number) => {
                setLineHeight(ratio);
                // 选中一段文字时直接改它，没选中就只改下一次要写的默认值。
                updateSelected((item) => (item.kind === 'text' ? { ...item, lineHeight: ratio } : item));
              },
              onFilter: setFilter,
              onUndo: () => setIndex((prev) => Math.max(0, prev - 1)),
              onRedo: () => setIndex((prev) => Math.min(history.length - 1, prev + 1)),
              onSave: () => void handleSave(),
              onLong: () => onLong?.(compose()),
              onTranslate: () => onTranslate?.(compose()),
              onOcr: () => onOcr?.(compose()),
              onPin: () => {
                try {
                  const out = compose();
                  onPin(out.toDataURL('image/png'), out.width, out.height);
                } catch {
                  toast(tt('edPinFailed'), 'warn');
                }
              },
              onRecord: () => onRecord?.(),
              onExit: onClose,
              onFinish: () => void handleFinish(),
            }}
            busy={busy}
            allowRecord={Boolean(onRecord)}
            pinFull={pinFull}
          />
        </div>
      </div>
    </div>
  );
}
