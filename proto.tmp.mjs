import './extension/longshot.js';
const LS = globalThis.LongShot;
const COLS = 96;

function fakePage(totalRows, width = 240) {
  const data = new Uint8ClampedArray(totalRows * width * 4);
  for (let y = 0; y < totalRows; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    const v = (y * 13 + x * 7) % 251;
    data[i] = v; data[i + 1] = (v * 3) % 251; data[i + 2] = (v * 5) % 251; data[i + 3] = 255;
  }
  return { width, data };
}
function slice(page, from, height) {
  const width = page.width;
  const data = new Uint8ClampedArray(height * width * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const s = ((from + y) * width + x) * 4;
      const d = (y * width + x) * 4;
      data[d] = page.data[s]; data[d+1] = page.data[s+1]; data[d+2] = page.data[s+2]; data[d+3] = 255;
    }
  }
  return { width, height, data };
}
// 半透明横幅：白底 alpha、黑色"字块"固定，底下内容透上来
function overlayBar(frame, height, alpha, animated = false, phase = 0) {
  const width = frame.width;
  const data = new Uint8ClampedArray(frame.data);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      let bar = 250; // 白底
      // 固定标志：左侧 0..60px 深色
      if (x < width * 0.25) bar = 20;
      if (animated && y > height * 0.6 && y < height * 0.85) {
        // 条内进度块，位置随帧变化
        const band = Math.round((x / width + phase) % 1 * 12);
        if (band < 4) bar = 40;
      }
      data[i] = alpha * bar + (1 - alpha) * data[i];
      data[i+1] = alpha * bar + (1 - alpha) * data[i+1];
      data[i+2] = alpha * bar + (1 - alpha) * data[i+2];
    }
  }
  return { width, height: frame.height, data };
}

function rowDiffMax(a, b, r) {
  let m = 0;
  for (let c = 0; c < COLS; c += 1) {
    const d = Math.abs(a.values[r*COLS+c] - b.values[r*COLS+c]);
    if (d > m) m = d;
  }
  return m;
}
function looseMatch(a, b, { maxRatio = 0.35, tolerance = 8, rel = 0.45, maxTol = 90 } = {}) {
  const rows = Math.min(a.rows, b.rows);
  const cap = Math.max(0, Math.min(rows - 1, Math.round(maxRatio * rows)));
  const diffs = new Float64Array(rows);
  for (let r = 0; r < rows; r += 1) diffs[r] = rowDiffMax(a, b, r);
  const body = [];
  for (let r = Math.round(rows * 0.35); r < Math.round(rows * 0.85); r += 1) body.push(diffs[r]);
  body.sort((x, y) => x - y);
  const ref = body.length ? body[Math.floor(body.length / 2)] : 0;
  const tol = Math.max(tolerance, Math.min(maxTol, rel * ref));
  let band = 0; let miss = 0;
  for (let r = 0; r < cap; r += 1) {
    if (diffs[r] <= tol) { band = r + 1; } else { miss += 1; if (miss > 0.15 * (r + 1) + 1) break; }
  }
  return band;
}

const page = fakePage(3000);
for (const [alpha, animated] of [[1, false], [1, true], [0.55, false], [0.7, true]]) {
  const frames = [0, 225, 450, 675].map((y, i) => overlayBar(slice(page, y, 300), 40, alpha, animated, i / 4));
  const sigs = frames.map((f) => LS.rowSignature(f));
  const strict = LS.detectFixedTopPerFrame(sigs, { maxRatio: 0.35 });
  const loose = sigs.map((s, i) => {
    let band = 0;
    if (i > 0) band = Math.max(band, looseMatch(sigs[i-1], s));
    if (i < sigs.length - 1) band = Math.max(band, looseMatch(s, sigs[i+1]));
    return band;
  });
  console.log(`alpha=${alpha} animated=${animated} strict=${strict.join(',')} loose=${loose.join(',')}`);
}
function majorityMatch(a, b, { maxRatio = 0.35, tolerance = 8, keep = 0.7 } = {}) {
  const rows = Math.min(a.rows, b.rows);
  const cap = Math.max(0, Math.min(rows - 1, Math.round(maxRatio * rows)));
  let band = 0;
  for (let r = 0; r < cap; r += 1) {
    let same = 0;
    for (let c = 0; c < COLS; c += 1) if (Math.abs(a.values[r*COLS+c] - b.values[r*COLS+c]) <= tolerance) same += 1;
    if (same / COLS >= keep) band = r + 1;
    else if (r - band >= 3) break;
    else break;
  }
  return band;
}
for (const [alpha, animated] of [[1, false], [1, true], [0.55, false], [0.7, true]]) {
  const frames = [0, 225, 450, 675].map((y, i) => overlayBar(slice(page, y, 300), 40, alpha, animated, i / 4));
  const sigs = frames.map((f) => LS.rowSignature(f));
  const maj = sigs.map((s, i) => {
    let band = 0;
    if (i > 0) band = Math.max(band, majorityMatch(sigs[i-1], s));
    if (i < sigs.length - 1) band = Math.max(band, majorityMatch(s, sigs[i+1]));
    return band;
  });
  console.log(`majority alpha=${alpha} animated=${animated} ${maj.join(',')}`);
}
// 对照：无横幅的普通滚动页，loose 不应误判
const plain = [0, 225, 450, 675].map((y) => slice(page, y, 300));
const ps = plain.map((f) => LS.rowSignature(f));
console.log('plain strict', LS.detectFixedTopPerFrame(ps, { maxRatio: 0.35 }).join(','), 'loose', ps.map((s,i)=>{let b=0; if(i>0)b=Math.max(b,looseMatch(ps[i-1],s)); if(i<ps.length-1)b=Math.max(b,looseMatch(s,ps[i+1]));return b;}).join(','));
