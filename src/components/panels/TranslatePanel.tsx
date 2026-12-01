import { errText } from '../../lib/errors';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Copy, Languages, Settings2, Upload, X } from 'lucide-react';
import type { Settings } from '../../lib/settings';
import { recognizeImage } from '../../lib/ocr';
import { GLOSSARY_KEY, loadGlossary, parseGlossary, type Glossary } from '../../lib/glossary';
import { providerReady, translateText } from '../../lib/translate';
import { t, useLang } from '../../lib/i18n';
import { useToast } from '../Toasts';
import { useT } from '../../lib/i18n';

interface TranslatePanelProps {
  image: HTMLCanvasElement;
  settings: Settings;
  onClose: () => void;
  onOpenSettings: () => void;
}

const TARGETS: { id: string; zh: string; en: string }[] = [
  { id: 'zh', zh: '简体中文', en: 'Chinese (Simplified)' },
  { id: 'en', zh: 'English', en: 'English' },
  { id: 'ja', zh: '日本語', en: 'Japanese' },
  { id: 'ko', zh: '한국어', en: 'Korean' },
  { id: 'fr', zh: 'Français', en: 'French' },
  { id: 'de', zh: 'Deutsch', en: 'German' },
  { id: 'ru', zh: 'Русский', en: 'Russian' },
];

