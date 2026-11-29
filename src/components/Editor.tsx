import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Annotation, AnnotationKind, Point, Rect } from '../lib/types';
import { drawAnnotations, rectFromPoints, snapAngle, squareRect } from '../lib/annotate';
import { annotationBounds, clampAnnotation, hitTest, translateAnnotation } from '../lib/hittest';
import { canvasToBlob, copyBlobToClipboard, makeThumbnail, timestampName } from '../lib/image';
import { putShot } from '../lib/storage';
import { describeSave, saveBlob } from '../lib/save';
import { applyFilter } from '../lib/filters';
import { QQ_TEXT, type QqFilterId } from '../lib/qqspec';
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
}

let seq = 0;
const nextId = () => {
  seq += 1;
  return `a${seq}`;
};

export function Editor({ image, settings, onClose, onSaved, onPin, onLong, onOcr, onTranslate, onRecord, pinFull = false }: EditorProps) {
  const toast = useToast();
  const [tool, setTool] = useState<AnnotationKind>('rect');
  const [color, setColor] = useState('#FB3838');
  const [weight, setWeight] = useState(3);
  const [mosaicBlock, setMosaicBlock] = useState(12);
  const [fontSize, setFontSize] = useState(18);
  const [filter, setFilter] = useState<QqFilterId>('none');
  const [history, setHistory] = useState<Annotation[][]>([[]]);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 拖动过程中的预览列表；松手才进撤销栈，中途不给历史里刷垃圾帧。 */
  const [moving, setMoving] = useState<Annotation[] | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ start: Point; kind: AnnotationKind } | null>(null);
  const moveRef = useRef<{ id: string; start: Point; origin: Annotation[]; moved: boolean; next: Annotation[] } | null>(
    null,
  );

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
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const list = draft ? [...viewAnnotations, draft] : viewAnnotations;
    drawAnnotations(ctx, list, { mosaicSource: base });
    // 选中态：虚线框 + 四角小勾，让人一眼看出"这一条现在能被拖"
    const selected = selectedId ? list.find((item) => item.id === selectedId) : null;
    if (selected) {
      const b = annotationBounds(selected);
      ctx.save();
      ctx.strokeStyle = '#12B7F5';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      ctx.setLineDash([]);
      const tick = 5;
      ctx.fillStyle = '#12B7F5';
      for (const [x, y] of [
        [b.x - 4, b.y - 4],
        [b.x + b.w + 4, b.y - 4],
        [b.x - 4, b.y + b.h + 4],
        [b.x + b.w + 4, b.y + b.h + 4],
      ]) {
        ctx.fillRect(x - tick / 2, y - tick / 2, tick, tick);
      }
      ctx.restore();
    }
  }, [viewAnnotations, draft, base, image, selectedId]);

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
      setTextDraft({ point, screenX: event.clientX, screenY: event.clientY, value: '' });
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

  const handleUp = () => {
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

  const compose = useCallback((): HTMLCanvasElement => {
    const out = document.createElement('canvas');
    out.width = image.width;
    out.height = image.height;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('无法创建导出画布');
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
    setBusy('正在复制');
    try {
      await copyOut();
      toast(QQ_TEXT.copyDone, 'ok');
      onClose();
    } catch (error) {
      toast(error instanceof Error ? error.message : '复制失败', 'warn');
    } finally {
      setBusy(null);
    }
  }, [copyOut, onClose, toast]);

  const handleSave = async () => {
    setBusy('正在保存');
    try {
      const format = settings.imageFormat;
      const ext = format === 'jpeg' ? 'jpg' : 'png';
      const filename = timestampName('stillframe', ext);
      const blob = await canvasToBlob(compose(), format, settings.jpegQuality);
      // 自动保存开关就是 QQ 的「自动保存」：桌面端直接静默落盘，不弹系统对话框。
      const mode = settings.autoSaveEnabled ? 'auto' : 'manual';
      const result = await saveBlob(blob, filename, mode);
      if (result.via !== 'canceled') await persist(blob, filename);
      toast(result.ok ? `${describeSave(result)} · 已存入图库` : describeSave(result), result.ok ? 'ok' : 'warn');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存截图失败', 'warn');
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-ink-950">
      <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center p-6 pb-10">
        <div
          className="relative shadow-stage ring-1 ring-white/10"
          style={{ width: box.w || image.width, height: box.h || image.height }}
        >
          <canvas
            ref={baseRef}
            aria-label="截图预览"
            className="absolute inset-0 h-full w-full"
          />
          <canvas
            ref={canvasRef}
            data-testid="annotation-canvas"
            className="absolute inset-0 h-full w-full touch-none"
            style={{ cursor: tool === 'text' || tool === 'step' ? 'crosshair' : 'crosshair' }}
            onPointerDown={handleDown}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
          />
        </div>

        <div className="pointer-events-none absolute left-4 top-3 flex items-center gap-2 font-mono text-[10px] tracking-wider text-muted/70">
          <span className="border border-white/10 bg-black/40 px-1.5 py-0.5 text-paper/70">{QQ_TEXT.windowCaptureTab}</span>
          <span>
            {size.w} × {size.h}
          </span>
          <span className="text-muted/50">{QQ_TEXT.operTip}</span>
          <span className="border border-white/10 bg-black/40 px-1.5 py-0.5 text-paper/70" title="拖动标注可挪位置；方向键 1px，Shift 加方向键 10px；Del 删除">
            拖动标注可微调 · 方向键 1px / Shift 10px · Del 删除
          </span>
        </div>

        {textDraft ? (
          <div
            className="absolute z-30"
            style={{
              left: Math.min(textDraft.screenX, window.innerWidth - 320),
              top: Math.min(textDraft.screenY, window.innerHeight - 120),
            }}
          >
            <input
              autoFocus
              value={textDraft.value}
              placeholder="输入文字，回车确认"
              className="w-[280px] border border-[#12B7F5] bg-ink-900 px-2 py-1.5 text-[13px] text-paper outline-none"
              onChange={(event) => setTextDraft({ ...textDraft, value: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setTextDraft(null);
                if (event.key === 'Enter' && textDraft.value.trim()) {
                  const item: Annotation = {
                    id: nextId(),
                    kind: 'text',
                    color,
                    size: fontSize,
                    pos: textDraft.point,
                    text: textDraft.value.trim(),
                  };
                  commit([...annotations, item]);
                  setSelectedId(item.id);
                  setTextDraft(null);
                }
              }}
              onBlur={() => setTextDraft(null)}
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
              filter,
              count: annotations.length,
              canUndo: index > 0,
              canRedo: index < history.length - 1,
            }}
            actions={{
              onTool: setTool,
              onColor: setColor,
              onWeight: setWeight,
              onMosaicBlock: setMosaicBlock,
              onFontSize: setFontSize,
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
                  toast('贴图失败', 'warn');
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
