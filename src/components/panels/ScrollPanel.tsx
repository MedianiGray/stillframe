import { errText } from '../../lib/errors';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownUp,
  ArrowRightLeft,
  Check,
  Copy,
  Images,
  Info,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Share2,
  X,
} from 'lucide-react';
import type { Rect } from '../../lib/types';
import type { ScreenSession } from '../../lib/capture';
import { grabRegion } from '../../lib/capture';
import { stitchHorizontal, stitchSequence, stitchVertical } from '../../lib/stitch';
import {
  isFlatFrame,
  judgeScroll,
  sampledDifference,
  shadowsCapture,
  wheelNotches,
  type ScrollSample,
} from '../../lib/autoscroll';
import { hostKind, nativeCaptureRegion, nativeCaptureScreen, nativeGhostSelf, nativeHideSelf, nativeScroll, nativeSelfRect, nativeShowSelf, nativeWindowAt } from '../../lib/desktop';
import { canvasFromFile, canvasToBlob, copyBlobToClipboard, timestampName } from '../../lib/image';
import { describeSave, saveBlob } from '../../lib/save';
import { useQqText, useT } from '../../lib/i18n';
import { useToast } from '../Toasts';

interface ScrollPanelProps {
  seed: HTMLCanvasElement;
  rect: Rect;
  session: ScreenSession;
  onClose: () => void;
  onFinish: (image: HTMLCanvasElement) => void;
}

const BTN =
  'flex h-[30px] w-[30px] items-center justify-center rounded-[2px] text-[#D6DBE0] transition-colors hover:bg-white/10 disabled:opacity-35';
const BTN_ON = 'bg-[#12B7F5]/22 text-[#5FD3FF] ring-1 ring-[#12B7F5]/60';

/**
 * 逐屏诊断（每帧的 diff / overlap / 画布高度）。
 *
 * 自动滚动是「注入 → 抓帧 → 判重叠」三段串起来的，出问题时界面只能显示一个最终结果，
 * 看不出是没滚、滚过头还是被判成到底。默认关（控制台不该有噪音），
 * 排障时在控制台执行 localStorage.setItem('sf-debug-scroll','1') 再刷新即可打开。
 */
const DEBUG_SCROLL = (() => {
  try {
    return localStorage.getItem('sf-debug-scroll') === '1';
  } catch {
    return false;
  }
})();

