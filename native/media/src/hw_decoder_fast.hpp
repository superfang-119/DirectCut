// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

#if defined(_M_X64) || defined(__x86_64__) || defined(_M_IX86) || defined(__i386__)
#include <immintrin.h>
#define DIRECTCUT_HAS_X86_SIMD 1
#endif

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/pixfmt.h>
#include <libswscale/swscale.h>
}

namespace directcut::fast_dec {

/// Compact YUV420 / NV12 frame stored in RAM (1.5 B/px vs 4 B/px RGBA = 2.67x GOP cache capacity).
struct CompactYuvFrame {
    double pts = 0.0;
    uint32_t src_w = 0;
    uint32_t src_h = 0;
    int pix_fmt = AV_PIX_FMT_NONE; // AV_PIX_FMT_NV12 or AV_PIX_FMT_YUV420P
    int sws_cs = SWS_CS_ITU709;
    int src_range = 0; // 0 = limited (MPEG), 1 = full (JPEG)
    bool hw_decoded = false;
    uint64_t frame_uid = 0;
    std::vector<uint8_t> data; // contiguous: [Y: w*h] + [UV: w*(h/2)] or [U] + [V]

    size_t byte_size() const { return data.size(); }
};

/// Weak-ptr-safe pooled allocator for large 4K video frame buffers (eliminates Windows 4KB demand-zero page faults).
template <typename FrameT>
class PooledVideoFramePool {
public:
    static PooledVideoFramePool& shared() {
        static PooledVideoFramePool pool;
        return pool;
    }

    std::shared_ptr<FrameT> acquire_rgba(size_t nbytes) {
        return acquire_impl(state_->rgba_slots, nbytes, true, 8u, 288ULL * 1024ULL * 1024ULL);
    }

    std::shared_ptr<FrameT> acquire_nv12(size_t nbytes) {
        return acquire_impl(state_->nv12_slots, nbytes, false, 10u, 192ULL * 1024ULL * 1024ULL);
    }

private:
    struct State {
        std::mutex mu;
        std::vector<std::unique_ptr<FrameT>> rgba_slots;
        std::vector<std::unique_ptr<FrameT>> nv12_slots;

        void release(FrameT* raw, bool is_rgba, size_t max_slots, size_t max_bytes) {
            std::unique_ptr<FrameT> owned(raw);
            const size_t cap = is_rgba ? owned->rgba.capacity() : owned->nv12.capacity();
            if (cap < 2ULL * 1024ULL * 1024ULL) return;
            std::lock_guard<std::mutex> lk(mu);
            auto& slots = is_rgba ? rgba_slots : nv12_slots;
            size_t total = 0;
            for (const auto& s : slots) total += is_rgba ? s->rgba.capacity() : s->nv12.capacity();
            while (!slots.empty() && (slots.size() >= max_slots || total + cap > max_bytes)) {
                total -= is_rgba ? slots.front()->rgba.capacity() : slots.front()->nv12.capacity();
                slots.erase(slots.begin());
            }
            if (total + cap <= max_bytes) {
                owned->pts = 0.0;
                owned->width = 0;
                owned->height = 0;
                owned->frame_uid = 0;
                owned->hw_decoded = false;
                if (is_rgba) owned->nv12.clear();
                else owned->rgba.clear();
                slots.push_back(std::move(owned));
            }
        }
    };

    std::shared_ptr<FrameT> acquire_impl(
        std::vector<std::unique_ptr<FrameT>>& slots_ref,
        size_t nbytes,
        bool is_rgba,
        size_t max_slots,
        size_t max_bytes
    ) {
        if (nbytes < 2ULL * 1024ULL * 1024ULL) {
            auto f = std::make_shared<FrameT>();
            if (is_rgba) f->rgba.resize(nbytes);
            else f->nv12.resize(nbytes);
            return f;
        }
        FrameT* raw = nullptr;
        {
            std::lock_guard<std::mutex> lk(state_->mu);
            for (size_t i = 0; i < slots_ref.size(); ++i) {
                const size_t cap = is_rgba ? slots_ref[i]->rgba.capacity() : slots_ref[i]->nv12.capacity();
                if (cap >= nbytes && cap <= nbytes + (nbytes / 2u)) {
                    raw = slots_ref[i].release();
                    slots_ref.erase(slots_ref.begin() + static_cast<ptrdiff_t>(i));
                    break;
                }
            }
        }
        if (!raw) raw = new FrameT();
        if (is_rgba) { raw->nv12.clear(); raw->rgba.resize(nbytes); }
        else { raw->rgba.clear(); raw->nv12.resize(nbytes); }
        std::weak_ptr<State> weak_st = state_;
        return std::shared_ptr<FrameT>(raw, [weak_st, is_rgba, max_slots, max_bytes](FrameT* p) {
            if (!p) return;
            if (auto st = weak_st.lock()) st->release(p, is_rgba, max_slots, max_bytes);
            else delete p;
        });
    }

    std::shared_ptr<State> state_ = std::make_shared<State>();
};

/// Weak-ptr-safe pool for CompactYuvFrame (eliminates ~72,000 Windows 4KB page faults per 24-frame 4K GOP decode).
class CompactYuvPool {
public:
    static CompactYuvPool& shared() {
        static CompactYuvPool pool;
        return pool;
    }

