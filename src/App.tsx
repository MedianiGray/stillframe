import { errText } from './lib/errors';
import { useEffect, useState } from 'react';
import { AlertTriangle, Keyboard, X } from 'lucide-react';
import { Rail } from './components/Rail';
import { TopBar } from './components/TopBar';
import { CaptureWorkspace } from './components/CaptureWorkspace';
import { LibraryView } from './components/LibraryView';
import { SettingsView } from './components/SettingsView';
import { PinLayer, type PinItem } from './components/PinLayer';
import { loadSettings, saveSettings } from './lib/settings';
import { hostKind, nativeHotkeyStatus, nativeOpenQuick, nativePin, onHostEvent } from './lib/desktop';
import { QQ_TEXT } from './lib/qqspec';
import { useToast } from './components/Toasts';
import type { Settings } from './lib/settings';
import type { ToolMode, ViewId } from './lib/types';
import { MODE_LABEL as MODE_KEY, modeText, setLang, t, useLang, useT } from './lib/i18n';

const PIN_LIMIT = 20;

/** 热键没抢到时用当前语言点名，别让用户面对一个裸模式名。 */
const modeLabel = (mode: string, lang: 'zh' | 'en'): string =>
  mode in MODE_KEY ? t(MODE_KEY[mode as keyof typeof MODE_KEY], lang) : mode;

interface HotkeyIssue {
  mode: string;
  keys: string;
}

const TITLES = (mode: ToolMode, lang: 'zh' | 'en') => {
  const text = modeText(mode, lang);
  return { title: text.heading, subtitle: text.subtitle };
};

