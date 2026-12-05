# WGSL 渲染管线与 FFmpeg 硬件解码桥接设计

## 1. 解码架构（`native/media`）
- **解码器选型**：动态链接 LGPL 2.1+ `FFmpeg 9.1`（`libavformat/libavcodec/libavutil/libswscale/libswresample`），原生通吃 MP4/MOV/MKV/MXF/WebM/AVI/ProRes/FLAC/Opus，避免像 macOS 原版那样在导入阶段做大量转封装等待。
- **硬件加速自动路由**：
  - Windows：优先尝试 `AV_HWDEVICE_TYPE_D3D11VA`（支持 H.264 / HEVC / VP9 / AV1 硬件解码），遇到不兼容编码格式（如 ProRes/DNxHD）自动无感回退多线程软件解码。
  - macOS / Linux 预留同接口路由：`AV_HWDEVICE_TYPE_VIDEOTOOLBOX` / `AV_HWDEVICE_TYPE_VAAPI`。
- **顺序流缓冲与 `PlaybackGate`**：
  - 每个活跃视频轨维护顺序 `AVFormatContext`/`AVCodecContext` 实例，避免逐帧反复 seek 造成 long-GOP 重解卡顿；
  - 后台波形提取、缩略图条与 `ScrubCache` 编码严格受全局 `PlaybackGate` 节流：一旦播放启动立即让出解码器与磁盘 I/O。

## 2. `mmap` 高速 ScrubCache（零系统扩展依赖）
- 采用单文件格式 `.scrub`：`[Magic "OERS" 4B][Version 4B][FPS f32][Count u32][Offsets u64 * Count][JPEG Payload Stream]`。
- 使用 `libavcodec` 内置 MJPEG 编解码器（长边上限 1920px，12fps），Windows 通过 `CreateFileMappingW` / `MapViewOfFile`（POSIX `mmap`）只读映射，拖拽与 Skimming 零磁盘寻道、单帧解压 `< 2ms` 并送入同一套 WGSL 管线实时叠加调色与变换。

## 3. 多轨 WGSL 合成管线（`native/gpu`）
- **`composite_layer.wgsl`**：单 Pass 完成单图层到输出画布的仿射变换（适配画幅 + `scale/x/y`）、`32³ 3D LUT` 硬件三线性调色、`wipe` 擦除裁剪、`opacity`（叠加 `fadeIn/fadeOut` 与 `dissolve/dipToBlack`）与预乘 Alpha `SourceOver` 合成。
- **不透明遮挡剔除**：自顶向下扫描当前帧图层，遇到首个覆盖全画布且 `opacity >= 0.999` 的不透明图层立即截断，跳过下层解码与 GPU 计算。
- **预览与导出单源一致**：预览封顶 1080p，通过零拷贝 `SharedArrayBuffer` / Electron `sharedTexture` 直送 `<canvas>`；导出以完整分辨率（最高 4K）进入 `NVENC / QSV / AMF / MF` 硬编码器。