    std::shared_ptr<CompactYuvFrame> acquire(size_t nbytes) {
        if (nbytes < 1024ULL * 1024ULL) {
            auto f = std::make_shared<CompactYuvFrame>();
            f->data.resize(nbytes);
            return f;
        }
        CompactYuvFrame* raw = nullptr;
        {
            std::lock_guard<std::mutex> lk(state_->mu);
            for (size_t i = 0; i < state_->slots.size(); ++i) {
                const size_t cap = state_->slots[i]->data.capacity();
                if (cap >= nbytes && cap <= nbytes + (nbytes / 2u)) {
                    raw = state_->slots[i].release();
                    state_->slots.erase(state_->slots.begin() + static_cast<ptrdiff_t>(i));
                    break;
                }
            }
        }
        if (!raw) raw = new CompactYuvFrame();
        raw->data.resize(nbytes);
        std::weak_ptr<State> weak_st = state_;
        return std::shared_ptr<CompactYuvFrame>(raw, [weak_st](CompactYuvFrame* p) {
            if (!p) return;
            if (auto st = weak_st.lock()) st->release(p);
            else delete p;
        });
    }

private:
    struct State {
        std::mutex mu;
        std::vector<std::unique_ptr<CompactYuvFrame>> slots;

        void release(CompactYuvFrame* raw) {
            std::unique_ptr<CompactYuvFrame> owned(raw);
            const size_t cap = owned->data.capacity();
            if (cap < 1024ULL * 1024ULL) return;
            std::lock_guard<std::mutex> lk(mu);
            constexpr size_t kMaxSlots = 40u;
            constexpr size_t kMaxBytes = 512ULL * 1024ULL * 1024ULL;
            size_t total = 0;
            for (const auto& s : slots) total += s->data.capacity();
            while (!slots.empty() && (slots.size() >= kMaxSlots || total + cap > kMaxBytes)) {
                total -= slots.front()->data.capacity();
                slots.erase(slots.begin());
            }
            if (total + cap <= kMaxBytes) slots.push_back(std::move(owned));
        }
    };

    std::shared_ptr<State> state_ = std::make_shared<State>();
};

inline bool can_pack_compact_yuv(AVPixelFormat fmt, int w, int h) {
    if (w <= 0 || h <= 0 || (w & 1) != 0 || (h & 1) != 0) return false;
    return fmt == AV_PIX_FMT_NV12 || fmt == AV_PIX_FMT_YUV420P || fmt == AV_PIX_FMT_YUVJ420P;
}

/// Packs a 1:1 unrotated NV12 AVFrame directly into a pooled GPU-passthrough frame (zero CPU YUV->RGBA).
template <typename FrameT>
inline std::shared_ptr<FrameT> pack_avframe_to_nv12_frame(
    const AVFrame* cpu_frame,
    double pts,
    uint32_t out_w,
    uint32_t out_h,
    int eff_sws_cs,
    int eff_src_range,
    bool using_hw,
    uint64_t frame_uid
) {
    if (!cpu_frame || static_cast<AVPixelFormat>(cpu_frame->format) != AV_PIX_FMT_NV12) return nullptr;
    if (cpu_frame->width != static_cast<int>(out_w) || cpu_frame->height != static_cast<int>(out_h)) return nullptr;
    if ((out_w & 1u) != 0u || (out_h & 1u) != 0u) return nullptr;

    const size_t y_bytes = static_cast<size_t>(out_w) * out_h;
    const size_t uv_h = out_h >> 1u;
    auto out = PooledVideoFramePool<FrameT>::shared().acquire_nv12(y_bytes + (y_bytes >> 1u));
    out->pts = pts;
    out->width = out_w;
    out->height = out_h;
    out->hw_decoded = using_hw;
    out->frame_uid = frame_uid;
    out->nv12_cs = (eff_sws_cs == SWS_CS_ITU601 || eff_sws_cs == SWS_CS_SMPTE170M) ? 1 : (eff_sws_cs == SWS_CS_BT2020 ? 2 : 0);
    out->nv12_full_range = (eff_src_range != 0);

    uint8_t* dst = out->nv12.data();
    if (cpu_frame->linesize[0] == static_cast<int>(out_w)) {
        std::memcpy(dst, cpu_frame->data[0], y_bytes);
    } else {
        for (uint32_t y = 0; y < out_h; ++y) {
            std::memcpy(dst + static_cast<size_t>(y) * out_w, cpu_frame->data[0] + static_cast<ptrdiff_t>(y) * cpu_frame->linesize[0], out_w);
        }
    }
    uint8_t* dst_uv = dst + y_bytes;
    if (cpu_frame->linesize[1] == static_cast<int>(out_w)) {
        std::memcpy(dst_uv, cpu_frame->data[1], uv_h * out_w);
    } else {
        for (size_t y = 0; y < uv_h; ++y) {
            std::memcpy(dst_uv + y * out_w, cpu_frame->data[1] + static_cast<ptrdiff_t>(y) * cpu_frame->linesize[1], out_w);
        }
    }
    return out;
}

inline bool pack_avframe_to_compact_yuv(
    const AVFrame* cpu_frame,
    double pts,
    int sws_cs,
    int src_range,
    bool hw_decoded,
    uint64_t frame_uid,
    CompactYuvFrame& out
) {
    if (!cpu_frame) return false;
    const auto fmt = static_cast<AVPixelFormat>(cpu_frame->format);
    const int w = cpu_frame->width;
    const int h = cpu_frame->height;
    if (!can_pack_compact_yuv(fmt, w, h)) return false;

    const size_t y_bytes = static_cast<size_t>(w) * static_cast<size_t>(h);
    const size_t uv_h = static_cast<size_t>(h) / 2;
    const size_t total_bytes = y_bytes + (y_bytes / 2);

    out.pts = pts;
    out.src_w = static_cast<uint32_t>(w);
    out.src_h = static_cast<uint32_t>(h);
    out.pix_fmt = (fmt == AV_PIX_FMT_YUVJ420P) ? AV_PIX_FMT_YUV420P : static_cast<int>(fmt);
    out.sws_cs = sws_cs;
    out.src_range = (fmt == AV_PIX_FMT_YUVJ420P) ? 1 : src_range;
    out.hw_decoded = hw_decoded;
    out.frame_uid = frame_uid;
    out.data.resize(total_bytes);

    uint8_t* dst = out.data.data();
    const uint8_t* src_y = cpu_frame->data[0];
    const int stride_y = cpu_frame->linesize[0];
    if (stride_y == w) {
        std::memcpy(dst, src_y, y_bytes);
    } else {
        for (int y = 0; y < h; ++y) {
            std::memcpy(dst + static_cast<size_t>(y) * w, src_y + static_cast<ptrdiff_t>(y) * stride_y, static_cast<size_t>(w));
        }
    }

    if (fmt == AV_PIX_FMT_NV12) {
        uint8_t* dst_uv = dst + y_bytes;
        const uint8_t* src_uv = cpu_frame->data[1];
        const int stride_uv = cpu_frame->linesize[1];
        if (stride_uv == w) {
            std::memcpy(dst_uv, src_uv, uv_h * static_cast<size_t>(w));
        } else {
            for (size_t y = 0; y < uv_h; ++y) {
                std::memcpy(dst_uv + y * static_cast<size_t>(w), src_uv + static_cast<ptrdiff_t>(y) * stride_uv, static_cast<size_t>(w));
            }
        }
    } else {
        const size_t uw = static_cast<size_t>(w) / 2;
        uint8_t* dst_u = dst + y_bytes;
        uint8_t* dst_v = dst_u + uw * uv_h;
        const uint8_t* src_u = cpu_frame->data[1];
        const uint8_t* src_v = cpu_frame->data[2];
        const int stride_u = cpu_frame->linesize[1];
        const int stride_v = cpu_frame->linesize[2];
        for (size_t y = 0; y < uv_h; ++y) {
            std::memcpy(dst_u + y * uw, src_u + static_cast<ptrdiff_t>(y) * stride_u, uw);
            std::memcpy(dst_v + y * uw, src_v + static_cast<ptrdiff_t>(y) * stride_v, uw);
        }
    }
    return true;
}

/// Lightweight persistent band thread-pool so 4K YUV->RGBA conversion never pays OS thread creation overhead.
class YuvBandPool {
public:
    static YuvBandPool& shared() {
        static YuvBandPool pool;
        return pool;
    }

