import { errText } from '../../lib/errors';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileDown, Languages, ScanText, Save, X } from 'lucide-react';
import type { Settings } from '../../lib/settings';
import { recognizeImage } from '../../lib/ocr';
import { detectContent } from '../../lib/intent';
import { hostKind, nativeTessdata } from '../../lib/desktop';
import { makeThumbnail, timestampName } from '../../lib/image';
import { describeSave, saveBlob } from '../../lib/save';
import { paragraphsToMarkdown } from '../../lib/markdown';
import { putShot } from '../../lib/storage';
import { t, useLang, useT, type Lang } from '../../lib/i18n';
import { useToast } from '../Toasts';

interface OcrPanelProps {
  image: HTMLCanvasElement;
  settings: Settings;
  onClose: () => void;
  onSaved: () => void;
  /** 带着同一张图转去译屏；识别结果已在本面板展示，翻译面板会再跑一次本地 OCR。 */
  onTranslate?: () => void;
}

const LANGS: { id: string; zh: string; en: string }[] = [
  { id: 'chi_sim+eng', zh: '中文 + 英文', en: 'Chinese + English' },
  { id: 'eng', zh: '仅英文', en: 'English only' },
  { id: 'chi_sim', zh: '仅中文', en: 'Chinese only' },
  { id: 'jpn', zh: '日文', en: 'Japanese' },
];

/** tesseract 的状态是英文枚举，面板上直接摊给用户不好读，这里翻一层。 */
const STATUS_TEXT: Record<string, { zh: string; en: string }> = {
  'loading tesseract core': { zh: '加载识别内核', en: 'Loading OCR core' },
  'initializing tesseract': { zh: '初始化识别引擎', en: 'Starting OCR engine' },
  'loading language traineddata': { zh: '首次下载语言包（约 1.7MB）', en: 'Fetching language data (about 1.7 MB, first run only)' },
  'initializing api': { zh: '准备识别接口', en: 'Warming up the API' },
  'recognizing text': { zh: '正在识别文字', en: 'Recognising text' },
};

const statusText = (state: string, lang: Lang): string => STATUS_TEXT[state]?.[lang] ?? state;