export function ScrollPanel({ seed, rect, session, onClose, onFinish }: ScrollPanelProps) {
  const toast = useToast();
  const [result, setResult] = useState<HTMLCanvasElement>(seed);
  const [frames, setFrames] = useState(1);
  const [lastOverlap, setLastOverlap] = useState<number | null>(null);
  const [manualOverlap, setManualOverlap] = useState('');
  const [direction, setDirection] = useState<'v' | 'h'>('v');
  const tt = useT();
  const qq = useQqText();
  const [autoScroll, setAutoScroll] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const holderRef = useRef<HTMLDivElement | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);
  const resultRef = useRef(seed);
  const runningRef = useRef(false);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    holder.replaceChildren(result);
    result.className = 'shadow-stage object-contain';
    result.style.width = 'auto';
    result.style.height = 'auto';
    result.style.maxWidth = '100%';
  }, [result]);

  // 卸载时别把自动滚动留在后台继续注入滚轮。
  useEffect(() => {
    return () => {
      runningRef.current = false;
    };
  }, []);

  const applyStitched = (canvas: HTMLCanvasElement, overlap: number) => {
    resultRef.current = canvas;
    setResult(canvas);
    setFrames((n) => n + 1);
    setLastOverlap(overlap);
  };

  /**
   * 导入多屏：把用户自己按顺序截的几屏（浏览器里没法自动滚，只能这样）自动接成一张。
   * 排序按文件名里的数字，不然 10 会排到 2 前面，接出来就断了。
   */
  const importScreens = async (files: FileList | null) => {
    if (!files || files.length < 2) {
      toast(tt('scrollImportTip'), 'warn');
      return;
    }
    setBusy(true);
    try {
      const list = Array.from(files).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
      );
      const pieces = await Promise.all(list.map((file) => canvasFromFile(file)));
      const merged = stitchSequence(pieces);
      if (!merged.canvas) {
        toast(tt('scrollImportFail', { n: merged.failedAt }), 'warn');
        return;
      }
      resultRef.current = merged.canvas;
      setResult(merged.canvas);
      setFrames(list.length);
      const lastOverlapPx = merged.overlaps[merged.overlaps.length - 1] ?? 0;
      setLastOverlap(lastOverlapPx);
      // 顶上的吸顶导航只留一条，说一声：用户看到图变短会怀疑少截了
      const topNote = merged.tops.some((px) => px > 0)
        ? ` · ${tt('scrollImportTop', { px: Math.max(...merged.tops) })}`
        : '';
      toast(tt('scrollImportDone', { n: list.length, px: lastOverlapPx }) + topNote, 'ok');
    } catch (error) {
      toast(errText(error, tt('scrollImportFail', { n: 1 })), 'warn');
    } finally {
      setBusy(false);
    }
  };

  const append = () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = grabRegion(session.video, rect);
      const manual = manualOverlap.trim() ? Number(manualOverlap) : undefined;
      const stitch = direction === 'v' ? stitchVertical : stitchHorizontal;
      const stitched = stitch(resultRef.current, next, { autoDetect: manual === undefined, overlap: manual });
      applyStitched(stitched.canvas, stitched.overlap);
      if (manual === undefined && stitched.overlap === 0) {
        toast(tt('scrollNoOverlap'), 'warn');
      } else {
        toast(tt('scrollStitched', { px: stitched.overlap }), 'ok');
      }
    } catch (error) {
      toast(errText(error, tt('scrollAppendFailed')), 'warn');
    } finally {
      setBusy(false);
    }
  };

  /** 隐藏自身 → 注入滚轮 → 抓帧拼接 → 判定，直到到底或该回退手动。 */
  const runAuto = async () => {
    if (busy || runningRef.current) return;
    if (hostKind() !== 'tauri') {
      toast(tt('scrollNeedShell'), 'warn');
      return;
    }
    if (direction !== 'v') {
      toast(tt('scrollVerticalOnly'), 'warn');
      return;
    }

    runningRef.current = true;
    setAutoScroll(true);
    setBusy(true);
    // 一档一档地滚：浏览器类应用的每档像素并不相同（CEF 常按「3 行」折算，比 50px 大），
    // 按整屏高度一次灌七八档会滚过头、找不到重叠。小步滚 + 没滚就叠加，稳得多。
    const notches = 1;
    let base = resultRef.current;
    let lastFrame = grabRegion(session.video, rect);
    const samples: ScrollSample[] = [];
    // 窗口藏起来的那几秒里，界面上的 toast 用户是看不见的：结果先记账，露脸后再报。
    let hidden = false;
    let ghosted = false;
    let outcome: { message: string; kind: 'ok' | 'warn' } | null = null;
    try {
      // 自身窗口是屏幕绝对坐标，选区是图内坐标，比较前要补上这块屏的原点（多屏时不是 0）。
      const self = await nativeSelfRect();
      const offset = session.origin ?? { x: 0, y: 0 };
      const overlaps = Boolean(self && shadowsCapture(self, rect, 8, offset));

      // 抓整屏的路线要求「自己不可见」，而 hide 与全透明都会让 WebView2 挂起、冻结主窗
      // JS：抓帧定时器一停，拿到的永远是隐藏前那一帧（自己的界面）。所以隐身只做一次，
      // 之后的每一帧都由本条流程自己按需现抓（见 fetchFrame），不再依赖页面内的定时器。
      // 先把自己变成看不见也点不到，再问命中测试底下是谁，才能问对人。
      if (self && overlaps) {
        ghosted = await nativeGhostSelf(true);
        if (!ghosted) {
          hidden = true;
          await nativeHideSelf();
        }
      }

      const centerX = rect.x + rect.w / 2 + offset.x;
      const centerY = rect.y + rect.h / 2 + offset.y;
      const hit = await nativeWindowAt(centerX, centerY).catch(() => null);
      const target = hit && hit.id ? hit : null;
      if (DEBUG_SCROLL) {
        console.info('[scroll] geom', JSON.stringify({
          rect,
          video: [session.video.width, session.video.height],
          origin: session.origin,
          self: self ? [self.x, self.y, self.width, self.height] : null,
          overlaps,
          ghosted,
          center: [centerX, centerY],
          target: target ? [target.id, target.title, target.x, target.y, target.width, target.height] : null,
        }));
      }

      const fetchFrame = async (): Promise<HTMLCanvasElement> => {
        // 一律按屏幕实时抓。窗口截图这条路实测不可用：GPU 合成的浏览器窗口
        // （Edge / Chromium / WebView2）抓回来的是缓存的旧位图，页面真滚了 200px，
        // 两次抓帧的 MD5 也完全一样。屏幕抓取是实时的，壳此时已隐身，选区底下是什么就抓什么。
        // 抓选区而不是整屏：整屏一帧实测 1.7–5.9 秒、传 1.4MB，逐屏累积就是分钟级。
        const region = await nativeCaptureRegion(
          rect.x + offset.x,
          rect.y + offset.y,
          rect.w,
          rect.h,
        ).catch(() => null);
        if (region) return region;
        const full = await nativeCaptureScreen().catch(() => null);
        if (full) {
          return grabRegion(full, { x: rect.x + offset.x, y: rect.y + offset.y, w: rect.w, h: rect.h });
        }
        return grabRegion(session.video, rect);
      };

      // 基准帧换成「此刻目标窗口真实的样子」：框选时的 seed 是全屏覆盖层拍的，带着自己的说明页。
      const beforeHide = lastFrame;
      lastFrame = await fetchFrame();
      // 窗口刚隐形、目标窗口刚被置前，画面可能还差一两帧：轮询到真的变了再当基准。
      for (let i = 0; i < 5; i += 1) {
        if (sampledDifference(beforeHide, lastFrame) > 0.02) break;
        await new Promise((r) => setTimeout(r, 240));
        lastFrame = await fetchFrame();
      }
      base = lastFrame;
      resultRef.current = base;
      setResult(base);
      setFrames(1);
      setLastOverlap(null);

      // 纯色选区里每一行都一样，任何偏移都会被「拼上」，会把同一张空图反复拼三十屏；
      // 先验一次，纯色就直接收手并说清原因，别给用户一张几万像素高的纯色图。
      if (isFlatFrame(base)) {
        outcome = {
          message: '选区内是一块纯色，没有可拼接的内容：确认目标窗口落在选区里，或换一块区域再试',
          kind: 'warn',
        };
        return;
      }

      // 一档 120 对浏览器类应用并不等于固定像素（CEF 按「3 行」折算），按整屏高度灌进去
      // 会滚过头、找不到重叠。这里直接注入原始 delta 并自适应：滚不动就加倍，
      // 滚过头（完全没有重叠）就减半，直到每步都留得下足够的重叠区。
      let delta = 40;
      for (let frame = 0; frame < 30 && runningRef.current; frame += 1) {
        // 滚轮要注到屏幕绝对坐标上：选区是图内坐标，得补上这块屏的原点。
        await nativeScroll(centerX, centerY, 1, target?.id, delta);
        // 让目标窗口滚稳；窗口截图是现抓的，不用等整屏定时器那一档。
        await new Promise((r) => setTimeout(r, 560));
        let next = await fetchFrame();
        // 刚置前的第一次注入常常被吃掉（窗口还没拿到焦点），画面一点没动：
        // 再补一次，最多三次；连续补不上才算「滚不动了」。
        let retries = 0;
        while (
          retries < 3 &&
          runningRef.current &&
          sampledDifference(lastFrame, next) < 0.02
        ) {
          delta = Math.min(240, delta * 2);
          retries += 1;
          await nativeScroll(centerX, centerY, 1, target?.id, delta);
          await new Promise((r) => setTimeout(r, 560));
          next = await fetchFrame();
        }
        const stitched = stitchVertical(base, next);
        samples.push({ overlap: stitched.overlap, difference: sampledDifference(lastFrame, next) });
        if (DEBUG_SCROLL) {
          console.info('[scroll] frame', JSON.stringify({
            i: frame,
            delta,
            diff: Number(sampledDifference(lastFrame, next).toFixed(4)),
            overlap: stitched.overlap,
            canvas: [base.width, base.height],
            retries,
            next: [next.width, next.height],
          }));
        }
        // 一步滚过了整个选区（没有任何重叠）时把步长减半，下一帧就能接上。
        if (stitched.overlap === 0 && sampledDifference(lastFrame, next) > 0.02) {
          delta = Math.max(15, Math.floor(delta / 2));
        }
        if (stitched.overlap > 0 && stitched.canvas.height > base.height) {
          base = stitched.canvas;
          applyStitched(base, stitched.overlap);
        }
        lastFrame = next;

        const verdict = judgeScroll(samples);
        if (verdict === 'end') {
          // 连一屏都没滚动，多半不是「到底了」，而是目标窗口根本不收这个滚轮消息
          // （Windows 11 记事本这类打包 / XAML 应用就是这样）。别把失败说成成功。
          outcome =
            samples.length <= 2
              ? {
                  message: tt('scrollNoResponse'),
                  kind: 'warn',
                }
              : { message: tt('scrollAtEnd', { n: samples.length }), kind: 'ok' };
          if (samples.length <= 2) setShowManual(true);
          break;
        }
        if (verdict === 'fallback') {
          setShowManual(true);
          outcome = {
            message: tt('scrollLostOverlap'),
            kind: 'warn',
          };
          break;
        }
      }
    } catch (error) {
      setShowManual(true);
      outcome = {
        message: tt('scrollAutoRetry', { err: errText(error, tt('scrollAutoFailed')) }),
        kind: 'warn',
      };
    } finally {
      runningRef.current = false;
      setAutoScroll(false);
      setBusy(false);
      if (hidden) {
        try {
          if (ghosted) {
            // 透明隐身失败的恢复是幂等的：再发一次 off 也不会把窗口弄坏。
            const restored = await nativeGhostSelf(false);
            if (!restored) await nativeShowSelf();
          } else {
            await nativeShowSelf();
          }
        } catch {
          // 恢复失败不该掩盖前面的结果，交给用户自己关窗。
        }
      }
      if (outcome) {
        const suffix =
          hidden && outcome.kind === 'ok' ? tt('scrollGhostNote') : '';
        toast(`${outcome.message}${suffix}`, outcome.kind);
      }
      if (DEBUG_SCROLL) {
        console.info('[scroll] done', JSON.stringify({
          frames: samples.length,
          base: [resultRef.current.width, resultRef.current.height],
          ghosted,
          hidden,
          outcome: outcome?.message ?? null,
        }));
      }
    }
  };

  const reset = () => {
    resultRef.current = seed;
    setResult(seed);
    setFrames(1);
    setLastOverlap(null);
  };

  const save = async () => {
    setBusy(true);
    try {
      const blob = await canvasToBlob(result, 'png');
      const saved = await saveBlob(blob, timestampName('stillframe-long', 'png'), 'manual');
      if (saved.ok) toast(tt('scrollSaved'), 'ok');
      else toast(describeSave(saved), saved.via === 'canceled' ? 'info' : 'warn');
    } catch (error) {
      toast(errText(error, tt('scrollSaveFailed')), 'warn');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    setBusy(true);
    try {
      const blob = await canvasToBlob(result, 'png');
      await copyBlobToClipboard(blob);
      toast(qq.copyDone, 'ok');
    } catch (error) {
      toast(errText(error, tt('scrollCopyFailed')), 'warn');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-ink-950">
      <div className="relative flex min-h-0 flex-1 items-start justify-center overflow-auto p-6 pb-16">
        <div ref={holderRef} className="flex w-full items-start justify-center" />
        <div className="pointer-events-none absolute left-4 top-3 flex items-center gap-2 font-mono text-[10px] tracking-wider text-muted">
          <span className="border border-white/10 bg-black/40 px-1.5 py-0.5 text-paper/70">{qq.longTool}</span>
          <span>
            {tt('scrollSize', { w: result.width, h: result.height, n: frames })}
          </span>
          {lastOverlap !== null ? <span className="text-muted">{tt('scrollOverlap', { px: lastOverlap })}</span> : null}
        </div>
      </div>

      {/* 网页宿主里没有滚轮注入能力，别只弹一句"去桌面端"就完事：给出能立刻用上的两条路 */}
      {hostKind() !== 'tauri' ? (
        <div className="pointer-events-none absolute bottom-[74px] left-1/2 w-[min(620px,92vw)] -translate-x-1/2">
          <div className="pointer-events-auto flex items-start gap-2 rounded-[3px] bg-[#1F2226]/95 px-2.5 py-2 text-[11px] leading-relaxed text-[#98A2AC] ring-1 ring-white/10">
            <Info size={13} strokeWidth={1.8} className="mt-[1px] shrink-0 text-[#5FD3FF]" />
            <span>
              {tt('scrollWebHint')}{' '}
              <a
                href="https://github.com/MedianiGray/stillframe/tree/master/extension"
                target="_blank"
                rel="noreferrer"
                className="text-[#5FD3FF] underline decoration-dotted underline-offset-2"
              >
                {tt('scrollImport')}
              </a>
            </span>
          </div>
        </div>
      ) : null}

      {/* QQ 长截图工具栏：方向选择 / 追加 / 自动滚动 / 手动重叠 / 导入多屏 / 编辑 / 转发 / 保存 / 退出 / 完成 */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2">
        <div className="flex items-center gap-0.5 rounded-[3px] bg-[#1F2226]/95 px-1.5 py-1 shadow-[0_6px_22px_rgba(0,0,0,0.45)] ring-1 ring-white/10">
          <button
            type="button"
            title={tt('scrollDirection')}
            className={`${BTN} ${direction === 'v' ? BTN_ON : ''}`}
            onClick={() => setDirection((d) => (d === 'v' ? 'h' : 'v'))}
          >
            {direction === 'v' ? <ArrowDownUp size={16} strokeWidth={1.7} /> : <ArrowRightLeft size={16} strokeWidth={1.7} />}
          </button>
          <button type="button" title={tt('scrollAppendOne')} className={`${BTN} bg-white/5`} disabled={busy} onClick={append}>
            <Plus size={16} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            title={autoScroll ? tt('scrollAutoScrolling') : tt('scrollAutoTitle')}
            className={`${BTN} ${autoScroll ? BTN_ON : ''}`}
            disabled={busy}
            onClick={() => void runAuto()}
          >
            <Layers size={16} strokeWidth={1.7} />
          </button>
          <button type="button" title={tt('scrollManualOverlap')} className={BTN} onClick={() => setShowManual((v) => !v)}>
            <RotateCcw size={16} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            title={tt('scrollImportTip')}
            className={`${BTN} bg-white/5`}
            disabled={busy}
            data-testid="scroll-import"
            onClick={() => importRef.current?.click()}
          >
            <Images size={16} strokeWidth={1.7} />
          </button>
          <input
            ref={importRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            data-testid="scroll-import-input"
            onChange={(event) => void importScreens(event.target.files)}
          />

          <span className="mx-1 h-[16px] w-px bg-white/15" />

          <button type="button" title={qq.ocrEdit} className={BTN} onClick={() => onFinish(result)}>
            <Pencil size={16} strokeWidth={1.7} />
          </button>
          <button type="button" title={qq.transfer} className={BTN} onClick={() => void copy()}>
            <Share2 size={16} strokeWidth={1.7} />
          </button>
          <button type="button" title={qq.saveTip} className={BTN} onClick={() => void save()}>
            <Save size={16} strokeWidth={1.7} />
          </button>

          <span className="mx-1 h-[16px] w-px bg-white/15" />

          <button type="button" title={qq.exitTip} className={BTN} onClick={onClose}>
            <X size={16} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            title={qq.transfer}
            className="ml-0.5 flex h-[30px] items-center gap-1 rounded-[2px] bg-[#12B7F5] px-2.5 text-[12px] font-medium text-[#04212E] hover:bg-[#3AC5FA]"
            onClick={() => {
              session.stop();
              onFinish(result);
            }}
          >
            <Check size={14} strokeWidth={2.2} />
            {qq.finish}
          </button>
        </div>

        {showManual ? (
          <div className="mt-1.5 flex items-center gap-2 rounded-[3px] bg-[#1F2226]/95 px-2 py-1.5 ring-1 ring-white/10">
            <span className="text-[11px] text-[#98A2AC]">{tt('scrollManualOverlap')}</span>
            <input
              className="w-[92px] rounded-[2px] border border-white/15 bg-black/30 px-1.5 py-1 font-mono text-[11px] text-white outline-none"
              inputMode="numeric"
              placeholder={tt('scrollAuto')}
              value={manualOverlap}
              onChange={(event) => setManualOverlap(event.target.value.replace(/[^\d]/g, ''))}
            />
            <span className="font-mono text-[11px] text-[#98A2AC]">px</span>
            <button type="button" className="text-[11px] text-[#5FD3FF]" onClick={reset}>
              {tt('scrollReset')}
            </button>
            <button type="button" className="text-[11px] text-[#98A2AC] hover:text-white" onClick={() => void copy()}>
              <Copy size={12} />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
