import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// 用基准里那张中文版面当输入：和 OCR 基准同一份图，出问题时两边能对上
const SAMPLE = fileURLToPath(new URL('../tools/ocr-bench/pages/page1-zh.png', import.meta.url));

/** 从待机页打开一张本地图片，进入对应面板。 */
async function openSample(page: import('@playwright/test').Page, mode: string, heading: string) {
  await page.getByRole('button', { name: mode, exact: true }).click();
  // 切模式会重挂载待机页，等新的一屏稳定下来再投喂文件，否则 input 可能已 detach
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  const input = page.getByTestId('open-image-input');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles(SAMPLE);
}

test('截图链路：打开图片 → 标注 → 保存 → 图库留档', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');

  // 标注台的保存按钮，title 与 QQ 一致
  const saveButton = page.locator('button[title="保存 Ctrl+S"]');
  await expect(saveButton).toBeVisible({ timeout: 40_000 });

  // 在图上拖一个矩形，工具栏的计数应当从 0 变成 1 才有东西可存
  // 标注层是叠在底图预览画布之上的那一张，用 testid 明确指定，别按 DOM 顺序猜
  const canvas = page.getByTestId('annotation-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5, { steps: 8 });
    await page.mouse.up();
  }

  // 网页端没授权目录时走下载：等到 download 事件说明真的把成品交出来了
  const downloading = page.waitForEvent('download', { timeout: 30_000 });
  await saveButton.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.(png|jpg)$/);

  // 保存顺带入图库，回图库应当看到这张
  await page.getByRole('button', { name: '图库', exact: true }).click();
  await expect(page.getByRole('heading', { name: '图库', level: 1 })).toBeVisible();
  await expect(page.getByText('本机存下的捕捉记录')).toBeVisible();
});

test('取字链路：打开图片后本地识别出中文', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '取字', '捕捉台 · 取字');

  // 取字面板进来自动跑一次识别；离线语言包随站点分发，不需要外网
  // 低内存机器上 OCR 冷启会被挤到几十秒（同一台机器单跑 10s、整轮套件里曾超 75s），给宽一点
  const output = page.locator('textarea').first();
  await expect(output).toBeVisible({ timeout: 30_000 });
  await expect(output).toHaveValue(/校园网络维护记录|实训室/, { timeout: 120_000 });
});

test('贴图链路：标注台把成图钉到桌面上', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');

  // 先等编辑台真的把图画出来了，否则点钉图时 canvas 还是空的
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId('annotation-canvas')).toBeVisible();

  await page.locator('button[title="钉在桌面上"]').click();

  // 贴图浮层自带缩放百分比，出现即说明成图被钉住了
  await expect(page.getByTestId('pin-card')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('pin-card')).toContainText('100%');
});

test('标注微调：画完拖一下就动，方向键微推，Del 删掉', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  // 标注层是叠在底图预览画布之上的那一张，用 testid 明确指定，别按 DOM 顺序猜
  const canvas = page.getByTestId('annotation-canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  /** 读画布上"有颜色"的像素包围盒；没画东西就是 null。 */
  const readInk = () =>
    canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let minX = c.width;
      let minY = c.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < c.height; y += 1) {
        for (let x = 0; x < c.width; x += 1) {
          if (data[(y * c.width + x) * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    });

  // 1) 画一个框
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45, { steps: 8 });
  await page.mouse.up();

  const before = await readInk();
  expect(before, '画完框之后画布上应当有笔画').not.toBeNull();

  // 2) 选中态下从框里往右下拖 —— 笔画整体平移
  const scale = await canvas.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const rect = c.getBoundingClientRect();
    return c.width / rect.width;
  });
  const dragDx = 40;
  const dragDy = 20;
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.32);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35 + dragDx, box.y + box.height * 0.32 + dragDy, { steps: 6 });
  await page.mouse.up();

  const moved = await readInk();
  expect(moved, '拖动后笔画还在（不该被拖丢）').not.toBeNull();
  if (!before || !moved) return;
  expect(Math.abs(moved.x - before.x - dragDx * scale)).toBeLessThanOrEqual(6);
  expect(Math.abs(moved.y - before.y - dragDy * scale)).toBeLessThanOrEqual(6);
  expect(Math.abs(moved.w - before.w)).toBeLessThanOrEqual(6);

  // 3) 方向键微推：Shift + 右 = 10px（图片像素）
  await page.keyboard.press('Shift+ArrowRight');
  const nudged = await readInk();
  if (!nudged) return;
  expect(nudged.x).toBeGreaterThan(moved.x);

  // 4) Del 删掉选中的这条，画布回到干净状态
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await readInk()) === null, { timeout: 5000 }).toBe(true);
});

