import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * 「不该出现在源码里的中文」回归门。
 *
 * 由来：0.4.1 之前英文模式已经覆盖了骨架和取字/译屏两个面板，但录屏的两条 toast、长图
 * 「选区内是一块纯色」、取字「复制失败」、归档的十条报错、保存读图失败这几处仍写死在
 * 组件与 lib 里——英文界面下会突然冒出一句中文。这类漏网靠人眼翻是最不可靠的（它们在
 * 分支里，平时跑不到），所以做成静态判据：组件与 lib 里任何出现中文字面量的地方，必须
 * 在下面的白名单里写明理由。
 *
 * 判据口径：
 * - 只查 `src/**` 的 .ts/.tsx，注释与 `console.*` 调试日志不算（它们不上屏）；
 * - 白名单按文件登记，写清「为什么这个词不能走 t()」，不是随手放过；
 * - 新增界面文案请加到 `src/lib/i18n.ts` 的 ZH/EN 两份词典里。
 */

const SRC = join(__dirname, '..', 'src');
const CJK = /[\u4e00-\u9fa5]/;

/** 白名单：这些文件里的中文是数据或双语表，不是漏翻。 */
const ALLOW = new Map<string, string>([
  ['lib/i18n.ts', '词典本体：中文原文就该在这里'],
  ['lib/qqspec.ts', 'QQ 规格表：滤镜/工具/调色板名，另有一份 QQ_*_EN 与它成对'],
  ['lib/intent.ts', '内容判读结果的双语标签表，英文口径是另一份 KIND_LABEL_EN 等'],
  ['lib/translate.ts', '语言名本身是数据（简体中文 / 日本語），不随界面语言翻译'],
]);

/** 去掉注释与字符串以外的干扰：注释里的中文解释很多，不算漏翻。 */
function stripComments(code: string): string {
  let out = '';
  let i = 0;
  let quote: '"' | "'" | '`' | null = null;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    out += ch;
    i += 1;
  }
  return out;
}

const LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe('i18n 覆盖：源码里不该有漏翻的中文', () => {
  test('除白名单外，src 内的中文字面量必须走 t()', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/');
      if (ALLOW.has(rel)) continue;
      const code = stripComments(readFileSync(file, 'utf8'));
      const lines = code.split('\n');
      lines.forEach((line, index) => {
        // console 里的中文是开发日志，不上屏
        if (line.includes('console.')) return;
        // 同一行里已经带 `en:` 的，是「数据自带双语」的写法（语言列表、OCR 阶段名），
        // 例如 `{ id: 'chi_sim', zh: '仅中文', en: 'Chinese only' }`——不算漏翻。
        if (/\ben:\s*['"`]/.test(line)) return;
        for (const hit of line.match(LITERAL) ?? []) {
          if (!CJK.test(hit)) continue;
          offenders.push(`${rel}:${index + 1} ${hit.trim()}`);
        }
      });
    }
    expect(offenders, `这些地方的中文会漏到英文界面：\n${offenders.join('\n')}`).toEqual([]);
  });

  test('白名单只登记真实存在的文件（删文件时记得一起清）', () => {
    const files = new Set(walk(SRC).map((f) => relative(SRC, f).split('\\').join('/')));
    const missing = [...ALLOW.keys()].filter((rel) => !files.has(rel));
    expect(missing, `白名单里的文件已不存在：${missing.join(', ')}`).toEqual([]);
  });
});