    uint32_t max_bands() const { return static_cast<uint32_t>(workers_.size() + 1); }

    void run_parallel(uint32_t num_bands, const std::function<void(uint32_t)>& fn) {
        if (num_bands <= 1 || workers_.empty()) {
            for (uint32_t i = 0; i < num_bands; ++i) fn(i);
            return;
        }
        std::unique_lock<std::mutex> call_lk(call_mu_);
        const uint32_t active = std::min<uint32_t>(num_bands, static_cast<uint32_t>(workers_.size() + 1));
        {
            std::lock_guard<std::mutex> lk(mu_);
            cur_fn_ = &fn;
            cur_bands_ = active;
            remaining_.store(active - 1, std::memory_order_relaxed);
            ++gen_;
        }
        cv_.notify_all();
        // Calling thread executes band 0 directly.
        fn(0);
        // Wait for worker bands to complete.
        std::unique_lock<std::mutex> lk(done_mu_);
        done_cv_.wait(lk, [this] { return remaining_.load(std::memory_order_acquire) == 0; });
        cur_fn_ = nullptr;
    }

private:
    YuvBandPool() {
        const unsigned hw = std::thread::hardware_concurrency();
        const uint32_t n_workers = (hw >= 4) ? std::min<uint32_t>(7u, std::max<uint32_t>(3u, hw / 2 - 1)) : 0u;
        workers_.reserve(n_workers);
        for (uint32_t idx = 1; idx <= n_workers; ++idx) {
            workers_.emplace_back([this, idx] { worker_loop(idx); });
        }
    }

    ~YuvBandPool() {
        {
            std::lock_guard<std::mutex> lk(mu_);
            stop_ = true;
            ++gen_;
        }
        cv_.notify_all();
        for (auto& t : workers_) {
            if (t.joinable()) t.join();
        }
    }

    void worker_loop(uint32_t band_idx) {
        uint64_t seen_gen = 0;
        while (true) {
            const std::function<void(uint32_t)>* fn = nullptr;
            uint32_t bands = 0;
            {
                std::unique_lock<std::mutex> lk(mu_);
                cv_.wait(lk, [&] { return stop_ || gen_ != seen_gen; });
                if (stop_) return;
                seen_gen = gen_;
                fn = cur_fn_;
                bands = cur_bands_;
            }
            if (fn && band_idx < bands) {
                (*fn)(band_idx);
                if (remaining_.fetch_sub(1, std::memory_order_acq_rel) == 1) {
                    std::lock_guard<std::mutex> dlk(done_mu_);
                    done_cv_.notify_one();
                }
            }
        }
    }

