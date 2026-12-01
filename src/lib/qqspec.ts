/**
 * QQ 截图模块的规格常量。
 *
 * 全部取自本机安装的 QQ 9.9.38（QQNT）：
 *   I:\Program Files\Tencent\QQNT\versions\9.9.38-54985\resources\app\QQScreenShot\
 *     QQScreenShot.rdb  → 界面 XML（ScreenCaptureWnd / OCRWnd / TranslateWnd / NailToDesktopWnd）
 *     Default.rdb       → 中文文案 StringBundle（Tips_Camera_* / Camera_* / Tips_Record_*）
 * 提取方式与原始行号见 docs/QQ-PARITY.md，不要凭印象改这里的常量。
 */

export interface QqTool {
  id: 'rect' | 'ellipse' | 'arrow' | 'pen' | 'mosaic' | 'text' | 'step';
  label: string;
  tip: string;
}

/** 工具栏前段：七个标注工具，顺序与 ScreenCaptureWnd/CaptureToolbar 一致。 */
export const QQ_TOOLS: QqTool[] = [
  { id: 'rect', label: '矩形', tip: '矩形工具' },
  { id: 'ellipse', label: '椭圆', tip: '椭圆工具' },
  { id: 'arrow', label: '箭头', tip: '箭头工具' },
  { id: 'pen', label: '画刷', tip: '画刷工具' },
  { id: 'mosaic', label: '马赛克', tip: '马赛克工具' },
  { id: 'text', label: '文字', tip: '文字工具' },
  { id: 'step', label: '序号', tip: '序号笔工具' },
];

/** 调色板：CameraPellette*Color 按钮的实际 Brush clrFrom 值。 */
export const QQ_PALETTE = [
  { name: '棕', value: '#800000' },
  { name: '红', value: '#FB3838' },
  { name: '深黄', value: '#F7883A' },
  { name: '黄', value: '#FFFF00' },
  { name: '深绿', value: '#308430' },
  { name: '绿', value: '#99CC00' },
  { name: '深蓝', value: '#385AD3' },
  { name: '蓝', value: '#3894E4' },
  { name: '深粉', value: '#800080' },
  { name: '粉', value: '#F31BF3' },
  { name: '深浅蓝', value: '#009999' },
  { name: '浅蓝', value: '#16DCDC' },
];

/** 线宽三档：CameraPelletteLineWidthBtn{Sigle,Triple,Seven}Pt。 */
export const QQ_WIDTHS = [
  { label: '细', value: 1 },
  { label: '中', value: 3 },
  { label: '粗', value: 7 },
];

/** 滤镜栏十二项，名称取 Tips_Camera_Toolbar_FilterBar_*。 */
export const QQ_FILTERS = [
  { id: 'none', label: '原图' },
  { id: 'sunshine', label: '日光海岸' },
  { id: 'lomo', label: 'LOMO' },
  { id: 'ageing', label: '旧照片' },
  { id: 'gray', label: '黑白照' },
  { id: 'sketch', label: '素描' },
  { id: 'classiclomo', label: '经典LOMO' },
  { id: 'rainbow', label: '彩虹' },
  { id: 'copperplate', label: '铜版画' },
  { id: 'polaroid', label: '拍立得' },
  { id: 'sweet', label: '日系甜美' },
  { id: 'nightfall', label: '黄昏' },
] as const;

export type QqFilterId = (typeof QQ_FILTERS)[number]['id'];

/** 文案全部来自 Default.rdb 的 StringBundle，保持与 QQ 一致。 */
export const QQ_TEXT = {
  windowCaptureTab: '截图',
  windowOcrTab: '识图',
  finish: '完成',
  finishTip: '完成截图',
  exitTip: '退出截图',
  saveTip: '保存 Ctrl+S',
  undo: '撤销编辑 Ctrl+Z',
  clear: '清除',
  long: '长截图',
  longTool: '长截图工具',
  transfer: '转发长截图',
  translate: '翻译',
  translatePanel: '屏幕翻译',
  ocr: '屏幕识图',
  nail: '钉在桌面上',
  record: '屏幕录制',
  filter: '滤镜工具',
  mosaicBlur: '模糊度',
  copyDone: '已复制到粘贴板',
  copied: '已复制',
  doubleClickHint: '双击可以快速完成截图。',
  polygonHint: '鼠标右键自由截图',
  altHint: '按住Alt键吸附直线',
  operTip: '双击快速完成截图 点右键或按ESC退出',
  colorInfo: 'RGB',
  recordStart: '开始录制',
  recordEnd: '结束录制',
  recordPrepare: '准备录制',
  soundOn: '扬声器开启',
  soundOff: '扬声器静音',
  voiceOn: '麦克风开启',
  voiceOff: '麦克风静音',
  selectOcr: '框选识别文字',
  selectTranslate: '框选翻译文字',
  selectRecord: '框选录屏区域',
  discerning: '正在识别',
  translating: '翻译中...',
  noOcr: '无识别结果',
  noTranslate: '无内容可翻译',
  ocrTitle: '屏幕识图',
  ocrEdit: '编辑',
  ocrCopy: '复制',
  ocrToDocx: '转为在线文档',
  ocrDownload: '下载',
  ocrCancel: '取消',
  ocrSave: '确认',
  translateWndTitle: '翻译',
  translateOnly: '仅查看译文',
  translateOrigin: '原文',
  nailLimit: '已达到截图窗口上限，请先关闭多余窗口。',
} as const;

