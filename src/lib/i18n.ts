/**
 * 界面语言：中文（默认）与英文。
 *
 * 范围先说清楚：界面骨架（左侧导航、五个模式的标题与说明、页面标题与副标题、
 * 图库/设置入口、设置面板的语言开关）+ 取字与译屏两个面板的标题、按钮、空态、
 * 数量单位、占位符都已覆盖。录屏、长图、编辑台与各类 toast 仍是中文，
 * 属于下一步的活。
 *
 * 为什么不把字符串散在各组件里：`t()` 走一个模块级小 store，
 * 语言一变所有订阅组件一起重渲染，不用把 lang 一路当 props 传。
 */
import { useEffect, useState } from 'react';
import { QQ_TEXT, QQ_TEXT_EN, type QqTextKey } from './qqspec';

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


/**
 * QQ 文案的取值口：中文直接用 `QQ_TEXT` 原文（逐字不动，E2E 断言靠它），
 * 英文走 `QQ_TEXT_EN` 的同键翻译。
 */
export function qqText(key: QqTextKey): string {
  return getLang() === 'en' ? QQ_TEXT_EN[key] : QQ_TEXT[key];
}

/** 组件内用：直接拿到当前语言的那本字典（`qq.finish` 这种写法），语言切换会重渲染。 */
export function useQqText(): Record<QqTextKey, string> {
  const lang = useLang();
  return lang === 'en' ? QQ_TEXT_EN : QQ_TEXT;
}


/**
 * 带占位符的取值：字典里写 `{px}` / `{n}`，这里按变量替换。
 * 中文与英文共用同一套占位符名，避免两套模板漂移。
 */
export function tp(key: MessageKey, vars?: Record<string, string | number>, lang: Lang = current): string {
  let out = t(key, lang);
  if (vars) {
    for (const [name, value] of Object.entries(vars)) out = out.split(`{${name}}`).join(String(value));
  }
  return out;
}

