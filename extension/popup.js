'use strict';

const DEFAULT_EDITOR = 'https://medianigray.github.io/stillframe/';
const MAX_COPY_BYTES = 40 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const el = {
  hint: $('hint'),
  stage: $('stage'),
  placeholder: $('placeholder'),
  canvasWrap: $('canvasWrap'),
  canvas: $('canvas'),
  sel: $('sel'),
  capture: $('capture'),
  longshot: $('longshot'),
  copy: $('copy'),
  download: $('download'),
  open: $('open'),
  reset: $('reset'),
  editorUrl: $('editorUrl'),
  size: $('size'),
  tip: $('tip'),
};

const state = {
  bitmap: null,
  /** 选区，单位是原图像素；null 表示整张 */
  rect: null,
  drag: null,
  /** 长截进行中（此时再点按钮 = 停止） */
  capturing: false,
  /** 用户点了停止：当前这屏抓完就收尾，把已抓的部分拼起来 */
  abort: false,
};

function hint(text, tone) {
  el.hint.textContent = text;
  el.hint.style.color = tone === 'warn' ? '#b45309' : tone === 'error' ? '#b91c1c' : '';
}

function setReady(ready) {
  for (const b of [el.copy, el.download, el.open]) b.disabled = !ready;
}

function currentCanvas() {
  const c = document.createElement('canvas');
  const r = state.rect;
  if (!r || !state.bitmap) {
    c.width = state.bitmap ? state.bitmap.width : 0;
    c.height = state.bitmap ? state.bitmap.height : 0;
  } else {
    c.width = Math.max(1, Math.round(r.w));
    c.height = Math.max(1, Math.round(r.h));
  }
  c.getContext('2d').drawImage(
    state.bitmap,
    state.rect ? state.rect.x : 0,
    state.rect ? state.rect.y : 0,
    c.width,
    c.height,
    0, 0, c.width, c.height,
  );
  return c;
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('编码失败'))), 'image/png');
  });
}

function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function draw() {
  const bmp = state.bitmap;
  el.canvas.width = bmp.width;
  el.canvas.height = bmp.height;
  el.canvas.getContext('2d').drawImage(bmp, 0, 0);
  el.placeholder.hidden = true;
  el.canvasWrap.hidden = false;
  el.stage.classList.remove('empty');
}

function updateSelBox() {
  const r = state.rect;
  if (!r || !r.w || !r.h) {
    el.sel.hidden = true;
    el.reset.disabled = true;
    el.size.textContent = `${state.bitmap.width}×${state.bitmap.height}`;
    return;
  }
  const scale = el.canvas.clientWidth / el.canvas.width;
  el.sel.hidden = false;
  el.sel.style.left = `${r.x * scale}px`;
  el.sel.style.top = `${r.y * scale}px`;
  el.sel.style.width = `${r.w * scale}px`;
  el.sel.style.height = `${r.h * scale}px`;
  el.reset.disabled = false;
  el.size.textContent = `选区 ${Math.round(r.w)}×${Math.round(r.h)}`;
}

/**
 * 把浏览器原始报错翻成一句人话。
 * captureVisibleTab 抛出来的都是英文，且常见就那几种：内部页面不给截、没拿到 activeTab、
 * 截太频被限流、标签页正在关闭。原样把 "Either the '<all_urls>'..." 甩给用户，
 * 只会让人觉得扩展坏了。
 */
function explainCaptureError(err) {
  const msg = String(err?.message || err || '');
  if (/either the|activeTab|user gesture|invoked by/i.test(msg)) {
    return '这张页面上拿不到截取权限：从工具栏点图标进来才能截；浏览器内部页面则本身不允许';
  }
  if (/cannot access|chrome:\/\/|chrome-extension:\/\/|not allowed/i.test(msg)) {
    return '浏览器内部页面（设置、扩展、应用商店等）不允许被截图，换普通网页再试';
  }
  if (/quota|too many|rate/i.test(msg)) return '截得太频繁了，等一秒再点一次';
  if (/no tab|closing|no active/i.test(msg)) return '当前标签页正在切换或关闭，稍后再试';
  return msg;
}