export default function App() {
  const toast = useToast();
  const tt = useT();
  const [view, setView] = useState<ViewId>('capture');  const [mode, setMode] = useState<ToolMode>('snap');
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [pins, setPins] = useState<PinItem[]>([]);
  const [libraryKey, setLibraryKey] = useState(0);
  const [autoStart, setAutoStart] = useState<{ mode: ToolMode; tick: number }>({ mode: 'snap', tick: 0 });
  // 全局热键被别的截图工具先注册时，桌面壳会上报：静默失效比报错更糟。
  const [hotkeyIssues, setHotkeyIssues] = useState<HotkeyIssue[]>([]);
  // 主键被占、壳自己改走备用键（Ctrl+Shift+X）时，把「现在按哪个」说清楚。
  const [hotkeyRemaps, setHotkeyRemaps] = useState<HotkeyIssue[]>([]);
  const lang = useLang();

  // 界面语言跟着设置走：设置面板切了之后，订阅 i18n 的组件一起重渲染
  useEffect(() => {
    setLang(settings.lang);
  }, [settings.lang]);

  const bumpLibrary = () => setLibraryKey((n) => n + 1);

  // 桌面壳的全局热键与快捷浮窗都通过事件唤前端：切到对应模式，直接开拍。
  useEffect(() => {
    let disposed = false;
    const offs: Array<() => void> = [];

    const handle = (mode: string) => {
      if (!['snap', 'scroll', 'record', 'ocr', 'translate'].includes(mode)) return;
      setView('capture');
      setMode(mode as ToolMode);
      setAutoStart((prev) => ({ mode: mode as ToolMode, tick: prev.tick + 1 }));
    };

    const onConflict = (payload: string) => {
      const [mode, keys] = payload.split('|');
      if (!mode || !keys) return;
      setHotkeyIssues((prev) =>
        prev.some((item) => item.mode === mode && item.keys === keys)
          ? prev
          : [...prev, { mode, keys }],
      );
    };

    const onRemap = (payload: string) => {
      const [mode, keys] = payload.split('|');
      if (!mode || !keys) return;
      setHotkeyRemaps((prev) =>
        prev.some((item) => item.mode === mode && item.keys === keys)
          ? prev
          : [...prev, { mode, keys }],
      );
    };

    void Promise.all([
      onHostEvent('stillframe://shortcut', handle),
      onHostEvent('stillframe://quick', handle),
      onHostEvent('stillframe://shortcut-failed', onConflict),
      onHostEvent('stillframe://shortcut-remap', onRemap),
    ]).then((results) => {
      results.forEach((off) => {
        if (!off) return;
        if (disposed) off();
        else offs.push(off);
      });
    });

    return () => {
      disposed = true;
      offs.forEach((off) => off());
    };
  }, []);

  // 热键注册发生在 setup 里，通常早于这里的订阅；主动拉一次当前状态，
  // 否则「主键被占、已换备用键」这条关键信息永远到不了界面。
  useEffect(() => {
    void nativeHotkeyStatus().then((rows) => {
      if (!rows.length) return;
      setHotkeyRemaps(
        rows
          .filter((row) => row.state === 'fallback')
          .map((row) => ({ mode: row.mode, keys: row.keys })),
      );
      setHotkeyIssues(
        rows
          .filter((row) => row.state === 'unavailable')
          .map((row) => ({ mode: row.mode, keys: row.keys })),
      );
    });
  }, []);

  const header =
    view === 'capture'
      ? TITLES(mode, lang)
      : view === 'library'
        ? { title: t('libraryTitle', lang), subtitle: t('librarySubtitle', lang) }
        : { title: t('settingsTitle', lang), subtitle: t('settingsSubtitle', lang) };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-ink-950">
      <Rail
        view={view}
        mode={mode}
        onMode={(next) => setMode(next)}
        onView={(next) => setView(next)}
        busy={false}
        onQuick={hostKind() === 'tauri' ? () => void nativeOpenQuick() : undefined}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar mode={mode} title={header.title} subtitle={header.subtitle} />

        {hotkeyRemaps.length > 0 ? (
          <div className="flex items-center gap-2 border-b border-sky-400/20 bg-sky-400/[0.07] px-4 py-1.5 text-[11px] leading-none text-sky-200/85">
            <Keyboard className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {tt('hotkeyRemapHead')}
              {hotkeyRemaps
                .map((item) => `${modeLabel(item.mode, lang)} ${item.keys}`)
                .join('、')}
              {tt('hotkeyRemapTail')}
            </span>
            <button
              type="button"
              onClick={() => setHotkeyRemaps([])}
              className="ml-auto flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] text-sky-200/60 transition-colors hover:bg-white/10 hover:text-sky-100"
              title={tt('appGotIt')}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        {hotkeyIssues.length > 0 ? (
          <div className="flex items-center gap-2 border-b border-amber-400/20 bg-amber-400/[0.07] px-4 py-1.5 text-[11px] leading-none text-amber-200/85">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {tt('hotkeyAllTaken')}
              {hotkeyIssues
                .map((item) => `${modeLabel(item.mode, lang)} ${item.keys}`)
                .join('、')}
              {tt('hotkeyJump')}
            </span>
            <button
              type="button"
              onClick={() => setHotkeyIssues([])}
              className="ml-auto flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] text-amber-200/60 transition-colors hover:bg-white/10 hover:text-amber-100"
              title={tt('appGotIt')}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        <main className="relative flex min-h-0 flex-1">
          {view === 'capture' ? (
            <CaptureWorkspace
              key={mode}
              mode={mode}
              settings={settings}
              onMode={(next) => setMode(next)}
              autoStart={autoStart}
              onOpenSettings={() => setView('settings')}
              onPin={async (dataUrl, width, height) => {
                try {
                  const pinned = await nativePin(dataUrl, width, height);
                  if (pinned) return;
                } catch (error) {
                  // 桌面壳拒绝（例如到了 20 张上限）时如实提示，不再静默退回页内贴图。
                  toast(errText(error, QQ_TEXT.nailLimit), 'warn');
                  return;
                }
                setPins((prev) => {
                  if (prev.length >= PIN_LIMIT) {
                    toast(QQ_TEXT.nailLimit, 'warn');
                    return prev;
                  }
                  return [...prev, { id: `pin_${Date.now()}`, dataUrl, width, height }];
                });
              }}
              onLibraryChanged={bumpLibrary}
              pinCount={pins.length}
            />
          ) : null}

          {view === 'library' ? (
            <LibraryView refreshKey={libraryKey} onOpenCapture={() => setView('capture')} />
          ) : null}

          {view === 'settings' ? (
            <SettingsView
              settings={settings}
              onSave={(next) => {
                saveSettings(next);
                setSettings(next);
              }}
            />
          ) : null}
        </main>
      </div>

      <PinLayer pins={pins} onClose={(id) => setPins((prev) => prev.filter((pin) => pin.id !== id))} />
    </div>
  );
}
