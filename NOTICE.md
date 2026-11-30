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

## 安装包自带的外部程序

| 组件 | 用途 | 许可 | 分发方式 |
| --- | --- | --- | --- |
| [FFmpeg](https://ffmpeg.org/)（gyan.dev 的 win64 essentials 静态构建，8.x） | 录屏编码与音轨合流 | **GPL v3**（该构建启用了 libx264 等 GPL 组件） | 以独立可执行文件 `binaries\ffmpeg.exe` 随 Windows 安装包分发，运行时以子进程调用，不与本项目代码链接（GPL 聚合） |

FFmpeg 的完整源码与构建脚本见 <https://ffmpeg.org/download.html> 与 <https://www.gyan.dev/ffmpeg/builds/>；安装包内该文件的许可文本见上游压缩包中的 `LICENSE`。用户可随时用 `STILLFRAME_FFMPEG` 环境变量或替换 `binaries\ffmpeg.exe` 的方式改用自己编译的版本（含 LGPL 变体），本项目不限制这种替换。

## 不随包分发的东西

- **系统 WebView2**：桌面壳用微软 Edge WebView2 运行时渲染界面，属于系统组件，按微软的分发条款使用。安装包用 `downloadBootstrapper` 方式在缺运行时引导下载，不含微软的二进制。
- **tessdata 语言包**：只有 `chi_sim`、`eng` 两份（Apache-2.0）随包内置，其余语言按需在线取。

## 名称与商标

「Stillframe / 定格」是本项目自己的名称。README 里出现的「QQ」「QQ 截图」「QQScreenShot」属于腾讯的商标，只用于说明功能对标关系：本项目与腾讯无任何关联、未获其背书，也不包含其代码、图标、文案资源或私有格式；界面规格是逐项看过本机 QQ 9.9.38 的行为后重新实现的，证据与提取脚本在 [docs/QQ-PARITY.md](docs/QQ-PARITY.md) 与 `tools/qq-resource-probe.py`。
