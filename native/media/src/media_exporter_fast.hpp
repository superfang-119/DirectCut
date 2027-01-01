// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <deque>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

extern "C" {
#include <libavutil/frame.h>
#include <libswscale/swscale.h>
}

#include "directcut/gpu_compositor.hpp"

namespace directcut::fast_exp {

inline int sws_cs_from_av(AVColorSpace cs, int height) {
    switch (cs) {
        case AVCOL_SPC_BT2020_NCL:
        case AVCOL_SPC_BT2020_CL: return SWS_CS_BT2020;
        case AVCOL_SPC_BT709: return SWS_CS_ITU709;
        case AVCOL_SPC_BT470BG:
        case AVCOL_SPC_SMPTE170M: return SWS_CS_ITU601;
        case AVCOL_SPC_SMPTE240M: return SWS_CS_SMPTE240M;
        default: return (height >= 720) ? SWS_CS_ITU709 : SWS_CS_ITU601;
    }
}

inline void configure_sws_rgb_to_yuv(SwsContext* sws, AVColorSpace dst_cs, AVColorRange dst_range, int height) {
    if (!sws) return;
    const int* src_table = sws_getCoefficients(SWS_CS_DEFAULT);
    const int* dst_table = sws_getCoefficients(sws_cs_from_av(dst_cs, height));
    const int dst_full = (dst_range == AVCOL_RANGE_JPEG) ? 1 : 0;
    sws_setColorspaceDetails(sws, src_table, 1, dst_table, dst_full, 0, 1 << 16, 1 << 16);
}

inline uint64_t fnv1a_bytes(uint64_t h, const void* data, size_t len) {
    const auto* p = static_cast<const uint8_t*>(data);
    for (size_t i = 0; i < len; ++i) {
        h ^= static_cast<uint64_t>(p[i]);
        h *= 1099511628211ULL;
    }
    return h;
}

template <typename T>
inline uint64_t fnv1a_val(uint64_t h, const T& v) { return fnv1a_bytes(h, &v, sizeof(T)); }

inline uint64_t fnv1a_str(uint64_t h, const std::string& s) {
    const uint64_t sz = static_cast<uint64_t>(s.size());
    h = fnv1a_val(h, sz);
    return s.empty() ? h : fnv1a_bytes(h, s.data(), s.size());
}

inline uint64_t finalize_text_cache_key(uint64_t h) {
    const uint64_t masked = (h & 0x7fffffffffffffffULL);
    return 0x8000000000000000ULL | (masked ? masked : 1ULL);
}

inline bool layers_semantically_equal(const std::vector<CompositeLayer>& a, const std::vector<CompositeLayer>& b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        const auto& l = a[i];
        const auto& r = b[i];
        if (!l.fx_stack.empty() || !r.fx_stack.empty()) return false;
        if (!l.transition_package_id.empty() || !r.transition_package_id.empty()) return false;
        if (l.is_solid != r.is_solid) return false;
        if (l.is_solid) {
            if (!(l.solid_color == r.solid_color)) return false;
        } else {
            if (l.src_cache_key == 0 || l.src_cache_key != r.src_cache_key) return false;
            if (l.src_width != r.src_width || l.src_height != r.src_height || l.has_alpha != r.has_alpha) return false;
        }
        if (l.opacity != r.opacity || l.scale != r.scale || l.scale_x != r.scale_x || l.scale_y != r.scale_y ||
            l.rotation != r.rotation || l.offset_x != r.offset_x || l.offset_y != r.offset_y ||
            l.blend_mode != r.blend_mode || l.flip_h != r.flip_h || l.flip_v != r.flip_v ||
            l.wipe_enabled != r.wipe_enabled || l.wipe_progress != r.wipe_progress ||
            l.transition_active != r.transition_active || l.transition_kind != r.transition_kind ||
            l.transition_progress != r.transition_progress || l.transition_outgoing != r.transition_outgoing ||
            l.keyframe_blur != r.keyframe_blur || l.enable_fsr1 != r.enable_fsr1 ||
            l.source_color != r.source_color || !(l.grade == r.grade) ||
            l.hue_saturation != r.hue_saturation || l.levels != r.levels ||
            l.green_screen != r.green_screen || l.mask != r.mask || l.masks != r.masks ||
            l.drop_shadow != r.drop_shadow || l.flex_crop != r.flex_crop ||
            l.background_fill != r.background_fill ||
            l.stabilize_dx != r.stabilize_dx || l.stabilize_dy != r.stabilize_dy ||
            l.stabilize_rotation_rad != r.stabilize_rotation_rad || l.stabilize_zoom != r.stabilize_zoom) {
            return false;
        }
    }
    return true;
}