export function TranslatePanel({ image, settings, onClose, onOpenSettings }: TranslatePanelProps) {
  const uiLang = useLang();
  const toast = useToast();
  const tt = useT();
  const [source, setSource] = useState('');
  const [target, setTarget] = useState(settings.translateTarget || 'zh');
  const [translated, setTranslated] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [glossary, setGlossary] = useState<Glossary>(() => loadGlossary());
  const sourceRef = useRef<HTMLTextAreaElement | null>(null);
  const targetRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const syncLock = useRef(false);
  const unlockTimer = useRef<number | null>(null);
  /** 重译后要恢复的滚动比例；文本一换 scrollTop 会被浏览器的重新排版冲掉。 */
  const keepRatio = useRef<{ source: number; target: number } | null>(null);
  /**
   * 预览不走 dataURL：4K / 长图 encode 一次 PNG 要临时吃几百兆（和编辑台同一个坑），
   * 这里只需要左栏 300px 宽的那点像素，画布按显示尺寸直绘即可。
   */
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const ratio = Math.min(260 / image.width, 640 / image.height, 1);
    const w = Math.max(1, Math.round(image.width * ratio));
    const h = Math.max(1, Math.round(image.height * ratio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
  }, [image]);
  const ready = providerReady(settings);
  const glossaryCount = Object.keys(glossary).length;

  /**
   * 双栏同步滚动：按滚动比例对齐。
   * 锁不能用一帧就放：程序化赋值触发的 scroll 事件往往在下一帧之后才到，
   * 那时锁已开，两侧就会互相推、抖一下。改成 160ms 限时锁，重排期间都按住。
   */
  const syncScroll = (from: 'source' | 'target') => {
    if (syncLock.current) return;
    const fromEl = from === 'source' ? sourceRef.current : targetRef.current;
    const toEl = from === 'source' ? targetRef.current : sourceRef.current;
    if (!fromEl || !toEl) return;
    const fromMax = fromEl.scrollHeight - fromEl.clientHeight;
    const toMax = toEl.scrollHeight - toEl.clientHeight;
    if (fromMax <= 0 || toMax <= 0) return;
    syncLock.current = true;
    toEl.scrollTop = (fromEl.scrollTop / fromMax) * toMax;
    if (unlockTimer.current !== null) window.clearTimeout(unlockTimer.current);
    unlockTimer.current = window.setTimeout(() => {
      syncLock.current = false;
      unlockTimer.current = null;
    }, 160);
  };

  const ratioOf = (el: HTMLTextAreaElement | null) => {
    if (!el) return 0;
    const max = el.scrollHeight - el.clientHeight;
    return max > 0 ? el.scrollTop / max : 0;
  };

  /** 等 React 把新文本灌进 textarea 之后再按比例放回原位置，否则会被重排冲掉。 */
  const restoreRatios = (keep: { source: number; target: number }) => {
    syncLock.current = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        for (const [el, ratio] of [
          [sourceRef.current, keep.source],
          [targetRef.current, keep.target],
        ] as const) {
          if (!el) continue;
          const max = el.scrollHeight - el.clientHeight;
          el.scrollTop = max > 0 ? ratio * max : 0;
        }
        if (unlockTimer.current !== null) window.clearTimeout(unlockTimer.current);
        unlockTimer.current = window.setTimeout(() => {
          syncLock.current = false;
          unlockTimer.current = null;
        }, 160);
      });
    });
  };

  const importGlossary = async (file: File) => {
    const parsed = parseGlossary(await file.text());
    const count = Object.keys(parsed).length;
    if (count === 0) {
      toast(tt('tpNeedFormat'), 'warn');
      return;
    }
    const next = { ...glossary, ...parsed };
    setGlossary(next);
    localStorage.setItem(GLOSSARY_KEY, JSON.stringify(next));
    toast(tt('tpImported', { n: count }), 'ok');
  };

  const run = async () => {
    const keep = { source: ratioOf(sourceRef.current), target: ratioOf(targetRef.current) };
    setBusy(true);
    setTranslated('');
    try {
      setStage(t('trStageOcr', uiLang));
      const ocr = await recognizeImage(image, { lang: settings.ocrLang, langPath: settings.tessdataPath });
      setSource(ocr.text);
      if (!ocr.text) {
        toast(tt('tpNoText'), 'warn');
        return;
      }
      setStage(t('trStageTrans', uiLang));
      const result = await translateText(ocr.text, { ...settings, translateTarget: target }, glossary);
      setTranslated(result.text);
      restoreRatios(keep);
      toast(tt('tpDone', { p: result.provider }), 'ok');
    } catch (error) {
      toast(errText(error, tt('tpFailed')), 'warn');
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(tt('tpCopied'), 'ok');
    } catch {
      toast(tt('tpCopyFailed'), 'warn');
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="stage-grid flex w-[300px] shrink-0 items-center justify-center border-r border-ink-600/50 p-5">
        <canvas ref={previewRef} className="shadow-stage" aria-label={t('trPreviewAlt', uiLang)} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Languages size={14} className="text-amber" />
          <span className="label">{t('trTitle', uiLang)}</span>
          <select className="field !w-auto !py-1.5" value={target} onChange={(event) => setTarget(event.target.value)}>
            {TARGETS.map((item) => (
              <option key={item.id} value={item.id}>
                {t('trTo', uiLang)} {item[uiLang]}
              </option>
            ))}
          </select>
          {ready ? (
            <button type="button" className="btn btn-accent" disabled={busy} onClick={run}>
              {t('trRun', uiLang)} <ArrowRight size={14} />
            </button>
          ) : (
            <button type="button" className="btn btn-accent" onClick={onOpenSettings}>
              <Settings2 size={14} /> {t('trSetup', uiLang)}
            </button>
          )}
          {busy ? <span className="font-mono text-[11px] text-amber">{stage}</span> : null}
          <span className="mx-1 h-[14px] w-px bg-white/15" />
          <button type="button" className="btn btn-ghost !py-1.5" onClick={() => fileRef.current?.click()}>
            <Upload size={13} /> {t('trGlossary', uiLang)} {glossaryCount > 0 ? `· ${glossaryCount}` : ''}
          </button>
          {glossaryCount > 0 ? (
            <button
              type="button"
              className="font-mono text-[10px] text-muted hover:text-signal-warn"
              onClick={() => {
                setGlossary({});
                localStorage.removeItem(GLOSSARY_KEY);
                toast(tt('tpGlossaryCleared'), 'ok');
              }}
            >
              {t('trClear', uiLang)}
            </button>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.tsv,.txt,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void importGlossary(file);
            }}
          />
        </div>

        {!ready ? (
          <p className="mt-3 border-l-2 border-signal-warn/50 bg-ink-850 px-3 py-2 text-[12px] leading-5 text-muted">
            {t('trSetupBody', uiLang)}
          </p>
        ) : null}

        <div className="mt-4 grid min-h-0 flex-1 gap-3 md:grid-cols-2">
          <div className="flex min-h-0 flex-col border border-ink-600 bg-ink-850">
            <div className="flex items-center justify-between border-b border-ink-600 px-3 py-2">
              <span className="label">{t('trSource', uiLang)}</span>
              <button type="button" className="text-muted hover:text-paper" disabled={!source} onClick={() => copy(source)} aria-label={`${t('ocrCopy', uiLang)} ${t('trSource', uiLang)}`}>
                <Copy size={13} />
              </button>
            </div>
            <textarea
              ref={sourceRef}
              className="min-h-[180px] flex-1 resize-none bg-transparent p-3 text-[13px] leading-6 text-paper/85 outline-none"
              value={source}
              placeholder={t('trSourcePh', uiLang)}
              onChange={(event) => setSource(event.target.value)}
              onScroll={() => syncScroll('source')}
            />
          </div>

          <div className="flex min-h-0 flex-col border border-ink-600 bg-ink-850">
            <div className="flex items-center justify-between border-b border-ink-600 px-3 py-2">
              <span className="label">{t('trTarget', uiLang)}</span>
              <button type="button" className="text-muted hover:text-paper" disabled={!translated} onClick={() => copy(translated)} aria-label={`${t('ocrCopy', uiLang)} ${t('trTarget', uiLang)}`}>
                <Copy size={13} />
              </button>
            </div>
            <textarea
              ref={targetRef}
              className="min-h-[180px] flex-1 resize-none bg-transparent p-3 text-[13px] leading-6 text-paper outline-none"
              value={translated}
              placeholder={t('trTargetPh', uiLang)}
              onChange={(event) => setTranslated(event.target.value)}
              onScroll={() => syncScroll('target')}
            />
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between">
          <span className="font-mono text-[10px] text-muted">
            {settings.translateProvider === 'none'
              ? t('trNoProvider', uiLang)
              : `${t('trProvider', uiLang)} · ${settings.translateProvider}`}
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            <X size={14} /> {t('trBack', uiLang)}
          </button>
        </div>
      </div>
    </div>
  );
}
