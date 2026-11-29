import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 回归：桌面壳事件必须取 payload，不能把整条事件对象当字符串。
 *
 * Tauri 2 的回调拿到的是 { event, id, payload }。早先这里写的是
 * handler(String(payload))，得到恒定的 "[object Object]"，结果热键、托盘
 * 「截一张」、浮窗事件全被前端白名单拒掉，界面上表现为「按了没反应」。
 * 这个 bug 只靠手点是很难发现的，所以这里直接把内部回调抠出来喂一条真实形状的事件。
 */
describe('onHostEvent 解开 Tauri 2 的事件包装', () => {
  type Internals = {
    invoke: ReturnType<typeof vi.fn>;
    transformCallback: (cb: (event: unknown) => void) => number;
  };

  let callback: ((event: unknown) => void) | null = null;

  beforeEach(() => {
    callback = null;
    const internals: Internals = {
      invoke: vi.fn(async () => undefined),
      transformCallback: (cb) => {
        callback = cb;
        return 7;
      },
    };
    (globalThis as unknown as { window: unknown }).window = { __TAURI_INTERNALS__: internals };
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('收到 { event, id, payload } 时交给处理器的是 payload 本身', async () => {
    const { onHostEvent } = await import('../src/lib/desktop');
    const seen: string[] = [];
    await onHostEvent('stillframe://shortcut', (payload) => seen.push(payload));

    callback?.({ event: 'stillframe://shortcut', id: 3, payload: 'scroll' });
    expect(seen).toEqual(['scroll']);
  });

  it('载荷本身就是字符串时也照收（后端可能直接 emit 裸值）', async () => {
    const { onHostEvent } = await import('../src/lib/desktop');
    const seen: string[] = [];
    await onHostEvent('stillframe://shortcut-failed', (payload) => seen.push(payload));

    callback?.('snap|Ctrl+Alt+S');
    expect(seen).toEqual(['snap|Ctrl+Alt+S']);
  });

  it('没有载荷（null）时给空串，不给 "null" 字样', async () => {
    const { onHostEvent } = await import('../src/lib/desktop');
    const seen: string[] = [];
    await onHostEvent('stillframe://tray-hint', (payload) => seen.push(payload));

    callback?.({ event: 'stillframe://tray-hint', id: 4, payload: null });
    expect(seen).toEqual(['']);
  });
});
