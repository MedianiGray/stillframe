//! 桌面录制管线的编码侧：Rust 只负责按时抓帧，编码交给 FFmpeg。
//!
//! 为什么不沿用 WebView 里的 `MediaRecorder`：它只会出 WebM，而桌面壳逐帧拉屏的
//! 速率只有个位数，撑不住 30 帧的连续录制（见 docs/UPGRADE-PLAN.md 的 5.2）。
//!
//! 分工：
//! - 抓帧线程按目标帧率循环 `xcap` 抓屏，裁出选区后把 RGBA 原始帧写进 FFmpeg 的 stdin；
//! - FFmpeg 以 rawvideo 读入，libx264 veryfast / CRF 20 编码，`+faststart` 便于直接播放；
//! - 掉帧不做补偿（补帧只会让画面重复、音画更乱），只如实计数，结束时报出来。
//!
//! 本轮只做视频主线：音频（WASAPI 环回 + 麦克风混音）留到下一批，命令行里显式 `-an`，
//! 免得 FFmpeg 在等一条永远不来的音频流上卡住。

use std::io::Write;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::Instant;

/// 把诊断写进本地临时目录的启动日志。GUI 子系统没有控制台，eprintln 看不见；
/// 放在本模块里而不是 crate 根，这样 recorder-check 单独编译这份代码时也能编译。
pub fn log_line(message: &str) {
    let path = std::path::PathBuf::from(
        std::env::var("LOCALAPPDATA")
            .map(|dir| format!("{dir}\\Temp\\stillframe-boot.log"))
            .unwrap_or_else(|_| "stillframe-boot.log".to_string()),
    );
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{message}");
    }
}

/// 编码参数。宽度与高度为偶数时才安全，奇数会被 libx264 拒绝。
pub struct EncoderSpec {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub out: PathBuf,
    /// FFmpeg 可执行文件：默认走 PATH，Windows 上可传 sidecar 的绝对路径。
    pub ffmpeg: String,
    pub crf: u32,
    /// 输入像素格式：xcap 给 RGBA，Windows 专用抓帧器给 BGRA。
    pub pix_fmt: &'static str,
    /// x264 preset：Windows 抓帧已吃掉不少 CPU，编码让一档给 ultrafast。
    pub preset: &'static str,
    /// 编码器：`h264_qsv`（核显）或 `libx264`（软件）。
    pub codec: &'static str,
    /// 麦克风的 DirectShow 设备名；`None` 表示这段不采麦克风。
    /// 名字来自 `ffmpeg -f dshow -list_devices true -i dummy` 的枚举结果。
    pub audio: Option<String>,
    /// 系统声 WAV 的落地路径（由 `win_audio` 的环回采集写好）；`None` 表示不采系统声。
    pub system_audio: Option<std::path::PathBuf>,
}

/// 一次录制的实绩：帧数、时长、实际帧率、估算掉帧数。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStats {
    pub frames: u64,
    pub seconds: f64,
    pub fps: f64,
    pub dropped: u64,
    pub path: String,
    /// 每帧平均花在「写管道」上的毫秒数；远大于抓帧耗时说明编码端是瓶颈。
    pub write_avg_ms: f64,
    /// 每帧平均抓屏耗时（毫秒）。和 write_avg_ms 一起就能定位瓶颈在抓帧还是编码。
    pub grab_avg_ms: f64,
    /// 为对齐时间轴而重复写出的帧数。这些帧不计入真实帧率。
    pub repeats: u64,
    /// 实际走的抓帧 + 编码组合，例如 `dxgi+h264_qsv`。
    pub backend: String,
}

pub struct Encoder {
    child: Child,
    stdin: ChildStdin,
    frames: u64,
    frame_bytes: usize,
    started: Instant,
    target_fps: u32,
    path: String,
    /// 写帧累计耗时（微秒），标定时用来看「是不是卡在管道上」。
    write_micros: u128,
    /// 抓帧累计耗时（微秒）。
    grab_micros: u128,
    /// 重复帧计数（时间轴补齐）。
    repeats: u64,
    /// 抓帧 + 编码后端标识，只用于报表。
    backend: String,
    /// 录制线程停下那一刻的时间。补帧、等 FFmpeg 收尾都会拖时间，
    /// 真实时长必须在循环结束时就钉住，不能用 finish 时的 elapsed。
    ended: Option<Instant>,
    /// FFmpeg 路径，收尾时用来封装音频。
    ffmpeg: String,
    /// 麦克风录制进程、它的输入管道与 WAV 路径。分离进程才能保证停录时立即退出。
    audio_child: Option<(Child, ChildStdin, String)>,
    /// 系统声 WAV（环回采集由桌面层负责，这里只记路径）。
    system_audio: Option<std::path::PathBuf>,
}

