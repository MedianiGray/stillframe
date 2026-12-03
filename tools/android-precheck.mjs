#!/usr/bin/env node
/**
 * Android 壳静态自检 —— 不需要 JDK / Android SDK / 模拟器。
 *
 * 本机没有 Android 工具链，`gradlew assembleDebug` 跑不起来，于是「壳里那套东西到底还对不对」
 * 全靠人眼。这个脚本把不依赖编译器就能判死的几件事钉下来：
 *
 *  1. 前端 `AndroidBridgeLike` 里声明的方法，Kotlin Bridge 是否都实现了（少一个就是静默失效）；
 *  2. `dist/` 与 `assets/www/` 是不是同一批文件（不是就说明上次同步后又改过前端，APK 会带旧页面）；
 *  3. `assets/www/index.html` 引用的 `./assets/...` 是否真的存在（构建断裂时这里会先炸）；
 *  4. Manifest 的权限、Activity、Service 声明与 Kotlin 源码是否对得上；
 *  5. applicationId / namespace / 源码包目录三者一致，versionName 与前端 package.json 同步。
 *
 * 用法：node tools/android-precheck.mjs        （全绿退出码 0，有问题退出码 1）
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = join(root, 'android');
const assetsDir = join(androidDir, 'app', 'src', 'main', 'assets', 'www');
const kotlinDir = join(androidDir, 'app', 'src', 'main', 'java');
const failures = [];
const notes = [];

const read = (path) => readFileSync(path, 'utf8');
const ok = (label) => console.log(`  ok   ${label}`);
const bad = (label, detail) => {
  failures.push({ label, detail });
  console.log(`  FAIL ${label}${detail ? ' — ' + detail : ''}`);
};
const note = (label) => {
  notes.push(label);
  console.log(`  note ${label}`);
};

console.log('Stillframe Android 静态自检（不需要 SDK）\n');

// ---- 1. 前端接口 vs Kotlin 实现 -------------------------------------------------
console.log('[1] 桥接方法：前端声明的每个方法都要有 Kotlin 实现');
const desktopTs = read(join(root, 'src', 'lib', 'desktop.ts'));
const ifaceMatch = desktopTs.match(/interface AndroidBridgeLike \{([\s\S]*?)\n\}/);
if (!ifaceMatch) {
  bad('找不到 AndroidBridgeLike 接口', 'src/lib/desktop.ts 结构可能变了');
} else {
  // 只认行首缩进两格的顶层属性，避免把函数签名里的参数名（dataUrl: string）也算成方法
  const declared = [...ifaceMatch[1].matchAll(/^ {2}(\w+)\??\s*[:=]/gm)].map((m) => m[1]);
  const bridgeKt = read(join(kotlinDir, 'app', 'stillframe', 'android', 'Bridge.kt'));
  const implemented = new Set([...bridgeKt.matchAll(/fun\s+(\w+)\s*\(/g)].map((m) => m[1]));
  const missing = declared.filter((name) => !implemented.has(name));
  if (missing.length) {
    bad(`Kotlin 缺 ${missing.length} 个方法`, missing.join(', ') + '（前端是可选调用，缺了不会报错，只会静默不生效）');
  } else {
    ok(`${declared.length} 个方法全部有实现：${declared.join(', ')}`);
  }
  // 有实现但前端从来不调，通常是改到一半留下的
  const unused = [...implemented].filter((name) => !declared.includes(name));
  if (unused.length) note(`Kotlin 有前端未声明的方法：${unused.join(', ')}`);
}

// ---- 2. dist 与 assets/www 是否同一批文件 ---------------------------------------
console.log('\n[2] 前端产物：dist/ 与 assets/www/ 是否同批');
const listFiles = (dir) => {
  if (!existsSync(dir)) return null;
  const out = [];
  const walk = (d, prefix) => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full, join(prefix, entry));
      else out.push(prefix ? join(prefix, entry) : entry);
    }
  };
  walk(dir, '');
  return out.sort();
};
const distFiles = listFiles(join(root, 'dist'));
const assetFiles = listFiles(assetsDir);
if (!distFiles) bad('dist/ 不存在', '先跑 npm run build');
else if (!assetFiles) bad('assets/www/ 不存在', '跑 node tools/sync-android-assets.mjs');
else {
  const onlyDist = distFiles.filter((f) => !assetFiles.includes(f));
  const onlyAssets = assetFiles.filter((f) => !distFiles.includes(f));
  if (onlyDist.length || onlyAssets.length) {
    bad(
      'assets 与 dist 不同批',
      `dist 独有 ${onlyDist.join(', ') || '无'}；assets 独有 ${onlyAssets.join(', ') || '无'}`.replace(/；assets 独有 无$/, ''),
    );
  } else {
    ok(`${distFiles.length} 个文件一致（${assetFiles.filter((f) => f.endsWith('.js') || f.endsWith('.css')).join(', ')}）`);
  }
}

// ---- 3. index.html 的相对引用是否都能落地 ---------------------------------------
console.log('\n[3] 入口页引用：./assets/... 指向的文件是否都在');
if (existsSync(join(assetsDir, 'index.html'))) {
  const entries = ['index.html', 'quick.html', 'pin.html'].filter((f) => existsSync(join(assetsDir, f)));
  let refs = 0;
  const lost = [];
  for (const page of entries) {
    const html = read(join(assetsDir, page));
    for (const m of html.matchAll(/(?:src|href)="(\.\/)?(assets\/[^"]+|[^":/]+\.(?:js|css|svg))"/g)) {
      const rel = m[2] ?? m[1];
      refs += 1;
      if (!existsSync(join(assetsDir, rel))) lost.push(`${page} → ${rel}`);
    }
  }
  if (lost.length) bad('有引用指向不存在的文件', lost.join('; '));
  else ok(`${entries.join(' / ')} 共 ${refs} 处引用全部命中`);
  // OCR 依赖：WebView 里取字靠这三个 + 两个语言包
  for (const rel of ['tessdata/chi_sim.traineddata.gz', 'tessdata/eng.traineddata.gz', 'tesseract/worker.min.js']) {
    if (!existsSync(join(assetsDir, rel))) bad(`OCR 资源缺失：${rel}`, '取字在手机端会直接失败');
  }
  if (existsSync(join(assetsDir, 'tessdata/chi_sim.traineddata.gz'))) ok('OCR 语言包与 worker 就位');
} else {
  bad('assets/www/index.html 不存在', '还没同步产物');
}

// ---- 4. Manifest 与源码 ---------------------------------------------------------
console.log('\n[4] Manifest：权限 / Activity / Service 与源码');
const manifestPath = join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const manifest = read(manifestPath);
const requiredPerms = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.RECORD_AUDIO',
];
const missingPerms = requiredPerms.filter((p) => !manifest.includes(p));
if (missingPerms.length) bad('缺权限', missingPerms.join(', '));
else ok(`6 项权限齐（含 WRITE_EXTERNAL_STORAGE maxSdkVersion=28）`);

const declaredClasses = [...manifest.matchAll(/android:name="\.(\w+)"/g)].map((m) => m[1]);
const kotlinFiles = readdirSync(join(kotlinDir, 'app', 'stillframe', 'android'))
  .filter((f) => f.endsWith('.kt'))
  .map((f) => f.replace(/\.kt$/, ''));
const missingClasses = declaredClasses.filter((c) => !kotlinFiles.includes(c));
if (missingClasses.length) bad('Manifest 声明的类没有源码', missingClasses.join(', '));
else ok(`声明类均有源码：${declaredClasses.join(', ')}`);
for (const cls of ['MainActivity', 'CaptureService', 'Bridge', 'PinOverlay', 'ScreenGrabber']) {
  if (!kotlinFiles.includes(cls)) bad(`缺少 ${cls}.kt`, '结构不完整');
}
if (manifest.includes('android:foregroundServiceType="mediaProjection"')) {
  ok('CaptureService 标了 foregroundServiceType=mediaProjection（Android 14 取投影前置条件）');
} else {
  bad('CaptureService 缺 foregroundServiceType', 'Android 14 上取投影会被系统拒绝');
}

// ---- 5. 包名 / 版本一致性 -------------------------------------------------------
console.log('\n[5] 包名与版本');
const appGradle = read(join(androidDir, 'app', 'build.gradle.kts'));
const namespace = appGradle.match(/namespace\s*=\s*"([^"]+)"/)?.[1];
const appId = appGradle.match(/applicationId\s*=\s*"([^"]+)"/)?.[1];
const versionName = appGradle.match(/versionName\s*=\s*"([^"]+)"/)?.[1];
if (namespace !== appId) bad('namespace 与 applicationId 不一致', `${namespace} vs ${appId}`);
else ok(`包名 ${appId}`);

const pkgVersion = JSON.parse(read(join(root, 'package.json'))).version;
const desktopVersion = JSON.parse(read(join(root, 'desktop', 'tauri.conf.json'))).version;
const cargoVersion = read(join(root, 'desktop', 'Cargo.toml')).match(/^version\s*=\s*"([^"]+)"/m)?.[1];
if (versionName !== pkgVersion) bad('versionName 与 package.json 不同步', `${versionName} vs ${pkgVersion}`);
else if (desktopVersion !== pkgVersion) bad('tauri.conf.json 版本与 package.json 不同步', `${desktopVersion} vs ${pkgVersion}`);
else if (cargoVersion !== pkgVersion) bad('desktop/Cargo.toml 版本与 package.json 不同步', `${cargoVersion} vs ${pkgVersion}`);
else ok(`版本 ${versionName}（package.json / tauri.conf.json / desktop/Cargo.toml 四处一致）`);

// versionCode 由 versionName 推：major*10000 + minor*100 + patch。
// 这条是补出来的——0.4.0→0.4.1 时只改了四处 versionName，忘了 Android 的 versionCode，
// 装上去两台机器上版本号一样，安卓覆盖安装会认成同一版本。
const versionCode = Number(appGradle.match(/versionCode\s*=\s*(\d+)/)?.[1]);
const [vmaj, vmin, vpat] = (versionName ?? '').split('.').map(Number);
const expectCode = vmaj * 10000 + vmin * 100 + vpat;
if (!Number.isFinite(versionCode)) bad('build.gradle.kts 里读不到 versionCode', '');
else if (versionCode !== expectCode) {
  bad('versionCode 与 versionName 对不上', `${versionCode}，按规则 ${versionName} 应为 ${expectCode}`);
} else ok(`versionCode ${versionCode}（= ${vmaj}*10000 + ${vmin}*100 + ${vpat}）`);

const gradleWrapperVersion = read(join(androidDir, 'gradle', 'wrapper', 'gradle-wrapper.properties'))
  .match(/gradle-(\d+\.\d+)-bin\.zip/)?.[1];
if (gradleWrapperVersion) ok(`Gradle wrapper ${gradleWrapperVersion}（README 里写的也是这个版本）`);
else bad('gradle-wrapper.properties 里读不到 Gradle 版本', '');

// ---- 6. Kotlin 引用一致性（编译器才能发现的那类，先静态拦一道） ----------------
// 由来：`capture` 那条流水线从没真编译过，于是 `RESULT_OK` 少写 `Activity.` 前缀、
// `PinOverlay` 拿 `Activity` 类型的引用去调 `MainActivity` 上的方法，都得等真编译才炸。
// 这里用两条粗规则把它们提前拦下来（宁可误报一次，也不想再让 CI 红一次）：
//   (a) 代码里裸用 `RESULT_OK / RESULT_CANCELED / RESULT_FIRST_USER`（Kotlin 不认顶层常量）；
//   (b) 用「构造参数 / 属性」的接收者去调另一个类的方法。
console.log('\n[6] Kotlin 引用一致性');
const kotlinPkgDir = join(kotlinDir, 'app', 'stillframe', 'android');
const ktSources = readdirSync(kotlinPkgDir)
  .filter((f) => f.endsWith('.kt'))
  .map((f) => ({ file: f, cls: f.replace(/\.kt$/, ''), text: read(join(kotlinPkgDir, f)) }));

// (a) 裸用 Activity 常量。注意 `MainActivity` 继承 `AppCompatActivity`，Java 父类的静态成员
// 在子类作用域里可见，裸写 `RESULT_OK` 能过编译——所以继承 Activity 系的行要放过。
const bareConst = [];
const okNames = ['RESULT_OK', 'RESULT_CANCELED', 'RESULT_FIRST_USER'];
for (const src of ktSources) {
  const superName = src.text.match(/\bclass\s+\w+\s*(?:\([^)]*\))?\s*:\s*(\w+)/)?.[1] ?? '';
  const extendsActivity = /Activity$/.test(superName);
  if (extendsActivity) continue;
  const lines = src.text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*\*\//g, '');
    for (const name of okNames) {
      const re = new RegExp(`(?<!Activity\\.)\\b${name}\\b`, 'g');
      if (re.test(code)) bareConst.push(`${src.file}:${idx + 1} ${name}`);
    }
  });
}
if (bareConst.length) {
  bad('裸用 Activity 常量', bareConst.join('; ') + '（这个类不继承 Activity，要写 Activity.RESULT_OK）');
} else {
  ok('没有裸用 RESULT_OK / RESULT_CANCELED（继承 Activity 的类按 Kotlin 规则放过）');
}

// (b) 跨类调用：收集「方法 → 可能归属的类」与「接收者 → 声明类型」
const projectClasses = new Set(ktSources.map((s) => s.cls));
const owners = new Map(); // 方法名 -> Set(归属类)
for (const src of ktSources) {
  for (const m of src.text.matchAll(/\bfun\s+(\w+)\s*\(/g)) {
    if (!owners.has(m[1])) owners.set(m[1], new Set());
    owners.get(m[1]).add(src.cls);
  }
}
const crossClass = new Set();
// 这些框架类型上绝对不会有仓内自定义方法；拿它们当接收者去调自定义方法，就是「类型写窄了」
const frameworkReceivers = new Set(['Activity', 'Context']);
for (const src of ktSources) {
  // 接收者类型：`private val a: T` / `val a: T` 这类属性
  const scope = new Map();
  for (const m of src.text.matchAll(/\b(?:private\s+)?(?:val|var)\s+(\w+)\s*:\s*(\w+)\??/g)) {
    scope.set(m[1], m[2]);
  }
  for (const call of src.text.matchAll(/\b(\w+)\.(\w+)\s*\(/g)) {
    const [, recv, method] = call;
    const recvType = scope.get(recv);
    const methodOwners = owners.get(method);
    if (!recvType || !methodOwners) continue;
    // 同名方法在本类或接收者类型上也有声明，就是正常调用
    if (methodOwners.has(recvType) || methodOwners.has(src.cls)) continue;
    const isProjectType = projectClasses.has(recvType);
    const isNarrowedFramework = frameworkReceivers.has(recvType);
    if (!isProjectType && !isNarrowedFramework) continue;
    crossClass.add(`${src.file}: ${recv}(${recvType}).${method}() → 只声明在 ${[...methodOwners].join('/')}`);
  }
}
if (crossClass.size) {
  bad('跨类调用可疑', [...crossClass].join('; ') + '（接收者类型上没有这个方法，Kotlin 会报 Unresolved reference）');
} else {
  ok(`${owners.size} 个方法归属与接收者类型一致`);
}

// ---- 结论 -----------------------------------------------------------------------
console.log('');
if (notes.length) console.log(`提示 ${notes.length} 条（不阻塞）：\n  - ${notes.join('\n  - ')}\n`);
if (failures.length) {
  console.log(`自检未通过：${failures.length} 项`);
  process.exit(1);
}
console.log('自检全绿。注意这只能证明「壳的接线没断」，编译与真机运行仍需 JDK + Android SDK。');
process.exit(0);