test('粘贴链路：Ctrl+V 把剪贴板里的图接进标注台', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '捕捉台 · 截图' })).toBeVisible();

  // 真实剪贴板在 headless 里没法直接写，构造一个带 image/png 的 paste 事件走同一条通道
  const dataUrl = `data:image/png;base64,${readFileSync(SAMPLE).toString('base64')}`;
  await page.evaluate(async (src) => {
    const blob = await (await fetch(src)).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'paste.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true }));
  }, dataUrl);

  // 进到标注台才有保存按钮：说明图真的被接住了
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 30_000 });
});

test('译屏链路：换接口重译后，两侧滚动位置按比例保住', async ({ page }) => {
  // 这条要跑两次 OCR + 两次接口，整轮套件里本机内存紧，单独给宽一点的预算
  test.setTimeout(180_000);
  // 译文用假接口造长文本才撑得出滚动条；接口地址走路由拦截，不出网
  const MOCK = 'https://mock-translate.test/v1';
  const LONG = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行译文：实训室机柜端口与网段说明。`).join('\n');
  await page.route('https://mock-translate.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content: LONG } }] }),
    }),
  );
  await page.addInitScript((endpoint) => {
    localStorage.setItem(
      'stillframe.settings.v1',
      JSON.stringify({
        autoSaveEnabled: false,
        translateProvider: 'openai',
        translateEndpoint: endpoint,
        translateKey: 'e2e-key',
        translateModel: 'gpt-4o-mini',
        translateTarget: 'zh',
      }),
    );
  }, MOCK);

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '译屏', exact: true }).click();
  await expect(page.getByRole('heading', { name: '捕捉台 · 译屏' })).toBeVisible();
  const input = page.getByTestId('open-image-input');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles(SAMPLE);

  const runButton = page.getByRole('button', { name: /识别并翻译/ });
  await expect(runButton).toBeVisible({ timeout: 30_000 });
  await runButton.click();

  const areas = page.locator('textarea');
  await expect(areas.nth(1)).toHaveValue(/第 40 行译文/, { timeout: 90_000 });

  const read = () =>
    page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('textarea'));
      return els.map((el) => {
        const max = el.scrollHeight - el.clientHeight;
        return max > 0 ? el.scrollTop / max : -1;
      });
    });

  // 两侧都推到 60%；没有滚动条的那一侧记 -1，后面跳过
  await page.evaluate(() => {
    for (const el of Array.from(document.querySelectorAll('textarea'))) {
      const max = el.scrollHeight - el.clientHeight;
      if (max > 0) el.scrollTop = max * 0.6;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
  });
  await page.waitForTimeout(400);
  const beforeRatio = await read();
  expect(beforeRatio.some((value) => value > 0.3)).toBe(true);

  // 再点一次：等同「换了接口或模型后重译」，位置不该被冲回顶部
  await runButton.click();
  await expect(runButton).toBeEnabled({ timeout: 90_000 });
  await page.waitForTimeout(500);
  const afterRatio = await read();
  for (let i = 0; i < beforeRatio.length; i += 1) {
    if (beforeRatio[i] < 0) continue;
    expect(Math.abs(afterRatio[i] - beforeRatio[i]), `第 ${i + 1} 个文本框的滚动比例`).toBeLessThan(0.12);
  }
});

test('键盘可达：模式卡能聚焦、焦点环看得见、Enter 能切模式', async ({ page }) => {  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '捕捉台 · 截图' })).toBeVisible();

  // 用 Tab 走到「译屏」那张模式卡：鼠标点得动，键盘也得走得动
  const translateCard = page.getByRole('button', { name: '译屏', exact: true });
  await translateCard.focus();
  const ring = await translateCard.evaluate((el) => {
    const style = getComputedStyle(el);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(ring.style, '焦点环不能被 outline-none 抹掉').not.toBe('none');
  expect(ring.width, '焦点环至少两像素，深色底上才看得见').toBeGreaterThanOrEqual(2);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '捕捉台 · 译屏' })).toBeVisible();
});

test('界面语言：切成英文后导航与页面标题跟着换，设置里能选回来', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('stillframe.settings.v1', JSON.stringify({ lang: 'en' }));
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'Capture · Snap' })).toBeVisible();
  // 侧栏按钮的 aria-label 也要换：只看标题等于只改了半截
  await expect(page.getByRole('button', { name: 'Snap', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Library', exact: true })).toBeVisible();

  // 切到设置，语言下拉要能看见并选回中文
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  // 先在英文态存一次：toast 的关闭按钮必须也叫 Dismiss —— 早期挂载就定死
  // 语言的组件（ToastProvider）曾经切到英文还写「关闭提示」，是漏订阅导致的
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Dismiss' }).first()).toBeVisible();

  // 设置面板是「改草稿、点保存才生效」，语言也走同一条路径：选回中文再保存
  await page.getByTestId('settings-lang').selectOption('zh');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: '设置', level: 1 })).toBeVisible();
});

test('界面语言：取字面板的按钮与提示也跟着换英文', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('stillframe.settings.v1', JSON.stringify({ lang: 'en' }));
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, 'OCR', 'Capture · OCR');
  // 面板标题与三个主按钮都要是英文；中文「复制 / 存图库 / 返回捕捉台」一个都不该剩
  // 取字面板的标题是面板上的小标签（span.label），不是 h1；
  // 待机页那张模式卡也叫 Extract text，所以取第一个并锁精确文本
  await expect(page.getByText('Extract text', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy and close', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to capture', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '存图库', exact: true })).toHaveCount(0);
});
test('文字标注：Enter 提交不误触完成，Shift+Enter 换行，行距可调', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  const canvas = page.getByTestId('annotation-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  /** 画布上有颜色像素的包围盒，用来判断"字有没有落地、行距有没有变大"。 */
  const readInk = () =>
    canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let minY = c.height;
      let maxY = -1;
      for (let y = 0; y < c.height; y += 1) {
        for (let x = 0; x < c.width; x += 1) {
          if (data[(y * c.width + x) * 4 + 3] > 10) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return maxY < 0 ? null : { y: minY, h: maxY - minY };
    });

  // 选文字工具后在画布上点一下：输入框必须活下来（早先按下就挂、被同一次
  // click 的焦点切换吹掉，文字工具等于点不出字）。
  await page.locator('button[title="文字工具"]').click();
  await expect(page.locator('button', { hasText: /^1\.28$/ }).first()).toBeVisible();
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.4);
  const input = page.locator('textarea').first();
  await expect(input).toBeVisible({ timeout: 10_000 });
  await expect(input).toBeFocused();

  await input.fill('第一行');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('第二行');
  await page.keyboard.press('Enter');

  // Enter 只提交文字，不许顺手"完成截图"把编辑台关掉
  await expect(input).toBeHidden({ timeout: 5_000 });
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible();
  const one = await readInk();
  expect(one, '两行文字应当落在画布上').not.toBeNull();

  // 选中这条字，把行距拉到 1.6：整体高度必须变高
  await page.locator('button', { hasText: /^1\.6$/ }).first().click();
  const wide = await readInk();
  expect(wide).not.toBeNull();
  if (!one || !wide) return;
  expect(wide.h).toBeGreaterThan(one.h + 4);
});

test('双击已有文字进去改内容：只换字，不新增第二条', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  const canvas = page.getByTestId('annotation-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  const readInkWidth = () =>
    canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let minX = c.width;
      let maxX = -1;
      for (let y = 0; y < c.height; y += 1) {
        for (let x = 0; x < c.width; x += 1) {
          if (data[(y * c.width + x) * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      return maxX < 0 ? 0 : maxX - minX;
    });

  await page.locator('button[title="文字工具"]').click();
  // 等选项条切到文字模式（出现"行距"那一组）再点画布，别让点击落在上一轮的 rect 工具上
  await expect(page.locator('button', { hasText: /^1\.28$/ }).first()).toBeVisible();
  await page.mouse.click(box.x + box.width * 0.22, box.y + box.height * 0.35);
  const input = page.locator('textarea').first();
  await expect(input).toBeVisible({ timeout: 10_000 });
  await input.fill('这是一行比较长的原始文字');
  await page.keyboard.press('Enter');
  await expect(input).toBeHidden({ timeout: 5_000 });
  const wide = await readInkWidth();
  expect(wide).toBeGreaterThan(40);

  // 双击同一处进编辑：输入框要带出原文，而不是空框
  await page.mouse.dblclick(box.x + box.width * 0.22, box.y + box.height * 0.35);
  const reopened = page.locator('textarea').first();
  await expect(reopened).toBeVisible({ timeout: 10_000 });
  await expect(reopened).toHaveValue('这是一行比较长的原始文字');

  await reopened.fill('短');
  await page.keyboard.press('Enter');
  await expect(reopened).toBeHidden({ timeout: 5_000 });

  const narrow = await readInkWidth();
  expect(narrow).toBeLessThan(wide);
});

/**
 * 英文文案比中文长，窄条按钮最容易撑破。这条用例把六个视图 + 编辑台的按钮全扫一遍，
 * 只要有一个按钮的文字溢出（scrollWidth 超过 clientWidth）就报出来，并写清是哪个视图、哪个按钮。
 */
test('英文界面：没有按钮被英文文案撑破', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('stillframe.settings.v1', JSON.stringify({ lang: 'en' }));
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });

  const overflow = async (view: string) =>
    page.evaluate((v) => {
      const rows: string[] = [];
      let checked = 0;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('button, a[role="button"]'))) {
        // 只有看得见的元素才谈得上排版；被隐藏的面板整块跳过
        if (!el.offsetParent && el.getBoundingClientRect().width === 0) continue;
        const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
        checked++;
        if (el.scrollWidth > el.clientWidth + 1) rows.push(`${v}: 横向溢出 ${el.scrollWidth}>${el.clientWidth} 「${label}」`);
        if (el.scrollHeight > el.clientHeight + 1) rows.push(`${v}: 纵向溢出 ${el.scrollHeight}>${el.clientHeight} 「${label}」`);
      }
      return { rows, checked };
    }, view);

  const bad: string[] = [];
  let checked = 0;
  for (const view of ['Snap', 'Scroll', 'Record', 'OCR', 'Translate', 'Library', 'Settings']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.waitForTimeout(500);
    const scan = await overflow(view);
    bad.push(...scan.rows);
    checked += scan.checked;
  }

  // 编辑台工具条是最挤的一排：英文标签比中文长，按 QQ 的排布也要放得下
  await page.getByRole('button', { name: 'Snap', exact: true }).click();
  await page.getByTestId('open-image-input').setInputFiles(SAMPLE);
  await expect(page.locator('button[title*="Save"]').first()).toBeVisible({ timeout: 40_000 });
  await page.waitForTimeout(500);
  const editorScan = await overflow('Editor');
  bad.push(...editorScan.rows);
  checked += editorScan.checked;

  // 扫到的按钮太少说明扫描本身写坏了（比如整页没渲染），先把这个守住
  expect(checked, '扫到的可见按钮数').toBeGreaterThan(60);
  expect(bad).toEqual([]);
});

/**
 * 双击非文字的标注（矩形/箭头/马赛克/序号/高亮）此前没有任何入口：画完就改不了，
 * 只能删掉重画。现在双击先选中它，工具条的颜色/线宽/Delete 才作用在这一条上。
 * 这条用例用像素颜色和"删完就空"两件事把它钉住。
 */
test('双击已有矩形：选中后可改色，Delete 只删这一条', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  const canvas = page.getByTestId('annotation-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  /** 画布上非透明像素的平均色，用来判断这条线到底是不是换了色。 */
  const readAvg = () =>
    canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const ctx = c.getContext('2d');
      if (!ctx) return { r: 0, g: 0, b: 0, n: 0 };
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 40) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n += 1;
        }
      }
      return n ? { r: r / n, g: g / n, b: b / n, n } : { r: 0, g: 0, b: 0, n: 0 };
    });

  /** 偏黄的像素数：改色看的是这条线本身，别看全图均值（抗锯齿和选中框都会稀释）。 */
  const countYellow = () =>
    canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 150 && data[i + 1] > 150 && data[i + 2] < 90 && data[i + 3] > 60) n += 1;
      }
      return n;
    });

  // 画一个矩形（默认红色）
  await page.locator('button[title="矩形工具"]').click();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 10 });
  await page.mouse.up();
  const before = await readAvg();
  expect(before.n, '矩形应当真的落在画布上').toBeGreaterThan(0);
  expect(await countYellow(), '默认色是红，不该有黄').toBe(0);

  // 双击它的左上角边框：命中这一条并选中
  await page.mouse.dblclick(box.x + box.width * 0.2, box.y + box.height * 0.25);
  // 选中后点「黄」，这条矩形当场变色，而不是只改下一笔的默认色
  await page.locator('button[title="黄"]').first().click();
  // 重绘是下一帧的事，别在点击当口就取像素
  await expect.poll(countYellow, { timeout: 5_000, message: '改黄之后画布上应当出现黄色像素' }).toBeGreaterThan(20);

  // 选中态下按 Delete：只删这一条，画布应当干净
  await page.keyboard.press('Delete');
  await expect
    .poll(async () => (await readAvg()).n, { timeout: 5_000, message: 'Delete 之后不该还有墨迹' })
    .toBe(0);
});

/** 图库攒起来之后得找得到、删得掉：类型筛选、按取字/日期搜、卡片上直接删。 */
test('图库：类型筛选与搜索能筛空，卡片上能直接删掉一张', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  const downloading = page.waitForEvent('download', { timeout: 30_000 });
  await page.locator('button[title="保存 Ctrl+S"]').click();
  await downloading;

  await page.getByRole('button', { name: '图库', exact: true }).click();
  await expect(page.getByRole('heading', { name: '图库', level: 1 })).toBeVisible();
  await expect(page.locator('img[alt=""]').first()).toBeVisible();

  // 只有截图、没有录屏：筛「录屏」应当空，并给出"清掉筛选"的出口
  await page.getByTestId('lib-kind-video').click();
  await expect(page.getByText('没有匹配的记录')).toBeVisible();
  await page.getByRole('button', { name: '清掉筛选', exact: true }).click();
  await expect(page.getByText('没有匹配的记录')).toHaveCount(0);

  // 搜一个必然不存在的词，再把搜索框清空恢复
  const search = page.getByTestId('lib-search');
  await search.fill('绝对不存在的关键词zzz');
  await expect(page.getByText('没有匹配的记录')).toBeVisible();
  await search.fill('');
  await expect(page.getByText('没有匹配的记录')).toHaveCount(0);

  // 卡片右上角的删除：删完只剩空库
  await page.getByRole('button', { name: '删除这张' }).first().click({ force: true });
  await expect(page.getByText('还没有存下来的画面')).toBeVisible();
});

/**
 * 自由变换：角点缩放、圆点旋转、Ctrl+[ ] 调层序。
 * 这几样没有按钮，全靠画布上的手柄和快捷键，所以用状态条（`ed-selection-info`）
 * 上的「图层 i/n · w×h · 旋转 deg°」当观察口——它显示的就是真几何，不是自说自话。
 */
test('标注：角点缩放、圆点旋转、Ctrl+[ ] 能调层序', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  const canvas = page.getByTestId('annotation-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  const draw = async (x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 6 });
    await page.mouse.up();
  };

  await draw(0.2, 0.2, 0.34, 0.3);
  await draw(0.55, 0.45, 0.68, 0.58);

  const info = page.getByTestId('ed-selection-info');
  await expect(info).toContainText('图层 2/2');
  await expect(info).toContainText('旋转 0°');

  const sizeOf = async () => {
    const text = await info.innerText();
    const match = text.match(/(\d+)×(\d+)/);
    return match ? { w: Number(match[1]), h: Number(match[2]) } : null;
  };

  // ① 角点缩放：拖右下角往外拉，宽高都要涨
  const before = await sizeOf();
  expect(before).not.toBeNull();
  await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.58);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.78, box.y + box.height * 0.68, { steps: 8 });
  await page.mouse.up();
  const after = await sizeOf();
  expect(after).not.toBeNull();
  expect(after!.w).toBeGreaterThan(before!.w);
  expect(after!.h).toBeGreaterThan(before!.h);

  // ② 圆点旋转：手柄在顶边上方约 30 个屏幕像素处
  await page.mouse.move(box.x + box.width * 0.665, box.y + box.height * 0.45 - 30);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.78, box.y + box.height * 0.42 - 30, { steps: 8 });
  await page.mouse.up();
  await expect(info).not.toContainText('旋转 0°');

  // ③ 层序：Ctrl+[ 让这一条退到下面
  await page.keyboard.press('Control+[');
  await expect(info).toContainText('图层 1/2');
  await page.keyboard.press('Control+]');
  await expect(info).toContainText('图层 2/2');
});

/**
 * 归档往返：导出 → 清空 → 导回。
 * 这条用例的重点不是"按钮能点"，而是导出的 .stillframe 真的能被自己读回来，
 * 且图库里又出现一张能预览的图（blob 没在 ZIP 里丢掉）。
 */
test('图库：导出 .stillframe 归档，清空后能原样导回来', async ({ page }, testInfo) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '截图', '捕捉台 · 截图');
  await expect(page.locator('button[title="保存 Ctrl+S"]')).toBeVisible({ timeout: 40_000 });

  const saving = page.waitForEvent('download', { timeout: 30_000 });
  await page.locator('button[title="保存 Ctrl+S"]').click();
  await saving;

  await page.getByRole('button', { name: '图库', exact: true }).click();
  await expect(page.getByTestId('lib-export')).toBeEnabled();

  const exported = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId('lib-export').click();
  const archive = await exported;
  expect(archive.suggestedFilename()).toMatch(/^stillframe-\d{8}-\d{4}\.stillframe$/);
  const archivePath = testInfo.outputPath('library.stillframe');
  await archive.saveAs(archivePath);

  // 清空要过 window.confirm
  page.on('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await expect(page.getByText('还没有存下来的画面')).toBeVisible({ timeout: 15_000 });

  await page.getByTestId('lib-import-file').setInputFiles(archivePath);
  await expect(page.getByText('已导入 1 项')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('img[alt=""]').first()).toBeVisible();

  // 导回来的那条要能打开预览，说明 blob 是活的而不是空壳
  await page.getByRole('button', { name: '查看这一张' }).first().click();
  await expect(page.getByRole('button', { name: '删除这一项', exact: true })).toBeVisible();
});

/** 取字结果的三条出口之一：存进图库要带着原文，导出 Markdown 要真的下下来。 */
test('取字结果：存档带原文，导出 Markdown 能落文件', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSample(page, '取字', '捕捉台 · 取字');
  await expect(page.locator('textarea').first()).toHaveValue(/校园网络维护记录|实训室/, { timeout: 120_000 });

  // 存图库：图库条目要带 text 字段，否则取过的字等于白取
  await page.getByRole('button', { name: '存图库', exact: true }).click();
  await expect(page.getByText('已连同识别文本存入图库').first()).toBeVisible({ timeout: 10_000 });

  // 导出 Markdown：走下载，文件名是 .md，内容里应当有正文
  const downloading = page.waitForEvent('download', { timeout: 20_000 });
  await page.getByRole('button', { name: '导出 Markdown', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.md$/);

  // 回图库看这条：右侧预览要能展示"附带的文字"
  await page.getByRole('button', { name: '图库', exact: true }).click();
  await expect(page.getByRole('heading', { name: '图库', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '查看这一张' }).first().click();
  await expect(page.getByText('附带的文字')).toBeVisible({ timeout: 10_000 });
});

const DARK_UI = fileURLToPath(new URL('../tools/ocr-bench/pages/dark-ui.png', import.meta.url));

/**
 * 深色界面截图不反色几乎读不出字（灰字压在深底上）。这条用例钉住"先反色再识别"
 * 这条链路：同一张深色截图要能读出 LOCAL LIBRARY 这一行。
 */
test('取字：深色界面截图先反色，能读出界面标签', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '取字', exact: true }).click();
  await expect(page.getByRole('heading', { name: '捕捉台 · 取字' })).toBeVisible();
  const input = page.getByTestId('open-image-input');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles(DARK_UI);

  const output = page.locator('textarea').first();
  await expect(output).toBeVisible({ timeout: 30_000 });
  await expect(output).toHaveValue(/LOCAL LIBRARY/, { timeout: 120_000 });
});

/**
 * 整页长截之后要能接着取字：900×5880 的长图若整张缩到 2400 高，
 * 14px 正文只剩 5.7px，实测一个字都读不出来。这条用例钉住分块识别——
 * 每一块保持原始像素，第 140 行（最底下那块）必须读得到。
 */
test('取字：整页长图分块识别，长页最底下一行也读得到', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const lines = Array.from(
    { length: 140 },
    (_, i) => `<p style="margin:0;padding:10px 14px;font:14px/22px sans-serif">第 ${i + 1} 行：整页长截后取字的测试正文。</p>`,
  ).join('');
  await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${lines}</body>`);
  const tall = await page.screenshot({ fullPage: true });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '取字', exact: true }).click();
  await expect(page.getByRole('heading', { name: '捕捉台 · 取字' })).toBeVisible();
  const input = page.getByTestId('open-image-input');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'long-page.png', mimeType: 'image/png', buffer: tall });

  const output = page.locator('textarea').first();
  await expect(output).toBeVisible({ timeout: 30_000 });
  await expect(output).toHaveValue(/第 140 行/, { timeout: 180_000 });
});

