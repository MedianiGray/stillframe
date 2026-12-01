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
 * 起一个装好扩展的浏览器，跑一次整页长截，把结果交回给用例断言。
 * 注意：真机上扩展靠 activeTab 拿权限（点图标那一刻授权），测试里没有这个手势，
 * 所以把副本 manifest 换成 host_permissions——测的是抓帧与拼接逻辑，不是授权路径。
 */
async function runCapture(html: string, options: { deviceScaleFactor?: number } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'stillframe-ext-'));
  const extCopy = join(work, 'extension');
  await cp(EXT_DIR, extCopy, { recursive: true });

  const manifest = JSON.parse(await readFile(join(extCopy, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  await writeFile(join(extCopy, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const tallPath = join(work, 'tall.html');
  await writeFile(tallPath, html);

  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    ...(CHROMIUM === 'channel' ? { channel: 'chromium' } : { executablePath: CHROMIUM as string }),
    viewport: { width: 900, height: 700 },
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
    args: [`--disable-extensions-except=${extCopy}`, `--load-extension=${extCopy}`],
  });

  try {
    const target = await ctx.newPage();
    await target.goto(`file://${tallPath}`);
    const docH = await target.evaluate(() => document.scrollingElement!.scrollHeight);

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

    const result = await popup!.evaluate(() => {
      const canvas = document.getElementById('canvas') as HTMLCanvasElement;
      const strip = canvas.getContext('2d')!.getImageData(0, 0, 1, Math.min(canvas.height, 400));
      return {
        hint: document.getElementById('hint')!.textContent ?? '',
        w: canvas.width,
        h: canvas.height,
        // 最左一列像素：用来数吸顶底色出现了多少行
        rows: Array.from(strip.data),
      };
    });

    // 抓完后页面要滚回原位，不能把用户丢在页面底部
    await expect.poll(() => target.evaluate(() => window.scrollY)).toBe(0);

    return { ...result, docH };
  } finally {
    await ctx.close();
  }
}

test.describe('浏览器扩展整页长截', () => {
  test.skip(CHROMIUM === null, '本机与 CI 都没有 chromium，跳过扩展用例');

  test('滚屏抓帧 → 自动量重叠 → 拼成整页', async () => {
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：整页长截的测试正文，一段接一段。</p>`,
    ).join('');
    const { hint, w, h, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><title>长页</title><body style="margin:0">${paragraphs}</body>`,
    );

    expect(docH).toBeGreaterThan(700 * 3);
    expect(hint).not.toContain('没找到重叠');
    expect(hint).not.toContain('吸顶');
    // 拼接高度必须和文档高度一致（差几像素说明重叠算错、有重复带）
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);
    expect(w).toBe(900);
  });

  test('吸顶导航只在结果里留一条，不随每屏重复', async () => {
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：带吸顶导航的正文。</p>`,
    ).join('');
    const header = `<header style="position:fixed;inset:0 0 auto;height:64px;background:rgb(0,64,128);color:#fff;font:14px/64px sans-serif;padding-left:12px">导航条 · 一直吸在顶上</header>`;
    const { hint, h, rows, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><title>吸顶</title><body style="margin:0;padding-top:64px">${header}${paragraphs}</body>`,
    );

    expect(hint).toContain('已跳过吸顶头部');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);

    // 结果最左一列里，导航底色出现多少行 —— 应该只有 64 行，而不是 64×屏数
    let headerRows = 0;
    for (let y = 0; y < rows.length / 4; y += 1) {
      const r = rows[y * 4];
      const g = rows[y * 4 + 1];
      const b = rows[y * 4 + 2];
      if (r < 16 && g > 48 && g < 80 && b > 112 && b < 144) headerRows += 1;
    }
    expect(headerRows).toBeGreaterThan(50);
    expect(headerRows).toBeLessThanOrEqual(70);
  });

  test('高分屏（deviceScaleFactor 2）下高度仍然对得上', async () => {
    // 抓到的像素尺寸与 CSS 尺寸可能不同，滚动量要按实际比例折算，否则重叠会全判错
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：高分屏正文。</p>`,
    ).join('');
    const { hint, h, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><body style="margin:0">${paragraphs}</body>`,
      { deviceScaleFactor: 2 },
    );

    expect(hint).not.toContain('没找到重叠');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);
  });
});
