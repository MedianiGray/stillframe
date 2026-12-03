/**
 * 把前端构建产物整包同步进 Android 的 WebView assets。
 *
 * 为什么要有这个脚本：assets 目录是 gitignore 的，本机留着的副本会随着前端迭代慢慢过期。
 * 直接 gradlew assembleDebug 打出来的 APK 里可能还是几周前的页面（少了新面板、OCR 语言包、
 * 快捷浮窗），排查起来像是「手机端功能莫名缺失」。每次构建前跑一遍，就不会错位。
 *
 * 为什么是 .mjs 而不是 .ps1：原来只有 PowerShell 版，于是 CI（ubuntu）只能自己写一行
 * `cp -r dist/* assets/www/`，两处逻辑各写一遍——同步规则一改就有一边忘了跟。现在统一到
 * Node，本机（Windows/Linux/macOS）和 CI 跑的是同一份代码。
 *
 * 用法：
 *   node tools/sync-android-assets.mjs
 *   node tools/sync-android-assets.mjs --dist dist --target android/app/src/main/assets/www
 *   node tools/sync-android-assets.mjs --check     # 只比对不落盘，不一致退出码 1
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const argv = process.argv.slice(2);
const takeFlag = (name) => {
  const hit = argv.findIndex((a) => a === name || a.startsWith(`${name}=`));
  if (hit < 0) return undefined;
  const raw = argv[hit];
  const value = raw.includes('=') ? raw.split('=').slice(1).join('=') : argv[hit + 1];
  return value;
};
const checkOnly = argv.includes('--check');
const dist = resolve(root, takeFlag('--dist') ?? 'dist');
const target = resolve(root, takeFlag('--target') ?? 'android/app/src/main/assets/www');

if (!existsSync(dist)) {
  console.error(`还没有构建产物：${dist} 不存在。先在仓库根目录跑 npm run build。`);
  process.exit(1);
}

// dist 里必须有入口页，否则多半是构建断了，别把空目录铺进去
for (const entry of ['index.html', 'quick.html', 'pin.html']) {
  if (!existsSync(join(dist, entry))) {
    console.error(`构建产物缺少 ${entry}，先重跑 npm run build。`);
    process.exit(1);
  }
}

/** 递归列出相对路径 + 大小，用来比对和统计 */
function walk(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = full.slice(base.length + 1).split('\\').join('/');
    if (statSync(full).isDirectory()) out.push(...walk(full, base));
    else out.push({ rel, size: statSync(full).size });
  }
  return out;
}

const src = walk(dist);
if (checkOnly) {
  if (!existsSync(target)) {
    console.log(`assets 未同步：${target} 不存在（${src.length} 个文件待铺）。`);
    process.exit(1);
  }
  const dst = new Map(walk(target).map((f) => [f.rel, f.size]));
  const missing = src.filter((f) => dst.get(f.rel) !== f.size);
  const extra = [...dst.keys()].filter((rel) => !src.some((f) => f.rel === rel));
  if (missing.length || extra.length) {
    if (missing.length) console.log(`assets 落后 ${missing.length} 个文件：${missing.map((f) => f.rel).join(', ')}`);
    if (extra.length) console.log(`assets 多出 ${extra.length} 个旧文件：${extra.join(', ')}`);
    process.exit(1);
  }
  console.log(`assets 与 dist 一致（${src.length} 个文件）。`);
  process.exit(0);
}

// 先清空：旧版本的 assets/main-xxxx.js 留着会白占体积，还可能被旧 index.html 引用
mkdirSync(target, { recursive: true });
for (const name of readdirSync(target)) rmSync(join(target, name), { recursive: true, force: true });
cpSync(dist, target, { recursive: true });

const dst = walk(target);
if (dst.length !== src.length) {
  console.error(`同步不完整：dist ${src.length} 个文件，assets ${dst.length} 个文件。`);
  process.exit(1);
}
const mb = (dst.reduce((sum, f) => sum + f.size, 0) / 1024 / 1024).toFixed(1);
console.log(`已同步 ${dst.length} 个文件（${mb} MB）到 ${target}`);
