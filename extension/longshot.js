'use strict';

/**
 * 整页长截的纯计算部分：滚动步进、相邻两帧的重叠量、拼接落点。
 * 不碰 canvas 也不碰 chrome.*，所以能在单测里直接跑；popup.js 负责抓帧与画图。
 *
 * 像素缓冲一律是 { width, height, data }（data 为 RGBA 的 Uint8ClampedArray），
 * 这样同一份实现既能吃 ImageData，也能吃测试里手搓的数组。
 */
(function (root) {
  const COLS = 96;

  /** 每行压成 COLS 个亮度采样，返回 Float32Array（长度 rows*COLS） + 每行方差。 */
  /** 某一行的平均亮度，判断"这行是不是背景白/黑"用。 */
  function rowMean(signature, row) {
    let sum = 0;
    for (let c = 0; c < COLS; c += 1) sum += signature.values[row * COLS + c];
    return sum / COLS;
  }

  function rowSignature(image) {
    const { width, height, data } = image;
    const rows = height;
    const out = new Float32Array(rows * COLS);
    const spread = new Float32Array(rows);
    const step = width / COLS;
    for (let y = 0; y < rows; y += 1) {
      let sum = 0;
      for (let c = 0; c < COLS; c += 1) {
        const x = Math.min(width - 1, Math.floor(c * step));
        const i = (y * width + x) * 4;
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        out[y * COLS + c] = lum;
        sum += lum;
      }
      const mean = sum / COLS;
      let variance = 0;
      for (let c = 0; c < COLS; c += 1) {
        const d = out[y * COLS + c] - mean;
        variance += d * d;
      }
      spread[y] = Math.sqrt(variance / COLS);
    }
    return { values: out, spread, rows };
  }

  /** 两段行签名的平均绝对差；空白行不参与，免得纯色区域把结果拉成 0。 */
  function diffRows(a, b, aStart, bStart, count) {
    let total = 0;
    let used = 0;
    for (let r = 0; r < count; r += 1) {
      const rowA = aStart + r;
      const rowB = bStart + r;
      if (a.spread[rowA] < 1.5 && b.spread[rowB] < 1.5) continue;
      for (let c = 0; c < COLS; c += 1) {
        total += Math.abs(a.values[rowA * COLS + c] - b.values[rowB * COLS + c]);
      }
      used += 1;
    }
    if (!used) return { score: Number.NaN, used: 0 };
    return { score: total / (used * COLS), used };
  }

  /**
   * 量吸顶区：所有帧在同一行上长得一模一样、且这一带确实有内容，就是被固定的头部
   * （导航条、cookie 条都算）。纯拼接没法避免它每屏都出现一次，只能识别出来后从
   * 第二屏起跳掉——结果里于是只留一条。
   */
  function detectFixedTop(signatures, options) {
    const opts = options || {};
    if (!signatures.length) return 0;
    const rows = signatures[0].rows;
    const cap = Math.max(0, Math.min(rows - 1, Math.round((opts.maxRatio ?? 0.3) * rows)));
    const tol = opts.tolerance ?? 8;
    const same = (r) => {
      const a = signatures[0];
      for (let i = 1; i < signatures.length; i += 1) {
        const b = signatures[i];
        // 两边都是空白行不算"相同"，否则整页顶部的留白会被当成固定区切掉
        if (Math.max(a.spread[r], b.spread[r]) < 1.5) continue;
        for (let c = 0; c < COLS; c += 1) {
          if (Math.abs(a.values[r * COLS + c] - b.values[r * COLS + c]) > tol) return false;
        }
      }
      return true;
    };
    let band = 0;
    for (let r = 0; r < cap; r += 1) {
      if (!same(r)) break;
      band = r + 1;
    }
    if (!band) return 0;
    // 拿固定区下方那一段估出页面背景色：header 可能是整块深色（行方差为 0），
    // 光看方差分不出"深色导航"和"白色留白"，得靠颜色跟背景比。
    const bgFrom = Math.min(rows - 1, band + 8);
    const bgTo = Math.min(rows - 1, band + 120);
    let bg = 0;
    let count = 0;
    for (let r = bgFrom; r <= bgTo; r += 1) {
      if (signatures[0].spread[r] < 1.5) { bg += rowMean(signatures[0], r); count += 1; }
    }
    bg = count ? bg / count : -1;
    // header 与正文之间的留白也"帧帧相同"，但那不是 header，尾部背景行要退掉
    while (band > 0) {
      const r = band - 1;
      const flat = signatures[0].spread[r] < 1.5;
      const matchesBg = bg >= 0 && Math.abs(rowMean(signatures[0], r) - bg) < 14;
      if (!(flat && matchesBg)) break;
      band -= 1;
    }
    return band;
  }

  /** 量两帧顶部"逐行一模一样"的前缀长度：固定 chrome（导航、中途弹出的横幅）都落在这里。 */
  function prefixMatch(a, b, options) {
    const opts = options || {};
    const rows = Math.min(a.rows, b.rows);
    const cap = Math.max(0, Math.min(rows - 1, Math.round((opts.maxRatio ?? 0.35) * rows)));
    const tol = opts.tolerance ?? 8;
    let band = 0;
    let ended = false;
    for (let r = 0; r < cap; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        if (Math.abs(a.values[r * COLS + c] - b.values[r * COLS + c]) > tol) { ended = true; break; }
      }
      if (ended) break;
      band = r + 1;
    }
    if (!band) return 0;
    // 页面顶部的留白每屏都相同，会被当成"固定区"多算一截（实测多 12px）。
    // 与吸顶那套一样退回贴着页面底色的尾部空白行：底色取全帧平坦行里出现最多的一档。
    const hist = new Map();
    for (let r = band; r < rows; r += 1) {
      if (a.spread[r] >= 1.5) continue;
      const bucket = Math.round(rowMean(a, r) / 10);
      hist.set(bucket, (hist.get(bucket) ?? 0) + 1);
    }
    let bestBucket = null;
    let bestCount = 0;
    for (const [bucket, count] of hist) {
      if (count > bestCount) { bestBucket = bucket; bestCount = count; }
    }
    const bg = bestBucket === null ? -1 : bestBucket * 10;
    while (band > 0 && bg >= 0) {
      const r = band - 1;
      if (a.spread[r] < 1.5 && Math.abs(rowMean(a, r) - bg) < 14) band -= 1;
      else break;
    }
    return band;
  }

  /**
   * 逐帧认吸顶高度：页面中途弹出常驻横幅（cookie 条、活动浮层）时，前几屏的固定区是 64px、
   * 后几屏变成 112px——全局只用一个高度，后几屏就会被盖住正文，重叠也全判错。
   * 这里取「与前一帧、与后一帧前缀的较大者」：单次台阶变化时，变化前后各帧都拿到自己的值。
   */
  function detectFixedTopPerFrame(signatures, options) {
    const opts = options || {};
    if (!signatures.length) return [];
    if (signatures.length === 1) return [detectFixedTop(signatures, opts)];
    const out = [];
    for (let i = 0; i < signatures.length; i += 1) {
      let band = 0;
      if (i > 0) band = Math.max(band, prefixMatch(signatures[i - 1], signatures[i], opts));
      if (i < signatures.length - 1) band = Math.max(band, prefixMatch(signatures[i], signatures[i + 1], opts));
      out.push(band);
    }
    return out;
  }

  /**
   * 量固定底栏：cookie 横幅、客服按钮、悬浮播放条这类贴在视口底部的东西，每屏都在，
   * 纯拼接会在每屏交界处各留一条。识别方式与吸顶对称——所有帧从底部往上同一行长得
   * 一模一样且带内容，就是固定的底栏，拼接时从末帧之外的帧底部切掉。
   */
  function detectFixedBottom(signatures, options) {
    const opts = options || {};
    if (!signatures.length) return 0;
    const rows = signatures[0].rows;
    const cap = Math.max(0, Math.min(rows - 1, Math.round((opts.maxRatio ?? 0.3) * rows)));
    const tol = opts.tolerance ?? 8;
    const same = (r) => {
      for (let i = 1; i < signatures.length; i += 1) {
        const a = signatures[0];
        const b = signatures[i];
        for (let c = 0; c < COLS; c += 1) {
          if (Math.abs(a.values[r * COLS + c] - b.values[r * COLS + c]) > tol) return false;
        }
      }
      return true;
    };
    let band = 0;
    for (let k = 0; k < cap; k += 1) {
      if (!same(rows - 1 - k)) break;
      band = k + 1;
    }
    if (!band) return 0;

    // 光看"帧帧相同"分不出两种东西：真正的固定底栏，和页面底部的纯色留白。
    // 判据是颜色——底栏的颜色与页面底色不同；留白的颜色就是底色。
    // 底色取候选区以外平坦行里出现最多的一档（页面正文底色通常占绝对多数），
    // 取不到再退一步用候选区上方最近的一条平坦行。
    const hist = new Map();
    for (let r = 0; r < rows - band; r += 1) {
      if (signatures[0].spread[r] >= 1.5) continue;
      const bucket = Math.round(rowMean(signatures[0], r) / 10);
      hist.set(bucket, (hist.get(bucket) ?? 0) + 1);
    }
    let bestBucket = null;
    let bestCount = 0;
    for (const [bucket, count] of hist) {
      if (count > bestCount) { bestBucket = bucket; bestCount = count; }
    }
    let bg = bestBucket === null ? -1 : bestBucket * 10;
    if (bg < 0) {
      for (let r = rows - band - 1; r >= Math.max(0, rows - band - 120); r -= 1) {
        if (signatures[0].spread[r] < 1.5) { bg = rowMean(signatures[0], r); break; }
      }
    }
    if (bg >= 0) {
      // 「跟底色一个色」也要分两种：整条都是平坦留白（那是页面空白），
      // 和一根白底、带字的条（cookie 说明、版权条）——后者有内容，就是真底栏。
      // 只看第一行的均值会把白的条误判成留白：它的上下内边距常常是纯白。
      let hasContent = false;
      let allFlat = true;
      for (let r = rows - band; r < rows; r += 1) {
        if (signatures[0].spread[r] >= 1.5) { hasContent = true; allFlat = false; break; }
        if (Math.abs(rowMean(signatures[0], r) - bg) >= 14) allFlat = false;
      }
      if (!hasContent && allFlat) return 0;
    }
    return band;
  }

  /**
   * 找相邻两帧的重叠：把上一帧尾部与下一帧头部对齐，在 hint 附近搜一段。
   * hint 是"按滚动步长推算的重叠像素"，搜索半径默认取视口高度的 12%。
   */
  function findOverlap(prev, next, options) {
    return findOverlapSignatures(rowSignature(prev), rowSignature(next), options);
  }

  /** 同上，但直接吃预先算好的行签名——按帧只算一次，省内存也省时间。 */
  function findOverlapSignatures(sigPrev, sigNext, options) {
    const opts = options || {};
    const height = sigPrev.rows;
    // 下一帧的顶部可能是被固定的头部，比较时要从它下面开始，否则拿 header 去对正文必然对不上
    const top = Math.max(0, Math.min(height - 1, Math.round(opts.top ?? 0)));
    // 固定底栏每屏都长一样，拿它参与比对会制造"假重叠"；比较区间从底栏上面开始
    const bottom = Math.max(0, Math.min(height - top - 1, Math.round(opts.bottom ?? 0)));
    const usable = height - top - bottom;
    const minOverlap = Math.max(1, Math.round((opts.minOverlap ?? 0.08) * usable));
    const maxOverlap = Math.min(usable, Math.round((opts.maxOverlap ?? 0.92) * usable));
    const hint = Math.max(minOverlap, Math.min(maxOverlap, Math.round(opts.hint ?? usable * 0.25)));
    const radius = Math.max(8, Math.round((opts.radius ?? 0.12) * height));
    const from = Math.max(minOverlap, hint - radius);
    const to = Math.min(maxOverlap, hint + radius);

    // 隔几像素粗扫，再在最优处 1 像素精修：只按 2 像素步进会跳过错位，
    // 实测错 1 像素就能把分数从 0 抬到 20 上下，正好被阈值判死。
    const coarse = Math.max(2, Math.round(radius / 24));
    let best = { overlap: 0, score: Infinity };
    const probe = (o) => {
      if (o < minOverlap || o > maxOverlap) return;
      // 上一帧的尾巴取「底栏上方最后 o 行」，下一帧按 top 起对齐
      const diff = diffRows(sigPrev, sigNext, height - bottom - o, top, Math.min(o, sigNext.rows - top - bottom));
      if (!Number.isFinite(diff.score)) return;
      if (diff.score < best.score) best = { overlap: o, score: diff.score };
    };
    for (let o = from; o <= to; o += coarse) probe(o);
    if (!best.overlap) {
      return { overlap: 0, score: best.score, accepted: false };
    }
    const around = best.overlap;
    for (let o = around - coarse + 1; o <= around + coarse - 1; o += 1) probe(o);
    const threshold = opts.threshold ?? 18;
    if (!best.overlap || best.score > threshold) {
      return { overlap: 0, score: best.score, accepted: false };
    }
    return { overlap: best.overlap, score: best.score, accepted: true };
  }

  /**
   * 滚动步进：按 viewH 的 3/4 走一步，给重叠留余量；到底时最后一步贴齐页面底部。
   * maxShots 是保险上限（浏览器标签页高度可能几千像素，帧数太多就别硬拼）。
   */
  function planScroll(docH, viewH, options) {
    const opts = options || {};
    const step = Math.max(40, Math.round(viewH * (opts.stepRatio ?? 0.75)));
    const maxY = Math.max(0, docH - viewH);
    const ys = [];
    for (let y = 0; y < maxY; y += step) ys.push(y);
    ys.push(maxY);
    const capped = ys.slice(0, opts.maxShots ?? 40);
    return { positions: capped, truncated: ys.length > (opts.maxShots ?? 40) };
  }

  /**
   * 拼接落点：返回每帧要画的源区间与目标 y；总高度里已经扣掉重叠。
   * overlaps 由调用方逐对算好（因为要在 popup 里边抓边算）。
   */
  function stitchPlan(heights, overlaps, options) {
    const opts = options || {};
    const frames = [];
    let destY = 0;
    for (let i = 0; i < heights.length; i += 1) {
      const rawTop = Array.isArray(opts.top) ? (opts.top[i] ?? 0) : (opts.top ?? 0);
      const top = i === 0 ? 0 : Math.max(0, Math.min(Math.round(rawTop), heights[i] - 1));
      // 只留一条：底栏在末帧照画（结果里贴着页尾出现一次），前面的帧都从底部切掉
      const bottom = i === heights.length - 1 ? 0 : Math.max(0, Math.min(heights[i] - top - 1, Math.round(opts.bottom ?? 0)));
      const usable = heights[i] - top - bottom;
      const overlap = i === 0 ? 0 : Math.max(0, Math.min(overlaps[i - 1] ?? 0, usable));
      const srcY = top + overlap;
      const srcH = usable - overlap;
      frames.push({ index: i, srcY, srcH, destY });
      destY += srcH;
    }
    return { frames, height: destY };
  }

  root.LongShot = {
    rowSignature,
    findOverlap,
    findOverlapSignatures,
    detectFixedTop,
    detectFixedTopPerFrame,
    detectFixedBottom,
    planScroll,
    stitchPlan,
    COLS,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
