/**
 * 一处改版本，五处一起改。
 *
 * 由来：0.4.0 → 0.4.1 时手改了 package.json / package-lock.json（两处）/ desktop/Cargo.toml /
 * desktop/tauri.conf.json，漏了 android/app/build.gradle.kts，CI 的静态自检当场红
 * （run 47051490209：`versionName 与 package.json 不同步 — 0.4.0 vs 0.4.1`）。
 * 版本号是那种「漏一处不会报错、但用户装完两台机器版本一样」的问题，所以做成脚本，
 * 并且让 tools/android-precheck.mjs 反向核对。
 *
 * 用法：
 *   node tools/set-version.mjs 0.4.2      # 写进所有落点
 *   node tools/set-version.mjs            # 不带参数＝只报告当前各落点是否一致
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];

if (target && !/^\d+\.\d+\.\d+$/.test(target)) {
  console.error(`版本号要是 x.y.z 三段数字，收到：${target}`);
  process.exit(1);
}

const [maj, min, pat] = (target ?? '0.0.0').split('.').map(Number);
// 与 tools/android-precheck.mjs 的规则一致，改规则要两边一起改
const versionCode = maj * 10000 + min * 100 + pat;

const plan = [
  {
    file: 'package.json',
    read: (text) => JSON.parse(text).version,
    write: (text) => text.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${target}"`),
  },
  {
    // package-lock 里有两处版本：根包的 "version" 与 packages[""] 里的 "version"。
    // 不能整份 JSON.parse + 重排——npm 自己的格式会被打乱，diff 变成整文件重写；
    // 而且依赖条目里也有 "version"，按缩进替换会误伤，所以只认「文件头」和「packages[""] 开头」两处。
    file: 'package-lock.json',
    read: (text) => {
      const json = JSON.parse(text);
      return `${json.version} / ${json.packages?.['']?.version}`;
    },
    write: (text) => {
      const split = text.indexOf('"packages": {');
      if (split < 0) throw new Error('package-lock.json 结构变了，找不到 "packages"');
      const head = text.slice(0, split).replace(/("version":\s*)"[^"]*"/, `$1"${target}"`);
      const tail = text.slice(split);
      const rootEntry = tail.indexOf('"": {');
      if (rootEntry < 0) throw new Error('package-lock.json 结构变了，找不到根包 "" 条目');
      const seg = tail.slice(rootEntry, rootEntry + 400).replace(/("version":\s*)"[^"]*"/, `$1"${target}"`);
      return head + tail.slice(0, rootEntry) + seg + tail.slice(rootEntry + 400);
    },
  },
  {
    file: 'desktop/Cargo.toml',
    read: (text) => text.match(/^version\s*=\s*"([^"]+)"/m)?.[1],
    write: (text) => text.replace(/^(version\s*=\s*)"[^"]*"/m, `$1"${target}"`),
  },
  {
    file: 'desktop/tauri.conf.json',
    read: (text) => JSON.parse(text).version,
    write: (text) => text.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${target}"`),
  },
  {
    file: 'android/app/build.gradle.kts',
    read: (text) => text.match(/versionName\s*=\s*"([^"]+)"/)?.[1],
    write: (text) =>
      text
        .replace(/(versionCode\s*=\s*)\d+/, `$1${versionCode}`)
        .replace(/(versionName\s*=\s*)"[^"]*"/, `$1"${target}"`),
  },
];

const rows = plan.map((item) => ({ ...item, current: item.read(readFileSync(join(root, item.file), 'utf8')) }));

if (!target) {
  console.log('各落点当前版本：');
  for (const row of rows) console.log(`  ${row.file.padEnd(32)} ${row.current}`);
  const distinct = new Set(rows.map((r) => String(r.current).split(' / ')[0]));
  console.log(distinct.size === 1 ? '\n一致。' : '\n不一致——跑 node tools/set-version.mjs <x.y.z> 统一。');
  process.exit(distinct.size === 1 ? 0 : 1);
}

for (const row of rows) {
  const path = join(root, row.file);
  const text = readFileSync(path, 'utf8');
  const next = row.write(text);
  if (next === text) {
    console.log(`  skip ${row.file}（已是 ${target}）`);
    continue;
  }
  writeFileSync(path, next);
  console.log(`  ok   ${row.file}: ${String(row.current).trim()} → ${target}${row.file.endsWith('.kts') ? `（versionCode ${versionCode}）` : ''}`);
}
console.log(`\n版本已统一到 ${target}。别忘了在 CHANGELOG 补一段，再跑 npm run build 与 tools 自检。`);
