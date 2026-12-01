import { chromium } from 'playwright';
const id = process.argv[2];
const ctx = await chromium.launchPersistentContext('', { executablePath: '/usr/local/bin/chromium', headless: true });
const page = await ctx.newPage();
await page.goto(`https://github.com/MedianiGray/stillframe/actions/runs/${id}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
const t = await page.evaluate(() => document.body.innerText);
console.log(t.replace(/\n{2,}/g, '\n').slice(0, 700));
await ctx.close();