/**
 * 找要截的那个标签页：优先普通窗口里的活动页。
 * 直接 query({currentWindow:true}) 在 popup 自己也是窗口时会命中 popup 本身，
 * 抓出来是一片白；按 windowType:'normal' 过滤能跳过这种自指。
 */
async function pickTargetTab() {
  const normal = await chrome.tabs.query({ active: true, windowType: 'normal' });
  if (normal.length) return normal[0];
  const [last] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return last ?? null;
}

async function capture() {
  el.capture.disabled = true;
  hint('正在截取…');
  try {
    const target = await pickTargetTab();
    const dataUrl = await chrome.tabs.captureVisibleTab(target?.windowId ?? null, { format: 'png' });
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    state.bitmap?.close?.();
    state.bitmap = bmp;
    state.rect = null;
    state.drag = null;
    draw();
    updateSelBox();
    setReady(true);
    hint('已截取，可直接复制 / 下载，或在图上拖框裁剪');
  } catch (err) {
    hint(`截取失败：${explainCaptureError(err)}`, 'error');
    setReady(false);
  } finally {
    el.capture.disabled = false;
  }
}

/** 页面里滚到指定位置。等待放在 popup 侧，别把异步塞进 executeScript——那边的 promise 不保证被等。 */
function scrollToPosition(y) {
  window.scrollTo(0, y);
  return { y: window.scrollY };
}

/**
 * 这一刻视口里还有几张图没落地。只看视口内的：屏幕外的懒加载图本来就没加载，
 * 把它们算进去会让每一屏都白白等满上限。
 */
function pendingImages() {
  let pending = 0;
  for (const img of Array.from(document.images)) {
    const box = img.getBoundingClientRect();
    if (box.bottom <= 0 || box.top >= window.innerHeight) continue;
    if (!img.complete || img.naturalWidth === 0) pending += 1;
  }
  return pending;
}

/** 读页面量：文档高度、可视高度、当前滚动位置、横向是否要处理。 */
function readPageMetrics() {
  const doc = document.scrollingElement || document.documentElement;
  return {
    docH: Math.max(doc.scrollHeight, doc.clientHeight),
    viewH: window.innerHeight,
    scrollY: window.scrollY,
    dpr: window.devicePixelRatio || 1,
  };
}

function restoreScroll(y) {
  window.scrollTo(0, y);
}

/**
 * 整页长截：逐屏滚动 → captureVisibleTab → 行签名算重叠 → 一次画成大图。
 * 浏览器只肯给"可视区"截图，整页只能靠这样拼；比界面上喊一句"请在桌面端使用"要实在。
 */
/**
 * 抓一帧可见区域。Chrome 对 captureVisibleTab 有每秒 2 次的限额（报错「截得太频繁了」），
 * 页面地位快时连抓就会撞上：这里既最小间隔 520ms 一帧，撞上再退避重试。
 */
let lastGrabAt = 0;
async function grabFrame(tab) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const gap = Date.now() - lastGrabAt;
    if (gap < 520) await new Promise((resolve) => setTimeout(resolve, 520 - gap));
    try {
      const dataUrl = await grabFrame(tab);
      lastGrabAt = Date.now();
      return dataUrl;
    } catch (err) {
      if (!/频繁|MAX_CAPTURE|too many/i.test(String(err?.message || err))) throw err;
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }
  throw new Error('抓帧被系统限流，连试三次都没成功，请稍后再点一次');
}