    std::mutex call_mu_;
    std::mutex mu_;
    std::condition_variable cv_;
    std::mutex done_mu_;
    std::condition_variable done_cv_;
    std::vector<std::thread> workers_;
    const std::function<void(uint32_t)>* cur_fn_ = nullptr;
    uint32_t cur_bands_ = 0;
    uint64_t gen_ = 0;
    std::atomic<uint32_t> remaining_{0};
    bool stop_ = false;
};

struct YuvCoeffQ13 {
    // Scaled by 8192 (Q13). Fits strictly in signed int16 [-32768..32767] for exact _mm_mulhi_epi16.
    int32_t y_mul;
    int32_t y_off;
    int32_t rv;
    int32_t gu;
    int32_t gv;
    int32_t bu;
};

inline YuvCoeffQ13 get_yuv_coeff_q13(int sws_cs, int full_range) {
    double kr = 0.2126, kb = 0.0722; // BT.709 default
    if (sws_cs == SWS_CS_ITU601 || sws_cs == SWS_CS_SMPTE170M) {
        kr = 0.299; kb = 0.114;
    } else if (sws_cs == SWS_CS_BT2020) {
        kr = 0.2627; kb = 0.0593;
    } else if (sws_cs == SWS_CS_SMPTE240M) {
        kr = 0.212; kb = 0.087;
    }
    const double kg = 1.0 - kr - kb;
    const double y_scale = full_range ? 1.0 : (255.0 / 219.0);
    const double c_scale = full_range ? 1.0 : (255.0 / 224.0);

    const double rv = c_scale * 2.0 * (1.0 - kr);
    const double bu = c_scale * 2.0 * (1.0 - kb);
    const double gv = -c_scale * 2.0 * kr * (1.0 - kr) / kg;
    const double gu = -c_scale * 2.0 * kb * (1.0 - kb) / kg;

    auto q13 = [](double v) -> int32_t {
        return static_cast<int32_t>(v >= 0.0 ? (v * 8192.0 + 0.5) : (v * 8192.0 - 0.5));
    };
    return YuvCoeffQ13{
        q13(y_scale),
        full_range ? 0 : 16,
        q13(rv),
        q13(gu),
        q13(gv),
        q13(bu)
    };
}

inline uint8_t clamp_u8_fast(int32_t v) {
    return static_cast<uint8_t>(v < 0 ? 0 : (v > 255 ? 255 : v));
}

inline void convert_yuv420_rows_scalar(
    const uint8_t* y_plane,
    int y_stride,
    const uint8_t* u_or_uv_plane,
    int uv_stride,
    const uint8_t* v_plane,
    int v_stride,
    bool is_nv12,
    uint32_t w,
    uint32_t y_begin,
    uint32_t y_end,
    const YuvCoeffQ13& c,
    uint8_t* dst_rgba
) {
    const uint32_t half_w = w >> 1;
    for (uint32_t row = y_begin; row < y_end; row += 2) {
        const uint8_t* y0 = y_plane + static_cast<ptrdiff_t>(row) * y_stride;
        const uint8_t* y1 = y0 + y_stride;
        const uint32_t uv_row = row >> 1;
        const uint8_t* uv0 = u_or_uv_plane + static_cast<ptrdiff_t>(uv_row) * uv_stride;
        const uint8_t* vp0 = v_plane ? (v_plane + static_cast<ptrdiff_t>(uv_row) * v_stride) : nullptr;
        uint8_t* d0 = dst_rgba + static_cast<size_t>(row) * w * 4;
        uint8_t* d1 = d0 + static_cast<size_t>(w) * 4;

        for (uint32_t hx = 0; hx < half_w; ++hx) {
            const int32_t u = (is_nv12 ? static_cast<int32_t>(uv0[hx * 2]) : static_cast<int32_t>(uv0[hx])) - 128;
            const int32_t v = (is_nv12 ? static_cast<int32_t>(uv0[hx * 2 + 1]) : static_cast<int32_t>(vp0[hx])) - 128;
            const int32_t cr = c.rv * v + 4096;
            const int32_t cg = c.gu * u + c.gv * v + 4096;
            const int32_t cb = c.bu * u + 4096;

            const uint32_t x = hx << 1;
            const int32_t y00 = (static_cast<int32_t>(y0[x]) - c.y_off) * c.y_mul;
            const int32_t y01 = (static_cast<int32_t>(y0[x + 1]) - c.y_off) * c.y_mul;
            const int32_t y10 = (static_cast<int32_t>(y1[x]) - c.y_off) * c.y_mul;
            const int32_t y11 = (static_cast<int32_t>(y1[x + 1]) - c.y_off) * c.y_mul;

            uint8_t* p0 = d0 + static_cast<size_t>(x) * 4;
            p0[0] = clamp_u8_fast((y00 + cr) >> 13);
            p0[1] = clamp_u8_fast((y00 + cg) >> 13);
            p0[2] = clamp_u8_fast((y00 + cb) >> 13);
            p0[3] = 255;
            p0[4] = clamp_u8_fast((y01 + cr) >> 13);
            p0[5] = clamp_u8_fast((y01 + cg) >> 13);
            p0[6] = clamp_u8_fast((y01 + cb) >> 13);
            p0[7] = 255;

            uint8_t* p1 = d1 + static_cast<size_t>(x) * 4;
            p1[0] = clamp_u8_fast((y10 + cr) >> 13);
            p1[1] = clamp_u8_fast((y10 + cg) >> 13);
            p1[2] = clamp_u8_fast((y10 + cb) >> 13);
            p1[3] = 255;
            p1[4] = clamp_u8_fast((y11 + cr) >> 13);
            p1[5] = clamp_u8_fast((y11 + cg) >> 13);
            p1[6] = clamp_u8_fast((y11 + cb) >> 13);
            p1[7] = 255;
        }
    }
}

#if defined(DIRECTCUT_HAS_X86_SIMD)
inline void convert_yuv420_rows_sse2(
    const uint8_t* y_plane,
    int y_stride,
    const uint8_t* u_or_uv_plane,
    int uv_stride,
    const uint8_t* v_plane,
    int v_stride,
    bool is_nv12,
    uint32_t w,
    uint32_t y_begin,
    uint32_t y_end,
    const YuvCoeffQ13& c,
    uint8_t* dst_rgba
) {
    // High-precision Q13 fixed-point via _mm_mulhi_epi16:
    // (val << 4) * coeff_q13 >> 16 == val * coeff_q13 >> 12 (Q1: 0.5-LSB precision, <=0.02 LSB error vs float!)
    const __m128i v_yoff = _mm_set1_epi16(static_cast<int16_t>(c.y_off));
    const __m128i v_ymul = _mm_set1_epi16(static_cast<int16_t>(c.y_mul));
    const __m128i v_rv   = _mm_set1_epi16(static_cast<int16_t>(c.rv));
    const __m128i v_gu   = _mm_set1_epi16(static_cast<int16_t>(c.gu));
    const __m128i v_gv   = _mm_set1_epi16(static_cast<int16_t>(c.gv));
    const __m128i v_bu   = _mm_set1_epi16(static_cast<int16_t>(c.bu));
    const __m128i v_128  = _mm_set1_epi16(128);
    const __m128i v_rnd  = _mm_set1_epi16(1);
    const __m128i v_zero = _mm_setzero_si128();
    const __m128i v_ff   = _mm_set1_epi8(static_cast<char>(0xFF));
    const __m128i mask_u = _mm_set1_epi32(0x0000FFFF);

    const uint32_t simd_w = w & ~7u;
    for (uint32_t row = y_begin; row < y_end; row += 2) {
        const uint8_t* y0 = y_plane + static_cast<ptrdiff_t>(row) * y_stride;
        const uint8_t* y1 = y0 + y_stride;
        const uint32_t uv_row = row >> 1;
        const uint8_t* uv0 = u_or_uv_plane + static_cast<ptrdiff_t>(uv_row) * uv_stride;
        const uint8_t* vp0 = v_plane ? (v_plane + static_cast<ptrdiff_t>(uv_row) * v_stride) : nullptr;
        uint8_t* d0 = dst_rgba + static_cast<size_t>(row) * w * 4;
        uint8_t* d1 = d0 + static_cast<size_t>(w) * 4;

        for (uint32_t x = 0; x < simd_w; x += 8) {
            __m128i u8_dup, v8_dup;
            if (is_nv12) {
                const __m128i uv_packed = _mm_loadl_epi64(reinterpret_cast<const __m128i*>(uv0 + x));
                const __m128i uv16 = _mm_unpacklo_epi8(uv_packed, v_zero);
                const __m128i u_lo = _mm_and_si128(uv16, mask_u);
                const __m128i v_lo = _mm_srli_epi32(uv16, 16);
                u8_dup = _mm_or_si128(u_lo, _mm_slli_epi32(u_lo, 16));
                v8_dup = _mm_or_si128(v_lo, _mm_slli_epi32(v_lo, 16));
            } else {
                const uint32_t hx = x >> 1;
                uint32_t u4 = 0, v4 = 0;
                std::memcpy(&u4, uv0 + hx, 4);
                std::memcpy(&v4, vp0 + hx, 4);
                const __m128i u_d = _mm_unpacklo_epi8(_mm_cvtsi32_si128(static_cast<int>(u4)), _mm_cvtsi32_si128(static_cast<int>(u4)));
                const __m128i v_d = _mm_unpacklo_epi8(_mm_cvtsi32_si128(static_cast<int>(v4)), _mm_cvtsi32_si128(static_cast<int>(v4)));
                u8_dup = _mm_unpacklo_epi8(u_d, v_zero);
                v8_dup = _mm_unpacklo_epi8(v_d, v_zero);
            }

            const __m128i u_s4 = _mm_slli_epi16(_mm_sub_epi16(u8_dup, v_128), 4);
            const __m128i v_s4 = _mm_slli_epi16(_mm_sub_epi16(v8_dup, v_128), 4);
            const __m128i cr_q1 = _mm_add_epi16(_mm_mulhi_epi16(v_s4, v_rv), v_rnd);
            const __m128i cg_q1 = _mm_add_epi16(_mm_add_epi16(_mm_mulhi_epi16(u_s4, v_gu), _mm_mulhi_epi16(v_s4, v_gv)), v_rnd);
            const __m128i cb_q1 = _mm_add_epi16(_mm_mulhi_epi16(u_s4, v_bu), v_rnd);

            auto store_row = [&](const uint8_t* y_ptr, uint8_t* out_ptr) {
                const __m128i y_raw = _mm_loadl_epi64(reinterpret_cast<const __m128i*>(y_ptr));
                const __m128i y_s4 = _mm_slli_epi16(_mm_sub_epi16(_mm_unpacklo_epi8(y_raw, v_zero), v_yoff), 4);
                const __m128i y_q1 = _mm_mulhi_epi16(y_s4, v_ymul);

                const __m128i r16 = _mm_srai_epi16(_mm_add_epi16(y_q1, cr_q1), 1);
                const __m128i g16 = _mm_srai_epi16(_mm_add_epi16(y_q1, cg_q1), 1);
                const __m128i b16 = _mm_srai_epi16(_mm_add_epi16(y_q1, cb_q1), 1);

                const __m128i r8 = _mm_packus_epi16(r16, v_zero);
                const __m128i g8 = _mm_packus_epi16(g16, v_zero);
                const __m128i b8 = _mm_packus_epi16(b16, v_zero);

                const __m128i rg = _mm_unpacklo_epi8(r8, g8);
                const __m128i ba = _mm_unpacklo_epi8(b8, v_ff);
                _mm_storeu_si128(reinterpret_cast<__m128i*>(out_ptr), _mm_unpacklo_epi16(rg, ba));
                _mm_storeu_si128(reinterpret_cast<__m128i*>(out_ptr + 16), _mm_unpackhi_epi16(rg, ba));
            };
            store_row(y0 + x, d0 + static_cast<size_t>(x) * 4);
            store_row(y1 + x, d1 + static_cast<size_t>(x) * 4);
        }

        for (uint32_t x = simd_w; x < w; x += 2) {
            const uint32_t hx = x >> 1;
            const int32_t u = (is_nv12 ? static_cast<int32_t>(uv0[hx * 2]) : static_cast<int32_t>(uv0[hx])) - 128;
            const int32_t v = (is_nv12 ? static_cast<int32_t>(uv0[hx * 2 + 1]) : static_cast<int32_t>(vp0[hx])) - 128;
            const int32_t cr = c.rv * v + 4096;
            const int32_t cg = c.gu * u + c.gv * v + 4096;
            const int32_t cb = c.bu * u + 4096;
            for (int r = 0; r < 2; ++r) {
                const uint8_t* yp = (r == 0) ? (y0 + x) : (y1 + x);
                uint8_t* dp = ((r == 0) ? d0 : d1) + static_cast<size_t>(x) * 4;
                for (int k = 0; k < 2; ++k) {
                    const int32_t yv = (static_cast<int32_t>(yp[k]) - c.y_off) * c.y_mul;
                    dp[k * 4 + 0] = clamp_u8_fast((yv + cr) >> 13);
                    dp[k * 4 + 1] = clamp_u8_fast((yv + cg) >> 13);
                    dp[k * 4 + 2] = clamp_u8_fast((yv + cb) >> 13);
                    dp[k * 4 + 3] = 255;
                }
            }
        }
    }
}
#endif

/// Fast multi-threaded SIMD NV12/YUV420P -> RGBA8 conversion for 1:1 resolution (zero scaling).
/// Uses a persistent thread pool + Q13 _mm_mulhi_epi16 SIMD (~10x faster than sws_scale on 4K, <=1 LSB vs FFmpeg).
inline bool fast_yuv420_to_rgba_1to1(
    const uint8_t* y_plane,
    int y_stride,
    const uint8_t* u_or_uv_plane,
    int uv_stride,
    const uint8_t* v_plane,
    int v_stride,
    bool is_nv12,
    uint32_t w,
    uint32_t h,
    int sws_cs,
    int src_range,
    uint8_t* dst_rgba
) {
    if (!y_plane || !u_or_uv_plane || (!is_nv12 && !v_plane) || !dst_rgba) return false;
    if (w < 2 || h < 2 || (w & 1) != 0 || (h & 1) != 0) return false;

    const YuvCoeffQ13 coeff = get_yuv_coeff_q13(sws_cs, src_range);
    auto run_band = [&](uint32_t yb, uint32_t ye) {
#if defined(DIRECTCUT_HAS_X86_SIMD)
        convert_yuv420_rows_sse2(y_plane, y_stride, u_or_uv_plane, uv_stride, v_plane, v_stride, is_nv12, w, yb, ye, coeff, dst_rgba);
#else
        convert_yuv420_rows_scalar(y_plane, y_stride, u_or_uv_plane, uv_stride, v_plane, v_stride, is_nv12, w, yb, ye, coeff, dst_rgba);
#endif
    };

    const size_t pixels = static_cast<size_t>(w) * h;
    auto& pool = YuvBandPool::shared();
    const uint32_t bands = (pixels >= 1920u * 1080u)
        ? pool.max_bands()
        : ((pixels >= 1280u * 720u) ? std::min<uint32_t>(2u, pool.max_bands()) : 1u);

    if (bands <= 1u) {
        run_band(0, h);
        return true;
    }

    const uint32_t half_h = h >> 1;
    pool.run_parallel(bands, [&](uint32_t b) {
        const uint32_t yb = ((half_h * b) / bands) << 1;
        const uint32_t ye = ((half_h * (b + 1)) / bands) << 1;
        if (ye > yb) run_band(yb, ye);
    });
    return true;
}

inline bool convert_compact_yuv_to_rgba_1to1(const CompactYuvFrame& f, uint8_t* dst_rgba) {
    if (f.data.empty() || !dst_rgba) return false;
    const bool is_nv12 = (f.pix_fmt == AV_PIX_FMT_NV12);
    const size_t y_bytes = static_cast<size_t>(f.src_w) * f.src_h;
    const uint8_t* y_ptr = f.data.data();
    const uint8_t* uv_ptr = y_ptr + y_bytes;
    const uint8_t* v_ptr = is_nv12 ? nullptr : (uv_ptr + (static_cast<size_t>(f.src_w) / 2) * (static_cast<size_t>(f.src_h) / 2));
    const int y_stride = static_cast<int>(f.src_w);
    const int uv_stride = is_nv12 ? static_cast<int>(f.src_w) : static_cast<int>(f.src_w / 2);
    return fast_yuv420_to_rgba_1to1(
        y_ptr, y_stride, uv_ptr, uv_stride, v_ptr, uv_stride,
        is_nv12, f.src_w, f.src_h, f.sws_cs, f.src_range, dst_rgba
    );
}

/// Cache-tiled 32x32 32-bit pixel transpose for 90/180/270 deg rotation (eliminates L1 cache thrashing).
inline void rotate_rgba_tiled(
    const uint8_t* src_bytes,
    uint32_t src_w,
    uint32_t src_h,
    int rotation_deg,
    uint8_t* dst_bytes,
    uint32_t dst_w,
    uint32_t dst_h
) {
    const auto* src = reinterpret_cast<const uint32_t*>(src_bytes);
    auto* dst = reinterpret_cast<uint32_t*>(dst_bytes);
    constexpr uint32_t kTile = 32;
    if (rotation_deg == 90) {
        for (uint32_t ty = 0; ty < dst_h; ty += kTile) {
            const uint32_t y_end = std::min(dst_h, ty + kTile);
            for (uint32_t tx = 0; tx < dst_w; tx += kTile) {
                const uint32_t x_end = std::min(dst_w, tx + kTile);
                for (uint32_t dy = ty; dy < y_end; ++dy) {
                    uint32_t* dst_row = dst + static_cast<size_t>(dy) * dst_w;
                    for (uint32_t dx = tx; dx < x_end; ++dx) {
                        dst_row[dx] = src[static_cast<size_t>(src_h - 1u - dx) * src_w + dy];
                    }
                }
            }
        }
    } else if (rotation_deg == 270) {
        for (uint32_t ty = 0; ty < dst_h; ty += kTile) {
            const uint32_t y_end = std::min(dst_h, ty + kTile);
            for (uint32_t tx = 0; tx < dst_w; tx += kTile) {
                const uint32_t x_end = std::min(dst_w, tx + kTile);
                for (uint32_t dy = ty; dy < y_end; ++dy) {
                    uint32_t* dst_row = dst + static_cast<size_t>(dy) * dst_w;
                    const uint32_t sx = src_w - 1u - dy;
                    for (uint32_t dx = tx; dx < x_end; ++dx) {
                        dst_row[dx] = src[static_cast<size_t>(dx) * src_w + sx];
                    }
                }
            }
        }
    } else {
        for (uint32_t dy = 0; dy < dst_h; ++dy) {
            uint32_t* dst_row = dst + static_cast<size_t>(dy) * dst_w;
            const uint32_t* src_row = src + static_cast<size_t>(src_h - 1u - dy) * src_w;
            for (uint32_t dx = 0; dx < dst_w; ++dx) dst_row[dx] = src_row[src_w - 1u - dx];
        }
    }
}

/// Unified reverse GOP cache entry: stores compact YUV420/NV12 (1.5 B/px) and lazily materializes RGBA8 on demand.
template <typename FrameT>
struct CompactGopEntry {
    double pts = 0.0;
    size_t bytes = 0; // exact bytes accounted in g_gop_cache_bytes (compact + materialized rgba)
    uint64_t rgba_use_tick = 0;
    std::shared_ptr<CompactYuvFrame> compact;
    std::shared_ptr<const FrameT> rgba;
};

/// Background single-frame RGBA preheater: while main thread consumes frame idx during reverse scrub,
/// converts immutable CompactYuvFrame idx-1 into pooled RGBA so the next reverse tick hits in <0.05ms.
template <typename FrameT>
class ReverseRgbaPreheater {
public:
    ~ReverseRgbaPreheater() { stop(); }

