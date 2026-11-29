import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * 对比度回归：深色底上的正文色不能低于 WCAG AA 的 4.5:1。
 * 颜色真值来自 `tailwind.config.js`（这里只按十六进制解析，不引 tailwind 运行时），
 * 一旦有人把 muted 调暗、或者又在文字上挂 `text-muted/50` 这种半透明，这里就红。
 */
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function configHexes(): Set<string> {
  const text = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8');
  return new Set((text.match(/#[0-9A-Fa-f]{6}/g) ?? []).map((value) => value.toUpperCase()));
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const [light, dark] = a > b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

/** 半透明文字要先把前景叠到背景上再量，不能拿原色去算。 */
function blend(foreground: string, background: string, alpha: number): string {
  const parts = [1, 3, 5].map((offset) => {
    const fg = parseInt(foreground.slice(offset, offset + 2), 16);
    const bg = parseInt(background.slice(offset, offset + 2), 16);
    return Math.round(alpha * fg + (1 - alpha) * bg)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${parts.join('')}`.toUpperCase();
}

function tsxSources(dir: string): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...tsxSources(path));
    else if (path.endsWith('.tsx')) out.push({ path, text: readFileSync(path, 'utf8') });
  }
  return out;
}

describe('深色底对比度', () => {
  const hexes = configHexes();
  const paper = '#E7ECE8';
  const muted = '#8A9A91';
  const amber = '#E4A03C';
  const warn = '#E2683F';
  const backgrounds = ['#080B0A', '#0B0F0D', '#0F1412'];

  test('调色板里确实有这些色值（防配置被悄悄改掉）', () => {
    for (const hex of [paper, muted, amber, warn, ...backgrounds]) {
      expect(hexes.has(hex), `tailwind.config.js 里找不到 ${hex}`).toBe(true);
    }
  });

  test('正文与提示色在三种底色上都过 AA（4.5:1）', () => {
    for (const bg of backgrounds) {
      for (const [name, fg] of [
        ['paper', paper],
        ['muted', muted],
        ['amber', amber],
        ['signal-warn', warn],
      ] as const) {
        expect(contrast(fg, bg), `${name} 在 ${bg} 上`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test('半透明提示色确实过不了 AA —— 所以代码里不该再用', () => {
    // 这条测试把「为什么禁掉」写死在数字里：muted/50 只有 2.45:1
    expect(contrast(blend(muted, '#080B0A', 0.5), '#080B0A')).toBeLessThan(4.5);
  });

  test('src 下的文字工具类不含 text-muted/50|60|70', () => {
    const offenders = tsxSources(join(ROOT, 'src')).filter((file) => /text-muted\/(?:50|60|70)\b/.test(file.text));
    expect(offenders.map((file) => file.path)).toEqual([]);
  });
});