test('长图：导入多屏（网页端不装扩展也能拼）', async ({ page }) => {
  // 先用同一张长页截出三屏有重叠的画面，当作"用户自己按顺序截的图"
  const tall = '<body style="margin:0;font:16px/46px sans-serif">' +
    Array.from({ length: 40 }, (_, i) => `<div>第 ${i + 1} 行：这段文字用来撑出一张长页。</div>`).join('') +
    '</body>';
  await page.setViewportSize({ width: 900, height: 700 });
  const shots: { name: string; mimeType: string; buffer: Buffer }[] = [];
  for (const [i, y] of [0, 525, 1050].entries()) {
    // 用 setContent 而不是 data: URL：有的浏览器/CI 组合会拦顶层 data: 导航
    await page.setContent(tall);
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(120);
    shots.push({ name: `screen-${i + 1}.png`, mimeType: 'image/png', buffer: await page.screenshot() });
  }

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '长图', exact: true }).click();
  await expect(page.getByRole('heading', { name: '捕捉台 · 长图' })).toBeVisible();
  await page.getByTestId('import-multi-input').setInputFiles(shots);

  // 拼完直接进标注台，尺寸里能看出三屏被合掉两段重叠（900×700 三张、各重叠 175）
  await expect(page.getByText('已拼接 3 屏')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('900 × 1750')).toBeVisible({ timeout: 30_000 });
});