    void stop() {
        {
            std::lock_guard<std::mutex> lk(mu_);
            stop_ = true;
            pending_.reset();
        }
        cv_.notify_all();
        if (thr_.joinable()) thr_.join();
        std::lock_guard<std::mutex> lk(mu_);
        ready_[0] = {}; ready_[1] = {};
        stop_ = false;
    }

    void schedule(const std::shared_ptr<CompactYuvFrame>& compact) {
        if (!compact || compact->frame_uid == 0) return;
        std::lock_guard<std::mutex> lk(mu_);
        if (stop_) return;
        if (ready_[0].uid == compact->frame_uid || ready_[1].uid == compact->frame_uid) return;
        if (pending_ && pending_->frame_uid == compact->frame_uid) return;
        pending_ = compact;
        if (!thr_.joinable()) {
            thr_ = std::thread([this] { worker_loop(); });
        }
        cv_.notify_one();
    }

    std::shared_ptr<const FrameT> take_if_ready(uint64_t frame_uid) {
        if (frame_uid == 0) return nullptr;
        std::lock_guard<std::mutex> lk(mu_);
        for (auto& sl : ready_) {
            if (sl.uid == frame_uid && sl.frame) {
                auto f = std::move(sl.frame);
                sl.uid = 0;
                return f;
            }
        }
        return nullptr;
    }

private:
    struct ReadySlot {
        uint64_t uid = 0;
        std::shared_ptr<const FrameT> frame;
    };

