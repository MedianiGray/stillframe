import { expect, test } from '@playwright/test';

/**
 * 英文模式的漏翻闸门。
 *
 * 为什么用 E2E 而不是单测：单测只能证明「词典里有这个键」，证不了「页面上不再出现中文」。
 * 0.4.1 之前的几次漏翻都发生在分支里（录制失败的 toast、长图纯色选区、归档报错），
 * 只有真把界面切到英文、把各个视图逐个走一遍，才能看见它们。
 *
 * 口径：切到英文后，body 里的可见文本不许出现汉字。确实不该翻译的数据（语言名「日本語」
 * 之类）在 ALLOW 里逐条登记，加一条就得说清为什么。
 */
const CJK = /[\u4e00-\u9fff]/;

/** 允许出现汉字的片段：都是「本身就是中文的数据」，不是界面文案。 */
const ALLOW = [
  '日本語', // 语言名按本族写法显示：切英文也不该把它翻成 Japanese
];

function cjkOutsideAllow(text: string): string[] {
  let rest = text;
  for (const word of ALLOW) rest = rest.split(word).join('');
  return (rest.match(new RegExp(`.{0,20}${CJK.source}.{0,20}`, 'g')) ?? []).map((hit) =>
    hit.replace(/\s+/g, ' ').trim(),
  );
}

test('英文模式：五个模式、图库、设置走一遍，界面上不残留中文', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });

  // 语言开关在设置里，切换要按保存才生效——走的就是用户路径
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByTestId('settings-lang').selectOption('en');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();

  const views: Array<{ open: () => Promise<unknown>; heading: string; name: string }> = [
    {
      name: '设置',
      heading: 'Settings',
      open: () => page.getByRole('button', { name: 'Settings', exact: true }).click(),
    },
    {
      name: '截图',
      heading: 'Capture · Snap',
      open: () => page.getByRole('button', { name: 'Snap', exact: true }).click(),
    },
    {
      name: '长图',
      heading: 'Capture · Scroll',
      open: () => page.getByRole('button', { name: 'Scroll', exact: true }).click(),
    },
    {
      name: '录屏',
      heading: 'Capture · Record',
      open: () => page.getByRole('button', { name: 'Record', exact: true }).click(),
    },
    {
      name: '取字',
      heading: 'Capture · OCR',
      open: () => page.getByRole('button', { name: 'OCR', exact: true }).click(),
    },
    {
      name: '译屏',
      heading: 'Capture · Translate',
      open: () => page.getByRole('button', { name: 'Translate', exact: true }).click(),
    },
    {
      name: '图库',
      heading: 'Library',
      open: () => page.getByRole('button', { name: 'Library', exact: true }).click(),
    },
  ];

  for (const view of views) {
    await view.open();
    await expect(page.getByRole('heading', { name: view.heading, level: 1 })).toBeVisible();
    const text = await page.locator('body').innerText();
    const leaks = cjkOutsideAllow(text);
    expect(leaks, `${view.name} 视图英文模式下仍有中文：\n${leaks.join('\n')}`).toEqual([]);
  }
});