async function longCapture() {
  const tab = await pickTargetTab();
  if (!tab?.id) {
    hint('拿不到当前标签页，稍后再试', 'error');
    return;
  }

  // 长截一跑就是二十多秒，按钮留着当「停止」用：不然用户只能干等，或者直接关掉窗口
  state.capturing = true;
  state.abort = false;
  el.longshot.textContent = '停止长截';
  el.capture.disabled = true;
  setReady(false);

  let originY = 0;
  try {
    const info = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageMetrics });
    const metrics = info?.[0]?.result;
    if (!metrics || !metrics.viewH) throw new Error('页面没有返回尺寸，可能不允许注入脚本');

    originY = metrics.scrollY || 0;
    // 40 屏：一屏约 0.55 秒，跑满约 22 秒，仍在人的耐心内；再长就按时间预算收尾
    const plan = LongShot.planScroll(metrics.docH, metrics.viewH, { maxShots: 40 });
    const total = plan.positions.length;
    if (total < 2) {
      // 一屏就装下了，直接按普通截图走
      await capture();
      hint('这页不到一屏，已按普通截图处理');
      return;
    }
    if (plan.truncated) hint(`页面太长，只拼前 ${total} 屏`, 'warn');

    const shots = [];
    let waited = 0;
    // 时间预算：慢网/大页面下等待可以拖很久，整轮超过 35 秒就收尾，并把「没截全」说出来
    const startedAt = Date.now();
    const CAPTURE_BUDGET_MS = 35000;
    let stoppedEarly = false;
    for (let i = 0; i < total; i += 1) {
      if (state.abort) {
        stoppedEarly = true;
        break;
      }
      if (Date.now() - startedAt > CAPTURE_BUDGET_MS) {
        stoppedEarly = true;
        break;
      }
      const y = plan.positions[i];
      const moved = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scrollToPosition, args: [y] });
      const actualY = Math.max(0, Number(moved?.[0]?.result?.y ?? y));
      // 等页面把这一屏真正画出来：两帧 + 一点余量，滚动惯性也算在里面
      await new Promise((resolve) => setTimeout(resolve, 260));
      // 懒加载图片滚进视野才开始下载，抓早了那一段就是空白：等它落地，但给整轮等待设个上限
      // 单屏最多再等 2.8 秒、整轮最多 20 秒：慢网站一张图要一两秒才落地是常态，
      // 等太短就会拍到空白段（实测延迟 1.8 秒的图，1.2 秒上限直接漏图）。
      for (let tries = 0; tries < 14 && waited < 20000; tries += 1) {
        const out = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pendingImages });
        const pending = out?.[0]?.result ?? 0;
        if (!pending) break;
        waited += 200;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId ?? null, { format: 'png' });
      const blob = await (await fetch(dataUrl)).blob();
      const bmp = await createImageBitmap(blob);

      // 位图用完就地释放：4K 屏一帧原始像素 33MB，24 帧全留着必然吃爆内存。
      // 行签名只留 96 列（几十屏也就几 MB），原图攒成 PNG blob，拼的时候再逐张解码。
      const probe = document.createElement('canvas');
      probe.width = bmp.width;
      probe.height = bmp.height;
      probe.getContext('2d').drawImage(bmp, 0, 0);
      const pixels = probe.getContext('2d').getImageData(0, 0, bmp.width, bmp.height);
      shots.push({ width: bmp.width, height: bmp.height, y: actualY, sig: LongShot.rowSignature(pixels), blob });
      bmp.close?.();
      // 抓帧阶段就说抓帧，别提前喊「拼接」：超长页要跑十几秒，进度得让人信
      hint(`正在抓取第 ${i + 1}/${total} 屏 · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    }

    // 吸顶导航每屏都在，先认出它有多高：第二屏起跳掉，结果里只留一条
    const viewPx = shots[0].height;
    // 抓到的像素尺寸可能不等于 CSS 尺寸（高分屏 / 系统缩放），把滚动量按实际比例折算
    const scale = viewPx / metrics.viewH;
    // 逐帧认吸顶：页面中途弹出常驻横幅时，后面的帧固定区会变高，全局一个值会让后半段判错
    const tops = LongShot.detectFixedTopPerFrame(shots.map((s) => s.sig), { maxRatio: 0.35 });
    const uniformTop = tops.every((value) => value === tops[0]);
    // 固定底栏（cookie 横幅 / 客服按钮）也每屏都在，同样只留一条：前面各帧从底部切掉
    const fixedBottom = LongShot.detectFixedBottom(shots.map((s) => s.sig), { maxRatio: 0.3 });

    // 逐对算重叠：滚动步长已知，期望值就是「可见高度 - 这一屏往下滚了多少」
    const overlaps = [];
    let guessed = 0;
    for (let i = 1; i < shots.length; i += 1) {
      // 用每屏自己的真实滚动位置算差值：页面内容在滚动中变化（懒加载、动画）时，
      // 计划位置会和实际位置对不上，拿计划值当期望就会全体判错。
      const delta = Math.max(0, Math.round((shots[i].y - shots[i - 1].y) * scale));
      const usable = viewPx - tops[i] - fixedBottom;
      const expect = Math.max(1, usable - delta);
      const found = LongShot.findOverlapSignatures(shots[i - 1].sig, shots[i].sig, {
        top: tops[i],
        bottom: fixedBottom,
        hint: expect,
        radius: Math.max(16, Math.round(viewPx * 0.05)),
        threshold: 20,
      });
      if (found.accepted) overlaps.push(found.overlap);
      else {
        // 对不上不必然是"没重叠"：可能是这一屏里有动画/懒加载。按真实滚动量补上，
        // 比按 0 硬接（每屏一段重复）更接近真相。
        overlaps.push(Math.max(0, Math.min(expect, usable)));
        guessed += 1;
      }
    }

    hint(`已抓 ${shots.length}/${total} 屏 · 正在拼接…`);
    const stitch = LongShot.stitchPlan(shots.map((s) => s.height), overlaps, {
      top: tops,
      bottom: fixedBottom,
    });
    const out = document.createElement('canvas');
    out.width = shots[0].width;
    out.height = stitch.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    let drawn = 0;
    for (const frame of stitch.frames) {
      const shot = shots[frame.index];
      // 一张一张解码、画完就放，峰值内存 = 一张原图而不是全部
      const bmp = await createImageBitmap(shot.blob);
      ctx.drawImage(bmp, 0, frame.srcY, out.width, frame.srcH, 0, frame.destY, out.width, frame.srcH);
      bmp.close?.();
      drawn += 1;
      // 三四十屏解码累积也要几秒，这一段同样得看得见动
      if (drawn % 6 === 0 || drawn === stitch.frames.length) {
        hint(`正在拼接第 ${drawn}/${stitch.frames.length} 帧 · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
      }
    }

    const bitmap = await createImageBitmap(out);
    state.bitmap?.close?.();
    state.bitmap = bitmap;
    state.rect = null;
    draw();
    updateSelBox();
    setReady(true);
    const topSpan = Math.max(...tops, 0);
    const fixedNote =
      (uniformTop && tops[0] > 0
        ? ` · 已跳过吸顶头部 ${tops[0]}px`
        : topSpan > 0
          ? ` · 吸顶区逐屏变化 ${Math.min(...tops)}–${topSpan}px，已按帧跳过`
          : '') +
      (fixedBottom > 0 ? ` · 已跳过固定底栏 ${fixedBottom}px` : '');
    const guessNote = guessed ? ` · ${guessed} 处按滚动量推算（那段有动画或懒加载）` : '';
    // 少拼了就要明说：用户拿到一张比页面短的图，却不知道尾巴去哪了，比报错还难受
    // 少拼了就要明说，而且说清是哪种少：自己停的、预算用完、还是页面本身太长
    const cutNote = state.abort
      ? ` · 已停止，只拼到第 ${shots.length} 屏（后面没抓）`
      : stoppedEarly
        ? ` · 35 秒预算用完，只拼到第 ${shots.length} 屏（正文尾部没进来）`
        : plan.truncated
          ? ` · 页面太长，只拼到第 ${shots.length} 屏（正文尾部没进来）`
          : '';
    const elapsedNote = ` · 用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
    hint(
      `整页长截完成：${out.width}×${out.height}${fixedNote}${guessNote}${cutNote}${elapsedNote}`,
      guessed ? 'warn' : '',
    );
  } catch (err) {
    hint(`整页长截失败：${explainCaptureError(err)}`, 'error');
  } finally {
    // 无论成败都把页面滚回进来时的位置
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: restoreScroll, args: [originY] });
    } catch {
      /* 页面可能已经关了，忽略 */
    }
    state.capturing = false;
    state.abort = false;
    el.longshot.textContent = '整页长截';
    el.longshot.disabled = false;
    el.capture.disabled = false;
  }
}

function pointToImage(ev) {
  const rect = el.canvas.getBoundingClientRect();
  const scale = el.canvas.width / rect.width;
  return {
    x: Math.min(Math.max((ev.clientX - rect.left) * scale, 0), el.canvas.width),
    y: Math.min(Math.max((ev.clientY - rect.top) * scale, 0), el.canvas.height),
  };
}

el.canvasWrap.addEventListener('pointerdown', (ev) => {
  if (!state.bitmap || ev.button !== 0) return;
  const p = pointToImage(ev);
  state.drag = { x0: p.x, y0: p.y };
  el.canvasWrap.setPointerCapture(ev.pointerId);
});

el.canvasWrap.addEventListener('pointermove', (ev) => {
  if (!state.drag) return;
  const p = pointToImage(ev);
  state.rect = {
    x: Math.min(state.drag.x0, p.x),
    y: Math.min(state.drag.y0, p.y),
    w: Math.abs(p.x - state.drag.x0),
    h: Math.abs(p.y - state.drag.y0),
  };
  updateSelBox();
});

el.canvasWrap.addEventListener('pointerup', (ev) => {
  if (!state.drag) return;
  state.drag = null;
  el.canvasWrap.releasePointerCapture?.(ev.pointerId);
  // 小于 8px 的拖动当作误触，回到整张
  if (state.rect && (state.rect.w < 8 || state.rect.h < 8)) state.rect = null;
  updateSelBox();
});

el.reset.addEventListener('click', () => {
  state.rect = null;
  updateSelBox();
});

el.capture.addEventListener('click', capture);
el.longshot.addEventListener('click', () => {
  if (state.capturing) {
    state.abort = true;
    hint('正在收尾：这一屏抓完就停，把已抓的部分拼起来', 'warn');
    return;
  }
  longCapture();
});

el.copy.addEventListener('click', async () => {
  try {
    const blob = await canvasBlob(currentCanvas());
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    hint('已复制到剪贴板');
  } catch (err) {
    hint(`复制失败：${err?.message || err}，可以改用「存 PNG」`, 'warn');
  }
});

el.download.addEventListener('click', async () => {
  try {
    const blob = await canvasBlob(currentCanvas());
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stillframe-${stamp()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    hint('已交给浏览器下载');
  } catch (err) {
    hint(`保存失败：${err?.message || err}`, 'error');
  }
});

el.open.addEventListener('click', async () => {
  const editor = (el.editorUrl.value || '').trim() || DEFAULT_EDITOR;
  let copied = false;
  try {
    const blob = await canvasBlob(currentCanvas());
    if (blob.size <= MAX_COPY_BYTES) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    }
  } catch {
    copied = false;
  }
  await chrome.storage.local.set({ editorUrl: editor });
  await chrome.tabs.create({ url: editor });
  hint(
    copied
      ? '已打开编辑台：在页面里按 Ctrl+V 就能把这张图接进来'
      : '已打开编辑台，但剪贴板没写成功，请用「存 PNG」再在编辑台「打开图片」选它',
    copied ? '' : 'warn',
  );
});

chrome.storage.local.get({ editorUrl: DEFAULT_EDITOR }).then((v) => {
  el.editorUrl.value = v.editorUrl;
});

el.editorUrl.addEventListener('change', () => {
  const v = el.editorUrl.value.trim() || DEFAULT_EDITOR;
  el.editorUrl.value = v;
  chrome.storage.local.set({ editorUrl: v });
});

// 打开即截：少点一次，符合截图工具的手感
setReady(false);
capture();
