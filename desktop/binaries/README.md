# 这个目录在 CI 出包时会被填入 ffmpeg.exe
#
# 正式安装包（NSIS）由 `.github/workflows/ci.yml` 的 `windows-installer` job 构建：
# 它在跑 `cargo tauri build` 之前下载 gyan.dev 的 win64 essentials 静态包，把 ffmpeg.exe 放到这里，
# 再由 tauri.conf.json 的 `bundle.resources`（`binaries/*`）打进安装目录的 binaries\ 下。
#
# 保留此文件是为了让任何环境下的 `cargo check` / `cargo tauri build` 都能解析到 `binaries/*`；
# ffmpeg.exe 本身不进仓库（见 .gitignore）。本地想试装时，自行下载一份放到本目录即可。