test('长图：导入多屏时，吸顶导航只留一条', async ({ page }) => {
  // 每屏顶上都有 64px 吸顶导航。早前导入多屏完全不认它：第 2 张的头部全是导航，
  // 跟上一张的正文对不上，直接报「拼不起来：第 2 张和上一张找不到重叠」。
  const lines = Array.from({ length: 40 }, (_, i) => `<div>第 ${i + 1} 行：这段文字用来撑出一张长页。</div>`).join('');
  const nav = '<div style="position:sticky;top:0;height:64px;background:#004080;color:#fff;font:20px/64px sans-serif">导航</div>';
  await page.setViewportSize({ width: 900, height: 700 });
  const shots: { name: string; mimeType: string; buffer: Buffer }[] = [];
  for (const [i, y] of [0, 525, 1050].entries()) {
    await page.setContent(`<body style="margin:0;font:16px/46px sans-serif">${nav}${lines}</body>`);
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(120);
    shots.push({ name: `screen-${i + 1}.png`, mimeType: 'image/png', buffer: await page.screenshot() });
  }

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '长图', exact: true }).click();
  await expect(page.getByRole('heading', { name: '捕捉台 · 长图' })).toBeVisible();
  await page.getByTestId('import-multi-input').setInputFiles(shots);

  await expect(page.getByText(/已拼接 3 屏/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/已跳过顶部固定区 64px/)).toBeVisible({ timeout: 30_000 });
  // 3×700 减去两段 111px 的重叠、再减去后两屏各 64px 导航 = 1750
  await expect(page.getByText('900 × 1750')).toBeVisible({ timeout: 30_000 });
});
