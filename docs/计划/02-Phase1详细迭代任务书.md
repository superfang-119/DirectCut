# Phase 1 详细迭代任务书（无代理 4K 播放、WASAPI 主时钟与硬编导出 MVP）

## 阶段目标
让 OpenEditroom 从 Phase 0 的验证骨架进化为**真正可导入真实视频/音频素材、实时 4K 播放与低延迟 Scrub、全双层 Canvas 时间轴编辑、并通过 GPU 硬编导出 MP4/WAV 的可用 Windows MVP**，且全部底层链路纳入 `openeditroom-cli --selftest` 自动化像素与音频回归测试。

## 任务分解与验收门槛

### 1.1 原生依赖扩展（零 GPL 污染）
- [ ] `scripts/fetch-deps.ps1` 自动拉取 `FFmpeg 9.1 LGPL Shared SDK` (`libavformat/libavcodec/libavutil/libswscale/libswresample`) 与 `miniaudio 0.11.26` 单头文件。

### 1.2 C++20 媒体解码与高速缓存层（`native/media/`）
- [ ] `MediaProbe`：读取真实音视频/图片元数据（宽高、帧率、时长、旋转角度、色彩标签、是否含音轨）与 200Hz 音频波形峰值提取（`ERWF` 兼容缓存）。
- [ ] `HardwareDecoderPool`：基于 `libavcodec` + Windows **D3D11VA** 硬解（失败平滑回退软件解码），每活跃轨道维护顺序流缓存与 12 帧滑动缓冲，支持 `PlaybackGate`（播放时自动暂停后台任务）。
- [ ] `ScrubCache`：采用 `libavcodec` 内置高速 SIMD MJPEG 编码 12fps（长边封顶 1920px）写入单文件容器 + Windows `CreateFileMapping/MapViewOfFile`（POSIX `mmap`）零内存常驻映射（6GB LRU），拖拽时间轴 `< 2ms` 出帧。
- [ ] `MediaExporter`：接入 `wgpu-native` WGSL 渲染管线 + `libavcodec` 硬件编码优先链（`h264_nvenc` / `hevc_nvenc` → `h264_qsv` → `h264_amf` → `h264_mf` → `libopenh264`/`mpeg4` 兜底）导出 MP4（H.264/HEVC + 48kHz AAC-LC）及 48kHz 24-bit WAV。

### 1.3 `wgpu-native` WGSL 多轨合成管线升级（`native/gpu/`）
- [ ] 新增 `shaders/composite_layer.wgsl`：支持多图层底图叠加、源图等比适配画布、`ClipTransform`（`scale/x/y`）、`fadeIn/fadeOut` 四种淡化曲线透明度、`dissolve / dipToBlack / wipe` 三种转场，并无缝衔接 `grade_lut.wgsl` 32³ 3D LUT。
- [ ] 预览画布封顶 1080p 偶数对齐 + 最顶层不透明全屏遮挡剔除（跳过被遮挡下层解码与合成）。

### 1.4 `miniaudio` 独立音频主时钟与实时混音（`native/audio/`）
- [ ] `AudioEngine`：48kHz Float32 立体声 WASAPI 事件驱动输出，提供权威单调主时钟 `timeline_time()`；实时渲染多轨 Clip 增益、Mute/Solo、16 段淡化曲线与等功率转场交叉淡化（中点 `0.7071 / -3dB`）。
- [ ] 实时输出左右声道峰值/RMS/削波状态至 4KB 共享内存视图供 Electron 60Hz 无 React 重渲染驱动电平表；含 32kHz 内存预混 10ms `AudioScrubber`。

### 1.5 Node-API 原生插件与 Phase 1 无头自测（`native/addon/` & `native/cli/`）
- [ ] 编译真实的 `openeditroom_core.node`（`cmake-js` + `node-addon-api`），直接向 Electron 暴露实时编辑、素材探测、波形、帧渲染、音频播放控制与导出接口（`SharedArrayBuffer` 零拷贝帧与时钟桥接）。
- [ ] 扩充 `openeditroom-cli --selftest`：合成测试视频与音频，真机断言 **① 硬解探测与首尾帧像素真值、② ScrubCache `mmap` 读取精度、③ 多轨 WGSL 叠化/擦除/变换合成真值、④ 音频交叉淡化 `-3dB` 真值、⑤ 硬编 MP4 与 24-bit WAV 导出及回读校验**。

### 1.6 Electron 完整 MVP 界面打通（`apps/desktop/`）
- [ ] 拖放导入真实本地视频/音频/图片，实时显示真实缩略图、时长与 200Hz 音频波形。
- [ ] 真实预览 `<canvas>` 逐帧呈现 `wgpu-native` WGSL 合成结果（调色滑块、三色轮、淡入淡出实时生效）。
- [ ] 双层 Canvas 时间轴交互：拖拽移动/跨轨、边缘裁剪（含 Sticky Edges）、刀片分割（`C`）、波纹删除（`Shift+Del`）、滚轮缩放与平移、磁吸（`S`）、Marker（`M`）、In/Out（`I/O`）与核心快捷键防输入框误吞。
- [ ] 可用导出弹窗（MP4/WAV、分辨率、H.264/HEVC、导出进度条）与 `.room` 工程保存/打开闭环。
