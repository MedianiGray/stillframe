import {
  Crop,
  Images,
  Languages,
  PanelTop,
  ScanText,
  ScrollText,
  Settings as SettingsIcon,
  Video,
} from 'lucide-react';
import type { ToolMode, ViewId } from '../lib/types';
import { MODE_HINT, MODE_LABEL, t, useLang } from '../lib/i18n';

interface RailProps {
  view: ViewId;
  mode: ToolMode;
  onMode: (mode: ToolMode) => void;
  onView: (view: ViewId) => void;
  busy: boolean;
  /** 桌面壳：把常驻的快捷浮窗叫出来；浏览器端不显示。 */
  onQuick?: () => void;
}

const MODES: Array<{ id: ToolMode; icon: typeof Crop }> = [
  { id: 'snap', icon: Crop },
  { id: 'scroll', icon: ScrollText },
  { id: 'record', icon: Video },
  { id: 'ocr', icon: ScanText },
  { id: 'translate', icon: Languages },
];

export function Rail({ view, mode, onMode, onView, busy, onQuick }: RailProps) {
  const lang = useLang();
  return (
    <aside className="flex w-[56px] shrink-0 flex-col items-center border-r border-ink-600/50 bg-ink-900 py-3">
      <div className="mb-4 flex h-9 w-9 items-center justify-center border border-amber/40 bg-amber/10">
        <span className="font-mono text-[13px] font-bold text-amber">SF</span>
      </div>

      <nav className="flex flex-col items-center gap-1">
        {MODES.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            title={`${t(MODE_LABEL[id], lang)} · ${t(MODE_HINT[id], lang)}`}
            aria-label={t(MODE_LABEL[id], lang)}
            disabled={busy}
            className={`rail-btn ${view === 'capture' && mode === id ? 'rail-btn-active' : ''} disabled:opacity-40`}
            onClick={() => {
              onView('capture');
              onMode(id);
            }}
          >
            <Icon size={17} strokeWidth={1.7} />
          </button>
        ))}
      </nav>

      <div className="my-3 h-px w-6 bg-ink-600" />

      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          title={t('library', lang)}
          aria-label={t('library', lang)}
          className={`rail-btn ${view === 'library' ? 'rail-btn-active' : ''}`}
          onClick={() => onView('library')}
        >
          <Images size={17} strokeWidth={1.7} />
        </button>
        {onQuick ? (
          <button
            type="button"
            title={t('quickTip', lang)}
            aria-label={t('quick', lang)}
            className="rail-btn"
            onClick={onQuick}
          >
            <PanelTop size={17} strokeWidth={1.7} />
          </button>
        ) : null}
        <button
          type="button"
          title={t('settings', lang)}
          aria-label={t('settings', lang)}
          className={`rail-btn ${view === 'settings' ? 'rail-btn-active' : ''}`}
          onClick={() => onView('settings')}
        >
          <SettingsIcon size={17} strokeWidth={1.7} />
        </button>
      </div>

      <div className="mt-auto flex flex-col items-center gap-2">
        <span className="font-mono text-[9px] tracking-[0.18em] text-muted [writing-mode:vertical-rl]">
          STILLFRAME
        </span>
      </div>
    </aside>
  );
}