/** 组件内用：语言切换即重渲染。 */
export function useT(): (key: MessageKey, vars?: Record<string, string | number>) => string {
  const lang = useLang();
  return (key: MessageKey, vars?: Record<string, string | number>) => tp(key, vars, lang);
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
  // —— 取字面板 ——
  ocrTitle: '提取文字',
  ocrRun: '识别',
  ocrRetry: '重试识别',
  ocrBusy: '准备中',
  ocrResult: '识别结果',
  ocrPara: '段落视图',
  ocrFlow: '可编辑',
  ocrCopy: '复制',
  ocrSave: '存图库',
  ocrExport: '导出 Markdown',
  ocrCopyClose: '复制并收起',
  ocrBack: '返回捕捉台',
  ocrToTranslate: '译屏 · 把这张图转成译文',
  ocrDetected: '检测到',
  ocrApply: '按建议',
  ocrConfidence: '置信度',
  ocrLocal: '本地识别 · 不上传图片',
  ocrChars: '字符',
  ocrSegments: '段',
  ocrPlaceholder: '识别结果会出现在这里，也可以直接改',
  ocrRetryTip: '语言包只在第一次识别时下载，之后走本地缓存。离线或内网环境可在设置里填内网 language-data 目录。',
  ocrFirstTip: '只有第一次需要下载，之后读本地缓存；内网可把 tessdata 放进站点目录或设置里指定。',
  ocrPreviewAlt: '待识别区域',
  // —— 译屏面板 ——
  trTitle: '屏幕翻译',
  trTo: '译为',
  trRun: '识别并翻译',
  trSetup: '先去配置翻译接口',
  trSetupBody: '翻译需要一个接口：OpenAI 兼容端点、DeepL Key 或自建 LibreTranslate 都行。填好之后回到这里即可。',
  trGlossary: '术语表',
  trClear: '清空',
  trSource: '原文',
  trTarget: '译文',
  trSourcePh: '识别到的原文',
  trTargetPh: '翻译结果',
  trProvider: '接口',
  trNoProvider: '未配置接口',
  trBack: '返回捕捉台',
  trStageOcr: '识别画面文字',
  trStageTrans: '翻译中',
  trPreviewAlt: '待翻译区域',
  scrollStitched: '拼接成功，重叠 {px}px',
  scrollNoOverlap: '没找到重叠区，按无重叠直接接上了，可用手动重叠再试',
  scrollAppendFailed: '追加失败',
  scrollNeedShell: '自动滚动需要向目标窗口发送滚轮事件，仅桌面壳支持；网页端请手动滚动后点追加',
  scrollVerticalOnly: '自动滚动目前只做竖向，横向请手动滚动后点追加',
  scrollFlat: '选区内是一块纯色，没有可拼接的内容：确认目标窗口落在选区里，或换一块区域再试',
  scrollNoResponse: '目标窗口没有响应自动滚动，已切换为手动追加：滚动后点加号即可',
  scrollAtEnd: '已滚到底，共 {n} 屏，自动滚动结束',
  scrollLostOverlap: '滚过去没找到重叠区，已停下：请手动滚动一屏并填写重叠像素',
  scrollAutoFailed: '自动滚动失败',
  scrollAutoRetry: '自动滚动失败：{err}；已切换为手动追加，滚动后点加号即可',
  scrollGhostNote: '（期间本窗口压住选区，已暂时隐身再恢复）',
  scrollSaved: '长截图已保存',
  scrollSaveFailed: '保存失败',
  scrollCopyFailed: '复制失败',
  scrollDirection: '选择滚动方向',
  scrollAppendOne: '追加一屏',
  scrollAutoScrolling: '正在自动滚动',
  scrollAutoTitle: '自动滚动（桌面壳，网页端不可用）',
  scrollManualOverlap: '手动重叠',
  scrollAuto: '自动',
  scrollReset: '重来',
  micNotAllowed: '麦克风没有授权，无法开启麦克风',
  shellNoPath: '桌面壳没有返回录制路径',
  srcMic: '麦克风',
  srcSystem: '系统声',
  recordStartNative: '开始录制（原生 30 帧，采{src}）',
  recordStartNativeSilent: '开始录制（原生 30 帧，无声）',
  recordStartFailed: '无法开始录制',
  recordStartWebAudio: '开始录制，已收录声音',
  recordStartWebSilent: '开始录制（无声）',
  recordNoResult: '没有拿到录制结果',
  recordDropNote: '，补 {n} 帧',
  recordDoneStats: '录制完成：{s} 秒，内容 {fps} 帧/秒{dropped}{backend}',
  recordStopFailed: '停止录制失败',
  recordDone: '录制完成',
  recordAutosaveDenied: '自动保存目录未授权，视频只存在图库里',
  recordSavedToLibrary: '已存入图库',
  recTipPen: '画刷工具',
  recTipRect: '矩形工具',
  recTipEllipse: '椭圆工具',
  recTipArrow: '箭头工具',
  recTipText: '文字工具',
  recTipLaser: '激光工具',
  recUndo: '撤销',
  recSoundOnNative: '系统声已开（WASAPI 环回）',
  recSoundTip: '录系统声：扬声器里放什么就录什么',
  recShareNoAudio: '本次共享没有系统声音，浏览器弹窗里要勾选音频',
  recPreparing: '准备中…',
  recFrames: '{n} 帧',
  recBackendTitle: '实际走的抓帧 + 编码组合',
  recPathCopied: '路径已复制，可直接粘到资源管理器',
  recPathCopyFailed: '复制失败，请手动选中路径',
  recCopyPath: '复制路径',
  tpNeedFormat: '没有解析到术语，请用「原词,译词」或 JSON 格式',
  tpImported: '已导入 {n} 条术语',
  tpNoText: '画面里没有识别到文字',
  tpDone: '已用 {p} 完成翻译',
  tpFailed: '翻译失败',
  tpCopied: '已复制',
  tpCopyFailed: '复制失败',
  tpGlossaryCleared: '已清空术语表',
  saveReadFailed: '无法读取图像数据',
  saveSystemFailed: '系统保存失败',
  saveDirNotAllowed: '自动保存目录未授权',
  saveTo: '已保存到 {path}',
  saveDone: '已保存',
  saveToDir: '已写入自动保存目录',
  saveDownloaded: '已下载',
  saveCanceled: '已取消保存',
  saveFailed: '保存失败',
  dbOpenFailed: '打开本地图库失败',
  dbPutFailed: '保存到图库失败',
  dbListFailed: '读取图库失败',
  dbGetFailed: '读取图库条目失败',
  dbDeleteFailed: '删除图库条目失败',
  dbClearFailed: '清空图库失败',
  capUnsupported: '当前浏览器不支持屏幕捕捉，请使用桌面端或 Chrome / Edge',
  capReadFailed: '无法读取屏幕画面',
  capNoFrame: '屏幕捕捉没有返回画面，请重新授权',
  nativeHostUnavailable: '原生宿主不可用',
  canvasFailed: '无法创建画布上下文',
  frameNotReady: '画面尚未就绪，请稍后重试',
  nativeDecodeFailed: '无法解码原生命令返回的图像',
  nativeNoImage: '原生命令没有返回图像',
  recordPermRequested: '已请求屏幕录制授权，请在系统弹窗里允许后再点一次「开始捕捉」',
  androidNoImage: 'Android 壳没有返回图像，请检查屏幕录制授权',
  nativeNoWindowImage: '原生命令没有返回窗口画面',
  autoscrollNeedShell: '自动滚动需要桌面壳',
  autostartDesktopOnly: '只有桌面端才能设置开机自启',
  notImage: '这不是图片文件',
  exportImageFailed: '导出图片失败',
  clipboardUnsupported: '当前环境不支持直接写入图片剪贴板，请改用下载',
  fileReadFailed: '读取文件失败',
  recordCanvasFailed: '无法创建录制画布',
  recordNotStarted: '录制尚未开始',
  dirAuthUnsupported: '当前浏览器不支持目录授权，请改用下载',
  sampleCanvasFailed: '无法创建取样画布',
  trNoText: '没有可翻译的文字',
  trNotConfigured: '翻译服务尚未配置，请到设置页填写接口地址与密钥',
  trNotConfiguredShort: '翻译服务尚未配置',
  trHttpStatus: '翻译接口返回 {status}，请检查地址与密钥',
  trNoContent: '翻译接口没有返回内容',
  providerOpenAI: 'OpenAI 兼容接口',
  trDeepLStatus: 'DeepL 返回 {status}',
  trDeepLEmpty: 'DeepL 没有返回译文',
  trLibreStatus: 'LibreTranslate 返回 {status}',
  trLibreEmpty: 'LibreTranslate 没有返回译文',
  ocrPackReady: '语言包就绪 {code}',
  ocrPackRead: '读取内置语言包 {code}',
  ocrPackDownload: '下载语言包 {code}',
  ocrPackFail: '语言包 {code} 下载失败：HTTP {status}',
  ocrPackUnzip: '解压语言包 {code}',
  ocrExportFailed: '识别图像导出失败',
  zoomCanvasFailed: '无法创建缩放画布',
  libLoadFailed: '读取图库失败',
  libClearConfirm: '清空图库？这会删除本机所有捕捉记录。',
  libCleared: '图库已清空',
  libClose: '关闭',
  libCopied: '已复制到剪贴板',
  libCopyUnsupported: '该类型不支持直接复制，请下载',
  libDeleted: '已删除',
  cwTaskbarHint: '请点任务栏里的 Stillframe',
  cwSelfInShot: '画面里可能带着本窗口',
  cwWindowListFailed: '读窗口列表失败',
  cwNoWindowFrame: '窗口画面没有返回',
  cwWindowShotFailed: '窗口截图失败',
  cwBadImage: '这张图读不出来',
  cwReasonUnknown: '原因不明',
  cwNoNativeFrame: '原生抓帧没有返回画面',
  cwCannotStart: '无法开始捕捉',
  cwPermDenied: '你取消了屏幕授权',
  cwScrollNeedsShare: '长图需要持续抓帧，请改用浏览器屏幕共享',
  cwRecordNeedsShare: '录屏需要持续抓帧，请改用浏览器屏幕共享',
  cwScrollReauth: '长截图需要再授权一次屏幕捕捉',
  cwRecordReauth: '录屏需要再授权一次屏幕捕捉',
  hintOcr: '框选识别文字 · 双击快速完成 · 右键退出',
  hintTranslate: '框选翻译文字 · 双击快速完成 · 右键退出',
  hintRecord: '框选录屏区域 · 双击快速开始 · 右键退出',
  hintScroll: '框选长截图区域 · 双击快速完成 · 右键退出',
  hintSnap: '拖动框选区域 · 双击快速完成 · 右键退出',
  tabAnnotate: '标注台',
  tabOcr: '取字',
  tabTranslate: '译屏',
  cwDropTarget: '松手就把这张图送进{target}',
  cwRequestingPerm: '正在请求屏幕授权',
  cwStartCap: '开始捕捉',
  cwOpenImage: '打开图片',
  cwDropHint: '打开本地图片，直接进标注台 / 取字 / 译屏（也可以把图片拖进窗口）',
  cwCaptureNow: '立即取帧',
  cwDelayTip: '等 {s} 秒再取帧，留时间展开菜单/右键',
  cwNow: '立即',
  capNoteWeb: '网页端每次需浏览器授权 · 桌面端无此步骤',
  capNoteAndroid: 'Android 壳走系统录屏授权 · 首次会弹一次',
  capNoteDesktop: '桌面壳直接调用系统截屏 · 无需授权',
  hotkeyTip: 'Ctrl+Alt+Q 呼出快捷浮窗 · 主键 Ctrl+Alt+S / C / R / O / F（被占用时自动换 Ctrl+Shift+同字母）直接进入对应模式',
  cwRefreshing: '刷新中',
  cwRefresh: '刷新',
  capLimitWeb: '网页端受浏览器沙箱限制：截屏必须由你逐次授权，无法全局热键，也无法隐藏自身窗口或让贴图常驻最前。这三项在桌面端由系统接口实现，源码见仓库 desktop 目录。',
  capLimitAndroid: 'Android 壳已接管系统截屏与悬浮窗。录屏需要一次 MediaProjection 授权，且系统要求常驻一条前台通知；连续取帧走 PNG 回传，帧率受限于系统截屏耗时。',
  capLimitDesktop: '桌面壳已接管系统截屏、置顶贴图与全局热键，截图前会自动收起自身窗口。录屏为原生连续抓帧并按 30fps 排帧，实测 1080p 区域约 20–30fps（抓帧 8–29ms/帧，视桌面内容与机器而定）；点「开始录制」后要先等首帧就绪，按钮显示「准备中…」。',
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
  // —— OCR panel ——
  ocrTitle: 'Extract text',
  ocrRun: 'Recognise',
  ocrRetry: 'Retry',
  ocrBusy: 'Preparing',
  ocrResult: 'Result',
  ocrPara: 'Paragraphs',
  ocrFlow: 'Editable',
  ocrCopy: 'Copy',
  ocrSave: 'Save to library',
  ocrExport: 'Export Markdown',
  ocrCopyClose: 'Copy and close',
  ocrBack: 'Back to capture',
  ocrToTranslate: 'Translate · send this image to the translator',
  ocrDetected: 'Detected',
  ocrApply: 'Apply',
  ocrConfidence: 'Confidence',
  ocrLocal: 'Local OCR · images never uploaded',
  ocrChars: 'chars',
  ocrSegments: 'paragraphs',
  ocrPlaceholder: 'Recognised text shows up here, and you can edit it directly',
  ocrRetryTip: 'Language data downloads once, then comes from the local cache. Offline or intranet setups can point to a local language-data folder in Settings.',
  ocrFirstTip: 'Only the first run downloads; later runs read the local cache. On an intranet, drop tessdata into the site folder or set it in Settings.',
  ocrPreviewAlt: 'Region to read',
  // —— Translate panel ——
  trTitle: 'Screen translation',
  trTo: 'Translate to',
  trRun: 'Recognise & translate',
  trSetup: 'Set up a provider first',
  trSetupBody: 'Translation needs a provider: an OpenAI-compatible endpoint, a DeepL key, or your own LibreTranslate. Fill it in Settings, then come back here.',
  trGlossary: 'Glossary',
  trClear: 'Clear',
  trSource: 'Source',
  trTarget: 'Translation',
  trSourcePh: 'Recognised source text',
  trTargetPh: 'Translation',
  trProvider: 'Provider',
  trNoProvider: 'No provider configured',
  trBack: 'Back to capture',
  trStageOcr: 'Recognising text',
  trStageTrans: 'Translating',
  trPreviewAlt: 'Region to translate',
  scrollStitched: 'Stitched · overlap {px}px',
  scrollNoOverlap: 'No overlap found — stitched without overlap. Set the manual overlap and retry.',
  scrollAppendFailed: 'Append failed',
  scrollNeedShell: 'Auto-scroll sends wheel events to the target window, which only the desktop shell can do. On the web, scroll manually, then press append.',
  scrollVerticalOnly: 'Auto-scroll is vertical only for now. For horizontal, scroll manually and press append.',
  scrollFlat: 'The selection is a flat color with nothing to stitch. Make sure the target window sits inside the selection, or pick another area.',
  scrollNoResponse: 'The target window did not respond to auto-scroll; switched to manual append — scroll, then press plus.',
  scrollAtEnd: 'Reached the bottom · {n} screens · auto-scroll finished',
  scrollLostOverlap: 'Lost the overlap after scrolling; stopped. Scroll one screen manually and enter the overlap in pixels.',
  scrollAutoFailed: 'Auto-scroll failed',
  scrollAutoRetry: 'Auto-scroll failed: {err}. Switched to manual append — scroll, then press plus.',
  scrollGhostNote: ' (The window covered the selection, so it was hidden then restored.)',
  scrollSaved: 'Long shot saved',
  scrollSaveFailed: 'Save failed',
  scrollCopyFailed: 'Copy failed',
  scrollDirection: 'Scroll direction',
  scrollAppendOne: 'Append a screen',
  scrollAutoScrolling: 'Auto-scrolling',
  scrollAutoTitle: 'Auto-scroll (desktop shell only)',
  scrollManualOverlap: 'Manual overlap',
  scrollAuto: 'Auto',
  scrollReset: 'Reset',
  micNotAllowed: 'Microphone permission denied — cannot turn the mic on',
  shellNoPath: 'The desktop shell returned no recording path',
  srcMic: 'microphone',
  srcSystem: 'system audio',
  recordStartNative: 'Recording started (native 30 fps, {src})',
  recordStartNativeSilent: 'Recording started (native 30 fps, silent)',
  recordStartFailed: 'Cannot start recording',
  recordStartWebAudio: 'Recording started with audio',
  recordStartWebSilent: 'Recording started (silent)',
  recordNoResult: 'No recording result returned',
  recordDropNote: ', {n} frames padded',
  recordDoneStats: 'Recording finished: {s}s, {fps} fps{dropped}{backend}',
  recordStopFailed: 'Failed to stop recording',
  recordDone: 'Recording finished',
  recordAutosaveDenied: 'Auto-save folder not authorized — the video only lives in the library',
  recordSavedToLibrary: 'Saved to library',
  recTipPen: 'Brush',
  recTipRect: 'Rectangle',
  recTipEllipse: 'Ellipse',
  recTipArrow: 'Arrow',
  recTipText: 'Text',
  recTipLaser: 'Laser',
  recUndo: 'Undo',
  recSoundOnNative: 'System audio on (WASAPI loopback)',
  recSoundTip: 'Record system audio: whatever the speakers play',
  recShareNoAudio: 'This share has no system audio — tick the audio option in the browser prompt',
  recPreparing: 'Preparing…',
  recFrames: '{n} frames',
  recBackendTitle: 'Capture + encode combination in use',
  recPathCopied: 'Path copied — paste it into Explorer',
  recPathCopyFailed: 'Copy failed — select the path manually',
  recCopyPath: 'Copy path',
  tpNeedFormat: 'No terms parsed — use "source,target" lines or JSON',
  tpImported: 'Imported {n} terms',
  tpNoText: 'No text recognized in the image',
  tpDone: 'Translated with {p}',
  tpFailed: 'Translation failed',
  tpCopied: 'Copied',
  tpCopyFailed: 'Copy failed',
  tpGlossaryCleared: 'Glossary cleared',
  saveReadFailed: 'Cannot read the image data',
  saveSystemFailed: 'System save failed',
  saveDirNotAllowed: 'Auto-save folder not authorized',
  saveTo: 'Saved to {path}',
  saveDone: 'Saved',
  saveToDir: 'Written to the auto-save folder',
  saveDownloaded: 'Downloaded',
  saveCanceled: 'Save cancelled',
  saveFailed: 'Save failed',
  dbOpenFailed: 'Cannot open the local library',
  dbPutFailed: 'Cannot save to the library',
  dbListFailed: 'Cannot read the library',
  dbGetFailed: 'Cannot read the library item',
  dbDeleteFailed: 'Cannot delete the library item',
  dbClearFailed: 'Cannot clear the library',
  capUnsupported: 'This browser cannot capture the screen — use the desktop app or Chrome / Edge',
  capReadFailed: 'Cannot read the screen frame',
  capNoFrame: 'Screen capture returned no frame — please authorize again',
  nativeHostUnavailable: 'Native host unavailable',
  canvasFailed: 'Cannot create a canvas context',
  frameNotReady: 'The frame is not ready yet — try again in a moment',
  nativeDecodeFailed: 'Cannot decode the image returned by the native command',
  nativeNoImage: 'The native command returned no image',
  recordPermRequested: 'Screen-recording permission requested — allow it in the system dialog, then press Capture again',
  androidNoImage: 'The Android shell returned no image — check the screen-recording permission',
  nativeNoWindowImage: 'The native command returned no window frame',
  autoscrollNeedShell: 'Auto-scroll requires the desktop shell',
  autostartDesktopOnly: 'Launch at login is only available in the desktop app',
  notImage: 'This file is not an image',
  exportImageFailed: 'Image export failed',
  clipboardUnsupported: 'This environment cannot write images straight to the clipboard — use download instead',
  fileReadFailed: 'Cannot read the file',
  recordCanvasFailed: 'Cannot create the recording canvas',
  recordNotStarted: 'Recording has not started yet',
  dirAuthUnsupported: 'This browser does not support folder authorization — use download instead',
  sampleCanvasFailed: 'Cannot create the sampling canvas',
  trNoText: 'Nothing to translate',
  trNotConfigured: 'The translation service is not configured yet — fill in the endpoint and key on the settings page',
  trNotConfiguredShort: 'The translation service is not configured',
  trHttpStatus: 'The translation API returned {status} — check the endpoint and key',
  trNoContent: 'The translation API returned no content',
  providerOpenAI: 'OpenAI-compatible API',
  trDeepLStatus: 'DeepL returned {status}',
  trDeepLEmpty: 'DeepL returned no translation',
  trLibreStatus: 'LibreTranslate returned {status}',
  trLibreEmpty: 'LibreTranslate returned no translation',
  ocrPackReady: 'Language pack ready: {code}',
  ocrPackRead: 'Reading the bundled language pack: {code}',
  ocrPackDownload: 'Downloading the language pack: {code}',
  ocrPackFail: 'Cannot download the {code} language pack: HTTP {status}',
  ocrPackUnzip: 'Unpacking the language pack: {code}',
  ocrExportFailed: 'Cannot export the recognized image',
  zoomCanvasFailed: 'Cannot create the scaling canvas',
  libLoadFailed: 'Cannot read the library',
  libClearConfirm: 'Clear the library? This deletes every capture stored on this machine.',
  libCleared: 'Library cleared',
  libClose: 'Close',
  libCopied: 'Copied to clipboard',
  libCopyUnsupported: 'This type cannot be copied directly — download it instead',
  libDeleted: 'Deleted',
  cwTaskbarHint: 'Click Stillframe in the taskbar',
  cwSelfInShot: 'this window may be in the frame',
  cwWindowListFailed: 'Cannot read the window list',
  cwNoWindowFrame: 'The window returned no frame',
  cwWindowShotFailed: 'Window capture failed',
  cwBadImage: 'This image cannot be read',
  cwReasonUnknown: 'reason unknown',
  cwNoNativeFrame: 'Native capture returned no frame',
  cwCannotStart: 'Cannot start the capture',
  cwPermDenied: 'You cancelled the screen permission',
  cwScrollNeedsShare: 'Long shots need continuous frames — use browser screen sharing instead',
  cwRecordNeedsShare: 'Recording needs continuous frames — use browser screen sharing instead',
  cwScrollReauth: 'Long capture needs the screen permission again',
  cwRecordReauth: 'Recording needs the screen permission again',
  hintOcr: 'Drag to select text · double-click to finish · right-click to exit',
  hintTranslate: 'Drag to select text to translate · double-click to finish · right-click to exit',
  hintRecord: 'Drag to select the recording area · double-click to start · right-click to exit',
  hintScroll: 'Drag to select the long-shot area · double-click to finish · right-click to exit',
  hintSnap: 'Drag to select an area · double-click to finish · right-click to exit',
  tabAnnotate: 'Annotate',
  tabOcr: 'Extract',
  tabTranslate: 'Translate',
  cwDropTarget: 'Drop to send this image into {target}',
  cwRequestingPerm: 'Requesting screen permission',
  cwStartCap: 'Start capture',
  cwOpenImage: 'Open image',
  cwDropHint: 'Open a local image straight into Annotate / Extract / Translate (you can also drop it on the window)',
  cwCaptureNow: 'Capture frame now',
  cwDelayTip: 'Wait {s}s before capturing so you can open menus or right-click',
  cwNow: 'Now',
  capNoteWeb: 'On the web every capture needs browser permission · the desktop app has no such step',
  capNoteAndroid: 'The Android shell uses the system screen-recording permission · prompted once',
  capNoteDesktop: 'The desktop shell captures straight from the OS · no permission step',
  hotkeyTip: 'Ctrl+Alt+Q opens the quick panel · Ctrl+Alt+S / C / R / O / F enter each mode directly (falls back to Ctrl+Shift with the same letter when taken)',
  cwRefreshing: 'Refreshing',
  cwRefresh: 'Refresh',
  capLimitWeb: 'The web build is bound by the browser sandbox: every capture needs your explicit permission, there are no global hotkeys, and it cannot hide its own window or keep pins always-on-top. On the desktop these three are handled by OS APIs — see the desktop folder in the repo.',
  capLimitAndroid: 'The Android shell handles system capture and the floating window itself. Recording needs one MediaProjection grant and the system requires a persistent foreground notification; frames come back as PNG, so the frame rate is bounded by system capture cost.',
  capLimitDesktop: 'The desktop shell handles system capture, always-on-top pins and global hotkeys, and hides its own window before a capture. Recording grabs frames natively and lays them out at 30fps; measured on 1080p areas it runs about 20–30fps (8–29ms per frame, depending on desktop content and machine). After pressing Start recording it waits for the first frame, showing Preparing… on the button.',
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
