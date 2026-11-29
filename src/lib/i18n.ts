/**
 * 界面语言：中文（默认）与英文。
 *
 * 范围先说清楚：这一版只覆盖**界面骨架**——左侧导航、五个模式的标题与说明、
 * 页面标题与副标题、图库/设置入口、以及设置面板的语言开关本身。
 * 面板内部的细节文案（按钮、提示、报错）仍是中文，属于下一步的活。
 *
 * 为什么不把字符串散在各组件里：`t()` 走一个模块级小 store，
 * 语言一变所有订阅组件一起重渲染，不用把 lang 一路当 props 传。
 */
import { useEffect, useState } from 'react';

export type Lang = 'zh' | 'en';

type Listener = () => void;

let current: Lang = 'zh';
const listeners = new Set<Listener>();

export function getLang(): Lang {
  return current;
}

export function setLang(next: Lang): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function subscribeLang(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 供组件订阅语言变化；返回当前语言。 */
export function useLang(): Lang {
  const [lang, setLocal] = useState<Lang>(current);
  useEffect(() => subscribeLang(() => setLocal(getLang())), []);
  return lang;
}

type ModeId = 'snap' | 'scroll' | 'record' | 'ocr' | 'translate';

interface ModeText {
  title: string;
  tagline: string;
  detail: string;
  keys: [string, string, string];
  heading: string;
  subtitle: string;
}

const ZH = {
  appName: 'Stillframe / 定格',
  snap: '截图',
  scroll: '长图',
  record: '录屏',
  ocr: '取字',
  translate: '译屏',
  library: '图库',
  settings: '设置',
  quick: '快捷浮窗',
  quickTip: '快捷浮窗 · 底部动作条（Ctrl+Alt+Q）',
  snapHint: '区域截图与标注',
  scrollHint: '滚动拼接长截图',
  recordHint: '区域录制与声音',
  ocrHint: '识别画面文字',
  translateHint: '取字后翻译',
  libraryTitle: '图库',
  librarySubtitle: '本机存下的捕捉记录',
  settingsTitle: '设置',
  settingsSubtitle: '识别、翻译与导出',
};

const EN: typeof ZH = {
  appName: 'Stillframe',
  snap: 'Snap',
  scroll: 'Scroll',
  record: 'Record',
  ocr: 'OCR',
  translate: 'Translate',
  library: 'Library',
  settings: 'Settings',
  quick: 'Quick bar',
  quickTip: 'Quick bar · bottom action strip (Ctrl+Alt+Q)',
  snapHint: 'Region capture + annotation',
  scrollHint: 'Stitch a scrolling page',
  recordHint: 'Record a region with audio',
  ocrHint: 'Read text off the screen',
  translateHint: 'Translate what OCR found',
  libraryTitle: 'Library',
  librarySubtitle: 'Captures saved on this machine',
  settingsTitle: 'Settings',
  settingsSubtitle: 'OCR, translation and export',
};

export type MessageKey = keyof typeof ZH;

/** 两份词典都导出去，测试要按键比对，保证英文不漏键。 */
export const DICTIONARIES = { zh: ZH, en: EN } as const;

export function t(key: MessageKey, lang: Lang = current): string {
  return (lang === 'en' ? EN : ZH)[key];
}

/** 左侧导航那一列的短标签。 */
export const MODE_LABEL: Record<ModeId, MessageKey> = {
  snap: 'snap',
  scroll: 'scroll',
  record: 'record',
  ocr: 'ocr',
  translate: 'translate',
};

export const MODE_HINT: Record<ModeId, MessageKey> = {
  snap: 'snapHint',
  scroll: 'scrollHint',
  record: 'recordHint',
  ocr: 'ocrHint',
  translate: 'translateHint',
};

const MODE_ZH: Record<ModeId, ModeText> = {
  snap: {
    heading: '捕捉台 · 截图',
    subtitle: '框选、标注、导出一步到位',
    title: '区域截图',
    tagline: '框一块屏幕，立刻落笔标注',
    detail:
      '冻结当前画面后自由框选，随后进入标注台：矩形、椭圆、箭头、画刷、马赛克、文字、序号笔，配 12 色 QQ 原值色板、三档线宽与 12 款滤镜，一次成图。',
    keys: ['框选时带 8 倍放大镜与色号', '工具栏顺序对齐 QQ 截图', '导出 PNG / JPEG 并可复制到剪贴板'],
  },
  scroll: {
    heading: '捕捉台 · 长图',
    subtitle: '滚动采集后自动拼接',
    title: '滚动长图',
    tagline: '一边滚，一边把画面缝起来',
    detail:
      '锁定一个区域后，你在目标窗口里滚动内容，每滚一屏点一次追加，程序自动寻找重叠行并拼接成整页长图；纵向、横向都成立。',
    keys: ['按行特征自动对重叠', '可手动指定重叠像素', '拼接结果可继续标注导出'],
  },
  record: {
    heading: '捕捉台 · 录屏',
    subtitle: '区域裁切录制',
    title: '区域录屏',
    tagline: '只录你要的那一块',
    detail:
      '框定区域后按帧裁切录制，可同时收录系统声音与麦克风；录制中用 QQ 录屏条那六件套边讲边画，标注会合进成片。',
    keys: ['区域裁切录制', '系统声 + 麦克风混音', '录制中可标注、可激光笔'],
  },
  ocr: {
    heading: '捕捉台 · 取字',
    subtitle: '本地 OCR',
    title: '提取文字',
    tagline: '画面里的字，直接变成可选文本',
    detail:
      '对框选区域做本地文字识别，中英混排自动分段，结果可复制、可存进图库备注。',
    keys: ['本地识别，不上传图片', '中英混排', '识别结果可二次编辑'],
  },
  translate: {
    heading: '捕捉台 · 译屏',
    subtitle: '识别后翻译',
    title: '屏幕翻译',
    tagline: '取字之后顺手译成你的语言',
    detail: '先识别画面文字，再调用你配置的翻译接口输出译文，原文与译文左右对照。',
    keys: ['支持 OpenAI 兼容 / DeepL / LibreTranslate', '原文译文对照', '可复制译文'],
  },
};

const MODE_EN: Record<ModeId, ModeText> = {
  snap: {
    heading: 'Capture · Snap',
    subtitle: 'Select, annotate, export in one pass',
    title: 'Region snap',
    tagline: 'Frame a slice of screen, annotate on the spot',
    detail:
      'Freeze the screen, drag out a region, then annotate: rect, ellipse, arrow, pen, mosaic, text and step numbers, with the 12-colour palette, three stroke widths and 12 filters. One pass to the final image.',
    keys: ['8x magnifier with colour readout', 'Toolbar order matches the classic picker', 'Export PNG / JPEG and copy to clipboard'],
  },
  scroll: {
    heading: 'Capture · Scroll',
    subtitle: 'Scroll, capture, stitch automatically',
    title: 'Scrolling capture',
    tagline: 'Scroll once, stitch the page together',
    detail:
      'Lock a region, scroll the target window and append each screenful; overlap rows are found automatically and stitched into one long page — vertically or horizontally.',
    keys: ['Row-feature overlap matching', 'Manual overlap override', 'Result can be annotated further'],
  },
  record: {
    heading: 'Capture · Record',
    subtitle: 'Region-cropped recording',
    title: 'Region recording',
    tagline: 'Record only the part you need',
    detail:
      'Crop recording to a region frame by frame, with system audio and microphone mixed in; annotate while recording and the marks are burned into the video.',
    keys: ['Region-cropped recording', 'System + mic mix', 'Annotate and laser-pointer while recording'],
  },
  ocr: {
    heading: 'Capture · OCR',
    subtitle: 'Local recognition, nothing uploaded',
    title: 'Extract text',
    tagline: 'Text on screen, turned into selectable words',
    detail: 'Local recognition on the selected region, mixed Chinese/English split into paragraphs; copy the result or save it with a note.',
    keys: ['Runs locally, images never uploaded', 'Mixed Chinese + English', 'Editable result'],
  },
  translate: {
    heading: 'Capture · Translate',
    subtitle: 'Recognise, then translate',
    title: 'Screen translation',
    tagline: 'Read the text, then hand it to your translator',
    detail: 'Recognise the region first, then call the translation provider you configured, with source and target side by side.',
    keys: ['OpenAI-compatible / DeepL / LibreTranslate', 'Side-by-side compare', 'Copy the translation'],
  },
};

/** 两套模式文案也给测试用。 */
export const MODE_DICTIONARIES = { zh: MODE_ZH, en: MODE_EN } as const;

export function modeText(mode: ModeId, lang: Lang = current): ModeText {
  return (lang === 'en' ? MODE_EN : MODE_ZH)[mode];
}
