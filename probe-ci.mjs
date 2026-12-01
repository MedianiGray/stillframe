import { chromium } from 'playwright';
const ctx = await chromium.launchPersistentContext('', {
  executablePath: '/usr/local/bin/chromium', headless: true,
});
const page = await ctx.newPage();
await page.goto('https://github.com/MedianiGray/stillframe/actions?query=branch%3Amaster', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
const rows = await page.evaluate(() => {
  const links = Array.from(document.querySelectorAll('a[href*="/actions/runs/"]'));
  return links.slice(0, 12).map((a) => ({ href: a.getAttribute('href'), text: (a.textContent || '').trim().slice(0, 80) }));
});
console.log(JSON.stringify(rows, null, 1));
await ctx.close();