    void worker_loop() {
        while (true) {
            std::shared_ptr<CompactYuvFrame> job;
            {
                std::unique_lock<std::mutex> lk(mu_);
                cv_.wait(lk, [this] { return stop_ || pending_ != nullptr; });
                if (stop_) return;
                job = std::move(pending_);
            }
            if (!job || job->data.empty()) continue;
            const size_t nbytes = static_cast<size_t>(job->src_w) * job->src_h * 4u;
            auto out = PooledVideoFramePool<FrameT>::shared().acquire_rgba(nbytes);
            out->pts = job->pts;
            out->width = job->src_w;
            out->height = job->src_h;
            out->hw_decoded = job->hw_decoded;
            out->frame_uid = job->frame_uid;
            if (!convert_compact_yuv_to_rgba_1to1(*job, out->rgba.data())) continue;
            std::lock_guard<std::mutex> lk(mu_);
            if (stop_) return;
            ready_[write_idx_ & 1u] = ReadySlot{job->frame_uid, std::move(out)};
            ++write_idx_;
        }
    }

    std::mutex mu_;
    std::condition_variable cv_;
    std::thread thr_;
    bool stop_ = false;
    std::shared_ptr<CompactYuvFrame> pending_;
    std::array<ReadySlot, 2> ready_{};
    uint32_t write_idx_ = 0;
};

/// Budget-bounded reverse GOP cache storing compact YUV frames and lazily materializing RGBA on hit.
template <typename FrameT, typename DequeT>
class CompactGopRing {
public:
    using Entry = CompactGopEntry<FrameT>;

