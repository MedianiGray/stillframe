/**
 * 4K 内存基线探针：把一张 3840×2160 的 PNG 送进编辑台，
 * 期间由外部采样器（PowerShell）记录 stillframe-desktop 与其 WebView2 子进程的内存，
 * 这里只负责「把图喂进去 + 记录时间点」，最后打印起止时间供和采样日志对表。
 *
 * 前置：壳已带调试端口启动（--remote-debugging-port=9223）
 * 运行：node tools/mem-probe.mjs <4k.png>
 */
import { chromium } from 'playwright';

const ENDPOINT = 'http://127.0.0.1:9223';
const file = process.argv[2];
if (!file) throw new Error('用法：node tools/mem-probe.mjs <4k.png>');

const mark = (label) => console.log(`MARK ${label} ${new Date().toISOString()}`);

const browser = await chromium.connectOverCDP(ENDPOINT);
const ctx = browser.contexts()[0];
const main = ctx.pages().find((p) => p.url().includes('tauri.localhost') && !/quick|pin/.test(p.url()));
if (!main) throw new Error('没有主窗 target');

mark('idle');
if (process.argv.includes('--fresh')) {
  await main.reload({ waitUntil: 'load' });
  await main.waitForTimeout(3000);
  mark('fresh-idle');
}
await main.waitForTimeout(4000); // 先量一段空闲基线

const t0 = Date.now();
await main.getByTestId('open-image-input').setInputFiles(file);
mark('input-set');
await main.getByText(/3840\s*×\s*2160/).first().waitFor({ timeout: 30000 });
console.log(`EDITOR_READY ms=${Date.now() - t0}`);
mark('editor-ready');
await main.waitForTimeout(8000); // 停在高内存态，让采样器抓到峰值
mark('settled');

const px = await main.evaluate(() => ({
  dpr: window.devicePixelRatio,
  w: window.innerWidth,
  h: window.innerHeight,
}));
console.log(`WINDOW ${px.w}x${px.h}@${px.dpr}`);
// 不同 browser.close()：CDP 上它会连宿主窗口一起关掉，后面还要接着用这只壳。
process.exit(0);