export function OcrPanel({ image, settings, onClose, onSaved, onTranslate }: OcrPanelProps) {
  const uiLang = useLang();
  const toast = useToast();
  const tt = useT();
  const [lang, setLang] = useState(settings.ocrLang || 'chi_sim+eng');
  const [text, setText] = useState('');
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'flow' | 'para'>('flow');
  const [confidence, setConfidence] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const autoRanRef = useRef(false);
  const preview = useMemo(() => image.toDataURL('image/png'), [image]);
  // 识别结果一出来就说清楚「这是什么」，并预选一个动作；判读随编辑实时更新。
  const read = useMemo(() => detectContent(text, uiLang), [text, uiLang]);

  const run = async () => {
    setBusy(true);
    setError('');
    setProgress(0);
    setStatus(tt('ocrPhasePrepare'));
    try {
      const result = await recognizeImage(image, {
        lang,
        langPath: settings.tessdataPath,
        // 桌面壳内置了语言包：离线也能取字，不依赖 WebView 的网络栈。
        loadGzBase64: hostKind() === 'tauri' ? (code) => nativeTessdata(code) : undefined,
        onProgress: (value, state) => {
          setProgress(Math.round(value * 100));
          setStatus(statusText(state, uiLang));
        },
      });
      setText(result.text);
      setParagraphs(result.paragraphs);
      setConfidence(result.confidence);
      toast(result.text ? tt('ocrDoneCount', { n: result.paragraphs.length }) : tt('ocrEmpty'), result.text ? 'ok' : 'warn');
    } catch (error) {
      const message = errText(error, tt('ocrFailHint'));
      // 页面上只留一句话，原始错误打进控制台，排查时不用猜
      console.debug(tt('ocrLogFail'), error);
      setError(message);
      toast(message, 'warn');
    } finally {
      setBusy(false);
      setStatus('');
    }
  };

  // 系统截图的取字是「框完立刻出字」，不该再让用户点一次识别：进面板即自动跑一次。
  useEffect(() => {
    if (autoRanRef.current) return;
    autoRanRef.current = true;
    void run();
    // 仅首帧自动识别，换语言由用户点「识别」触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast(tt('ocrCopiedText'), 'ok');
    } catch {
      toast(tt('ocrCopyFailed'), 'warn');
    }
  };

  const exportDocs = async () => {
    // 以当前可编辑的内容为准：段落视图用聚好的段落，行视图保持逐行结构
    const source =
      viewMode === 'para' && paragraphs.length
        ? paragraphs
        : text
            .split('\n')
            .map((line) => line.trimEnd())
            .filter((line) => line.trim().length > 0);
    if (!source.length) return;
    const doc = paragraphsToMarkdown(source, {
      kind: read?.kind,
      footer: tt('ocrSourceName'),
    });
    const result = await saveBlob(
      new Blob([doc], { type: 'text/markdown;charset=utf-8' }),
      timestampName(tt('fileOcrPrefix'), 'md'),
      'manual',
    );
    if (result.ok) toast(tt('ocrExportMd', { n: source.length }), 'ok');
    else toast(describeSave(result), 'warn');
  };

  const save = async () => {
    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        image.toBlob((value) => (value ? resolve(value) : reject(new Error(tt('ocrExportFailed')))), 'image/png');
      });
      await putShot({
        id: `img_${Date.now()}`,
        kind: 'image',
        createdAt: Date.now(),
        width: image.width,
        height: image.height,
        bytes: blob.size,
        blob,
        text,
        thumb: makeThumbnail(image, 240),
      });
      onSaved();
      toast(tt('ocrSavedToLib'), 'ok');
    } catch {
      toast(tt('ocrSaveLibFailed'), 'warn');
    }
  };

  const applySuggested = () => {
    if (!read) return;
    if (read.suggest === 'translate' && onTranslate) {
      onTranslate();
      return;
    }
    // 没有译屏入口时退回复制，别让按钮点了像坏了。
    if (read.suggest === 'keep') {
      void save();
      return;
    }
    void copy();
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="stage-grid flex min-w-0 flex-1 items-center justify-center p-6">
        <img src={preview} alt={t('ocrPreviewAlt', uiLang)} className="max-h-full max-w-full shadow-stage" />
      </div>

      <aside className="flex w-[380px] shrink-0 flex-col border-l border-ink-600/50 bg-ink-900">
        <div className="border-b border-ink-600/50 p-4">
          <div className="flex items-center gap-2">
            <ScanText size={13} className="text-amber" />
            <span className="label">{t('ocrTitle', uiLang)}</span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <select className="field !py-1.5" value={lang} onChange={(event) => setLang(event.target.value)}>
              {LANGS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item[uiLang]}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-accent shrink-0" disabled={busy} onClick={run}>
              {t('ocrRun', uiLang)}
            </button>
          </div>
          {busy ? (
            <div className="mt-3">
              <div className="h-1 w-full bg-ink-700">
                <div className="h-1 bg-amber transition-all" style={{ width: `${Math.max(4, progress)}%` }} />
              </div>
              <p className="mt-1.5 font-mono text-[10px] text-muted">
                {status || t('ocrBusy', uiLang)} · {progress}%
              </p>
              {status === STATUS_TEXT['loading language traineddata'][uiLang] ? (
                <p className="mt-1 text-[10.5px] leading-4 text-muted">
                  {t('ocrFirstTip', uiLang)}
                </p>
              ) : null}
            </div>
          ) : null}
          {confidence !== null ? (
            <p className="mt-2 font-mono text-[10px] text-muted">
              {t('ocrConfidence', uiLang)} {confidence.toFixed(1)}
            </p>
          ) : null}
          {error ? (
            <div className="mt-2 border-l-2 border-signal-warn/60 bg-ink-850 px-2 py-1.5">
              <p className="text-[11px] leading-4 text-signal-warn/90">{error}</p>
              <p className="mt-1 text-[10.5px] leading-4 text-muted">
                {t('ocrRetryTip', uiLang)}
              </p>
              <button type="button" className="mt-1.5 text-[11px] text-amber hover:underline" onClick={() => void run()}>
                {t('ocrRetry', uiLang)}
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col p-4">
          <div className="flex items-center justify-between">
            <span className="label">{t('ocrResult', uiLang)}</span>
            {paragraphs.length > 0 ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] ${viewMode === 'para' ? 'bg-amber/20 text-amber' : 'text-muted hover:text-paper'}`}
                  onClick={() => setViewMode('para')}
                >
                  {t('ocrPara', uiLang)}
                </button>
                <button
                  type="button"
                  className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] ${viewMode === 'flow' ? 'bg-amber/20 text-amber' : 'text-muted hover:text-paper'}`}
                  onClick={() => setViewMode('flow')}
                >
                  {t('ocrFlow', uiLang)}
                </button>
              </div>
            ) : null}
          </div>

          {read ? (
            <div className="mt-2 flex items-center gap-2 border-l-2 border-amber/50 bg-ink-850 px-2 py-1.5">
              <span className="shrink-0 font-mono text-[9.5px] uppercase tracking-wider text-muted">
                {t('ocrDetected', uiLang)}
              </span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-paper/85" title={read.summary}>
                {read.summary}
              </span>
              <button
                type="button"
                className="shrink-0 font-mono text-[10px] text-amber hover:underline"
                onClick={applySuggested}
                title={tt('ocrAdviceNote')}
              >
                {t('ocrApply', uiLang)}
                {uiLang === 'en' ? ' ' : ''}
                {read.actionLabel}
              </button>
            </div>
          ) : null}

          {viewMode === 'para' && paragraphs.length > 0 ? (
            <div className="mt-2 min-h-[200px] flex-1 space-y-1.5 overflow-auto border border-ink-600/40 bg-ink-950 p-2">
              {paragraphs.map((paragraph, index) => (
                <div
                  key={`${index}-${paragraph.slice(0, 8)}`}
                  className="group flex items-start gap-1.5 border-l border-amber/30 bg-ink-900/60 px-2 py-1.5"
                >
                  <span className="mt-0.5 shrink-0 font-mono text-[9px] text-muted">{index + 1}</span>
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[12.5px] leading-5 text-paper/85">
                    {paragraph}
                  </p>
                  <button
                    type="button"
                    className="shrink-0 font-mono text-[9px] text-muted opacity-0 transition group-hover:opacity-100 hover:text-paper"
                    onClick={() => {
                      void navigator.clipboard?.writeText(paragraph);
                      toast(tt('ocrCopiedPara', { i: index + 1 }), 'ok');
                    }}
                  >
                    {t('ocrCopy', uiLang)}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <textarea
              className="field mt-2 min-h-[200px] flex-1 resize-none !leading-6"
              placeholder={t('ocrPlaceholder', uiLang)}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-muted">
            <span>
              {text.length} {t('ocrChars', uiLang)}
              {paragraphs.length > 0 ? ` · ${paragraphs.length} ${t('ocrSegments', uiLang)}` : ''}
            </span>
            <span>{t('ocrLocal', uiLang)}</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            <button type="button" className="btn" disabled={!text} onClick={copy}>
              <Copy size={14} /> {t('ocrCopy', uiLang)}
            </button>
            <button type="button" className="btn" disabled={!text} onClick={save}>
              <Save size={14} /> {t('ocrSave', uiLang)}
            </button>
          </div>
          <button
            type="button"
            className="btn mt-1.5 w-full"
            disabled={!text}
            onClick={exportDocs}
            title={tt('ocrMdTip')}
          >
            <FileDown size={14} /> {t('ocrExport', uiLang)}
          </button>
          <button
            type="button"
            className="btn btn-accent mt-2 w-full"
            disabled={!text}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                toast(tt('ocrCopiedCollapsed'), 'ok');
                onClose();
              } catch {
                toast(tt('ocrCopyFailed'), 'warn');
              }
            }}
          >
            {t('ocrCopyClose', uiLang)}
          </button>
          <button type="button" className="btn btn-ghost mt-2 w-full" onClick={onClose}>
            <X size={14} /> {t('ocrBack', uiLang)}
          </button>
          {onTranslate ? (
            <button
              type="button"
              className="btn btn-ghost mt-1.5 w-full"
              onClick={() => {
                onTranslate();
              }}
            >
              <Languages size={14} /> {t('ocrToTranslate', uiLang)}
            </button>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
