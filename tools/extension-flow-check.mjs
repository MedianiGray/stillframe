#!/usr/bin/env node
/**
 * 扩展端到端：截一张真页面 → 框选 → 复制 / 存 PNG / 送编辑台。
 *
 * 为什么不用原目录：`captureVisibleTab` 要求 activeTab（只有人点工具栏才授予）或 `<all_urls>` 宿主权限。
 * 这里把扩展复制到临时目录，只给 manifest 加一条 `host_permissions: ["<all_urls>"]`，其余字节不动，
 * 从而能在无人点击的情况下截到真实页面。产品目录本身不改。
 *
 * 前置：24118 上要有服务（vite preview / dist）。
 * 用法：node tools/extension-flow-check.mjs
 */
import { chromium } from 'playwright';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(root, 'extension');
const SITE = 'http://127.0.0.1:24118/';
const failures = [];
const ok = (label) => console.log(`  ok   ${label}`);
const bad = (label, detail) => {
  failures.push(label);
  console.log(`  FAIL ${label}${detail ? ' — ' + detail : ''}`);
};

console.log('扩展端到端（截一张 → 框选 → 三个出口）\n');

const work = mkdtempSync(join(tmpdir(), 'sf-extflow-'));
const testExt = join(work, 'extension');
cpSync(extDir, testExt, { recursive: true });
const manifest = JSON.parse(readFileSync(join(testExt, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['<all_urls>'];
writeFileSync(join(testExt, 'manifest.json'), JSON.stringify(manifest, null, 2));
const profile = join(work, 'profile');

let context;
let downloadPath = null;
try {
  context = await chromium.launchPersistentContext(profile, {
    headless: false,
    permissions: ['clipboard-read', 'clipboard-write'],
    args: [`--disable-extensions-except=${testExt}`, `--load-extension=${testExt}`],
  });

  // 目标页面：就用本地构建出来的站点，内容确定
  const site = await context.newPage();
  await site.goto(SITE, { waitUntil: 'domcontentloaded' });
  ok('目标页面已打开 ' + SITE);

  // 取扩展 ID
  let extId = null;
  {
    const mgr = await context.newPage();
    await mgr.goto('chrome://extensions');
    await mgr.waitForTimeout(1500);
    extId = await mgr.evaluate(() => {
      const list = document.querySelector('extensions-manager')?.shadowRoot?.querySelector('extensions-item-list');
      const items = list?.shadowRoot?.querySelectorAll('extensions-item') ?? [];
      for (const i of items) {
        const name = i.shadowRoot?.querySelector('#name')?.textContent ?? '';
        if (name.includes('定格')) return i.getAttribute('id');
      }
      return null;
    });
    await mgr.close();
  }
  if (!extId) throw new Error('扩展没装上');
  ok(`临时副本已加载，ID ${extId}`);

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
  await popup.waitForTimeout(800);

  // 把目标页提到前台，再从 popup 里用 evaluate 触发截图（不产生真实输入，不会把 popup 变成活动页）
  await site.bringToFront();
  await popup.evaluate(() => document.getElementById('capture').click());
  await popup.waitForFunction(
    () => (document.getElementById('hint')?.textContent ?? '').includes('已截取'),
    null,
    { timeout: 15000 },
  );
  const shotSize = await popup.evaluate(() => {
    const c = document.getElementById('canvas');
    return { w: c.width, h: c.height };
  });
  ok(`截到真实页面：${shotSize.w}×${shotSize.h}`);

  const enabled = await popup.evaluate(() =>
    ['copy', 'download', 'open'].every((id) => !document.getElementById(id).disabled),
  );
  if (enabled) ok('三个出口按钮已可用');
  else bad('截到图后按钮仍是禁用', '');

  // 框选：拖出中间一块（用真实指针事件，位置以 canvas 的 CSS 尺寸换算）
  const box = await popup.locator('#canvasWrap').boundingBox();
  if (!box) throw new Error('canvasWrap 不可见');
  const x0 = box.x + box.width * 0.25;
  const y0 = box.y + box.height * 0.25;
  const x1 = box.x + box.width * 0.6;
  const y1 = box.y + box.height * 0.55;
  await popup.mouse.move(x0, y0);
  await popup.mouse.down();
  await popup.mouse.move(x1, y1, { steps: 8 });
  await popup.mouse.up();
  await popup.waitForTimeout(300);
  const selText = (await popup.textContent('#size')) ?? '';
  if (/选区 \d+×\d+/.test(selText)) {
    const [, w, h] = selText.match(/选区 (\d+)×(\d+)/);
    const expected = {
      w: Math.round(((x1 - x0) / box.width) * shotSize.w),
      h: Math.round(((y1 - y0) / box.height) * shotSize.h),
    };
    const near = Math.abs(Number(w) - expected.w) <= 6 && Math.abs(Number(h) - expected.h) <= 6;
    if (near) ok(`框选尺寸对得上：${w}×${h}（换算应约 ${expected.w}×${expected.h}）`);
    else bad('框选尺寸与拖拽面积不符', `${w}×${h} vs 约 ${expected.w}×${expected.h}`);
  } else {
    bad('拖拽后没有形成选区', selText);
  }

  // 出口一：复制到剪贴板
  await popup.evaluate(() => document.getElementById('copy').click());
  await popup.waitForFunction(
    () => (document.getElementById('hint')?.textContent ?? '').includes('已复制'),
    null,
    { timeout: 8000 },
  );
  const clip = await popup.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const types = items.flatMap((i) => i.types);
    if (!types.includes('image/png')) return { types, size: 0 };
    const blob = await items.find((i) => i.types.includes('image/png')).getType('image/png');
    return { types, size: blob.size };
  });
  if (clip.types.includes('image/png') && clip.size > 0) ok(`剪贴板里有 PNG（${clip.size} B）`);
  else bad('剪贴板没拿到 PNG', JSON.stringify(clip));

  // 出口二：存 PNG（浏览器下载）
  const downloadPromise = popup.waitForEvent('download', { timeout: 15000 });
  await popup.evaluate(() => document.getElementById('download').click());
  const download = await downloadPromise;
  const name = download.suggestedFilename();
  downloadPath = join(work, name);
  await download.saveAs(downloadPath);
  const { statSync } = await import('node:fs');
  const size = statSync(downloadPath).size;
  if (/^stillframe-\d{8}-\d{6}\.png$/.test(name) && size > 0) ok(`下载文件名与落盘都对：${name}（${size} B）`);
  else bad('下载文件名或大小不对', `${name} / ${size} B`);

  // 出口三：送编辑台（先改成本地地址，再点）
  await popup.fill('#editorUrl', SITE);
  await popup.dispatchEvent('#editorUrl', 'change');
  const newPagePromise = context.waitForEvent('page', { timeout: 15000 });
  await popup.evaluate(() => document.getElementById('open').click());
  const editor = await newPagePromise;
  await editor.waitForLoadState('domcontentloaded');
  const editorUrl = editor.url();
  if (editorUrl.startsWith(SITE)) ok(`已打开编辑台：${editorUrl}`);
  else bad('打开的地址不是配置的编辑台', editorUrl);

  // 编辑台里按 Ctrl+V，看这张 560×270 的图是不是真被接进去了。
  // 注意不能只判断「页面里有『标注』两个字」——首页文案本身就命中，那是假绿。
  // 新开的标签页要先把焦点给到页面（点一下），否则 Ctrl+V 落在浏览器外壳上，什么都不发生。
  await editor.bringToFront();
  await editor.mouse.click(600, 400);
  await editor.waitForTimeout(300);
  const focused = await editor.evaluate(() => document.hasFocus());
  if (!focused) bad('编辑台页面没拿到焦点', 'hasFocus=false，Ctrl+V 会落空');
  await editor.keyboard.press('Control+V');
  const pasted = await editor
    .waitForFunction(
      () => {
        const text = document.body.innerText;
        const hasDims = /\b560\s*×\s*270\b/.test(text) || /560 × 270/.test(text);
        // 标注台的标志：出现「截图 <宽> × <高>」这类标题，并且图上工具条在
        const inEditor = /截图\s*560|560\s*×\s*270/.test(text);
        return hasDims && inEditor;
      },
      null,
      { timeout: 12000 },
    )
    .then(() => true)
    .catch(() => false);
  const bodyText = (await editor.evaluate(() => document.body.innerText)).slice(0, 160).replace(/\n+/g, ' | ');
  if (pasted) ok(`编辑台收到这张图（560×270）并进入标注台：${bodyText}`);
  else bad('编辑台按 Ctrl+V 没把图接进来', bodyText);
} catch (error) {
  bad('流程中断', String(error?.message ?? error).slice(0, 300));
} finally {
  try {
    await context?.close();
  } catch {}
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}

console.log('');
if (failures.length) {
  console.log(`端到端未通过：${failures.length} 项`);
  process.exit(1);
}
console.log('端到端全绿：截取、框选尺寸换算、剪贴板、下载、送编辑台并粘贴，整条链接通。');
process.exit(0);
