#!/usr/bin/env node
/**
 * 浏览器扩展的静态 + 实装检查。
 *
 * 背景：`extension/` 之前连图标都没有，manifest 也没声明；补完之后仍然没人把它装进过浏览器，
 * 所以「装上能不能用」一直是空的。这里分两段：
 *
 *   一、静态：manifest 结构、图标文件与声明尺寸是否对得上、popup.html 有没有 MV3 禁止的内联脚本
 *      或远程引用、引用的文件是否都在；
 *   二、实装：用 Chromium 真正 `--load-extension` 装进去，从 profile 的 Preferences 里读出扩展 ID，
 *      再把 popup.html 当普通扩展页打开，验证脚本能在 MV3 CSP 下执行、`chrome.storage` 可用、
 *      「打开即截」在拿不到 activeTab 时给出可读的失败提示而不是白屏。
 *
 * 注意：程序化打开扩展页拿不到 activeTab，`captureVisibleTab` 必定失败。这一条不是缺陷，
 * 而是真实用户从工具栏点图标时才会被授予权限；脚本只断言它「失败得很好看」。
 *
 * 用法：node tools/extension-check.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(root, 'extension');
const failures = [];
const ok = (label) => console.log(`  ok   ${label}`);
const bad = (label, detail) => {
  failures.push(label);
  console.log(`  FAIL ${label}${detail ? ' — ' + detail : ''}`);
};

console.log('Stillframe 扩展检查\n');

// ---- 一、静态 ----------------------------------------------------------------
console.log('[1] manifest 与图标');
const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) bad('不是 MV3', String(manifest.manifest_version));
else ok(`MV3 · ${manifest.name} · v${manifest.version}`);

const perms = new Set(manifest.permissions ?? []);
for (const p of ['activeTab', 'scripting', 'storage', 'clipboardWrite']) {
  if (!perms.has(p)) bad(`缺权限 ${p}`, 'popup 的截取/记忆地址/写剪贴板都会失败');
}
if (failures.length === 0) ok(`权限齐：${[...perms].join(', ')}`);

// PNG 头里读真实尺寸，避免「声明 128 实际是 16」这种只有装上才发现的问题
const pngSize = (path) => {
  const buf = readFileSync(path);
  if (buf.length < 24 || buf.toString('ascii', 12, 16) !== 'IHDR') throw new Error('不是 PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
};
const iconSets = [
  ['icons', manifest.icons],
  ['action.default_icon', manifest.action?.default_icon],
];
for (const [label, map] of iconSets) {
  if (!map) {
    bad(`${label} 未声明`, '扩展栏会显示系统占位图');
    continue;
  }
  for (const [key, rel] of Object.entries(map)) {
    const path = join(extDir, rel);
    if (!existsSync(path)) {
      bad(`${label}.${key} 指向的文件不存在`, rel);
      continue;
    }
    const { w, h } = pngSize(path);
    if (w !== Number(key) || h !== Number(key)) bad(`${label}.${key} 尺寸不符`, `${rel} 实际 ${w}×${h}`);
  }
  ok(`${label} ${Object.keys(map).length} 档图标，尺寸与声明一致`);
}

console.log('\n[2] popup.html 是否符合 MV3 CSP');
const html = readFileSync(join(extDir, 'popup.html'), 'utf8');
const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].length;
if (inlineScripts) bad('有内联 <script>', 'MV3 会直接拒绝执行');
else ok('无内联脚本');
const inlineHandlers = [...html.matchAll(/\son(?:click|load|change|input)=/g)].length;
if (inlineHandlers) bad('有内联事件处理器', 'MV3 会拒绝');
else ok('无内联事件处理器');
const remoteRefs = [...html.matchAll(/(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
if (remoteRefs.length) bad('引用了远程资源', remoteRefs.join(', '));
else ok('无远程资源引用');
for (const m of html.matchAll(/(?:src|href)="([^":]+)"/g)) {
  if (!existsSync(join(extDir, m[1]))) bad(`引用文件不存在：${m[1]}`, '');
}
ok('html 引用的本地文件都在');

// ---- 二、实装 ----------------------------------------------------------------
console.log('\n[3] 在 Chromium 里真实加载');
const { chromium } = await import('playwright');
const { mkdtempSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const profile = mkdtempSync(join(tmpdir(), 'sf-ext-'));

let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    headless: false,
    // 本机没装 playwright 自带浏览器时指向系统 chromium，和 E2E 用同一个开关
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });

  // 扩展 ID 的取法：Playwright 默认带 `--disable-extensions`，扩展虽能装但不会写进 Preferences
  // （extensions.settings 是空的），所以直接去 chrome://extensions 里读元素的 id 属性最可靠。
  await new Promise((r) => setTimeout(r, 1500));
  let extId = null;
  {
    const mgrPage = await context.newPage();
    await mgrPage.goto('chrome://extensions');
    await mgrPage.waitForTimeout(1500);
    extId = await mgrPage.evaluate(() => {
      const mgr = document.querySelector('extensions-manager');
      const list = mgr?.shadowRoot?.querySelector('extensions-item-list');
      const items = list?.shadowRoot?.querySelectorAll('extensions-item') ?? [];
      for (const item of items) {
        const name = item.shadowRoot?.querySelector('#name')?.textContent ?? '';
        if (name.includes('定格')) return item.getAttribute('id');
      }
      return items[0]?.getAttribute('id') ?? null;
    });
    await mgrPage.close();
  }

  if (!extId) bad('浏览器没把扩展装进来', 'chrome://extensions 里没有这条扩展（多半是 manifest 被拒）');
  else ok(`已装载，扩展 ID ${extId}`);

  if (extId) {
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    const resp = await page.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    if (!resp || resp.status() >= 400) bad('扩展页打不开', `HTTP ${resp ? resp.status() : '无响应'}`);
    else ok('popup.html 作为扩展页打开');

    await page.waitForTimeout(1200); // 让 popup.js 的「打开即截」跑完
    const title = await page.title();
    if (title === '定格截图') ok(`标题 ${title}`);
    else bad('标题不对', title);

    const hint = (await page.textContent('#hint')) ?? '';
    if (hint.includes('截取失败') && !/Either the|activeTab' permission|Cannot access/i.test(hint)) {
      ok(`无 activeTab 时给出中文提示：「${hint.slice(0, 46)}」`);
    } else if (hint.includes('截取失败')) {
      bad('失败提示把浏览器英文原话透出来了', hint.slice(0, 80));
    } else {
      bad('截取失败的提示不对', hint);
    }

    const buttons = await page.$$eval('#capture,#copy,#download,#open,#reset', (bs) =>
      bs.map((b) => ({ id: b.id, disabled: b.disabled })),
    );
    const disabledSet = buttons.filter((b) => b.disabled).map((b) => b.id);
    if (disabledSet.includes('copy') && disabledSet.includes('download') && disabledSet.includes('open')) {
      ok('没截到图时复制/存图/送编辑台都是禁用态');
    } else {
      bad('按钮初始状态不对', JSON.stringify(buttons));
    }

    // chrome.storage 与地址记忆
    const storageProbe = await page.evaluate(async () => {
      await chrome.storage.local.set({ probe: 42 });
      const got = await chrome.storage.local.get('probe');
      return got.probe;
    });
    if (storageProbe === 42) ok('chrome.storage.local 可读可写');
    else bad('chrome.storage.local 失效', String(storageProbe));

    await page.fill('#editorUrl', 'https://example.com/editor');
    await page.dispatchEvent('#editorUrl', 'change');
    await page.waitForTimeout(300);
    const savedUrl = await page.evaluate(async () => (await chrome.storage.local.get('editorUrl')).editorUrl);
    if (savedUrl === 'https://example.com/editor') ok('改编辑台地址会落进 storage');
    else bad('编辑台地址没存下来', String(savedUrl));

    if (pageErrors.length) bad('页面抛异常', pageErrors.join('; '));
    else ok('无 JS 异常');
    const cspErrors = consoleErrors.filter((t) => /Refused to|CSP|Content Security Policy/i.test(t));
    if (cspErrors.length) bad('触发 CSP 拦截', cspErrors.join('; '));
    else if (consoleErrors.length) bad('控制台有其它错误', consoleErrors.join('; '));
    else ok('控制台无 CSP / 其它错误');

    await page.close();
  }
} catch (error) {
  bad('Chromium 启动或加载失败', String(error?.message ?? error).slice(0, 300));
} finally {
  try {
    await context?.close();
  } catch {}
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}

console.log('');
if (failures.length) {
  console.log(`检查未通过：${failures.length} 项`);
  process.exit(1);
}
console.log('全绿：manifest 与图标对得上，扩展能在 Chromium 里装上并打开 popup；截图权限仍要在真实工具栏点击后才拿到。');
process.exit(0);