inline uint64_t compute_rgba_sample_hash(const uint8_t* rgba, uint32_t w, uint32_t h) {
    uint64_t hash = 14695981039346656037ULL;
    auto mix = [&](uint64_t v) { hash ^= v; hash *= 1099511628211ULL; };
    mix(w); mix(h);
    const size_t npix = static_cast<size_t>(w) * h;
    const size_t step = std::max<size_t>(1, npix / 256u);
    for (size_t i = 0; i < npix; i += step) {
        const size_t o = i * 4u;
        mix(static_cast<uint64_t>(rgba[o]) | (static_cast<uint64_t>(rgba[o + 1]) << 8) |
            (static_cast<uint64_t>(rgba[o + 2]) << 16) | (static_cast<uint64_t>(rgba[o + 3]) << 24));
    }
    return hash ? hash : 1ULL;
}

inline void fill_black_nv12(std::vector<uint8_t>& buf, const Nv12OutputSpec& spec, uint32_t out_h) {
    const size_t y_bytes = static_cast<size_t>(spec.effective_stride()) * out_h;
    if (buf.size() >= y_bytes) {
        std::memset(buf.data(), spec.full_range ? 0 : 16, y_bytes);
        std::memset(buf.data() + y_bytes, 128, buf.size() - y_bytes);
    }
}

template <typename ClipT, typename FrameT>
inline bool clip_needs_cpu_rgba_pixels(const ClipT& c, const CompositeLayer& layer, bool using_proxy) {
    return (c.ffmpeg_vf.has_value() && !c.ffmpeg_vf->empty() && *c.ffmpeg_vf != "none") ||
           (c.enhance.has_value() && c.enhance->enabled && !using_proxy) ||
           (c.portrait_matte.has_value() && c.portrait_matte->on) ||
           (c.interactive_matte.has_value() && c.interactive_matte->is_active()) ||
           (layer.green_screen.has_value() && layer.green_screen->on &&
            layer.green_screen->auto_pick.value_or(false) && !layer.green_screen->key_color.has_value());
}

template <typename FrameT>
inline void bind_frame_pixels_to_layer(const FrameT& frame, CompositeLayer& layer) {
    layer.src_width = frame.width;
    layer.src_height = frame.height;
    if (frame.rgba.empty() && !frame.nv12.empty()) {
        layer.src_rgba = nullptr;
        layer.src_nv12_y = frame.nv12.data();
        layer.src_nv12_uv = frame.nv12.data() + static_cast<size_t>(frame.width) * frame.height;
        layer.src_nv12_cs = frame.nv12_cs;
        layer.src_nv12_full_range = frame.nv12_full_range;
    } else {
        layer.src_rgba = frame.rgba.data();
    }
}

