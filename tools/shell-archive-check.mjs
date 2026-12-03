/**
 * 桌面壳里的图库归档验收：导入一个外部 `.stillframe`，再从壳里导出一次。
 *
 * 为什么要单独一个脚本：网页端的归档由 Playwright E2E 覆盖，但桌面壳是 WebView2，
 * 两条路不一样——文件选择框、下载落盘、IndexedDB 都在壳的权限模型里走另一套。
 * 这里用 CDP 接上壳里的页面，走真实 UI（点「导入归档」、塞文件、点「导出归档」），
 * 不直接调内部函数，验的是用户手指能点到的那条路径。
 *
 * 用法（壳必须先带调试端口启动）：
 *   set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223
 *   stillframe-desktop.exe
 *   node tools\shell-archive-check.mjs --archive=C:\path\to\qa.stillframe
 *
 * 环境变量：
 *   SF_DOWNLOAD_DIR  导出文件应出现的目录，默认 %USERPROFILE%\Downloads
 *   SF_OUT_DIR       截图与日志目录，默认 I:\Temp
 */
import { chromium } from 'playwright';
import { existsSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const ENDPOINT = 'http://127.0.0.1:9223';
const OUT_DIR = process.env.SF_OUT_DIR || 'I:\\Temp';
const DOWNLOAD_DIR = process.env.SF_DOWNLOAD_DIR || join(homedir(), 'Downloads');
const LOG = process.env.SF_LOG || `${OUT_DIR}\\sf-archive-check.log`;
const argOf = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const ARCHIVE = argOf('archive');

mkdirSync(OUT_DIR, { recursive: true });
const lines = [];
const rows = [];
const say = (line) => {
  console.log(line);
  lines.push(line);
};
const step = (name, pass, detail = '') => {
  rows.push({ name, pass, detail });
  say(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

if (!ARCHIVE || !existsSync(ARCHIVE)) {
  say(`缺少可用的归档文件：${ARCHIVE ?? '(未提供 --archive)'}`);
  writeFileSync(LOG, lines.join('\n'), 'utf8');
  process.exit(2);
}

const targets = async () => (await fetch(`${ENDPOINT}/json`)).json();

const mainPage = async (browser) => {
  const ctx = browser.contexts()[0];
  const pages = ctx.pages().filter((p) => p.url().includes('tauri.localhost'));
  const main = pages.find((p) => !/quick|pin/.test(p.url()));
  if (!main) throw new Error('没找到主窗口页面（tauri.localhost）');
  return main;
};

const browser = await chromium.connectOverCDP(ENDPOINT);
say(`endpoint: ${ENDPOINT}  targets: ${(await targets()).length}`);
const page = await mainPage(browser);
page.setDefaultTimeout(20_000);

// 1) 进图库（点左侧导航，走真实入口；不 reload，壳里 reload 会丢当前会话态）
await page.getByRole('button', { name: /^(图库|Library)$/ }).first().click();
let libraryOk = true;
try {
  await page.getByTestId('lib-export').waitFor({ state: 'visible', timeout: 10_000 });
} catch {
  libraryOk = false;
}
step('进到图库页', libraryOk, page.url());

// 2) 导入：走隐藏 file input，和用户点「导入归档」选文件是同一条路径
const input = page.getByTestId('lib-import-file');
await input.waitFor({ state: 'attached' });
const before = await page.locator('img[alt=""]').count();
await input.setInputFiles(ARCHIVE);
// toast 的 message 是 <p>，没有 testid；先等一会儿，再把带「导入/Import」字样的短句全捞出来，
// 这样失败时看到的是壳里真实吐出的那句拒绝原因，而不是脚本自己的猜测。
let messages = [];
for (let i = 0; i < 20; i += 1) {
  await page.waitForTimeout(500);
  messages = await page.evaluate(() =>
    Array.from(document.querySelectorAll('p'))
      .map((p) => (p.textContent || '').trim())
      .filter((text) => text && /导入|Import/.test(text) && text.length < 120),
  );
  if (messages.length) break;
}
const importText = messages[0] || '';
const importOk = /已导入|Imported/.test(importText) && !/失败|Failed|不是/.test(importText);
const after = await page.locator('img[alt=""]').count();
step('导入归档给出结果提示', importOk, importText || `没有找到导入提示（页内 p 元素 ${await page.locator('p').count()} 个）`);
step('图库里出现可预览的缩略图', after > before || after > 0, `${before} → ${after} 张`);

// 3) 导出：点按钮，等文件出现在下载目录
const existing = new Set(
  existsSync(DOWNLOAD_DIR) ? readdirSync(DOWNLOAD_DIR).filter((n) => n.endsWith('.stillframe')) : [],
);
await page.getByTestId('lib-export').click();
let exported = null;
for (let i = 0; i < 20 && !exported; i += 1) {
  await page.waitForTimeout(500);
  if (!existsSync(DOWNLOAD_DIR)) continue;
  const fresh = readdirSync(DOWNLOAD_DIR)
    .filter((n) => n.endsWith('.stillframe') && !existing.has(n))
    .map((n) => ({ n, at: statSync(join(DOWNLOAD_DIR, n)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  if (fresh.length) exported = fresh[0].n;
}
step(
  '导出归档落到了下载目录',
  Boolean(exported),
  exported ? `${exported}（${statSync(join(DOWNLOAD_DIR, exported)).size} B）` : `10 秒内 ${DOWNLOAD_DIR} 没有新 .stillframe`,
);

await page.screenshot({ path: `${OUT_DIR}\\sf-archive-check.png` }).catch(() => {});
const failed = rows.filter((r) => !r.pass).length;
say(`\n${rows.length - failed}/${rows.length} 通过`);
writeFileSync(LOG, lines.join('\n'), 'utf8');
await browser.close();
process.exit(failed ? 1 : 0);
