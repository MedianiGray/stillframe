import { chromium } from 'playwright';
const b = await chromium.launch({ executablePath:'/usr/local/bin/chromium', args:['--no-sandbox'] });
const p = await b.newPage({ viewport:{width:1300,height:900} });
await p.goto('https://github.com/MedianiGray/stillframe/actions?query=branch%3Amaster', { waitUntil:'domcontentloaded' });
await p.waitForTimeout(2500);
const runs = await p.evaluate(() => [...document.querySelectorAll('a[href*="/actions/runs/"]')]
  .filter(a=>(a.textContent||'').includes('取字：小图先放大'))
  .map(a=>a.getAttribute('href')));
const out = [];
for (const href of [...new Set(runs)]) {
  await p.goto(new URL(href,'https://github.com').href, { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(2500);
  out.push(await p.evaluate(()=>({
    run: location.pathname,
    wf: document.querySelector('h2')?.textContent?.trim()?.slice(0,20),
    status: document.body.innerText.replace(/\s+/g,' ').match(/Status ([A-Za-z]+)/)?.[1],
    dur: document.body.innerText.replace(/\s+/g,' ').match(/Total duration ([0-9ms ]+)/)?.[1],
  })));
}
console.log(JSON.stringify(out,null,1));
await b.close();
