import { errText } from '../lib/errors';
import { useEffect, useState } from 'react';
import { FolderOpen, Save, Trash2 } from 'lucide-react';
import type { Settings, TranslateProvider } from '../lib/settings';
import { autosaveSupported, chooseDirectory, clearDirectory, currentDirectoryName } from '../lib/autosave';
import {
  hostKind,
  isDesktop,
  nativeAppInfo,
  nativeAutostartEnabled,
  nativeDisplays,
  nativeSetAutostart,
  type HostDisplay,
  type HostInfo,
} from '../lib/desktop';
import { useToast } from './Toasts';
import { tp, useT, type MessageKey } from '../lib/i18n';

interface SettingsViewProps {
  settings: Settings;
  onSave: (next: Settings) => void;
}

const PROVIDERS: Array<{ id: TranslateProvider; label: MessageKey; hint: MessageKey }> = [
  { id: 'none', label: 'setProviderNone', hint: 'setProviderNoneHint' },
  { id: 'openai', label: 'setProviderOpenAI', hint: 'setProviderOpenAIHint' },
  { id: 'deepl', label: 'providerDeepLEnd', hint: 'setProviderDeepLHint' },
  { id: 'libre', label: 'providerLibreEnd', hint: 'setProviderLibreHint' },
];

export function SettingsView({ settings, onSave }: SettingsViewProps) {
  const toast = useToast();
  const tt = useT();
  const [draft, setDraft] = useState<Settings>(settings);
  const [dirName, setDirName] = useState<string | null>(currentDirectoryName());
  const desktopShell = hostKind() === 'tauri';
  const [host, setHost] = useState<HostInfo | null>(null);
  const [autostart, setAutostart] = useState(false);
  const [screens, setScreens] = useState<HostDisplay[]>([]);

  useEffect(() => {
    if (!desktopShell) return;
    void nativeAppInfo().then(setHost);
    void nativeAutostartEnabled().then(setAutostart);
    void nativeDisplays().then(setScreens);
  }, [desktopShell]);

  const toggleAutostart = async (next: boolean) => {
    try {
      await nativeSetAutostart(next);
      setAutostart(next);
      toast(next ? tt('setAutostartOn') : tt('setAutostartOff'), 'ok');
    } catch (error) {
      toast(errText(error, tt('setAutostartFailed')), 'warn');
      // 写失败就别假装成功，回读一次真实状态
      void nativeAutostartEnabled().then(setAutostart);
    }
  };

  const patch = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const pickDirectory = async () => {
    try {
      const name = await chooseDirectory();
      setDirName(name);
      toast(tt('setDirGranted', { name }), 'ok');
    } catch (error) {
      toast(errText(error, tt('setDirFailed')), 'warn');
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-[760px] space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-semibold text-paper">{tt('setTitle')}</h2>
            <p className="mt-1 text-[12px] text-muted">{tt('setSubtitle')}</p>
          </div>
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => {
              onSave(draft);
              // 这条 toast 要按「保存后的语言」出：刚把界面从中文切到英文的人，
              // 不应该先看到一句「设置已保存」再看到英文界面。
              toast(tp('setSaved', undefined, draft.lang), 'ok');
            }}
          >
            <Save size={14} /> {tt('setSave')}
          </button>
        </div>

        <section className="panel p-4">
          <span className="label">{tt('setOcrSection')}</span>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] text-muted">{tt('setOcrLang')}</span>
              <select className="field mt-1" value={draft.ocrLang} onChange={(event) => patch('ocrLang', event.target.value)}>
                <option value="chi_sim+eng">{tt('setOptChiEng')}</option>
                <option value="eng">{tt('setOptEngOnly')}</option>
                <option value="chi_sim">{tt('setOptChiOnly')}</option>
                <option value="jpn">{tt('setOptJa')}</option>
                <option value="kor">{tt('setOptKo')}</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] text-muted">{tt('setTessPath')}</span>
              <input
                className="field mt-1"
                value={draft.tessdataPath}
                onChange={(event) => patch('tessdataPath', event.target.value)}
                placeholder={tt('setTessPlaceholder')}
              />
            </label>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-muted">
            {tt('setTessNote')}
          </p>
        </section>

        <section className="panel p-4">
          <span className="label">{tt('setTranslateSection')}</span>
          <div className="mt-3 grid gap-2 sm:grid-cols-4">
            {PROVIDERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`border px-2.5 py-2 text-left text-[12px] transition-colors ${
                  draft.translateProvider === item.id
                    ? 'border-amber/70 bg-amber/10 text-amber'
                    : 'border-ink-600 text-muted hover:border-ink-500'
                }`}
                onClick={() => patch('translateProvider', item.id)}
              >
                {tt(item.label)}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted">
            {tt(PROVIDERS.find((item) => item.id === draft.translateProvider)?.hint ?? 'setProviderNoneHint')}
          </p>

          {draft.translateProvider !== 'none' ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11px] text-muted">{tt('setEndpoint')}</span>
                <input
                  className="field mt-1"
                  value={draft.translateEndpoint}
                  onChange={(event) => patch('translateEndpoint', event.target.value)}
                  placeholder={draft.translateProvider === 'openai' ? 'https://api.xxx.com/v1' : 'https://api-free.deepl.com/v2/translate'}
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-muted">{tt('setKey')}</span>
                <input
                  className="field mt-1"
                  type="password"
                  value={draft.translateKey}
                  onChange={(event) => patch('translateKey', event.target.value)}
                  placeholder="sk-..."
                />
              </label>
              {draft.translateProvider === 'openai' ? (
                <label className="block">
                  <span className="text-[11px] text-muted">{tt('setModel')}</span>
                  <input
                    className="field mt-1"
                    value={draft.translateModel}
                    onChange={(event) => patch('translateModel', event.target.value)}
                    placeholder="gpt-4o-mini"
                  />
                </label>
              ) : null}
              <label className="block">
                <span className="text-[11px] text-muted">{tt('setTargetLang')}</span>
                <select className="field mt-1" value={draft.translateTarget} onChange={(event) => patch('translateTarget', event.target.value)}>
                  <option value="zh">{tt('setOptZh')}</option>
                  <option value="en">English</option>
                  <option value="ja">日本語</option>
                  <option value="ko">한국어</option>
                  <option value="fr">Français</option>
                  <option value="de">Deutsch</option>
                  <option value="ru">Русский</option>
                </select>
              </label>
            </div>
          ) : null}
          <p className="mt-2 text-[11px] leading-5 text-muted">
            {tt('setKeyNote')}
          </p>
        </section>

        <section className="panel p-4">
          <span className="label">{tt('setLangSection')}</span>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] text-muted">{tt('setLangLabel')}</span>
              <select
                className="field mt-1"
                data-testid="settings-lang"
                value={draft.lang}
                onChange={(event) => patch('lang', event.target.value as 'zh' | 'en')}
              >
                <option value="zh">{tt('setOptLangZh')}</option>
                <option value="en">English</option>
              </select>
              <span className="mt-1 block text-[11px] leading-5 text-muted">
                {tt('setLangNote')}
              </span>
            </label>
          </div>
        </section>

        <section className="panel p-4">
          <span className="label">{tt('setExportSection')}</span>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] text-muted">{tt('setImageFormat')}</span>
              <select
                className="field mt-1"
                value={draft.imageFormat}
                onChange={(event) => patch('imageFormat', event.target.value as 'png' | 'jpeg')}
              >
                <option value="png">{tt('setOptPng')}</option>
                <option value="jpeg">{tt('setOptJpeg')}</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] text-muted">{tt('setJpegQuality', { q: Math.round(draft.jpegQuality * 100) })}</span>
              <input
                type="range"
                min={0.5}
                max={1}
                step={0.02}
                value={draft.jpegQuality}
                className="mt-3 w-full accent-amber"
                onChange={(event) => patch('jpegQuality', Number(event.target.value))}
              />
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-600 pt-3">
            {isDesktop() ? null : (
              <button type="button" className="btn" onClick={pickDirectory} disabled={!autosaveSupported()}>
                <FolderOpen size={14} /> {tt('setPickDir')}
              </button>
            )}
            {dirName ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  clearDirectory();
                  setDirName(null);
                  toast(tt('setDirRevoked'), 'ok');
                }}
              >
                <Trash2 size={13} /> {tt('setRevokeBtn', { name: dirName ?? '' })}
              </button>
            ) : null}
            <label className="flex items-center gap-2 text-[12px] text-muted">
              <input
                type="checkbox"
                className="accent-amber"
                checked={draft.autoSaveEnabled}
                onChange={(event) => patch('autoSaveEnabled', event.target.checked)}
              />
              {isDesktop() ? tt('setAutoSaveDesktop') : tt('setAutoSaveBrowser')}
            </label>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-muted">
            {isDesktop()
              ? tt('setAutoSaveDesktopNote')
              : tt('setAutoSaveBrowserNote')}
          </p>
        </section>

        {desktopShell ? (
          <section className="panel p-4">
            <span className="label">{tt('setDesktopSection')}</span>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px] text-paper/75">
              <span>{tt('setVersion', { v: host?.version ?? '—' })}</span>
              <span className="break-all font-mono text-[10px] text-muted">{host?.exe}</span>
            </div>
            <label className="mt-3 flex items-center gap-2 text-[12px] text-muted">
              <input
                type="checkbox"
                className="accent-amber"
                checked={autostart}
                onChange={(event) => void toggleAutostart(event.target.checked)}
              />
              {tt('setAutostartNote')}
            </label>
            <p className="mt-2 text-[11px] leading-5 text-muted">
              {tt('setTrayNote')}
              {tt('setTrayFallback')}
            </p>
            <div className="mt-3 border-t border-white/10 pt-3">
              <span className="label">{tt('setDisplays')}</span>
              {screens.length === 0 ? (
                <p className="mt-1 text-[11px] text-muted">{tt('setNoDisplays')}</p>
              ) : (
                <ul className="mt-1 space-y-0.5 font-mono text-[10.5px] text-muted">
                  {screens.map((screen) => (
                    <li key={screen.id}>
                      #{screen.id} {screen.name || tt('setDisplayName')} · {screen.width}×{screen.height}
                      {screen.scale !== 1 ? ` @${Math.round(screen.scale * 100)}%` : ''}
                      {screen.primary ? ` · ${tt('setPrimary')}` : ''} · ({screen.x}, {screen.y})
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-[11px] leading-5 text-muted">
                {tt('setDisplayNote')}
              </p>
            </div>
          </section>
        ) : null}

        <section className="panel p-4">
          <span className="label">{tt('setAbout')}</span>
          <p className="mt-2 text-[12px] leading-6 text-paper/75">
            {tt('setAboutBlurb')}
            {tt('setAboutNote')}
          </p>
          <p className="mt-2 font-mono text-[10px] text-muted">MIT License · {host?.version ?? '0.1.0'}</p>
        </section>
      </div>
    </div>
  );
}