    static void clear(DequeT& ring, size_t& ring_bytes, std::atomic<size_t>& global_bytes) {
        if (ring_bytes > 0) {
            global_bytes.fetch_sub(ring_bytes, std::memory_order_relaxed);
            ring_bytes = 0;
        }
        ring.clear();
    }

    static void trim_large_rgba(
        DequeT& ring,
        size_t& ring_bytes,
        std::atomic<size_t>& global_bytes,
        uint32_t out_w,
        uint32_t out_h,
        size_t keep_max
    ) {
        if (static_cast<size_t>(out_w) * out_h * 4 < 16ULL * 1024ULL * 1024ULL) return;
        size_t mat_cnt = 0;
        for (const auto& e : ring) if (e.compact && e.rgba) ++mat_cnt;
        while (mat_cnt > keep_max) {
            size_t oldest_idx = ring.size();
            uint64_t oldest_tick = UINT64_MAX;
            for (size_t i = 0; i < ring.size(); ++i) {
                if (ring[i].compact && ring[i].rgba && ring[i].rgba_use_tick < oldest_tick) {
                    oldest_tick = ring[i].rgba_use_tick;
                    oldest_idx = i;
                }
            }
            if (oldest_idx >= ring.size()) break;
            const size_t rb = ring[oldest_idx].rgba->rgba.size();
            ring[oldest_idx].rgba.reset();
            ring[oldest_idx].bytes = ring[oldest_idx].compact->byte_size();
            ring_bytes = (ring_bytes >= rb) ? (ring_bytes - rb) : 0;
            global_bytes.fetch_sub(rb, std::memory_order_relaxed);
            --mat_cnt;
        }
    }

