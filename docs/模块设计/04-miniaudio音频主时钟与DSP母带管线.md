# miniaudio 音频主时钟与实时混音设计

## 1. 音频主时钟原则
- 音频输出（`miniaudio` 48kHz / 32-bit Float / 立体声）采用 Windows **WASAPI 共享事件驱动模式**（10ms 低延迟周期），作为全应用唯一单调时间基准。
- 视频帧渲染按 `audio.timeline_time()` 取对应源帧；播放时仅由音频回调线性递增播放位置，彻底杜绝视频卡顿拖垮音频或产生爆音。

## 2. 实时无锁多轨混音与转场交叉淡化
- 混音器在内存快照中维护当前时间轴各音轨的片段列表、轨级 `muted / solo / gain_db` 与片段级 `gain_db / fade_in / fade_out / fade_curve / transition_crossfade`。
- 所有声源统一经 `libswresample` 转为 48kHz Float32 立体声流或内存块；转场采用与原版一致的等功率正弦曲线 $\sin(k \pi / 2)$（中点 `k=0.5` 精确为 `0.7071 / -3 dB`），`dipToBlack` 采用线性淡出/淡入。
- 音频回调末尾做软限幅并实时计算 30ms 窗口左右声道峰值与 RMS，原子写入供 UI 读取的电平状态结构（停播立即归底 `-60 dBFS`）。

## 3. 200Hz 音频波形提取与 AudioScrubber
- 素材入库时单遍顺序解码计算 200 peaks/sec 的 `rms` 与 `peak`，供时间轴双层 Canvas 以 5 点平滑单向轮廓渲染。
- Scrubbing 时输出 80ms 带 96 样本淡入 / 160 样本淡出的无咔哒短切片，实现约 10ms 低延迟音频擦洗反馈。
