import { describe, expect, test } from 'vitest';
import { DICTIONARIES, MODE_DICTIONARIES, MODE_LABEL, modeText, t, setLang, getLang } from '../src/lib/i18n';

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