/// Copies contiguous GPU-generated NV12 [Y: y_stride*h][UV: y_stride*(h/2)] directly into an AVFrame
/// with AV_PIX_FMT_NV12 — completely eliminating CPU sws_scale(RGBA -> YUV420P) during NVENC export.
inline bool copy_nv12_to_avframe(
    const uint8_t* src_nv12,
    size_t src_bytes,
    const Nv12OutputSpec& spec,
    AVFrame* dst_frame
) {
    if (!src_nv12 || !dst_frame || dst_frame->format != AV_PIX_FMT_NV12) return false;
    const uint32_t w = (spec.width / 2u) * 2u;
    const uint32_t h = (spec.height / 2u) * 2u;
    const uint32_t src_stride = spec.effective_stride();
    const size_t y_bytes = static_cast<size_t>(src_stride) * h;
    const size_t uv_h = h / 2u;
    const size_t uv_bytes = static_cast<size_t>(src_stride) * uv_h;
    if (src_bytes < y_bytes + uv_bytes) return false;

    const uint8_t* src_y = src_nv12;
    const uint8_t* src_uv = src_nv12 + y_bytes;

    uint8_t* dst_y = dst_frame->data[0];
    const int dst_y_stride = dst_frame->linesize[0];
    if (dst_y_stride == static_cast<int>(src_stride) && src_stride == w) {
        std::memcpy(dst_y, src_y, y_bytes);
    } else {
        for (uint32_t y = 0; y < h; ++y) {
            std::memcpy(dst_y + static_cast<ptrdiff_t>(y) * dst_y_stride,
                        src_y + static_cast<size_t>(y) * src_stride, w);
        }
    }

    uint8_t* dst_uv = dst_frame->data[1];
    const int dst_uv_stride = dst_frame->linesize[1];
    if (dst_uv_stride == static_cast<int>(src_stride) && src_stride == w) {
        std::memcpy(dst_uv, src_uv, uv_bytes);
    } else {
        for (size_t y = 0; y < uv_h; ++y) {
            std::memcpy(dst_uv + static_cast<ptrdiff_t>(y) * dst_uv_stride,
                        src_uv + y * src_stride, w);
        }
    }
    return true;
}

/// Bounded asynchronous decode/layer-build producer thread for 3-stage export pipelining:
/// [Thread 1: Decode + Layer Build] -> [Main Thread + GPU: Async NV12 Composite] -> [Thread 3: NVENC Encode].
template <typename ItemT>
class AsyncFrameProducer {
public:
    AsyncFrameProducer(uint64_t total_frames, size_t max_queue_depth, std::function<void(uint64_t, ItemT&)> build_fn)
        : total_frames_(total_frames),
          max_depth_(std::max<size_t>(1u, max_queue_depth)),
          build_fn_(std::move(build_fn)) {
        thr_ = std::thread([this] { run(); });
    }

    ~AsyncFrameProducer() { stop(); }

    AsyncFrameProducer(const AsyncFrameProducer&) = delete;
    AsyncFrameProducer& operator=(const AsyncFrameProducer&) = delete;

    bool pop(ItemT& out) {
        std::unique_lock<std::mutex> lk(mu_);
        cv_.wait(lk, [this] { return stop_ || !queue_.empty() || done_; });
        if (queue_.empty()) return false;
        out = std::move(queue_.front());
        queue_.pop_front();
        lk.unlock();
        cv_.notify_all();
        return true;
    }

    void stop() {
        {
            std::lock_guard<std::mutex> lk(mu_);
            stop_ = true;
        }
        cv_.notify_all();
        if (thr_.joinable()) thr_.join();
        std::lock_guard<std::mutex> lk(mu_);
        queue_.clear();
    }

private:
    void run() {
        for (uint64_t fi = 0; fi < total_frames_; ++fi) {
            {
                std::unique_lock<std::mutex> lk(mu_);
                cv_.wait(lk, [this] { return stop_ || queue_.size() < max_depth_; });
                if (stop_) break;
            }
            ItemT item{};
            build_fn_(fi, item);
            {
                std::lock_guard<std::mutex> lk(mu_);
                if (stop_) break;
                queue_.push_back(std::move(item));
            }
            cv_.notify_all();
        }
        {
            std::lock_guard<std::mutex> lk(mu_);
            done_ = true;
        }
        cv_.notify_all();
    }

    uint64_t total_frames_ = 0;
    size_t max_depth_ = 3;
    std::function<void(uint64_t, ItemT&)> build_fn_;
    std::mutex mu_;
    std::condition_variable cv_;
    std::deque<ItemT> queue_;
    bool stop_ = false;
    bool done_ = false;
    std::thread thr_;
};

} // namespace directcut::fast_exp