export type QqTextKey = keyof typeof QQ_TEXT;

/** QQ 的原始中文文案是基准，英文只是同一套键位的翻译层；键必须一一对应。 */
export const QQ_TEXT_EN: Record<QqTextKey, string> = {
  windowCaptureTab: 'Capture',
  windowOcrTab: 'Extract',
  finish: 'Done',
  finishTip: 'Finish capture',
  exitTip: 'Exit capture',
  saveTip: 'Save Ctrl+S',
  undo: 'Undo Ctrl+Z',
  clear: 'Clear',
  long: 'Long shot',
  longTool: 'Scrolling capture tool',
  transfer: 'Send long shot',
  translate: 'Translate',
  translatePanel: 'Screen translation',
  ocr: 'Extract text',
  nail: 'Pin on top',
  record: 'Screen recording',
  filter: 'Filters',
  mosaicBlur: 'Blur amount',
  copyDone: 'Copied to clipboard',
  copied: 'Copied',
  doubleClickHint: 'Double-click to finish the capture.',
  polygonHint: 'Right-drag for free-form capture',
  altHint: 'Hold Alt to snap to a straight line',
  operTip: 'Double-click to finish · right-click or ESC to exit',
  colorInfo: 'RGB',
  recordStart: 'Start recording',
  recordEnd: 'Stop recording',
  recordPrepare: 'Preparing to record',
  soundOn: 'Speaker on',
  soundOff: 'Speaker muted',
  voiceOn: 'Microphone on',
  voiceOff: 'Microphone muted',
  selectOcr: 'Drag to select text',
  selectTranslate: 'Drag to select text to translate',
  selectRecord: 'Drag to select the recording area',
  discerning: 'Recognizing',
  translating: 'Translating…',
  noOcr: 'Nothing recognized',
  noTranslate: 'Nothing to translate',
  ocrTitle: 'Extract text',
  ocrEdit: 'Edit',
  ocrCopy: 'Copy',
  ocrToDocx: 'Open as an online doc',
  ocrDownload: 'Download',
  ocrCancel: 'Cancel',
  ocrSave: 'Confirm',
  translateWndTitle: 'Translate',
  translateOnly: 'Translation only',
  translateOrigin: 'Source text',
  nailLimit: 'Pin limit reached. Close some pinned shots first.',
};

/** 英文口径：工具、色板、滤镜的英文显示名，与上面中文原值一一对应（中文仍是基准）。 */
export const QQ_TOOLS_EN: Record<QqTool['id'], string> = {
  rect: 'Rectangle tool',
  ellipse: 'Ellipse tool',
  arrow: 'Arrow tool',
  pen: 'Brush tool',
  mosaic: 'Mosaic tool',
  text: 'Text tool',
  step: 'Number tool',
};

export const QQ_PALETTE_EN: Record<string, string> = {
  '#800000': 'Brown',
  '#FB3838': 'Red',
  '#F7883A': 'Dark amber',
  '#FFFF00': 'Yellow',
  '#308430': 'Dark green',
  '#99CC00': 'Green',
  '#385AD3': 'Dark blue',
  '#3894E4': 'Blue',
  '#800080': 'Dark pink',
  '#F31BF3': 'Pink',
  '#009999': 'Teal',
  '#16DCDC': 'Light blue',
};

export const QQ_FILTERS_EN: Record<QqFilterId, string> = {
  none: 'Original',
  sunshine: 'Sunshine coast',
  lomo: 'LOMO',
  ageing: 'Old photo',
  gray: 'Black & white',
  sketch: 'Sketch',
  classiclomo: 'Classic LOMO',
  rainbow: 'Rainbow',
  copperplate: 'Copperplate',
  polaroid: 'Polaroid',
  sweet: 'Soft sweet',
  nightfall: 'Dusk',
};
