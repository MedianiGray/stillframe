import { expect, test } from '@playwright/test';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT_DIR = fileURLToPath(new URL('../extension', import.meta.url));
/**
 * 浏览器怎么选：本机没装 playwright 自带浏览器时用 CHROMIUM_PATH 指系统 chromium；
 * CI 里必须走 `channel: 'chromium'`——新版 Playwright 的 headless 默认起
 * chromium-headless-shell，那个壳不支持扩展，chrome://extensions 也是空的。
 */
const CHROMIUM = process.env.CHROMIUM_PATH || (existsSync(chromium.executablePath()) ? 'channel' : null);

/**
 * 扩展的整页长截只有真浏览器 + 真扩展环境能验：popup 要调 chrome.tabs.captureVisibleTab。
 * 这里用持久化上下文加载解压扩展，再把目标页做成 3000px 高的长页跑一遍。
 *
 * 注意：真机上扩展靠 activeTab 拿权限（点图标那一刻授权），测试里没有这个手势，
 * 所以把副本的 manifest 换成 host_permissions 再测——测的是抓帧与拼接逻辑，不是授权路径。
 */
test.describe('浏览器扩展整页长截', () => {
  test.skip(CHROMIUM === null, '本机与 CI 都没有 chromium，跳过扩展用例');

  test('滚屏抓帧 → 自动量重叠 → 拼成整页', async () => {
    const work = await mkdtemp(join(tmpdir(), 'stillframe-ext-'));
    const extCopy = join(work, 'extension');
    await cp(EXT_DIR, extCopy, { recursive: true });

    const manifest = JSON.parse(await readFile(join(extCopy, 'manifest.json'), 'utf8'));
    manifest.host_permissions = ['<all_urls>'];
    await writeFile(join(extCopy, 'manifest.json'), JSON.stringify(manifest, null, 2));

    const paragraphs = Array.from({ length: 60 }, (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：整页长截的测试正文，一段接一段。</p>`).join('');
    const tallPath = join(work, 'tall.html');
    await writeFile(tallPath, `<!doctype html><meta charset="utf-8"><title>长页</title><body style="margin:0">${paragraphs}</body>`);

    const ctx = await chromium.launchPersistentContext('', {
      headless: true,
      ...(CHROMIUM === 'channel' ? { channel: 'chromium' } : { executablePath: CHROMIUM as string }),
      viewport: { width: 900, height: 700 },
      args: [`--disable-extensions-except=${extCopy}`, `--load-extension=${extCopy}`],
    });

    try {
      const target = await ctx.newPage();
      await target.goto(`file://${tallPath}`);
      const docH = await target.evaluate(() => document.scrollingElement!.scrollHeight);
      expect(docH).toBeGreaterThan(700 * 3);

      // 扩展没有后台页，id 只能从 chrome://extensions 上读
      const probe = await ctx.newPage();
      await probe.goto('chrome://extensions');
      await probe.waitForTimeout(500);
      const extId = await probe.evaluate(() => {
        const mgr = document.querySelector('extensions-manager') as any;
        const items = mgr?.shadowRoot?.querySelector('extensions-item-list')?.shadowRoot?.querySelectorAll('extensions-item') || [];
        return items[0]?.id ?? null;
      });
      expect(extId).toBeTruthy();

      // popup 必须在独立窗口里跑，否则它自己是活动标签页，抓到的就是它自己
      await probe.goto(`chrome-extension://${extId}/popup.html`);
      await probe.evaluate(() => chrome.windows.create({ url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 420, height: 640 }));
      await probe.close();
      await target.waitForTimeout(600);
      const popup = ctx.pages().find((p) => p.url().includes('/popup.html'));
      expect(popup).toBeTruthy();

      await popup!.evaluate(() => document.getElementById('longshot')!.click());
      await expect
        .poll(async () => popup!.evaluate(() => document.getElementById('hint')!.textContent ?? ''), { timeout: 60_000 })
        .toContain('完成');

      const hint = await popup!.evaluate(() => document.getElementById('hint')!.textContent ?? '');
      expect(hint).not.toContain('没找到重叠');

      const size = await popup!.evaluate(() => {
        const canvas = document.getElementById('canvas') as HTMLCanvasElement;
        return { w: canvas.width, h: canvas.height };
      });
      // 拼接高度必须和文档高度一致（差几像素说明重叠算错、有重复带）
      expect(Math.abs(size.h - docH)).toBeLessThanOrEqual(2);

      // 抓完后页面要滚回原位，不能把用户丢在页面底部
      await expect.poll(() => target.evaluate(() => window.scrollY)).toBe(0);
    } finally {
      await ctx.close();
    }
  });
});
