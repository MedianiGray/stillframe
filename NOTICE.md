# 第三方组件与许可

Stillframe 本体按 [MIT](LICENSE) 发布。下面前端与桌面壳直接依赖的第三方组件各有自己的许可；安装包与站点里分发的产物只包含这些组件的运行时代码，源码里也没有混入其他项目的资源。

## 前端

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| [React](https://react.dev/) / [ReactDOM](https://react.dev/) | 界面框架 | MIT |
| [lucide-react](https://lucide.dev/) | 图标集 | ISC |
| [tesseract.js](https://github.com/naptha/tesseract.js) | 浏览器端 OCR 调度 | Apache-2.0 |
| [Tesseract OCR](https://github.com/tesseract-ocr/tesseract)（WASM 核心） | 识别引擎 | Apache-2.0 |
| [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast)（`chi_sim`、`eng`） | 随站点内置的识别语言包 | Apache-2.0 |

## 桌面壳（Rust / Tauri 2）

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| [Tauri](https://tauri.app/) 及其 `tauri-plugin-dialog` / `tauri-plugin-fs` / `tauri-plugin-global-shortcut` | 原生窗口、文件对话框、全局快捷键、托盘 | MIT 或 Apache-2.0（双许可，任选其一） |
| [xcap](https://github.com/nashaofu/xcap) 0.4 | 跨平台屏幕与窗口抓取 | Apache-2.0 |
| [windows](https://github.com/microsoft/windows-rs) 0.62 | Win32 抓帧、GDI 标注、输入注入 | MIT 或 Apache-2.0 |
| [serde](https://serde.rs/) / serde_json | 命令出入参与配置序列化 | MIT 或 Apache-2.0 |
| [png](https://github.com/image-rs/image-png) 0.17 | 截图 PNG 编码 | MIT 或 Apache-2.0 |
| [base64](https://github.com/marshallpierce/rust-base64) 0.22 | dataURL 与剪贴板编解码 | MIT 或 Apache-2.0 |

传递依赖（`Cargo.lock` 里的其余 crate、`package-lock.json` 里的其余包）按各自 `LICENSE` 分发，未在此逐条列出；需要完整清单时可从这两份锁文件生成。

## 不随包分发的东西

- **FFmpeg**：录屏合流要它，但它是 160MB 级别的全量构建，没有塞进安装包。程序启动时按「命令参数 → `STILLFRAME_FFMPEG` → 应用目录 → PATH」查找，找不到会在录屏面板顶部提示。自行放入的 FFmpeg 请遵守其 LGPL/GPL 条款（取决于所选构建）。
- **系统 WebView2**：桌面壳用微软 Edge WebView2 运行时渲染界面，属于系统组件，按微软的分发条款使用。

## 名称与商标

「Stillframe / 定格」是本项目自己的名称。README 里出现的「QQ」「QQ 截图」「QQScreenShot」属于腾讯的商标，只用于说明功能对标关系：本项目与腾讯无任何关联、未获其背书，也不包含其代码、图标、文案资源或私有格式；界面规格是逐项看过本机 QQ 9.9.38 的行为后重新实现的，证据与提取脚本在 [docs/QQ-PARITY.md](docs/QQ-PARITY.md) 与 `tools/qq-resource-probe.py`。