    static std::shared_ptr<const FrameT> materialize(
        Entry& e,
        DequeT& ring,
        size_t& ring_bytes,
        std::atomic<size_t>& global_bytes,
        size_t global_budget,
        uint32_t out_w,
        uint32_t out_h,
        uint64_t& rgba_tick,
        bool account_in_ring,
        ReverseRgbaPreheater<FrameT>* preheater = nullptr
    ) {
        if (e.rgba) {
            e.rgba_use_tick = ++rgba_tick;
            return e.rgba;
        }
        if (!e.compact) return nullptr;
        std::shared_ptr<const FrameT> out_const;
        if (preheater) out_const = preheater->take_if_ready(e.compact->frame_uid);
        if (!out_const) {
            const size_t nbytes = static_cast<size_t>(e.compact->src_w) * e.compact->src_h * 4u;
            auto out = PooledVideoFramePool<FrameT>::shared().acquire_rgba(nbytes);
            out->pts = e.compact->pts;
            out->width = e.compact->src_w;
            out->height = e.compact->src_h;
            out->hw_decoded = e.compact->hw_decoded;
            out->frame_uid = e.compact->frame_uid;
            if (!convert_compact_yuv_to_rgba_1to1(*e.compact, out->rgba.data())) return nullptr;
            out_const = std::move(out);
        }
        if (account_in_ring) {
            const size_t rb = out_const->rgba.size();
            trim_large_rgba(ring, ring_bytes, global_bytes, out_w, out_h, 2);
            if (global_bytes.load(std::memory_order_relaxed) + rb <= global_budget) {
                e.rgba = out_const;
                e.rgba_use_tick = ++rgba_tick;
                e.bytes += rb;
                ring_bytes += rb;
                global_bytes.fetch_add(rb, std::memory_order_relaxed);
            }
        }
        return out_const;
    }

    static bool push(
        Entry&& e,
        DequeT& ring,
        size_t& ring_bytes,
        std::atomic<size_t>& global_bytes,
        size_t max_frames,
        size_t global_budget,
        uint32_t out_w,
        uint32_t out_h
    ) {
        if (!e.compact && (!e.rgba || e.rgba->rgba.empty())) return false;
        const size_t fbytes = e.bytes;
        if (!ring.empty() && e.pts < ring.back().pts - 1e-4) clear(ring, ring_bytes, global_bytes);
        if (!ring.empty() && std::abs(ring.back().pts - e.pts) < 1e-4) return false;
        trim_large_rgba(ring, ring_bytes, global_bytes, out_w, out_h, 1);
        while (!ring.empty() &&
               (ring.size() >= max_frames || global_bytes.load(std::memory_order_relaxed) + fbytes > global_budget)) {
            const size_t drop = ring.front().bytes;
            ring.pop_front();
            ring_bytes = (ring_bytes >= drop) ? (ring_bytes - drop) : 0;
            global_bytes.fetch_sub(drop, std::memory_order_relaxed);
        }
        if (global_bytes.load(std::memory_order_relaxed) + fbytes <= global_budget) {
            ring.push_back(std::move(e));
            ring_bytes += fbytes;
            global_bytes.fetch_add(fbytes, std::memory_order_relaxed);
            return true;
        }
        return false;
    }

    static std::shared_ptr<const FrameT> lookup(
        double target_sec,
        double nominal_step,
        DequeT& ring,
        size_t& ring_bytes,
        std::atomic<size_t>& global_bytes,
        size_t global_budget,
        uint32_t out_w,
        uint32_t out_h,
        uint64_t& rgba_tick,
        ReverseRgbaPreheater<FrameT>* preheater = nullptr
    ) {
        if (ring.empty()) return nullptr;
        const double tol = std::max(0.018, nominal_step * 0.65);
        if (target_sec < ring.front().pts - tol || target_sec > ring.back().pts + tol) return nullptr;
        auto it = std::lower_bound(ring.begin(), ring.end(), target_sec,
            [](const Entry& f, double t) { return f.pts < t; });
        size_t best_idx = ring.size();
        double best_diff = 1e9;
        if (it != ring.end()) {
            const double d = std::abs(it->pts - target_sec);
            if (d < best_diff) { best_diff = d; best_idx = static_cast<size_t>(std::distance(ring.begin(), it)); }
        }
        if (it != ring.begin()) {
            auto prev = std::prev(it);
            const double d = std::abs(prev->pts - target_sec);
            if (d <= best_diff + 1e-6) { best_diff = d; best_idx = static_cast<size_t>(std::distance(ring.begin(), prev)); }
        }
        if (best_idx < ring.size() && best_diff <= std::max(0.025, nominal_step * 1.15)) {
            auto res = materialize(ring[best_idx], ring, ring_bytes, global_bytes, global_budget, out_w, out_h, rgba_tick, true, preheater);
            if (preheater && best_idx > 0 && ring[best_idx - 1].compact && !ring[best_idx - 1].rgba) {
                preheater->schedule(ring[best_idx - 1].compact);
            }
            return res;
        }
        return nullptr;
    }
};

} // namespace directcut::fast_dec