impl Encoder {
    pub fn start(spec: &EncoderSpec) -> Result<Self, String> {
        let mut cmd = Command::new(&spec.ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            spec.pix_fmt,
            "-s",
            &format!("{}x{}", spec.width, spec.height),
            "-r",
            &spec.fps.to_string(),
            "-i",
            "-",
        ]);
        // 音频单独起一个进程录 WAV，不接进编码器。
        // 原因：dshow 是无限实时流，把麦克风当同一进程的第二输入，视频 stdin EOF 后
        // FFmpeg 仍在等音频，`-shortest` 也不生效——实测停止时进程不退出，会把界面卡住。
        // 分离之后视频进程照旧干净收尾，音频进程直接 kill，再用两个有限文件封装。
        let audio_child = match &spec.audio {
            Some(device) => {
                let wav = format!("{}.mic.wav", spec.out.to_string_lossy());
                let mut spawn = Command::new(&spec.ffmpeg);
                spawn.args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-f",
                    "dshow",
                    "-i",
                    &format!("audio={device}"),
                    "-ac",
                    "1",
                    "-ar",
                    "48000",
                    "-f",
                    "wav",
                    &wav,
                ]);
                spawn
                    .stdin(Stdio::piped())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .ok()
                    .and_then(|mut child| {
                        let stdin = child.stdin.take();
                        // 等 WAV 真的开始落盘再启视频抓帧。dshow 打开设备要 1 秒上下，
                        // 固定 sleep 靠不住——实测差 1.35 秒，音轨比画面短一截。
                        let deadline = Instant::now() + std::time::Duration::from_secs(3);
                        loop {
                            if std::fs::metadata(&wav).map(|meta| meta.len() > 0).unwrap_or(false) {
                                break;
                            }
                            if Instant::now() >= deadline {
                                break;
                            }
                            std::thread::sleep(std::time::Duration::from_millis(20));
                        }
                        stdin.map(|stdin| (child, stdin, wav))
                    })
            }
            None => None,
        };
        // 硬件编码器优先（Windows 上由调用方探测后传入），CPU 让给抓帧；
        // 回退 libx264 时按 preset/crf 走软件编码。
        if spec.codec == "h264_qsv" {
            cmd.args([
                "-c:v",
                "h264_qsv",
                "-preset",
                "veryfast",
                "-global_quality",
                &spec.crf.to_string(),
                "-pix_fmt",
                "nv12",
            ]);
        } else {
            cmd.args([
                "-c:v",
                "libx264",
                "-preset",
                spec.preset,
                "-crf",
                &spec.crf.to_string(),
                "-pix_fmt",
                "yuv420p",
            ]);
        }
        // 视频进程不碰音频：有麦克风时音频走独立进程，最后再封装
        cmd.arg("-an");
        cmd.args(["-movflags", "+faststart", "-y"]);
        cmd.arg(&spec.out);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("启动 FFmpeg 失败（{}）：{e}", spec.ffmpeg))?;
        let stdin = child.stdin.take().ok_or("拿不到 FFmpeg 的输入管道")?;

        Ok(Self {
            child,
            stdin,
            frames: 0,
            frame_bytes: (spec.width as usize) * (spec.height as usize) * 4,
            started: Instant::now(),
            target_fps: spec.fps,
            path: spec.out.to_string_lossy().to_string(),
            write_micros: 0,
            grab_micros: 0,
            repeats: 0,
            backend: "unknown".to_string(),
            ended: None,
            ffmpeg: spec.ffmpeg.clone(),
            audio_child,
            system_audio: spec.system_audio.clone(),
        })
    }

    /// 录制线程停止的时刻。要在补帧、收尾之前调用，否则统计里的秒数会变成
    /// 「录制 + 补帧 + 等 FFmpeg」的总时间（实测把 20 秒录成 43 秒）。
    pub fn mark_end(&mut self) {
        self.ended = Some(Instant::now());
        // 麦克风要跟着录制一起停，不能等补帧和收尾走完——那段时间它还在采，
        // 实测多出 20 多秒，成片音轨比画面长一截。先发 q 让 FFmpeg 正常收尾（把缓冲
        // 刷进 WAV），它不退再硬杀。
        if let Some((child, stdin, _)) = self.audio_child.as_mut() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
            for _ in 0..20 {
                match child.try_wait() {
                    Ok(Some(_)) => return,
                    _ => std::thread::sleep(std::time::Duration::from_millis(25)),
                }
            }
            let _ = child.kill();
        }
    }

    /// 记下本次走的后端（例如 `dxgi+h264_qsv`），只用于报表和标定。
    pub fn set_backend(&mut self, name: String) {
        self.backend = name;
    }

    /// 已写出的帧数（含重复帧）。
    pub fn frames(&self) -> u64 {
        self.frames
    }

    /// 收尾补齐：让成片时长对上真实录制时长。抓帧追不上节拍时中间已经补帧，
    /// 但尾巴上还会差几帧，这里按实际秒数把缺的补上，成片才不会被快放。
    pub fn pad_to(&mut self, elapsed: f64, frame: &[u8]) -> Result<u64, String> {
        let expected = (elapsed * self.target_fps as f64).round() as u64;
        let mut padded = 0;
        while self.frames < expected {
            self.push_repeat(frame)?;
            padded += 1;
        }
        Ok(padded)
    }

    pub fn note_grab(&mut self, spent: std::time::Duration) {
        self.grab_micros += spent.as_micros();
    }

    /// 重复写上一帧来补齐时间轴：抓帧跟不上 30fps 时，成片时长才不会缩水成快放。
    pub fn push_repeat(&mut self, frame: &[u8]) -> Result<(), String> {
        self.stdin
            .write_all(frame)
            .map_err(|e| format!("写入编码器失败：{e}"))?;
        self.frames += 1;
        self.repeats += 1;
        Ok(())
    }

    /// 写入一帧 RGBA。长度不符直接报错——宁可不录，也不要写歪掉的画面。
    pub fn push_frame(&mut self, frame: &[u8]) -> Result<(), String> {
        if frame.len() != self.frame_bytes {
            return Err(format!(
                "帧大小不符：期望 {} 字节，实际 {} 字节",
                self.frame_bytes,
                frame.len()
            ));
        }
        let t0 = Instant::now();
        self.stdin
            .write_all(frame)
            .map_err(|e| format!("写入编码器失败：{e}"))?;
        self.write_micros += t0.elapsed().as_micros();
        self.frames += 1;
        Ok(())
    }


    /// 关闭输入管道等 FFmpeg 收尾，返回实绩。
    pub fn finish(mut self) -> Result<RecordingStats, String> {
        let frames = self.frames;
        let target_fps = self.target_fps;
        let path = self.path.clone();
        let started = self.started;
        let real_seconds = self
            .ended
            .map(|end| end.duration_since(started).as_secs_f64())
            .unwrap_or_else(|| started.elapsed().as_secs_f64());
        // 先关 stdin：FFmpeg 收到 EOF 才会刷出文件尾。
        drop(self.stdin);
        let seconds = real_seconds;
        let status = self.child.wait().map_err(|e| format!("等待 FFmpeg 结束失败：{e}"))?;
        if !status.success() {
            return Err(format!("FFmpeg 编码失败（退出码 {status}），文件可能不完整"));
        }
        if frames == 0 {
            return Err("一帧都没录到：目标窗口或显示器可能不可见".to_string());
        }
        // 音画合流：麦克风是无限实时流，停录只能直接结束进程，再拿有限文件封装。
        // 之前把 dshow 接进编码器，视频 stdin EOF 后 FFmpeg 仍在等音频，`-shortest`
        // 也不生效——实测停录后进程不退出，界面会卡死。
        let mut tracks: Vec<String> = Vec::new();
        if let Some((mut audio_child, audio_stdin, wav)) = self.audio_child.take() {
            drop(audio_stdin);
            let _ = audio_child.kill();
            let _ = audio_child.wait();
            if wav_ready(&wav) {
                tracks.push(wav.clone());
            }
            // 没有有效数据就删掉，别在录制目录里留个 0 字节的 wav
            if !tracks.iter().any(|item| item == &wav) {
                let _ = std::fs::remove_file(&wav);
            }
        }
        if let Some(system) = self.system_audio.take() {
            if wav_ready(&system) {
                tracks.push(system.to_string_lossy().to_string());
            } else {
                let _ = std::fs::remove_file(&system);
            }
        }
        if !tracks.is_empty() {
            let video_secs = frames as f64 / target_fps.max(1) as f64;
            match mux_tracks(&self.ffmpeg, &path, &tracks, video_secs) {
                Ok(()) => {}
                Err(message) => {
                    // 封装失败不该把画面一起废掉：MP4 本身是完整可播的
                    log_line(&format!("[record] 音频封装失败：{message}"));
                }
            }
            for track in &tracks {
                let _ = std::fs::remove_file(track);
            }
        }
        // 真实帧率要把「补齐用的重复帧」剔掉，否则会虚高。
        let real_frames = frames.saturating_sub(self.repeats);
        let fps = if seconds > 0.0 {
            real_frames as f64 / seconds
        } else {
            0.0
        };
        let expected = (seconds * target_fps as f64).round() as u64;
        let write_avg_ms = if real_frames > 0 {
            ((self.write_micros as f64 / real_frames as f64) / 1000.0 * 10.0).round() / 10.0
        } else {
            0.0
        };
        let grab_avg_ms = if real_frames > 0 {
            ((self.grab_micros as f64 / real_frames as f64) / 1000.0 * 10.0).round() / 10.0
        } else {
            0.0
        };
        Ok(RecordingStats {
            frames,
            seconds: (seconds * 100.0).round() / 100.0,
            fps: (fps * 10.0).round() / 10.0,
            dropped: expected.saturating_sub(frames),
            path,
            write_avg_ms,
            grab_avg_ms,
            repeats: self.repeats,
            backend: self.backend,
        })
    }
}

