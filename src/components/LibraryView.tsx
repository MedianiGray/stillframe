import { errText } from '../lib/errors';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Download, Package, Trash2, Upload, X } from 'lucide-react';
import { getShot, listShots, deleteShot, clearShots, putShot } from '../lib/storage';
import { archiveName, buildArchiveAsync, readArchive } from '../lib/archive';
import { copyBlobToClipboard, timestampName } from '../lib/image';
import { describeSave, saveBlob } from '../lib/save';
import type { ShotMeta, ShotRecord } from '../lib/types';
import { useToast } from './Toasts';
import { useLang, useT } from '../lib/i18n';

/** 图库里显示的"月/日 时:分"：两种语言都走纯数字，不靠 toLocaleString 再切字符串。 */
function stampOf(createdAt: number): string {
  const d = new Date(createdAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface LibraryViewProps {
  refreshKey: number;
  onOpenCapture: () => void;
}

export function LibraryView({ refreshKey, onOpenCapture }: LibraryViewProps) {
  const toast = useToast();
  const tt = useT();
  const lang = useLang();
  const [items, setItems] = useState<ShotMeta[]>([]);
  const [selected, setSelected] = useState<ShotRecord | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  // 图库攒到几十张以后，找一张靠肉眼扫；QQ 的历史列表带类型切换，
  // 这里补一个更朴素的口径：按类型筛 + 按取字内容/日期搜。
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | ShotMeta['kind']>('all');
  // 导入/导出都要把整库的 blob 读一遍，慢的时候按钮得锁住，不然连点两下会打两份。
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setItems(await listShots());
    } catch (error) {
      toast(errText(error, tt('libLoadFailed')), 'warn');
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!selected) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(selected.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [selected]);

  const open = async (id: string) => {
    const record = await getShot(id);
    if (record) setSelected(record);
  };

  const exportAll = async () => {
    if (items.length === 0) return;
    setBusy(true);
    try {
      const records: ShotRecord[] = [];
      for (const item of items) {
        const record = await getShot(item.id);
        if (record) records.push(record);
      }
      const blob = await buildArchiveAsync(records);
      // 走统一保存出口：桌面壳会弹系统保存框（WebView2 里 <a download> 没人接，
      // 直接下载点了不出文件），网页端仍退回浏览器下载。
      const result = await saveBlob(blob, archiveName(), 'manual');
      if (result.ok) {
        toast(
          result.path
            ? tt('libExportedTo', { n: records.length, path: result.path })
            : tt('libExported', { n: records.length }),
          'ok',
        );
      } else {
        toast(describeSave(result), 'warn');
      }
    } catch (error) {
      toast(errText(error, tt('libExportFailed')), 'warn');
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    setBusy(true);
    try {
      const { shots, missing } = await readArchive(file);
      for (const shot of shots) await putShot(shot);
      setSelected(null);
      await load();
      toast(
        missing > 0
          ? tt('libImportedPartial', { n: shots.length, m: missing })
          : tt('libImported', { n: shots.length }),
        missing > 0 ? 'warn' : 'ok',
      );
    } catch (error) {
      toast(errText(error, tt('libImportFailed')), 'warn');
    } finally {
      setBusy(false);
    }
  };

  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);

  const needle = query.trim().toLowerCase();
  const shown = items.filter((item) => {
    if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
    if (!needle) return true;
    const stamp = stampOf(item.createdAt);
    return (item.text ?? '').toLowerCase().includes(needle) || stamp.includes(needle) || String(item.createdAt).includes(needle);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-600/50 px-5 py-3">
        <div className="flex items-baseline gap-3">
          <span className="label">{tt('libLocal')}</span>
          <span className="font-mono text-[11px] text-muted">
            {tt('libCount', { n: items.length, mb: (totalBytes / 1024 / 1024).toFixed(1) })}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tt('libSearch')}
            aria-label={tt('libSearch')}
            data-testid="lib-search"
            className="w-[220px] border border-ink-600 bg-ink-850 px-2 py-1.5 text-[12px] text-paper placeholder:text-muted focus:border-amber/70 focus:outline-none"
          />
          {(['all', 'image', 'video'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className={`border px-2 py-1.5 font-mono text-[11px] uppercase tracking-wide ${
                kindFilter === kind
                  ? 'border-amber/70 bg-amber/10 text-amber'
                  : 'border-ink-600 text-muted hover:text-paper'
              }`}
              aria-pressed={kindFilter === kind}
              data-testid={`lib-kind-${kind}`}
              onClick={() => setKindFilter(kind)}
            >
              {kind === 'all' ? tt('libFilterAll') : kind === 'image' ? tt('libFilterImage') : tt('libFilterVideo')}
            </button>
          ))}
          <button
            type="button"
            className="btn !py-1.5 text-[12px]"
            disabled={items.length === 0 || busy}
            title={tt('libExport')}
            data-testid="lib-export"
            onClick={() => void exportAll()}
          >
            <Package size={13} /> {tt('libExport')}
          </button>
          <button
            type="button"
            className="btn !py-1.5 text-[12px]"
            disabled={busy}
            title={tt('libImportHint')}
            data-testid="lib-import"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} /> {tt('libImport')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".stillframe,application/zip"
            className="hidden"
            data-testid="lib-import-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // 清空 value，同一个文件连着选两次也会再触发一次 onChange。
              event.target.value = '';
              if (file) void importFile(file);
            }}
          />
          <button
            type="button"
            className="btn !py-1.5 text-[12px]"
            disabled={items.length === 0}
            onClick={async () => {
              if (!window.confirm(tt('libClearConfirm'))) return;
              await clearShots();
              setSelected(null);
              await load();
              toast(tt('libCleared'), 'ok');
            }}
          >
            <Trash2 size={13} /> {tt('libClear')}
          </button>
          <button type="button" className="btn btn-accent !py-1.5 text-[12px]" onClick={onOpenCapture}>
            {tt('libGoCapture')}
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <div className="flex h-16 w-16 items-center justify-center border border-ink-600">
            <span className="font-mono text-[11px] text-muted">EMPTY</span>
          </div>
          <p className="text-[13px] text-muted">{tt('libEmpty')}</p>
          <button type="button" className="btn btn-accent" onClick={onOpenCapture}>
            {tt('libTryOne')}
          </button>
        </div>
      ) : (
        <div className="grid flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(180px,1fr))] content-start items-start gap-3 overflow-y-auto p-5">
          {shown.length === 0 ? (
            <div className="col-span-full flex flex-col items-center justify-center gap-3 py-16">
              <p className="text-[13px] text-muted">{tt('libNoMatch')}</p>
              <button
                type="button"
                className="btn !py-1.5 text-[12px]"
                onClick={() => {
                  setQuery('');
                  setKindFilter('all');
                }}
              >
                {tt('libClearFilter')}
              </button>
            </div>
          ) : null}
          {shown.map((item) => (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              aria-label={tt('libOpen')}
              // 卡片本体不能再用 <button>：右上角"删除这张"是嵌在里面的第二个按钮，
              // 交互元素套交互元素，点删除会被外层吞掉（实测点了只打开预览、没删掉）。
              className="group relative flex cursor-pointer flex-col border border-ink-600/60 bg-ink-850 text-left transition-colors hover:border-amber/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber"
              onClick={() => open(item.id)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                void open(item.id);
              }}
            >
              <div className="flex h-[120px] items-center justify-center overflow-hidden bg-ink-900">
                {item.thumb ? (
                  <img src={item.thumb} alt="" className="h-full w-full object-cover opacity-90" />
                ) : (
                  <span className="font-mono text-[10px] text-muted">{item.kind === 'video' ? 'VIDEO' : 'IMAGE'}</span>
                )}
              </div>
              <span
                role="button"
                tabIndex={0}
                aria-label={tt('libDeleteCard')}
                title={tt('libDeleteCard')}
                className="absolute right-1 top-1 z-10 flex h-6 w-6 items-center justify-center border border-ink-600 bg-ink-900/85 text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-paper focus-visible:opacity-100"
                onClick={async (event) => {
                  event.stopPropagation();
                  await deleteShot(item.id);
                  if (selected?.id === item.id) setSelected(null);
                  await load();
                  toast(tt('libDeleted'), 'ok');
                }}
                onKeyDown={async (event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  event.stopPropagation();
                  await deleteShot(item.id);
                  if (selected?.id === item.id) setSelected(null);
                  await load();
                  toast(tt('libDeleted'), 'ok');
                }}
              >
                <Trash2 size={12} />
              </span>
              <div className="flex items-center justify-between border-t border-ink-600/60 px-2 py-1.5">
                <span className="font-mono text-[10px] text-muted">{stampOf(item.createdAt)}</span>
                <span className="font-mono text-[10px] text-muted">{(item.bytes / 1024).toFixed(0)}K</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {selected && url ? (
        <div className="absolute inset-0 z-40 flex bg-ink-950/70">
          <div className="ml-auto flex w-[520px] flex-col border-l border-ink-600 bg-ink-900">
            <div className="flex items-center justify-between border-b border-ink-600 px-4 py-2.5">
              <span className="font-mono text-[11px] text-muted">
                {selected.kind.toUpperCase()} · {selected.width} × {selected.height}
              </span>
              <button type="button" className="text-muted hover:text-paper" onClick={() => setSelected(null)} aria-label={tt('libClose')}>
                <X size={15} />
              </button>
            </div>

            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-ink-950 p-4">
              {selected.kind === 'video' ? (
                <video src={url} controls className="max-h-full max-w-full" />
              ) : (
                <img src={url} alt="" className="max-h-full max-w-full" />
              )}
            </div>

            {selected.text ? (
              <div className="max-h-[140px] overflow-y-auto border-t border-ink-600 p-3">
                <span className="label">{tt('libAttachedText')}</span>
                <p className="mt-1 whitespace-pre-wrap text-[12px] leading-5 text-paper/80">{selected.text}</p>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-1.5 border-t border-ink-600 p-3">
              <button
                type="button"
                className="btn btn-accent"
                onClick={async () => {
                  try {
                    await copyBlobToClipboard(selected.blob);
                    toast(tt('libCopied'), 'ok');
                  } catch {
                    toast(tt('libCopyUnsupported'), 'warn');
                  }
                }}
              >
                <Copy size={14} /> {tt('libCopy')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const result = await saveBlob(
                    selected.blob,
                    timestampName('stillframe', selected.kind === 'video' ? 'webm' : 'png'),
                    'manual',
                  );
                  toast(describeSave(result), result.ok ? 'ok' : 'warn');
                }}
              >
                <Download size={14} /> {tt('libDownload')}
              </button>
              <button
                type="button"
                className="btn col-span-2"
                onClick={async () => {
                  await deleteShot(selected.id);
                  setSelected(null);
                  await load();
                  toast(tt('libDeleted'), 'ok');
                }}
              >
                <Trash2 size={14} /> {tt('libDeleteOne')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
