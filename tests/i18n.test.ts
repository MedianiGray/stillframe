import { describe, expect, test } from 'vitest';
import { DICTIONARIES, MODE_DICTIONARIES, MODE_LABEL, modeText, t, setLang, getLang } from '../src/lib/i18n';
import {
  QQ_FILTERS,
  QQ_FILTERS_EN,
  QQ_PALETTE,
  QQ_PALETTE_EN,
  QQ_TOOLS,
  QQ_TOOLS_EN,
  type QqFilterId,
} from '../src/lib/qqspec';

/**
 * 双语回归：英文不许漏键，中文必须与旧文案逐字一致（E2E 里那些标题断言靠它）。
 * 这里只做纯字典校验，不碰 DOM。
 */
const MODES = ['snap', 'scroll', 'record', 'ocr', 'translate'] as const;

describe('i18n 词典', () => {
  test('英文覆盖所有中文键，且都不为空', () => {
    const zhKeys = Object.keys(DICTIONARIES.zh).sort();
    const enKeys = Object.keys(DICTIONARIES.en).sort();
    expect(enKeys).toEqual(zhKeys);
    for (const key of zhKeys) {
      expect(DICTIONARIES.en[key as keyof typeof DICTIONARIES.en].trim(), `英文缺 ${key}`).not.toBe('');
      expect(DICTIONARIES.zh[key as keyof typeof DICTIONARIES.zh].trim(), `中文缺 ${key}`).not.toBe('');
    }
  });

  test('五个模式的标题文案两套都在，且字段齐全', () => {
    for (const mode of MODES) {
      for (const lang of ['zh', 'en'] as const) {
        const text = MODE_DICTIONARIES[lang][mode];
        for (const field of ['heading', 'subtitle', 'title', 'tagline', 'detail'] as const) {
          expect(text[field].trim(), `${lang}.${mode}.${field}`).not.toBe('');
        }
        expect(text.keys.length).toBe(3);
      }
    }
  });

  test('中文标题保持旧写法（E2E 按这几条找页面）', () => {
    expect(modeText('snap', 'zh').heading).toBe('捕捉台 · 截图');
    expect(modeText('ocr', 'zh').heading).toBe('捕捉台 · 取字');
    expect(modeText('translate', 'zh').heading).toBe('捕捉台 · 译屏');
  });

  test('切换语言后 t() 与导航标签跟着变', () => {
    expect(getLang()).toBe('zh');
    expect(t('snap')).toBe('截图');
    setLang('en');
    expect(t('snap')).toBe('Snap');
    expect(t(MODE_LABEL.snap)).toBe('Snap');
    setLang('zh');
    expect(t(MODE_LABEL.translate)).toBe('译屏');
  });
});

describe('QQ 文案双语层', () => {
  test('英文键与中文键一一对应，且都不为空', async () => {
    const { QQ_TEXT, QQ_TEXT_EN } = await import('../src/lib/qqspec');
    const zhKeys = Object.keys(QQ_TEXT).sort();
    const enKeys = Object.keys(QQ_TEXT_EN).sort();
    expect(enKeys).toEqual(zhKeys);
    // 同形是合法的：RGB 这种两个语言都这么写，不算漏翻。
    const SAME_BY_DESIGN = new Set(['colorInfo']);
    for (const key of zhKeys) {
      const en = QQ_TEXT_EN[key as keyof typeof QQ_TEXT_EN];
      expect(en.trim(), `英文缺 ${key}`).not.toBe('');
      if (!SAME_BY_DESIGN.has(key)) {
        expect(en, `${key} 直接抄了中文`).not.toBe(QQ_TEXT[key as keyof typeof QQ_TEXT]);
      }
    }
  });

  test('qqText 跟着语言走：中文逐字不动，英文取翻译', async () => {
    const { QQ_TEXT, QQ_TEXT_EN } = await import('../src/lib/qqspec');
    const { qqText, setLang } = await import('../src/lib/i18n');
    setLang('zh');
    expect(qqText('finish')).toBe(QQ_TEXT.finish);
    expect(qqText('finish')).toBe('完成');
    setLang('en');
    expect(qqText('finish')).toBe(QQ_TEXT_EN.finish);
    expect(qqText('finish')).not.toBe('完成');
    setLang('zh');
  });
});

describe('占位符双语一致', () => {
  test('中文里出现的 {x} 占位符，英文必须是同一组', async () => {
    const { DICTIONARIES } = await import('../src/lib/i18n');
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(DICTIONARIES.zh) as Array<keyof typeof DICTIONARIES.zh>) {
      expect(names(DICTIONARIES.en[key]), `占位符不对齐：${key}`).toEqual(names(DICTIONARIES.zh[key]));
    }
  });

  test('tp 替换占位符，缺变量时原样留着不吞', async () => {
    const { tp } = await import('../src/lib/i18n');
    expect(tp('scrollStitched', { px: 42 }, 'zh')).toBe('拼接成功，重叠 42px');
    expect(tp('scrollAtEnd', { n: 7 }, 'en')).toContain('7 screens');
    expect(tp('scrollStitched', undefined, 'zh')).toBe('拼接成功，重叠 {px}px');
  });
});

test('qqspec 英文表覆盖工具/色板/滤镜全集', () => {
  const toolIds = QQ_TOOLS.map((item) => item.id).sort();
  expect(Object.keys(QQ_TOOLS_EN).sort()).toEqual(toolIds);
  for (const item of QQ_TOOLS) expect(QQ_TOOLS_EN[item.id].trim()).not.toBe('');

  const paletteValues = QQ_PALETTE.map((item) => item.value.toLowerCase()).sort();
  expect(Object.keys(QQ_PALETTE_EN).map((key) => key.toLowerCase()).sort()).toEqual(paletteValues);
  for (const key of Object.keys(QQ_PALETTE_EN)) expect(QQ_PALETTE_EN[key]).toMatch(/^[A-Za-z &]+$/);

  const filterIds = QQ_FILTERS.map((item) => item.id).sort();
  expect(Object.keys(QQ_FILTERS_EN).sort()).toEqual(filterIds);
  for (const id of Object.keys(QQ_FILTERS_EN) as QqFilterId[]) expect(QQ_FILTERS_EN[id].trim()).not.toBe('');

  // 英文名不得直接复用中文原值
  for (const item of QQ_TOOLS) expect(QQ_TOOLS_EN[item.id]).not.toBe(item.tip);
});
