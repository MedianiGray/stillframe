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
async function runCapture(
  html: string,
  options: { deviceScaleFactor?: number; stopAfterMs?: number } = {},
) {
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
    // 抓帧阶段要能看见「第 N/M 屏」；点停止后要收尾成一张图，而不是当没发生
    let midHint = '';
    let labelDuring = '';
    if (options.stopAfterMs) {
      await popup!.waitForTimeout(options.stopAfterMs);
      midHint = await popup!.evaluate(() => document.getElementById('hint')!.textContent ?? '');
      labelDuring = await popup!.evaluate(() => document.getElementById('longshot')!.textContent ?? '');
      await popup!.evaluate(() => document.getElementById('longshot')!.click());
    }
    await expect
      .poll(async () => popup!.evaluate(() => document.getElementById('hint')!.textContent ?? ''), { timeout: 60_000 })
      .toContain('完成');

    const result = await popup!.evaluate(() => {
      const canvas = document.getElementById('canvas') as HTMLCanvasElement;
      // 最左一列（x=2，避开边框）：按颜色数行数，用来确认某种底色只出现一次
      const column = canvas.getContext('2d')!.getImageData(2, 0, 1, canvas.height).data;
      let blueRows = 0;
      let redRows = 0;
      let amberRows = 0;
      let darkRows = 0;
      for (let y = 0; y < canvas.height; y += 1) {
        const r = column[y * 4];
        const g = column[y * 4 + 1];
        const b = column[y * 4 + 2];
        if (r < 16 && g > 48 && g < 80 && b > 112 && b < 144) blueRows += 1;
        if (r > 180 && g < 60 && b < 60) redRows += 1;
        if (r > 235 && g > 165 && g < 195 && b < 30) amberRows += 1;
        if (r < 60 && g < 60 && b < 60) darkRows += 1;
      }
      return {
        hint: document.getElementById('hint')!.textContent ?? '',
        w: canvas.width,
        h: canvas.height,
        blueRows,
        redRows,
        amberRows,
        darkRows,
      };
    });

    // 抓完后页面要滚回原位，不能把用户丢在页面底部
    await expect.poll(() => target.evaluate(() => window.scrollY)).toBe(0);

    return { ...result, docH, midHint, labelDuring };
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
    const { hint, h, blueRows, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><title>吸顶</title><body style="margin:0;padding-top:64px">${header}${paragraphs}</body>`,
    );

    expect(hint).toContain('已跳过吸顶头部');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);

    // 结果最左一列里，导航底色出现多少行 —— 应该只有 64 行，而不是 64×5
    expect(blueRows).toBeGreaterThan(50);
    expect(blueRows).toBeLessThanOrEqual(70);
  });

  test('页面中途弹出常驻横幅：吸顶区按帧变化，结果仍然对得上', async () => {
    // 滚动到一半才出现的 cookie 条会压在原头部下面：前半段的固定区是 64px、后半段 112px。
    // 全局只认一个高度时，后半段的重叠会全判错——实测 3184px 的页面只拼出 1468px。
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：中途弹横幅的正文。</p>`,
    ).join('');
    const header = `<header style="position:fixed;inset:0 0 auto;height:64px;background:rgb(0,64,128);color:#fff;font:14px/64px sans-serif;padding-left:12px">导航条</header>`;
    const script = `<script>
      addEventListener('scroll', () => {
        if (window.scrollY > 900 && !document.querySelector('#banner')) {
          const b = document.createElement('div');
          b.id = 'banner';
          b.style.cssText = 'position:fixed;top:64px;left:0;right:0;height:48px;background:rgb(250,180,10);font:14px/48px sans-serif;padding-left:12px';
          b.textContent = '本站使用 Cookie';
          document.body.appendChild(b);
        }
      });
    </script>`;
    const { hint, h, blueRows, amberRows, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><title>中途横幅</title><body style="margin:0;padding-top:64px">${header}${paragraphs}${script}</body>`,
    );

    expect(hint).toContain('已按帧跳过');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);
    // 导航条只在顶上留一条；中途才出现的横幅是页面 chrome，不该混进结果
    expect(blueRows).toBeGreaterThan(50);
    expect(blueRows).toBeLessThanOrEqual(70);
    expect(amberRows).toBeLessThanOrEqual(10);
  });

  test('慢网：图片要 1.8 秒才落地，也要等到再抓', async () => {
    // 原先单屏只等 1.2 秒，慢站点的图还没下载完就拍了，那一段是空白
    const blocks = Array.from({ length: 30 }, (_, i) =>
      `<section style="padding:0"><p style="margin:0;padding:8px 10px;font:14px/20px sans-serif">第 ${i + 1} 块</p>` +
      `<img loading="lazy" data-src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='900' height='120'%3E%3Crect width='900' height='120' fill='%23e02020'/%3E%3C/svg%3E" style="display:block;width:900px;height:120px">` +
      `</section>`,
    ).join('');
    const script = `<script>
      const io = new IntersectionObserver((rows) => {
        for (const row of rows) {
          if (!row.isIntersecting) continue;
          const img = row.target;
          if (img.dataset.src && !img.src) setTimeout(() => { img.src = img.dataset.src; }, 1800);
        }
      }, { rootMargin: '0px' });
      document.querySelectorAll('img[data-src]').forEach((img) => io.observe(img));
    </script>`;
    const { hint, h, redRows, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><body style="margin:0">${blocks}${script}</body>`,
    );

    expect(hint).not.toContain('失败');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);
    expect(redRows).toBeGreaterThan(3000);
  });

  test('固定底栏（cookie 横幅一类的）只在结果里留一条', async () => {
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：带固定底栏的正文。</p>`,
    ).join('');
    const footer = `<footer style="position:fixed;inset:auto 0 0;height:60px;background:rgb(220,40,30);color:#fff;font:14px/60px sans-serif;padding-left:12px">本站使用 Cookie · 我知道了</footer>`;
    const { hint, h, redRows, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><title>固定底栏</title><body style="margin:0;padding-bottom:60px">${paragraphs}${footer}</body>`,
    );

    expect(hint).toContain('已跳过固定底栏');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);

    // 底栏底色在结果最左一列只应出现约 60 行，而不是 60×5
    expect(redRows).toBeGreaterThan(50);
    expect(redRows).toBeLessThanOrEqual(70);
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

  test('超长页（30+ 屏）：不再截断在 24 屏', async () => {
    // 24 屏的上限会把长文/长日志的尾巴直接丢掉：实测 16640px 的页面只拼出 12775px，
    // 提示里也没说少了一截。现在上限放到 40 屏，超了就在结果里写明「只拼到第 N 屏」。
    const paragraphs = Array.from(
      { length: 320 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：超长页面的正文。</p>`,
    ).join('');
    const { hint, h, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><title>超长页</title><body style="margin:0">${paragraphs}</body>`,
    );

    expect(docH).toBeGreaterThan(15000); // 确认真的超过 24 屏
    expect(hint).not.toContain('只拼到第');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);
  });

  test('懒加载图片：等它落地再抓，接出来不缺图', async () => {
    // 每块一块红色 SVG，滚进视野后延迟 350ms 才赋 src —— 不等就是一片白
    const blocks = Array.from({ length: 30 }, (_, i) =>
      `<section style="padding:0"><p style="margin:0;padding:8px 10px;font:14px/20px sans-serif">第 ${i + 1} 块</p>` +
      `<img loading="lazy" data-src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='900' height='120'%3E%3Crect width='900' height='120' fill='%23e02020'/%3E%3C/svg%3E" style="display:block;width:900px;height:120px">` +
      `</section>`,
    ).join('');
    const script = `<script>
      const io = new IntersectionObserver((rows) => {
        for (const row of rows) {
          if (!row.isIntersecting) continue;
          const img = row.target;
          if (img.dataset.src && !img.src) setTimeout(() => { img.src = img.dataset.src; }, 350);
        }
      }, { rootMargin: '0px' });
      document.querySelectorAll('img[data-src]').forEach((img) => io.observe(img));
    </script>`;
    const { hint, h, redRows, docH } = await runCapture(
      `<!doctype html><meta charset="utf-8"><body style="margin:0">${blocks}${script}</body>`,
    );

    expect(hint).not.toContain('失败');
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);

    // 每一块红图 120px 高、共 30 块 → 红行应接近 3600；缺图的屏会留下大片白，数字明显偏低
    expect(redRows).toBeGreaterThan(3000);
  });

  test('超长页跑到一半按「停止」：留下已抓的部分并说清', async () => {
    // 长截一跑二十多秒，用户等不及时得能叫停：按钮此时是「停止长截」，
    // 点一次就收尾，拼出来的是已经抓到的那几屏，结果里写明「已停止」。
    const paragraphs = Array.from(
      { length: 400 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：超长页面的正文。</p>`,
    ).join('');
    const { hint, h, docH, midHint, labelDuring } = await runCapture(
      `<!doctype html><meta charset="utf-8"><body style="margin:0">${paragraphs}</body>`,
      { stopAfterMs: 2500 },
    );

    expect(labelDuring).toContain('停止');
    expect(midHint).toMatch(/正在抓取第 \d+\/\d+ 屏|已抓 \d+\/\d+ 屏/);
    expect(hint).toContain('已停止');
    expect(h).toBeLessThan(docH); // 确实只拼了一部分
    expect(h).toBeGreaterThan(700 * 2); // 但拼出的是真的多屏，不是一张空图
  });

  test('白底带字的固定底栏：只出现一次，不跟着每屏复制', async () => {
    // cookie 说明、版权条这类底栏常是白底黑字，跟页面底色同一个白。
    // 早前只比对底栏第一行的均值（正好是内边距的纯白），判成留白放过，
    // 结果这条每屏都留在拼接图里：40 屏就是 40 条。
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p style="margin:0;padding:14px 0;font:16px/1.5 sans-serif;color:#777">第 ${i + 1} 段</p>`,
    ).join('');
    const bar = `<div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#fff;font:14px/56px sans-serif;color:#111"><span style="display:inline-block;width:18px;height:18px;background:#111;margin:0 10px 0 0;vertical-align:middle"></span>本站使用 cookie，继续浏览即表示同意</div>`;
    const { hint, h, docH, darkRows } = await runCapture(
      `<!doctype html><meta charset="utf-8"><body style="margin:0">${paragraphs}${bar}</body>`,
    );

    expect(hint).not.toContain('失败');
    expect(hint).toContain('已跳过固定底栏 56px');
    // 正文用 #777，只数 x=2 处接近纯黑的像素：底栏左侧那块 18px 黑块。
    // 真的只留一条时约 18 行；每屏复制一次就是几十条
    expect(darkRows).toBeGreaterThan(10);
    expect(darkRows).toBeLessThan(80);
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(2);
  });

  test('现实站点组合：吸顶导航 + 固定底栏 + 中途横幅 + 懒加载图', async () => {
    // 各个特性各自测过，真实站点却是同时在的：导航粘在顶上、cookie 条钉在底下、
    // 滚一半弹出活动横幅、图片滚到才加载。四件事叠在一起最容易互相打架。
    const blocks = Array.from({ length: 40 }, (_, i) =>
      `<p style="margin:0;padding:10px 0;font:16px/1.5 sans-serif">第 ${i + 1} 段：现实站点的正文。</p>` +
      (i % 4 === 0
        ? `<img loading="lazy" data-src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='900' height='90'%3E%3Crect width='900' height='90' fill='%23e02020'/%3E%3C/svg%3E" style="display:block;width:900px;height:90px">`
        : ''),
    ).join('');
    const page = `<meta charset="utf-8"><body style="margin:0">
      <div style="position:sticky;top:0;height:64px;background:#004080;color:#fff;font:20px/64px sans-serif;z-index:3">导航</div>
      <div id="wrap">${blocks}</div>
      <div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#e02020;color:#fff;font:14px/56px sans-serif;z-index:2">本站使用 cookie</div>
      <script>
        const io = new IntersectionObserver((rows) => {
          for (const row of rows) {
            if (!row.isIntersecting) continue;
            const img = row.target;
            if (img.dataset.src && !img.src) setTimeout(() => { img.src = img.dataset.src; }, 400);
          }
        });
        document.querySelectorAll('img[data-src]').forEach((img) => io.observe(img));
        // 抓帧要跑七八秒，1.2 秒后准时弹出横幅：不依赖 scroll 事件（脚本滚屏
        // 在有的环境不派发 scroll），也不依赖轮询时机，位置稳定可控
        setTimeout(() => {
          const bar = document.createElement('div');
          bar.style.cssText = 'position:fixed;left:0;right:0;top:0;height:48px;background:#b45309;color:#fff;font:16px/48px sans-serif;z-index:4';
          bar.textContent = '限时活动';
          document.body.appendChild(bar);
        }, 1200);
      </script>
    </body>`;
    const { hint, h, docH, blueRows, redRows } = await runCapture(page);

    expect(hint).not.toContain('失败');
    // 导航与底栏都被认出来（导航可能是逐帧变高的那条路径）
    expect(hint).toMatch(/吸顶|固定底栏/);
    expect(hint).toContain('固定底栏 56px');
    // 1.2 秒后弹出的横幅压住了导航上半段，蓝色只剩导航下沿的十几行；
    // 关键是不能成倍出现——导航若每屏复制一条，这个数会到几百
    expect(blueRows).toBeGreaterThan(8);
    expect(blueRows).toBeLessThan(40);
    // 红色既在 cookie 条（56 行一条）也在 10 张懒加载红图（各 90 行）：
    // 约 900 + 56 = 956。cookie 条若被复制成多份，这个数会明显冲到 1200 以上
    expect(redRows).toBeGreaterThan(850);
    expect(redRows).toBeLessThan(1100);
    // 中途横幅与懒加载都在，整页高度不该明显缩水
    expect(Math.abs(h - docH)).toBeLessThanOrEqual(200);
  });
});