/// WAV 是不是真有数据（空文件或只有个头的不算）。
fn wav_ready(path: impl AsRef<std::path::Path>) -> bool {
    std::fs::metadata(path.as_ref())
        .map(|meta| meta.len() > 2048)
        .unwrap_or(false)
}

/// 按 WAV 头算实际录音时长。采样率、声道、位深都从头里读，不假定 48k 单声道——
/// 麦克风那条是 ffmpeg 写的 48k/mono/16，系统声那条是 WASAPI 混音格式，可能 44.1k 立体声。
fn wav_seconds(path: &str) -> Option<f64> {
    use std::io::Read;
    let total = std::fs::metadata(path).ok()?.len();
    let mut head = [0u8; 44];
    std::fs::File::open(path).ok()?.read_exact(&mut head).ok()?;
    let channels = u16::from_le_bytes([head[22], head[23]]) as f64;
    let rate = u32::from_le_bytes([head[24], head[25], head[26], head[27]]) as f64;
    let bits = u16::from_le_bytes([head[34], head[35]]) as f64;
    if rate <= 0.0 || channels <= 0.0 || bits <= 0.0 {
        return None;
    }
    let bytes = total.saturating_sub(44) as f64;
    Some(bytes / (rate * channels * bits / 8.0))
}

/// 把音轨封装进成片：1 条直接 map；2 条（麦克风 + 系统声）先 amix 再封装。
/// 每条都按「比画面多录了多久」裁头，尾部交给 -shortest 追齐。
fn mux_tracks(ffmpeg: &str, video: &str, tracks: &[String], video_secs: f64) -> Result<(), String> {
    let tmp = format!("{video}.mux.mp4");
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-y", "-i", video]);
    for track in tracks {
        let lead = wav_seconds(track)
            .map(|secs| (secs - video_secs).clamp(0.0, 3.0))
            .unwrap_or(0.0);
        if lead > 0.05 {
            cmd.args(["-ss", &format!("{lead:.3}")]);
        }
        cmd.args(["-i", track]);
    }
    if tracks.len() >= 2 {
        cmd.args([
            "-filter_complex",
            "[1:a][2:a]amix=inputs=2:duration=longest[aout]",
            "-map",
            "0:v:0",
            "-map",
            "[aout]",
        ]);
    } else {
        cmd.args(["-map", "0:v:0", "-map", "1:a:0"]);
    }
    cmd.args([
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        "-movflags",
        "+faststart",
        &tmp,
    ]);
    let status = cmd.status().map_err(|e| format!("起 FFmpeg 封装失败：{e}"))?;
    if !status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("封装退出码 {status}"));
    }
    std::fs::remove_file(video).map_err(|e| format!("替换原片失败：{e}"))?;
    std::fs::rename(&tmp, video).map_err(|e| format!("替换原片失败：{e}"))?;
    Ok(())
}

