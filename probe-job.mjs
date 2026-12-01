import { chromium } from 'playwright';
const id = process.argv[2];
const ctx = await chromium.launchPersistentContext('', { executablePath: '/usr/local/bin/chromium', headless: true });
const page = await ctx.newPage();
await page.goto(`https://github.com/MedianiGray/stillframe/actions/runs/${id}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
// 找 E2E 那个 job 的链接
const href = await page.evaluate(() => {
  const a = Array.from(document.querySelectorAll('a')).find((el) => (el.textContent || '').includes('E2E (Playwright smoke)'));
  return a?.getAttribute('href') ?? null;
});
console.log('job link', href);
if (href) {
  await page.goto('https://github.com' + href, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const t = await page.evaluate(() => document.body.innerText);
  const m = t.match(/Annotations[\s\S]{0,1200}/);
  console.log((m ? m[0] : t).slice(0, 1200));
}
await ctx.close();
