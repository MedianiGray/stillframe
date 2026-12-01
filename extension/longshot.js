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
    const minOverlap = Math.max(1, Math.round((opts.minOverlap ?? 0.08) * height));
    const maxOverlap = Math.min(height, Math.round((opts.maxOverlap ?? 0.92) * height));
    const hint = Math.max(minOverlap, Math.min(maxOverlap, Math.round(opts.hint ?? height * 0.25)));
    const radius = Math.max(8, Math.round((opts.radius ?? 0.12) * height));
    const from = Math.max(minOverlap, hint - radius);
    const to = Math.min(maxOverlap, hint + radius);

    // 隔几像素粗扫，再在最优处 1 像素精修：只按 2 像素步进会跳过错位，
    // 实测错 1 像素就能把分数从 0 抬到 20 上下，正好被阈值判死。
    const coarse = Math.max(2, Math.round(radius / 24));
    let best = { overlap: 0, score: Infinity };
    const probe = (o) => {
      if (o < minOverlap || o > maxOverlap) return;
      const diff = diffRows(sigPrev, sigNext, height - o, 0, Math.min(o, sigNext.rows));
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
  function stitchPlan(heights, overlaps) {
    const frames = [];
    let destY = 0;
    for (let i = 0; i < heights.length; i += 1) {
      const overlap = i === 0 ? 0 : Math.max(0, Math.min(overlaps[i - 1] ?? 0, heights[i]));
      const srcY = overlap;
      const srcH = heights[i] - overlap;
      frames.push({ index: i, srcY, srcH, destY });
      destY += srcH;
    }
    return { frames, height: destY };
  }

  root.LongShot = { rowSignature, findOverlap, findOverlapSignatures, planScroll, stitchPlan, COLS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