/// 从整屏 RGBA 里裁出选区。坐标是相对该显示器的左上角。
pub fn crop_rgba(src: &[u8], src_w: u32, src_h: u32, x: u32, y: u32, w: u32, h: u32) -> Result<Vec<u8>, String> {
    // 先按显示器边界收窄，避免越界读
    let x = x.min(src_w.saturating_sub(1));
    let y = y.min(src_h.saturating_sub(1));
    let w = w.min(src_w - x).max(1);
    let h = h.min(src_h - y).max(1);
    if src.len() < (src_w as usize) * (src_h as usize) * 4 {
        return Err("源帧长度与宽高不符".to_string());
    }
    let mut out = Vec::with_capacity((w as usize) * (h as usize) * 4);
    let row_bytes = (w as usize) * 4;
    let stride = (src_w as usize) * 4;
    for row in 0..h as usize {
        let start = (y as usize + row) * stride + (x as usize) * 4;
        out.extend_from_slice(&src[start..start + row_bytes]);
    }
    Ok(out)
}

/// 默认录制目录：Windows 走「图片」，其他平台走「视频」。
pub fn recordings_dir() -> PathBuf {
    let base = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .unwrap_or_else(std::env::temp_dir);
    let dir = if cfg!(windows) {
        base.join("Pictures").join("Stillframe")
    } else {
        base.join("Videos").join("Stillframe")
    };
    let _ = std::fs::create_dir_all(&dir);
    dir
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn ffmpeg_available(bin: &str) -> bool {
        Command::new(bin)
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }

    fn synthetic_frame(width: u32, height: u32, index: u64) -> Vec<u8> {
        // 每帧整体偏移一点亮度，编码后再解码也能看出不是同一帧
        let shift = (index % 32) as u8 * 8;
        let mut frame = Vec::with_capacity((width * height * 4) as usize);
        for y in 0..height {
            for x in 0..width {
                frame.push(x.wrapping_add(shift as u32) as u8);
                frame.push(y.wrapping_add(shift as u32) as u8);
                frame.push(shift);
                frame.push(255);
            }
        }
        frame
    }

    #[test]
    fn crop_takes_requested_region() {
        // 4x4 图，左上角放标记，裁右下 2x2
        let mut src = vec![0u8; 4 * 4 * 4];
        for i in 0..16 {
            src[i * 4] = i as u8; // R 通道记序号
        }
        let out = crop_rgba(&src, 4, 4, 2, 2, 2, 2).unwrap();
        assert_eq!(out.len(), 2 * 2 * 4);
        assert_eq!(out[0], 10); // (2,2)
        assert_eq!(out[4], 11); // (3,2)
        assert_eq!(out[8], 14); // (2,3)
    }

    #[test]
    fn crop_clamps_oversized_region() {
        let src = vec![7u8; 4 * 4 * 4];
        let out = crop_rgba(&src, 4, 4, 3, 3, 10, 10).unwrap();
        assert_eq!(out.len(), 1 * 1 * 4); // 只裁到右下最后一格
    }

    #[test]
    fn encoder_writes_playable_mp4() {
        if !ffmpeg_available("ffmpeg") {
            eprintln!("跳过：本机没有 ffmpeg");
            return;
        }
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        let out = std::env::temp_dir().join(format!("stillframe-encoder-{stamp}.mp4"));
        let spec = EncoderSpec {
            width: 320,
            height: 240,
            fps: 30,
            out: out.clone(),
            ffmpeg: "ffmpeg".to_string(),
            crf: 20,
            pix_fmt: "rgba",
            preset: "ultrafast",
            codec: "libx264",
            audio: None,
            system_audio: None,
        };
        let mut encoder = Encoder::start(&spec).unwrap();
        for index in 0..60u64 {
            encoder.push_frame(&synthetic_frame(320, 240, index)).unwrap();
        }
        let stats = encoder.finish().unwrap();
        assert!(stats.frames >= 60);
        assert!(out.exists(), "编码产物不存在");

        // 用 ffprobe 交叉核对：容器、编码、分辨率、时长都得对
        let probe = Command::new("ffprobe")
            .args([
                "-v", "error",
                "-select_streams", "v:0",
                "-show_entries", "stream=codec_name,width,height",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1",
            ])
            .arg(&out)
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&probe.stdout).to_string();
        assert!(text.contains("codec_name=h264"), "编码不是 h264：{text}");
        assert!(text.contains("width=320") && text.contains("height=240"), "分辨率不对：{text}");
        let duration: f64 = text
            .lines()
            .find_map(|line| line.strip_prefix("duration="))
            .and_then(|value| value.trim().parse().ok())
            .unwrap_or(0.0);
        assert!(duration >= 1.8, "60 帧 30fps 应接近 2 秒，实际 {duration}");
        let _ = std::fs::remove_file(&out);
    }
}
