// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/media_engine.hpp"
#include "directcut/audio_engine.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/fx_package_loader.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/clip_motion.hpp"
#include "directcut/proxy_manager.hpp"
#include "directcut/room_io.hpp"
#include "directcut/shape_renderer.hpp"
#include "directcut/text_renderer.hpp"
#include "media_exporter_fast.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <thread>
#include <unordered_map>
#include <unordered_set>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/mathematics.h>
#include <libavutil/opt.h>
#include <libavutil/pixdesc.h>
#include <libswresample/swresample.h>
#include <libswscale/swscale.h>
}

namespace directcut {

namespace {

using fast_exp::sws_cs_from_av;
using fast_exp::configure_sws_rgb_to_yuv;
using fast_exp::fnv1a_bytes;
using fast_exp::fnv1a_val;
using fast_exp::fnv1a_str;
using fast_exp::finalize_text_cache_key;

uint64_t compute_text_cache_key(const TextStyle& ts, uint32_t w, uint32_t h, int64_t anim_bucket = -1) {
    uint64_t hash = 14695981039346656037ULL;
    hash = fnv1a_val(hash, w);
    hash = fnv1a_val(hash, h);
    hash = fnv1a_str(hash, ts.text);
    hash = fnv1a_str(hash, ts.font_name);
    hash = fnv1a_val(hash, ts.bold);
    hash = fnv1a_val(hash, ts.size);
    hash = fnv1a_val(hash, ts.color);
    hash = fnv1a_val(hash, ts.x);
    hash = fnv1a_val(hash, ts.y);
    const bool has_out = ts.outline.has_value();
    hash = fnv1a_val(hash, has_out);
    if (has_out) hash = fnv1a_val(hash, *ts.outline);
    const bool has_sh = ts.shadow.has_value();
    hash = fnv1a_val(hash, has_sh);
    if (has_sh) hash = fnv1a_val(hash, *ts.shadow);
    const bool has_anim = ts.has_animation();
    hash = fnv1a_val(hash, has_anim);
    if (has_anim) {
        hash = fnv1a_str(hash, *ts.animation);
        const bool has_dur = ts.animation_duration.has_value();
        hash = fnv1a_val(hash, has_dur);
        if (has_dur) hash = fnv1a_val(hash, *ts.animation_duration);
        const bool has_loop = ts.animation_loop.has_value();
        hash = fnv1a_val(hash, has_loop);
        if (has_loop) hash = fnv1a_val(hash, *ts.animation_loop);
        const bool has_acc = ts.animation_accent.has_value();
        hash = fnv1a_val(hash, has_acc);
        if (has_acc) hash = fnv1a_val(hash, *ts.animation_accent);
        const bool has_sec = ts.secondary_text.has_value() && !ts.secondary_text->empty();
        hash = fnv1a_val(hash, has_sec);
        if (has_sec) hash = fnv1a_str(hash, *ts.secondary_text);
        hash = fnv1a_val(hash, anim_bucket);
    }
    const bool has_bg = ts.background.has_value() && ts.background->on;
    hash = fnv1a_val(hash, has_bg);
    if (has_bg) {
        const auto& bg = *ts.background;
        hash = fnv1a_val(hash, bg.color);
        hash = fnv1a_val(hash, bg.opacity);
        hash = fnv1a_val(hash, bg.padding_x);
        hash = fnv1a_val(hash, bg.padding_y);
        hash = fnv1a_val(hash, bg.radius);
    }
    const bool has_preset = ts.preset.has_value() && !ts.preset->empty();
    hash = fnv1a_val(hash, has_preset);
    if (has_preset) hash = fnv1a_str(hash, *ts.preset);
    const bool has_wd = ts.writing_direction.has_value() && !ts.writing_direction->empty();
    hash = fnv1a_val(hash, has_wd);
    if (has_wd) hash = fnv1a_str(hash, *ts.writing_direction);
    return finalize_text_cache_key(hash);
}

uint64_t compute_caption_cache_key(
    const ResolvedCaptionCue& cue,
    const CaptionStyle& st,
    const std::string& eff_motion,
    uint32_t w,
    uint32_t h
) {
    // Word-pop and karaoke_pulse animate scale continuously per frame; keep key=0 for real-time update.
    if (st.highlight && cue.active_word_index >= 0 &&
        (eff_motion == "word_pop" || eff_motion == "karaoke_pulse")) {
        return 0;
    }
    uint64_t hash = 14695981039346656037ULL;
    hash = fnv1a_val(hash, w);
    hash = fnv1a_val(hash, h);
    hash = fnv1a_str(hash, cue.text);
    const int hl_idx = (st.highlight && cue.active_word_index >= 0) ? cue.active_word_index : -1;
    hash = fnv1a_val(hash, hl_idx);
    hash = fnv1a_val(hash, cue.start);
    hash = fnv1a_str(hash, st.preset.value_or("default"));
    hash = fnv1a_val(hash, st.size);
    hash = fnv1a_str(hash, st.anchor.value_or(""));
    hash = fnv1a_val(hash, st.y);
    hash = fnv1a_val(hash, st.outline);
    hash = fnv1a_val(hash, st.outline_width.value_or(-1.0));
    hash = fnv1a_val(hash, st.text_color.value_or(RGBA{}));
    hash = fnv1a_val(hash, st.text_color.has_value());
    hash = fnv1a_val(hash, st.outline_color.value_or(RGBA{}));
    hash = fnv1a_val(hash, st.outline_color.has_value());
    hash = fnv1a_val(hash, st.highlight);
    hash = fnv1a_val(hash, st.highlight_color.value_or(RGBA{}));
    hash = fnv1a_val(hash, st.highlight_color.has_value());
    hash = fnv1a_val(hash, st.pill_bg.value_or(false));
    hash = fnv1a_val(hash, st.pill_bg.has_value());
    hash = fnv1a_val(hash, st.pill_color.value_or(RGBA{}));
    hash = fnv1a_val(hash, st.pill_color.has_value());
    hash = fnv1a_val(hash, st.pill_radius.value_or(-1.0));
    hash = fnv1a_val(hash, st.bilingual_enabled.value_or(false));
    hash = fnv1a_val(hash, st.bilingual_scale.has_value());
    hash = fnv1a_val(hash, st.bilingual_scale.value_or(-1.0));
    if (st.bilingual_enabled.value_or(false) && st.bilingual_lines.has_value()) {
        std::string eff_bi_text;
        bool found_bi_text = false;
        if (auto it = st.bilingual_lines->find(cue.text); it != st.bilingual_lines->end()) {
            eff_bi_text = it->second;
            found_bi_text = true;
        } else {
            std::ostringstream tk;
            tk << std::fixed << std::setprecision(2) << cue.start;
            if (auto it2 = st.bilingual_lines->find(tk.str()); it2 != st.bilingual_lines->end()) {
                eff_bi_text = it2->second;
                found_bi_text = true;
            }
        }
        hash = fnv1a_val(hash, found_bi_text);
        if (found_bi_text) hash = fnv1a_str(hash, eff_bi_text);
    }
    hash = fnv1a_val(hash, st.shadow.has_value());
    if (st.shadow.has_value()) {
        hash = fnv1a_val(hash, st.shadow->on);
        hash = fnv1a_val(hash, st.shadow->color.r);
        hash = fnv1a_val(hash, st.shadow->color.g);
        hash = fnv1a_val(hash, st.shadow->color.b);
        hash = fnv1a_val(hash, st.shadow->color.a);
        hash = fnv1a_val(hash, st.shadow->opacity);
        hash = fnv1a_val(hash, st.shadow->blur);
        hash = fnv1a_val(hash, st.shadow->distance);
    }
    hash = fnv1a_val(hash, st.font_name.has_value());
    if (st.font_name.has_value()) hash = fnv1a_str(hash, *st.font_name);
    hash = fnv1a_val(hash, st.font_weight.value_or(0));
    hash = fnv1a_val(hash, st.font_weight.has_value());
    hash = fnv1a_val(hash, st.letter_spacing.value_or(0.0));
    hash = fnv1a_val(hash, cue.style.has_value());
    hash = fnv1a_val(hash, static_cast<uint64_t>(cue.style_ranges.size()));
    for (const auto& r : cue.style_ranges) {
        hash = fnv1a_val(hash, r.start);
        hash = fnv1a_val(hash, r.end);
        hash = fnv1a_val(hash, r.color.has_value());
        if (r.color.has_value()) hash = fnv1a_val(hash, *r.color);
        hash = fnv1a_val(hash, r.font_weight.value_or(0));
        hash = fnv1a_val(hash, r.font_weight.has_value());
        hash = fnv1a_val(hash, r.font_scale.value_or(0.0));
        hash = fnv1a_val(hash, r.font_scale.has_value());
        hash = fnv1a_val(hash, r.font_name.has_value());
        if (r.font_name.has_value()) hash = fnv1a_str(hash, *r.font_name);
    }
    hash = fnv1a_val(hash, static_cast<uint64_t>(cue.words.size()));
    for (size_t wi = 0; wi < cue.words.size(); ++wi) {
        const auto& cw = cue.words[wi];
        hash = fnv1a_val(hash, static_cast<uint64_t>(wi));
        hash = fnv1a_val(hash, cw.start);
        hash = fnv1a_val(hash, cw.end);
        hash = fnv1a_val(hash, cw.color.has_value());
        hash = fnv1a_val(hash, cw.color.value_or(RGBA{}));
        hash = fnv1a_val(hash, cw.font_weight.has_value());
        hash = fnv1a_val(hash, cw.font_weight.value_or(0));
        hash = fnv1a_val(hash, cw.font_scale.has_value());
        hash = fnv1a_val(hash, cw.font_scale.value_or(0.0));
    }
    return finalize_text_cache_key(hash);
}

using fast_exp::layers_semantically_equal;

uint32_t even_dim(uint32_t v) { return std::max<uint32_t>(2, (v / 2) * 2); }

std::atomic<PortraitMatteProviderFn> g_portrait_matte_provider{nullptr};
std::atomic<SubjectMatteProviderFn> g_subject_matte_provider{nullptr};
std::atomic<VideoEnhanceProviderFn> g_video_enhance_provider{nullptr};
std::atomic<VideoStabilizeProviderFn> g_video_stabilize_provider{nullptr};
std::atomic<InteractiveMatteProviderFn> g_interactive_matte_provider{nullptr};
std::atomic<uint64_t> g_portrait_matte_epoch{1};
std::atomic<uint64_t> g_video_enhance_epoch{1};
std::atomic<uint64_t> g_interactive_matte_epoch{1};

struct PortraitMatteCacheEntry {
    uint64_t key = 0;
    uint64_t last_use = 0;
    std::shared_ptr<const std::vector<uint8_t>> matted_rgba;
};

struct PortraitMatteCacheState {
    std::mutex mu;
    std::vector<PortraitMatteCacheEntry> entries;
    uint64_t tick = 0;
};

PortraitMatteCacheState& portrait_matte_cache() {
    static PortraitMatteCacheState st;
    return st;
}

using fast_exp::compute_rgba_sample_hash;

uint64_t make_portrait_matte_cache_key(
    uint64_t base_uid,
    uint32_t w,
    uint32_t h,
    const PortraitMatte& pm,
    uint64_t epoch
) {
    uint64_t hash = 14695981039346656037ULL;
    auto mix = [&](uint64_t v) {
        hash ^= v;
        hash *= 1099511628211ULL;
    };
    mix(0x504D41545445ULL); // "PMATTE"
    mix(base_uid);
    mix(w);
    mix(h);
    mix(static_cast<uint64_t>(std::llround(pm.threshold * 10.0)));
    mix(static_cast<uint64_t>(std::llround(pm.feather * 10.0)));
    mix(static_cast<uint64_t>(std::llround((pm.erode + 100.0) * 10.0)));
    const std::string stype = pm.subject_type.value_or("person");
    hash = fnv1a_str(hash, stype);
    mix(epoch);
    hash ^= 0x9e3779b97f4a7c15ULL;
    if (hash == 0 || hash == base_uid) hash ^= 0x123456789abcdef0ULL;
    return hash ? hash : 1ULL;
}

struct VideoEnhanceCacheEntry {
    uint64_t key = 0;
    uint64_t last_use = 0;
    uint32_t out_w = 0;
    uint32_t out_h = 0;
    std::shared_ptr<const std::vector<uint8_t>> enhanced_rgba;
};

struct VideoEnhanceCacheState {
    std::mutex mu;
    std::vector<VideoEnhanceCacheEntry> entries;
    uint64_t tick = 0;
};

VideoEnhanceCacheState& video_enhance_cache() {
    static VideoEnhanceCacheState st;
    return st;
}

uint64_t make_video_enhance_cache_key(
    uint64_t base_uid,
    uint32_t w,
    uint32_t h,
    const EnhanceConfig& cfg,
    uint64_t epoch
) {
    uint64_t hash = 14695981039346656037ULL;
    auto mix = [&](uint64_t v) {
        hash ^= v;
        hash *= 1099511628211ULL;
    };
    mix(0x454E48414E4345ULL); // "ENHANCE"
    mix(base_uid);
    mix(w);
    mix(h);
    mix(static_cast<uint64_t>(std::llround(cfg.strength * 1000.0)));
    mix(static_cast<uint64_t>(cfg.max_long_edge));
    mix(static_cast<uint64_t>(cfg.max_short_edge));
    hash = fnv1a_str(hash, cfg.mode);
    mix(epoch);
    hash ^= 0x9e3779b97f4a7c15ULL;
    if (hash == 0 || hash == base_uid) hash ^= 0x13579bdf2468ace0ULL;
    return hash ? hash : 1ULL;
}

std::shared_ptr<const std::vector<uint8_t>> get_or_compute_enhanced_rgba(
    uint64_t base_uid,
    const uint8_t* rgba,
    uint32_t w,
    uint32_t h,
    const EnhanceConfig& cfg,
    uint32_t& out_w,
    uint32_t& out_h,
    uint64_t& out_cache_key
) {
    out_w = w;
    out_h = h;
    out_cache_key = 0;
    if (!cfg.enabled || !rgba || w == 0 || h == 0) return nullptr;
    const VideoEnhanceProviderFn provider = g_video_enhance_provider.load(std::memory_order_acquire);
    if (!provider) return nullptr;

    const uint64_t eff_uid = (base_uid != 0) ? base_uid : compute_rgba_sample_hash(rgba, w, h);
    const uint64_t epoch = g_video_enhance_epoch.load(std::memory_order_acquire);
    const uint64_t key = make_video_enhance_cache_key(eff_uid, w, h, cfg, epoch);

    auto& st = video_enhance_cache();
    {
        std::lock_guard<std::mutex> lk(st.mu);
        for (auto& e : st.entries) {
            if (e.key == key && e.enhanced_rgba) {
                e.last_use = ++st.tick;
                out_w = e.out_w;
                out_h = e.out_h;
                out_cache_key = key;
                return e.enhanced_rgba;
            }
        }
    }

    std::vector<uint8_t> enh_vec;
    uint32_t ew = w, eh = h;
    std::string backend;
    if (!provider(rgba, w, h, cfg, enh_vec, ew, eh, &backend) ||
        ew == 0 || eh == 0 || enh_vec.size() < static_cast<size_t>(ew) * eh * 4u) {
        return nullptr;
    }

    auto out_buf = std::make_shared<std::vector<uint8_t>>(std::move(enh_vec));
    {
        std::lock_guard<std::mutex> lk(st.mu);
        for (auto& e : st.entries) {
            if (e.key == key) {
                e.last_use = ++st.tick;
                e.out_w = ew;
                e.out_h = eh;
                e.enhanced_rgba = out_buf;
                out_w = ew;
                out_h = eh;
                out_cache_key = key;
                return out_buf;
            }
        }
        if (st.entries.size() >= 16u) {
            auto victim = std::min_element(st.entries.begin(), st.entries.end(),
                [](const VideoEnhanceCacheEntry& a, const VideoEnhanceCacheEntry& b) {
                    return a.last_use < b.last_use;
                });
            if (victim != st.entries.end()) st.entries.erase(victim);
        }
        st.entries.push_back({key, ++st.tick, ew, eh, out_buf});
    }
    out_w = ew;
    out_h = eh;
    out_cache_key = key;
    return out_buf;
}

RGBA sample_chroma_key_corners_rgba(const uint8_t* rgba, uint32_t w, uint32_t h) {
    if (!rgba || w == 0 || h == 0) return RGBA{0.0, 0.85, 0.0, 1.0};
    const uint32_t patch = std::clamp<uint32_t>(std::min(w, h) / 16u, 2u, 16u);
    std::vector<uint8_t> rs, gs, bs;
    rs.reserve(static_cast<size_t>(patch) * patch * 4u);
    gs.reserve(static_cast<size_t>(patch) * patch * 4u);
    bs.reserve(static_cast<size_t>(patch) * patch * 4u);

    auto sample_rect = [&](uint32_t x0, uint32_t y0) {
        const uint32_t x1 = std::min(w, x0 + patch);
        const uint32_t y1 = std::min(h, y0 + patch);
        for (uint32_t y = y0; y < y1; ++y) {
            const uint8_t* row = rgba + static_cast<size_t>(y) * w * 4u;
            for (uint32_t x = x0; x < x1; ++x) {
                const uint8_t* px = row + static_cast<size_t>(x) * 4u;
                if (px[3] < 128u) continue;
                rs.push_back(px[0]);
                gs.push_back(px[1]);
                bs.push_back(px[2]);
            }
        }
    };

    sample_rect(0u, 0u);
    sample_rect(w > patch ? (w - patch) : 0u, 0u);
    sample_rect(0u, h > patch ? (h - patch) : 0u);
    sample_rect(w > patch ? (w - patch) : 0u, h > patch ? (h - patch) : 0u);

    if (rs.empty()) return RGBA{0.0, 0.85, 0.0, 1.0};
    const size_t mid = rs.size() / 2u;
    std::nth_element(rs.begin(), rs.begin() + static_cast<ptrdiff_t>(mid), rs.end());
    std::nth_element(gs.begin(), gs.begin() + static_cast<ptrdiff_t>(mid), gs.end());
    std::nth_element(bs.begin(), bs.begin() + static_cast<ptrdiff_t>(mid), bs.end());
    return RGBA{
        static_cast<double>(rs[mid]) / 255.0,
        static_cast<double>(gs[mid]) / 255.0,
        static_cast<double>(bs[mid]) / 255.0,
        1.0
    };
}

std::shared_ptr<const std::vector<uint8_t>> get_or_compute_matted_rgba(
    uint64_t base_uid,
    const uint8_t* rgba,
    uint32_t w,
    uint32_t h,
    const PortraitMatte& pm,
    uint64_t& out_cache_key
) {
    out_cache_key = 0;
    if (!rgba || w == 0 || h == 0) return nullptr;
    const SubjectMatteProviderFn subject_provider = g_subject_matte_provider.load(std::memory_order_acquire);
    const PortraitMatteProviderFn portrait_provider = g_portrait_matte_provider.load(std::memory_order_acquire);
    if (!subject_provider && !portrait_provider) return nullptr;

    const uint64_t eff_uid = (base_uid != 0) ? base_uid : compute_rgba_sample_hash(rgba, w, h);
    const uint64_t epoch = g_portrait_matte_epoch.load(std::memory_order_acquire);
    const uint64_t key = make_portrait_matte_cache_key(eff_uid, w, h, pm, epoch);

    auto& st = portrait_matte_cache();
    {
        std::lock_guard<std::mutex> lk(st.mu);
        for (auto& e : st.entries) {
            if (e.key == key && e.matted_rgba) {
                e.last_use = ++st.tick;
                out_cache_key = key;
                return e.matted_rgba;
            }
        }
    }

    std::vector<uint8_t> alpha;
    std::string backend;
    const std::string stype = pm.subject_type.value_or("person");
    const bool ok = subject_provider
        ? subject_provider(rgba, w, h, pm.threshold, pm.feather, pm.erode, stype.c_str(), alpha, &backend)
        : portrait_provider(rgba, w, h, pm.threshold, pm.feather, pm.erode, alpha, &backend);
    if (!ok) {
        return nullptr;
    }
    const size_t npix = static_cast<size_t>(w) * h;
    if (alpha.size() < npix) return nullptr;

    auto out_buf = std::make_shared<std::vector<uint8_t>>(rgba, rgba + npix * 4u);
    uint8_t* dst = out_buf->data();
    const uint8_t* aptr = alpha.data();
    for (size_t i = 0; i < npix; ++i) {
        const uint32_t orig_a = dst[i * 4u + 3u];
        const uint32_t ma = aptr[i];
        dst[i * 4u + 3u] = (orig_a == 255u)
            ? static_cast<uint8_t>(ma)
            : static_cast<uint8_t>(((orig_a * ma + 128u) * 257u) >> 16u);
    }

    {
        std::lock_guard<std::mutex> lk(st.mu);
        for (auto& e : st.entries) {
            if (e.key == key) {
                e.last_use = ++st.tick;
                e.matted_rgba = out_buf;
                out_cache_key = key;
                return out_buf;
            }
        }
        if (st.entries.size() >= 64u) {
            auto victim = std::min_element(st.entries.begin(), st.entries.end(),
                [](const PortraitMatteCacheEntry& a, const PortraitMatteCacheEntry& b) {
                    return a.last_use < b.last_use;
                });
            if (victim != st.entries.end()) st.entries.erase(victim);
        }
        st.entries.push_back({key, ++st.tick, out_buf});
    }
    out_cache_key = key;
    return out_buf;
}

struct InteractiveMatteCacheEntry {
    uint64_t key = 0;
    uint64_t last_use = 0;
    std::shared_ptr<const std::vector<uint8_t>> matted_rgba;
};

struct InteractiveMatteCacheState {
    std::mutex mu;
    std::vector<InteractiveMatteCacheEntry> entries;
    uint64_t tick = 0;
};

InteractiveMatteCacheState& interactive_matte_cache() {
    static InteractiveMatteCacheState st;
    return st;
}

uint64_t make_interactive_matte_cache_key(
    uint64_t base_uid,
    uint32_t w,
    uint32_t h,
    const InteractiveMatteConfig& cfg,
    uint64_t epoch
) {
    uint64_t hash = 14695981039346656037ULL;
    auto mix = [&](uint64_t v) {
        hash ^= v;
        hash *= 1099511628211ULL;
    };
    mix(0x494D41545445ULL); // "IMATTE"
    mix(base_uid);
    mix(w);
    mix(h);
    mix(static_cast<uint64_t>(cfg.points.size()));
    for (const auto& pt : cfg.points) {
        mix(static_cast<uint64_t>(std::llround(pt.x * 100000.0)));
        mix(static_cast<uint64_t>(std::llround(pt.y * 100000.0)));
        mix(pt.positive ? 1ULL : 0ULL);
    }
    mix(static_cast<uint64_t>(std::llround(cfg.feather * 100.0)));
    mix(static_cast<uint64_t>(std::llround((cfg.erode + 100.0) * 100.0)));
    mix(cfg.invert ? 1ULL : 0ULL);
    hash = fnv1a_str(hash, cfg.engine);
    mix(epoch);
    hash ^= 0x9e3779b97f4a7c15ULL;
    if (hash == 0 || hash == base_uid) hash ^= 0x2468ace013579bdfULL;
    return hash ? hash : 1ULL;
}

std::shared_ptr<const std::vector<uint8_t>> get_or_compute_interactive_matted_rgba(
    uint64_t base_uid,
    const uint8_t* rgba,
    uint32_t w,
    uint32_t h,
    const InteractiveMatteConfig& cfg,
    uint64_t& out_cache_key
) {
    out_cache_key = 0;
    if (!rgba || w == 0 || h == 0 || !cfg.is_active()) return nullptr;
    const InteractiveMatteProviderFn provider = g_interactive_matte_provider.load(std::memory_order_acquire);
    if (!provider) return nullptr;

    const uint64_t eff_uid = (base_uid != 0) ? base_uid : compute_rgba_sample_hash(rgba, w, h);
    const uint64_t epoch = g_interactive_matte_epoch.load(std::memory_order_acquire);
    const uint64_t key = make_interactive_matte_cache_key(eff_uid, w, h, cfg, epoch);

    auto& st = interactive_matte_cache();
    {
        std::lock_guard<std::mutex> lk(st.mu);
        for (auto& e : st.entries) {
            if (e.key == key && e.matted_rgba) {
                e.last_use = ++st.tick;
                out_cache_key = key;
                return e.matted_rgba;
            }
        }
    }

    std::vector<uint8_t> alpha;
    std::string backend;
    if (!provider(eff_uid, rgba, w, h, cfg, alpha, &backend)) {
        return nullptr;
    }
    const size_t npix = static_cast<size_t>(w) * h;
    if (alpha.size() < npix) return nullptr;

    // Copy into an independent writable RGBA buffer so shared DecoderPool frames are never mutated.
    auto out_buf = std::make_shared<std::vector<uint8_t>>(rgba, rgba + npix * 4u);
    uint8_t* dst = out_buf->data();
    const uint8_t* aptr = alpha.data();
    for (size_t i = 0; i < npix; ++i) {
        const uint32_t orig_a = dst[i * 4u + 3u];
        const uint32_t ma = aptr[i];
        dst[i * 4u + 3u] = static_cast<uint8_t>((orig_a * ma + 127u) / 255u);
    }

    {
        std::lock_guard<std::mutex> lk(st.mu);
        for (auto& e : st.entries) {
            if (e.key == key) {
                e.last_use = ++st.tick;
                e.matted_rgba = out_buf;
                out_cache_key = key;
                return out_buf;
            }
        }
        if (st.entries.size() >= 64u) {
            auto victim = std::min_element(st.entries.begin(), st.entries.end(),
                [](const InteractiveMatteCacheEntry& a, const InteractiveMatteCacheEntry& b) {
                    return a.last_use < b.last_use;
                });
            if (victim != st.entries.end()) st.entries.erase(victim);
        }
        st.entries.push_back({key, ++st.tick, out_buf});
    }
    out_cache_key = key;
    return out_buf;
}

struct PendingTextBehindLayer {
    size_t track_idx = 0;
    CompositeLayer fg_layer;
    std::shared_ptr<const VideoFrameRGBA> frame;
    std::shared_ptr<const std::vector<uint8_t>> filtered_rgba;
    uint64_t base_uid = 0;
    PortraitMatte matte;
};

struct PreparedTextBehindOverlay {
    CompositeLayer fg_layer;
    std::shared_ptr<const std::vector<uint8_t>> matted_rgba;
};

AVRational rational_fps_for(double fps) {
    if (std::abs(fps - 23.976) < 0.02 || std::abs(fps - 24000.0 / 1001.0) < 0.01) return {24000, 1001};
    if (std::abs(fps - 29.97)  < 0.02 || std::abs(fps - 30000.0 / 1001.0) < 0.01) return {30000, 1001};
    if (std::abs(fps - 47.952) < 0.02 || std::abs(fps - 48000.0 / 1001.0) < 0.01) return {48000, 1001};
    if (std::abs(fps - 59.94)  < 0.02 || std::abs(fps - 60000.0 / 1001.0) < 0.01) return {60000, 1001};
    if (std::abs(fps - 119.88) < 0.02 || std::abs(fps - 120000.0 / 1001.0) < 0.01) return {120000, 1001};
    const int fps_i = std::max(1, static_cast<int>(std::lround(fps)));
    return {fps_i, 1};
}

double smoothstep(double p) {
    p = std::clamp(p, 0.0, 1.0);
    return p * p * (3.0 - 2.0 * p);
}

const AVCodec* pick_video_encoder(ExportCodec codec, std::string& chosen_name) {
    std::vector<const char*> candidates;
    if (codec == ExportCodec::Av110) {
        candidates = {"av1_nvenc", "av1_qsv", "av1_amf", "libsvtav1", "av1_mf", "libaom-av1", "hevc_nvenc", "libopenh264", "mpeg4"};
    } else if (codec == ExportCodec::Av1) {
        candidates = {"av1_nvenc", "av1_qsv", "av1_amf", "av1_mf", "libsvtav1", "libaom-av1", "h264_nvenc", "libopenh264", "mpeg4"};
    } else if (codec == ExportCodec::Hevc || codec == ExportCodec::Hevc10) {
        candidates = {"hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_mf", "h264_nvenc", "h264_mf", "libopenh264", "mpeg4"};
    } else {
        candidates = {"h264_nvenc", "h264_qsv", "h264_amf", "h264_mf", "libopenh264", "mpeg4"};
    }
    for (const char* name : candidates) {
        if (const AVCodec* c = avcodec_find_encoder_by_name(name)) {
            chosen_name = name;
            return c;
        }
    }
    chosen_name = "mpeg4";
    return avcodec_find_encoder(AV_CODEC_ID_MPEG4);
}

AVCodecContext* open_working_video_encoder(
    ExportCodec codec,
    ExportColorSpace color_space,
    uint32_t width,
    uint32_t height,
    double fps,
    int bitrate_kbps,
    bool global_header,
    std::string& chosen_name
) {
    struct Candidate {
        const char* name;
        AVPixelFormat pix_fmt;
        const char* profile;
    };
    std::vector<Candidate> candidates;
    if (codec == ExportCodec::ProRes4444) {
        candidates = {
            {"prores_ks", AV_PIX_FMT_YUVA444P10LE, "4"},
            {"prores_ks", AV_PIX_FMT_YUV422P10LE,  "3"},
            {"prores_aw", AV_PIX_FMT_YUV422P10LE,  "3"},
            {"prores",    AV_PIX_FMT_YUV422P10LE,  "3"}
        };
    } else if (codec == ExportCodec::ProRes422HQ) {
        candidates = {
            {"prores_ks", AV_PIX_FMT_YUV422P10LE, "3"},
            {"prores_aw", AV_PIX_FMT_YUV422P10LE, "3"},
            {"prores",    AV_PIX_FMT_YUV422P10LE, "3"}
        };
    } else if (codec == ExportCodec::Av110) {
        candidates = {
            {"av1_nvenc",  AV_PIX_FMT_P010LE,      "main10"},
            {"av1_qsv",    AV_PIX_FMT_P010LE,      nullptr},
            {"av1_amf",    AV_PIX_FMT_P010LE,      nullptr},
            {"libsvtav1",  AV_PIX_FMT_YUV420P10LE, nullptr},
            {"av1_nvenc",  AV_PIX_FMT_YUV420P,     nullptr},
            {"av1_qsv",    AV_PIX_FMT_YUV420P,     nullptr},
            {"av1_amf",    AV_PIX_FMT_YUV420P,     nullptr},
            {"av1_mf",     AV_PIX_FMT_YUV420P,     nullptr},
            {"libsvtav1",  AV_PIX_FMT_YUV420P,     nullptr},
            {"libaom-av1", AV_PIX_FMT_YUV420P,     nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P,     nullptr}
        };
    } else if (codec == ExportCodec::Av1) {
        candidates = {
            {"av1_nvenc",  AV_PIX_FMT_NV12,    nullptr},
            {"av1_nvenc",  AV_PIX_FMT_YUV420P, nullptr},
            {"av1_qsv",    AV_PIX_FMT_NV12,    nullptr},
            {"av1_amf",    AV_PIX_FMT_NV12,    nullptr},
            {"av1_mf",     AV_PIX_FMT_YUV420P, nullptr},
            {"libsvtav1",  AV_PIX_FMT_YUV420P, nullptr},
            {"libaom-av1", AV_PIX_FMT_YUV420P, nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P, nullptr}
        };
    } else if (codec == ExportCodec::Hevc10) {
        candidates = {
            {"hevc_nvenc", AV_PIX_FMT_P010LE,       "main10"},
            {"hevc_qsv",   AV_PIX_FMT_P010LE,       "main10"},
            {"hevc_amf",   AV_PIX_FMT_P010LE,       "main10"},
            {"hevc_nvenc", AV_PIX_FMT_YUV420P,      nullptr},
            {"hevc_mf",    AV_PIX_FMT_YUV420P,      nullptr},
            {"h264_nvenc", AV_PIX_FMT_YUV420P,      nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P,      nullptr}
        };
    } else if (codec == ExportCodec::Hevc) {
        candidates = {
            {"hevc_nvenc", AV_PIX_FMT_NV12,    nullptr},
            {"hevc_nvenc", AV_PIX_FMT_YUV420P, nullptr},
            {"hevc_qsv",   AV_PIX_FMT_NV12,    nullptr},
            {"hevc_amf",   AV_PIX_FMT_NV12,    nullptr},
            {"hevc_mf",    AV_PIX_FMT_YUV420P, nullptr},
            {"h264_nvenc", AV_PIX_FMT_NV12,    nullptr},
            {"h264_nvenc", AV_PIX_FMT_YUV420P, nullptr},
            {"h264_mf",    AV_PIX_FMT_YUV420P, nullptr},
            {"libopenh264", AV_PIX_FMT_YUV420P, nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P, nullptr}
        };
    } else {
        candidates = {
            {"h264_nvenc", AV_PIX_FMT_NV12,    nullptr},
            {"h264_nvenc", AV_PIX_FMT_YUV420P, nullptr},
            {"h264_qsv",   AV_PIX_FMT_NV12,    nullptr},
            {"h264_amf",   AV_PIX_FMT_NV12,    nullptr},
            {"h264_mf",    AV_PIX_FMT_YUV420P, nullptr},
            {"libopenh264", AV_PIX_FMT_YUV420P, nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P, nullptr}
        };
    }

    const AVRational fr = rational_fps_for(fps);
    const int fps_i = std::max(1, static_cast<int>(std::lround(av_q2d(fr))));
    for (const auto& cand : candidates) {
        const AVCodec* enc = avcodec_find_encoder_by_name(cand.name);
        if (!enc) continue;
        AVCodecContext* ctx = avcodec_alloc_context3(enc);
        if (!ctx) continue;

        ctx->width = static_cast<int>(width);
        ctx->height = static_cast<int>(height);
        ctx->framerate = fr;
        ctx->time_base = av_inv_q(fr);
        ctx->gop_size = (std::strncmp(cand.name, "prores", 6) == 0) ? 1 : (fps_i * 2);
        ctx->max_b_frames = 0;
        ctx->pix_fmt = cand.pix_fmt;
        ctx->thread_count = 0;
        if (std::strncmp(cand.name, "prores", 6) != 0) {
            ctx->bit_rate = static_cast<int64_t>(bitrate_kbps) * 1000;
        }
        ctx->color_range = AVCOL_RANGE_MPEG;
        if (color_space == ExportColorSpace::HdrHlg) {
            ctx->color_primaries = AVCOL_PRI_BT2020;
            ctx->colorspace = AVCOL_SPC_BT2020_NCL;
            ctx->color_trc = AVCOL_TRC_ARIB_STD_B67;
        } else if (color_space == ExportColorSpace::HdrPq) {
            ctx->color_primaries = AVCOL_PRI_BT2020;
            ctx->colorspace = AVCOL_SPC_BT2020_NCL;
            ctx->color_trc = AVCOL_TRC_SMPTE2084;
        } else {
            ctx->color_primaries = AVCOL_PRI_BT709;
            ctx->colorspace = AVCOL_SPC_BT709;
            ctx->color_trc = AVCOL_TRC_BT709;
        }
        if (global_header) ctx->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;

        if (std::strstr(cand.name, "nvenc") != nullptr) {
            av_opt_set(ctx->priv_data, "preset", "p4", 0);
            av_opt_set(ctx->priv_data, "rc", "vbr", 0);
            if (std::strcmp(cand.name, "av1_nvenc") == 0) {
                if (cand.pix_fmt == AV_PIX_FMT_P010LE) {
                    av_opt_set(ctx->priv_data, "highbitdepth", "1", 0);
                }
            } else if (cand.profile) {
                av_opt_set(ctx->priv_data, "profile", cand.profile, 0);
            }
        } else if (std::strcmp(cand.name, "libsvtav1") == 0) {
            av_opt_set(ctx->priv_data, "preset", "8", 0);
        } else if (std::strcmp(cand.name, "libaom-av1") == 0) {
            av_opt_set(ctx->priv_data, "cpu-used", "6", 0);
            av_opt_set(ctx->priv_data, "row-mt", "1", 0);
            av_opt_set(ctx->priv_data, "usage", "realtime", 0);
        } else if (std::strncmp(cand.name, "prores", 6) == 0) {
            if (cand.profile) av_opt_set(ctx->priv_data, "profile", cand.profile, 0);
            av_opt_set(ctx->priv_data, "vendor", "apl0", 0);
        } else if (cand.profile) {
            av_opt_set(ctx->priv_data, "profile", cand.profile, 0);
        }

        if (avcodec_open2(ctx, enc, nullptr) >= 0) {
            chosen_name = cand.name;
            return ctx;
        }
        avcodec_free_context(&ctx);
    }

    (void)pick_video_encoder(codec, chosen_name);
    return nullptr;
}

bool write_packets(AVFormatContext* fmt, AVCodecContext* ctx, AVStream* st, AVPacket* pkt) {
    while (true) {
        const int ret = avcodec_receive_packet(ctx, pkt);
        if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) return true;
        if (ret < 0) return false;
        av_packet_rescale_ts(pkt, ctx->time_base, st->time_base);
        pkt->stream_index = st->index;
        const int wret = av_interleaved_write_frame(fmt, pkt);
        av_packet_unref(pkt);
        if (wret < 0) return false;
    }
}

enum class RenderLayerScope { All, VisualOnly, OverlayOnly };

struct PreparedTrackClips {
    const Track* track = nullptr;
    std::vector<const Clip*> clips;
    std::vector<double> prefix_max_end;
    double min_start = 0.0;
    double max_end = 0.0;
    double max_trans = 0.0;
};

struct PreparedTransitionClip {
    const Clip* clip = nullptr;
    size_t target_track_idx = 0;
};

struct PreparedProjectContext {
    std::vector<PreparedTrackClips> tracks;
    std::unordered_map<std::string, const MediaAsset*> asset_by_id;
    std::vector<PreparedTransitionClip> transition_clips;
};

PreparedProjectContext prepare_project_context(const Project& project) {
    PreparedProjectContext ctx;
    ctx.asset_by_id.reserve(project.assets.size() * 2 + 1);
    for (const auto& a : project.assets) {
        ctx.asset_by_id.emplace(a.id, &a);
    }
    ctx.tracks.reserve(project.video_tracks.size());
    std::unordered_map<std::string, size_t> track_idx_by_id;
    for (const auto& track : project.video_tracks) {
        if (track.hidden) continue;
        PreparedTrackClips pt;
        pt.track = &track;
        for (const auto& c : project.clips) {
            if (c.track_id == track.id && c.kind != ClipKind::Audio && c.kind != ClipKind::Transition) {
                pt.clips.push_back(&c);
            }
        }
        if (!pt.clips.empty()) {
            std::sort(pt.clips.begin(), pt.clips.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
            pt.min_start = pt.clips.front()->start;
            pt.prefix_max_end.resize(pt.clips.size());
            double running_end = pt.clips[0]->end();
            double max_tr = 0.0;
            for (size_t i = 0; i < pt.clips.size(); ++i) {
                const Clip* cp = pt.clips[i];
                running_end = std::max(running_end, cp->end());
                pt.prefix_max_end[i] = running_end;
                if (cp->transition_in.has_value()) {
                    max_tr = std::max(max_tr, cp->transition_in->duration);
                }
            }
            pt.max_end = running_end;
            pt.max_trans = max_tr;
        }
        track_idx_by_id.emplace(track.id, ctx.tracks.size());
        ctx.tracks.push_back(std::move(pt));
    }

    // Collect independent ClipKind::Transition overlays and bind each to its target visual track.
    for (const auto& c : project.clips) {
        if (c.kind != ClipKind::Transition || c.duration <= 1e-4) continue;
        size_t target_idx = ctx.tracks.size();
        if (c.transition_clip.has_value() && c.transition_clip->target_track_id.has_value()) {
            auto tit = track_idx_by_id.find(*c.transition_clip->target_track_id);
            if (tit != track_idx_by_id.end()) {
                target_idx = tit->second;
            }
        }
        if (target_idx == ctx.tracks.size()) {
            auto sit = track_idx_by_id.find(c.track_id);
            if (sit == track_idx_by_id.end()) continue; // placed on a hidden track
            if (!ctx.tracks[sit->second].clips.empty()) {
                target_idx = sit->second;
            } else {
                // If placed on a dedicated transition/overlay track with no visual clips, bind downward
                // to the nearest underlying non-empty visual track (bottom-to-top ordering).
                for (size_t j = sit->second; j-- > 0;) {
                    if (!ctx.tracks[j].clips.empty()) {
                        target_idx = j;
                        break;
                    }
                }
                if (target_idx == ctx.tracks.size()) target_idx = sit->second;
            }
        }
        if (target_idx < ctx.tracks.size()) {
            ctx.tracks[target_idx].max_trans = std::max(ctx.tracks[target_idx].max_trans, c.duration);
            ctx.transition_clips.push_back({&c, target_idx});
        }
    }
    return ctx;
}

struct FramePinStorage {
    std::vector<std::shared_ptr<const VideoFrameRGBA>> decoded_frames;
    std::vector<std::shared_ptr<const std::vector<uint8_t>>> text_buffers;
};

struct TransitionSpan {
    double start = 0.0;
    double end = 0.0;
    bool active = false;
};

inline bool has_transition_package(const std::optional<std::string>& package_id) {
    return package_id.has_value() && !package_id->empty();
}

TransitionSpan compute_video_transition_span(
    const Project& project,
    const Clip& prev,
    const Clip& curr
) {
    TransitionSpan sp;
    if (!curr.transition_in.has_value()) return sp;
    const double touch_tol = std::max(0.02, 0.5 / std::max(1.0, project.fps));
    if (std::abs(prev.end() - curr.start) > touch_tol) return sp;
    const double cut = curr.start;
    const double frame_dur = 1.0 / std::max(1.0, project.fps);

    const bool has_pkg = has_transition_package(curr.transition_in->package_id);
    if (!has_pkg && curr.transition_in->kind == TransitionKind::DipToBlack) {
        const double half = std::min({curr.transition_in->duration * 0.5, prev.duration * 0.49, curr.duration * 0.49});
        if (half <= 1e-4) return sp;
        sp.start = cut - half;
        sp.end = cut + half;
        sp.active = true;
        return sp;
    }

    // Symmetrical media-handle borrow matching AudioMixerCore & Editroom Project.transitionSpan:
    // prefer real source headroom on `curr` (before cut), then real tailroom on `prev` (after cut),
    // falling back to symmetrical centered split only when neither clip has spare handles.
    auto asset_dur_of = [&](const Clip& c) -> double {
        if (!c.asset_id.has_value()) return 0.0;
        const MediaAsset* a = project.find_asset(*c.asset_id);
        return a ? a->duration : 0.0;
    };
    auto head_room_of = [&](const Clip& c) -> double {
        if (!c.plays_source()) return 1e9;
        // Matches AudioMixerCore & reversed sampling (`asset_dur - source_time_at(t)`):
        // earlier timeline `t < start` moves `source_time_at(t)` toward 0, so real headroom is always `source_start / speed`.
        return std::max(0.0, c.source_start / std::max(0.01, c.speed));
    };
    auto tail_room_of = [&](const Clip& c) -> double {
        if (!c.plays_source()) return 1e9;
        const double d = asset_dur_of(c);
        return d > 0.0 ? std::max(0.0, (d - (c.source_start + c.source_length())) / std::max(0.01, c.speed)) : 0.0;
    };

    const double want = std::min({curr.transition_in->duration, prev.duration, curr.duration});
    const double head_v = head_room_of(curr);
    const double tail_v = tail_room_of(prev);

    if (head_v >= want && want >= frame_dur) {
        sp.start = cut - want;
        sp.end = cut;
        sp.active = true;
        return sp;
    }
    if (tail_v >= want && want >= frame_dur) {
        sp.start = cut;
        sp.end = cut + want;
        sp.active = true;
        return sp;
    }
    if (head_v >= frame_dur && tail_v >= frame_dur && (head_v + tail_v) >= frame_dur * 2.0) {
        const double take_head = std::min(head_v, want * 0.5);
        const double take_tail = std::min(tail_v, want - take_head);
        const double extra_head = std::min(head_v - take_head, std::max(0.0, want - take_head - take_tail));
        sp.start = cut - (take_head + extra_head);
        sp.end = cut + take_tail;
        if (sp.end > sp.start + 1e-4) {
            sp.active = true;
            return sp;
        }
    } else if (std::max(head_v, tail_v) >= frame_dur) {
        if (head_v >= tail_v) {
            const double lead = std::min(want, head_v);
            sp.start = cut - lead;
            sp.end = cut;
            sp.active = true;
            return sp;
        } else {
            const double tail = std::min(want, tail_v);
            sp.start = cut;
            sp.end = cut + tail;
            sp.active = true;
            return sp;
        }
    }

    const double half = std::min({curr.transition_in->duration * 0.5, prev.duration * 0.49, curr.duration * 0.49});
    if (half > 1e-4) {
        sp.start = cut - half;
        sp.end = cut + half;
        sp.active = true;
    }
    return sp;
}

inline const Clip* find_seam_transition_clip(
    const PreparedProjectContext& ctx,
    size_t track_idx,
    const Clip& prev,
    const Clip& curr,
    double touch_tol
) {
    if (ctx.transition_clips.empty()) return nullptr;
    if (std::abs(prev.end() - curr.start) > touch_tol) return nullptr;
    const double seam_t = 0.5 * (prev.end() + curr.start);
    const Clip* best = nullptr;
    for (const auto& pt : ctx.transition_clips) {
        if (pt.target_track_idx != track_idx || !pt.clip) continue;
        const Clip* tr = pt.clip;
        if (tr->start < seam_t + touch_tol * 0.5 && tr->end() > seam_t - touch_tol * 0.5) {
            best = tr;
        }
    }
    return best;
}

inline const Clip* find_solo_transition_clip(
    const PreparedProjectContext& ctx,
    size_t track_idx,
    const Clip& clip,
    double time_sec,
    double touch_tol
) {
    if (ctx.transition_clips.empty()) return nullptr;
    const Clip* best = nullptr;
    for (const auto& pt : ctx.transition_clips) {
        if (pt.target_track_idx != track_idx || !pt.clip) continue;
        const Clip* tr = pt.clip;
        if (time_sec >= tr->start - 1e-6 && time_sec < tr->end() + 1e-6 &&
            tr->end() > clip.start + 1e-4 && tr->start < clip.end() - 1e-4) {
            best = tr;
        }
    }
    (void)touch_tol;
    return best;
}

void build_project_layers(
    const Project& project,
    const PreparedProjectContext& ctx,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    RenderLayerScope scope,
    FramePinStorage& pin_storage,
    std::vector<CompositeLayer>& layers,
    bool allow_scrub_cache = false,
    bool allow_layer_fsr1 = false,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool skip_captions = false,
    std::vector<PreparedTextBehindOverlay>* out_reframe_text_behind = nullptr,
    bool allow_proxy = false,
    bool prefer_nv12_gpu = false
) {
    if (out_preload_hit) *out_preload_hit = false;
    const double fps_tol = std::max(0.05, 1.0 / std::max(1.0, project.fps)) + 0.02;
    std::vector<size_t> rendered_text_tracks;
    std::vector<PendingTextBehindLayer> pending_text_behind;
    // Video tracks are ordered bottom-to-top (index 0 = V1), clips pre-sorted by start.
    for (size_t track_idx = 0; track_idx < ctx.tracks.size(); ++track_idx) {
        const auto& pt = ctx.tracks[track_idx];
        const auto& tclips = pt.clips;
        if (tclips.empty()) continue;

        const double margin = pt.max_trans + fps_tol;
        if (time_sec < pt.min_start - margin || time_sec > pt.max_end + margin) {
            continue;
        }

        auto it0 = std::lower_bound(pt.prefix_max_end.begin(), pt.prefix_max_end.end(), time_sec - margin);
        const size_t i0 = static_cast<size_t>(std::distance(pt.prefix_max_end.begin(), it0));
        for (size_t i = i0; i < tclips.size(); ++i) {
            const Clip& c = *tclips[i];
            if (c.start - margin > time_sec) break;
            if (c.end() + margin < time_sec) continue;
            if (scope == RenderLayerScope::VisualOnly && c.kind == ClipKind::Text) continue;
            if (scope == RenderLayerScope::OverlayOnly && c.kind != ClipKind::Text) continue;

            // Check transition overlap with previous / next clip on the same track (with symmetrical media-handle borrow).
            double eff_start = c.start;
            double eff_end = c.end();
            double trans_opacity = 1.0;
            bool wipe_on = false;
            double wipe_prog = 1.0;
            bool trans_active = false;
            TransitionKind trans_kind = TransitionKind::Dissolve;
            double trans_prog = 1.0;
            bool trans_outgoing = false;
            std::string trans_pkg_id;
            std::map<std::string, double> trans_pkg_params;

            // Incoming transition on clip `c`: independent movable ClipKind::Transition across seam wins over legacy transition_in.
            const Clip* incoming_tr_clip = (i > 0) ? find_seam_transition_clip(ctx, track_idx, *tclips[i - 1], c, fps_tol) : nullptr;
            bool handled_by_seam_tr = false;
            if (incoming_tr_clip != nullptr) {
                handled_by_seam_tr = true;
                const double t0 = incoming_tr_clip->start;
                const double t1 = incoming_tr_clip->end();
                const TransitionKind tk = incoming_tr_clip->transition_clip.has_value()
                    ? incoming_tr_clip->transition_clip->kind : TransitionKind::Dissolve;
                const double tr_int = incoming_tr_clip->transition_clip.has_value()
                    ? std::clamp(incoming_tr_clip->transition_clip->intensity, 0.0, 2.0) : 1.0;
                const bool has_pkg = incoming_tr_clip->transition_clip.has_value() &&
                    has_transition_package(incoming_tr_clip->transition_clip->package_id);
                if (has_pkg) {
                    eff_start = std::min(eff_start, t0);
                    if (time_sec >= t0 && time_sec < t1) {
                        const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                        trans_active = true;
                        trans_kind = tk;
                        trans_prog = p;
                        trans_outgoing = false;
                        trans_pkg_id = *incoming_tr_clip->transition_clip->package_id;
                        trans_pkg_params = incoming_tr_clip->transition_clip->params;
                    }
                } else if (tk == TransitionKind::DipToBlack) {
                    const double span_in = std::max(1e-6, t1 - c.start);
                    if (time_sec >= c.start && time_sec < t1) {
                        trans_opacity *= std::clamp((time_sec - c.start) / span_in, 0.0, 1.0);
                    }
                } else {
                    eff_start = std::min(eff_start, t0);
                    if (time_sec >= t0 && time_sec < t1) {
                        const double raw_p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                        const double p = std::clamp(raw_p, 0.0, 1.0);
                        if (tk == TransitionKind::Dissolve) {
                            trans_opacity *= (1.0 - tr_int) + tr_int * p;
                        } else if (tk == TransitionKind::Wipe) {
                            wipe_on = true;
                            wipe_prog = smoothstep(p);
                            trans_active = true;
                            trans_kind = tk;
                            trans_prog = wipe_prog;
                            trans_outgoing = false;
                        } else {
                            trans_active = true;
                            trans_kind = tk;
                            trans_prog = p;
                            trans_outgoing = false;
                        }
                    }
                }
            } else if (c.transition_in.has_value()) {
                const bool has_pkg = has_transition_package(c.transition_in->package_id);
                const TransitionKind tk = c.transition_in->kind;
                TransitionSpan sp;
                if (i > 0) {
                    sp = compute_video_transition_span(project, *tclips[i - 1], c);
                }
                if (sp.active) {
                    const double t0 = sp.start;
                    const double t1 = sp.end;
                    if (has_pkg) {
                        eff_start = std::min(eff_start, t0);
                        if (time_sec >= t0 && time_sec < t1) {
                            const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                            trans_active = true;
                            trans_kind = tk;
                            trans_prog = p;
                            trans_outgoing = false;
                            trans_pkg_id = *c.transition_in->package_id;
                            trans_pkg_params = c.transition_in->params;
                        }
                    } else if (tk == TransitionKind::DipToBlack) {
                        const double half = std::max(1e-6, t1 - c.start);
                        if (time_sec >= c.start && time_sec < t1) {
                            trans_opacity *= std::clamp((time_sec - c.start) / half, 0.0, 1.0);
                        }
                    } else {
                        eff_start = std::min(eff_start, t0);
                        if (time_sec >= t0 && time_sec < t1) {
                            const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                            if (tk == TransitionKind::Dissolve) {
                                trans_opacity *= p;
                            } else if (tk == TransitionKind::Wipe) {
                                wipe_on = true;
                                wipe_prog = smoothstep(p);
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = wipe_prog;
                                trans_outgoing = false;
                            } else {
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = p;
                                trans_outgoing = false;
                            }
                        }
                    }
                } else if (has_pkg) {
                    // Single-clip / non-contiguous incoming declarative dual-texture transition against underlying canvas.
                    const double eff_dur = std::min(c.transition_in->duration, c.duration);
                    if (eff_dur > 1e-4) {
                        const double t0 = c.start;
                        const double t1 = c.start + eff_dur;
                        if (time_sec >= t0 && time_sec < t1) {
                            const double p = std::clamp((time_sec - t0) / eff_dur, 0.0, 1.0);
                            trans_active = true;
                            trans_kind = tk;
                            trans_prog = p;
                            trans_outgoing = false;
                            trans_pkg_id = *c.transition_in->package_id;
                            trans_pkg_params = c.transition_in->params;
                        }
                    }
                }
            }

            // Outgoing transition triggered by independent Transition clip across next seam or legacy next->transition_in.
            const Clip* outgoing_tr_clip = (i + 1 < tclips.size()) ? find_seam_transition_clip(ctx, track_idx, c, *tclips[i + 1], fps_tol) : nullptr;
            if (outgoing_tr_clip != nullptr) {
                handled_by_seam_tr = true;
                const auto& next = *tclips[i + 1];
                const double t0 = outgoing_tr_clip->start;
                const double t1 = outgoing_tr_clip->end();
                const TransitionKind tk = outgoing_tr_clip->transition_clip.has_value()
                    ? outgoing_tr_clip->transition_clip->kind : TransitionKind::Dissolve;
                const bool has_out_pkg = outgoing_tr_clip->transition_clip.has_value() &&
                    has_transition_package(outgoing_tr_clip->transition_clip->package_id);
                if (has_out_pkg) {
                    // Keep outgoing clip intact in the lower layer (`tex_a`) across [t0, t1) so the incoming
                    // declarative dual-texture transition shader blends clean `tex_a` and `tex_b`.
                    eff_end = std::max(eff_end, t1);
                } else if (tk == TransitionKind::DipToBlack) {
                    const double span_out = std::max(1e-6, next.start - t0);
                    if (time_sec >= t0 && time_sec < next.start) {
                        trans_opacity *= std::clamp((next.start - time_sec) / span_out, 0.0, 1.0);
                    }
                } else {
                    eff_end = std::max(eff_end, t1);
                    if (time_sec >= t0 && time_sec < t1 && tk != TransitionKind::Dissolve && tk != TransitionKind::Wipe) {
                        const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                        trans_active = true;
                        trans_kind = tk;
                        trans_prog = p;
                        trans_outgoing = true;
                    }
                }
            } else if (i + 1 < tclips.size() && tclips[i + 1]->transition_in.has_value()) {
                const auto& next = *tclips[i + 1];
                const auto sp = compute_video_transition_span(project, c, next);
                if (sp.active) {
                    const double t0 = sp.start;
                    const double t1 = sp.end;
                    const TransitionKind tk = next.transition_in->kind;
                    const bool has_out_pkg = has_transition_package(next.transition_in->package_id);
                    if (has_out_pkg) {
                        // Keep outgoing clip intact in the lower layer (`tex_a`) across [t0, t1) for incoming package.
                        eff_end = std::max(eff_end, t1);
                    } else if (tk == TransitionKind::DipToBlack) {
                        const double half = std::max(1e-6, next.start - t0);
                        if (time_sec >= t0 && time_sec < next.start) {
                            trans_opacity *= std::clamp((next.start - time_sec) / half, 0.0, 1.0);
                        }
                    } else {
                        eff_end = std::max(eff_end, t1);
                        if (time_sec >= t0 && time_sec < t1 && tk != TransitionKind::Dissolve && tk != TransitionKind::Wipe) {
                            const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                            trans_active = true;
                            trans_kind = tk;
                            trans_prog = p;
                            trans_outgoing = true;
                        }
                    }
                }
            }

            // Solo / non-seam independent Transition clip overlapping head, tail, or body of clip `c`.
            if (!handled_by_seam_tr) {
                if (const Clip* solo_tr = find_solo_transition_clip(ctx, track_idx, c, time_sec, fps_tol)) {
                    const double t0 = solo_tr->start;
                    const double t1 = solo_tr->end();
                    const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                    const TransitionKind tk = solo_tr->transition_clip.has_value()
                        ? solo_tr->transition_clip->kind : TransitionKind::Dissolve;
                    const double tr_int = solo_tr->transition_clip.has_value()
                        ? std::clamp(solo_tr->transition_clip->intensity, 0.0, 2.0) : 1.0;
                    const bool has_solo_pkg = solo_tr->transition_clip.has_value() &&
                        has_transition_package(solo_tr->transition_clip->package_id);
                    const bool at_head = (t0 <= c.start + fps_tol && t1 < c.end() - fps_tol);
                    const bool at_tail = (t1 >= c.end() - fps_tol && t0 > c.start + fps_tol);
                    if (has_solo_pkg) {
                        wipe_on = false;
                        trans_active = true;
                        trans_kind = tk;
                        // At tail, transition from clip (`tex_b`) back to underlying canvas (`tex_a`) via `1.0 - p`.
                        trans_prog = at_tail ? (1.0 - p) : p;
                        trans_outgoing = false;
                        trans_pkg_id = *solo_tr->transition_clip->package_id;
                        trans_pkg_params = solo_tr->transition_clip->params;
                    } else {
                        if (!trans_pkg_id.empty()) {
                            trans_active = false;
                            trans_prog = 1.0;
                            trans_outgoing = false;
                            trans_pkg_id.clear();
                            trans_pkg_params.clear();
                        }
                        if (at_head) {
                            if (tk == TransitionKind::Dissolve || tk == TransitionKind::DipToBlack) {
                                trans_opacity *= (1.0 - tr_int) + tr_int * p;
                            } else if (tk == TransitionKind::Wipe) {
                                wipe_on = true;
                                wipe_prog = smoothstep(p);
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = wipe_prog;
                                trans_outgoing = false;
                            } else {
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = p;
                                trans_outgoing = false;
                            }
                        } else if (at_tail) {
                            if (tk == TransitionKind::Dissolve || tk == TransitionKind::DipToBlack) {
                                trans_opacity *= (1.0 - tr_int) + tr_int * (1.0 - p);
                            } else if (tk == TransitionKind::Wipe) {
                                wipe_on = true;
                                wipe_prog = smoothstep(1.0 - p);
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = p;
                                trans_outgoing = true;
                            } else {
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = p;
                                trans_outgoing = true;
                            }
                        } else {
                            // Mid-clip transition burst/pulse
                            if (tk == TransitionKind::Dissolve || tk == TransitionKind::DipToBlack) {
                                const double bell = std::sin(3.14159265358979323846 * p);
                                trans_opacity *= std::clamp(1.0 - 0.65 * tr_int * bell, 0.0, 1.0);
                            } else {
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = p;
                                trans_outgoing = false;
                            }
                        }
                    }
                }
            }

            if (time_sec < eff_start || time_sec >= eff_end) continue;

            // Clip fade-in / fade-out curves.
            const double local_t = std::clamp(time_sec - c.start, 0.0, c.duration);
            double opacity = trans_opacity;
            if (c.fade_in > 1e-6 && time_sec < c.start + c.fade_in) {
                opacity *= apply_fade_curve(c.fade_in_curve.value_or(FadeCurve::Linear), (time_sec - c.start) / c.fade_in);
            }
            if (c.fade_out > 1e-6 && time_sec > c.end() - c.fade_out) {
                opacity *= apply_fade_curve(c.fade_out_curve.value_or(FadeCurve::Linear), (c.end() - time_sec) / c.fade_out);
            }

            CompositeLayer layer;
            layer.time_sec = time_sec;
            layer.opacity = std::clamp(opacity * evaluate_clip_keyframe(c, "opacity", local_t, 1.0), 0.0, 1.0);
            layer.blend_mode = c.effective_blend_mode();
            layer.wipe_enabled = wipe_on;
            layer.wipe_progress = wipe_prog;
            layer.transition_active = trans_active;
            layer.transition_kind = trans_kind;
            layer.transition_progress = trans_prog;
            layer.transition_outgoing = trans_outgoing;
            if (!trans_pkg_id.empty()) {
                layer.transition_package_id = std::move(trans_pkg_id);
                layer.transition_package_params = std::move(trans_pkg_params);
            }
            if (c.transform.has_value()) {
                const auto& tf = *c.transform;
                layer.flip_h = tf.flip_h;
                layer.flip_v = tf.flip_v;
                auto eval_curve = [](const std::string& mode, double p1, double p2, double p3, double p4, bool smooth, double t) -> double {
                    auto ramp_u = [smooth](double x) {
                        x = std::clamp(x, 0.0, 1.0);
                        return smooth ? (x * x * (3.0 - 2.0 * x)) : x;
                    };
                    if (mode == "in") {
                        return (p2 > p1) ? ramp_u((t - p1) / (p2 - p1)) : (t >= p1 ? 1.0 : 0.0);
                    }
                    if (mode == "out") {
                        return (p4 > p3) ? (1.0 - ramp_u((t - p3) / (p4 - p3))) : (t >= p3 ? 0.0 : 1.0);
                    }
                    // in_out
                    if (t < p2) return (p2 > p1) ? ramp_u((t - p1) / (p2 - p1)) : (t >= p1 ? 1.0 : 0.0);
                    if (t > p3) return (p4 > p3) ? (1.0 - ramp_u((t - p3) / (p4 - p3))) : 0.0;
                    return 1.0;
                };
                if (tf.zoom.has_value()) {
                    const auto& z = *tf.zoom;
                    const double f = eval_curve(z.mode, z.p1, z.p2, z.p3, z.p4, z.smooth, local_t);
                    const double from_s = z.from.value_or(1.0);
                    layer.scale = from_s + (tf.scale - from_s) * f;
                } else {
                    layer.scale = tf.scale;
                }
                layer.scale_x = tf.scale_x;
                layer.scale_y = tf.scale_y;
                layer.rotation = tf.rotation;
                const double zoom_off_k = (tf.zoom.has_value() && tf.scale > 1.0001)
                    ? std::clamp((layer.scale - 1.0) / std::max(1e-4, tf.scale - 1.0), 0.0, 1.0)
                    : 1.0;
                if (tf.x_move.has_value()) {
                    const auto& xm = *tf.x_move;
                    const double f = eval_curve(xm.mode, xm.p1, xm.p2, xm.p3, xm.p4, xm.smooth, local_t);
                    layer.offset_x = xm.from + (tf.x - xm.from) * f;
                } else {
                    layer.offset_x = tf.x * zoom_off_k;
                }
                if (tf.y_move.has_value()) {
                    const auto& ym = *tf.y_move;
                    const double f = eval_curve(ym.mode, ym.p1, ym.p2, ym.p3, ym.p4, ym.smooth, local_t);
                    layer.offset_y = ym.from + (tf.y - ym.from) * f;
                } else {
                    layer.offset_y = tf.y * zoom_off_k;
                }
            }
            // Wave 2 cubic Bezier keyframe overrides (x, y, scale, scale_x, scale_y, rotation, blur)
            if (c.keyframes.has_value() && !c.keyframes->empty()) {
                layer.offset_x = evaluate_clip_keyframe(c, "x", local_t, layer.offset_x);
                layer.offset_y = evaluate_clip_keyframe(c, "y", local_t, layer.offset_y);
                layer.scale    = std::max(0.01, evaluate_clip_keyframe(c, "scale", local_t, layer.scale));
                layer.scale_x  = std::max(0.01, evaluate_clip_keyframe(c, "scale_x", local_t, layer.scale_x));
                layer.scale_y  = std::max(0.01, evaluate_clip_keyframe(c, "scale_y", local_t, layer.scale_y));
                layer.rotation = evaluate_clip_keyframe(c, "rotation", local_t, layer.rotation);
                layer.keyframe_blur = std::clamp(evaluate_clip_keyframe(c, "blur", local_t, 0.0), 0.0, 1.0);
            }
            // Wave 3 Phase A: Universal In / Out / Loop motion overlay across all visual clip kinds
            if (c.motion.has_value() && c.motion->is_active()) {
                const MotionPose mp = evaluate_clip_motion(*c.motion, local_t, c.duration);
                layer.offset_x += mp.dx;
                layer.offset_y += mp.dy;
                layer.scale = std::max(0.001, layer.scale * mp.scale);
                layer.scale_x = std::max(0.001, layer.scale_x * mp.sx);
                layer.scale_y = std::max(0.001, layer.scale_y * mp.sy);
                layer.rotation += mp.rotation;
                layer.opacity = std::clamp(layer.opacity * mp.opacity, 0.0, 1.0);
                layer.keyframe_blur = std::clamp(layer.keyframe_blur + mp.blur, 0.0, 1.0);
            }
            const bool is_media_visual = (c.kind == ClipKind::Video || c.kind == ClipKind::Image);
            // Solid & Text clips strictly bypass color grade / hue-sat / levels (matching Editroom).
            if (is_media_visual) {
                if (c.grade.has_value())          layer.grade = *c.grade;
                if (c.hue_saturation.has_value()) layer.hue_saturation = c.hue_saturation;
                if (c.levels.has_value())         layer.levels = c.levels;
            }
            if (c.green_screen.has_value())    layer.green_screen = c.green_screen;
            // Wave 5: Evaluate dynamic mask keyframes (mask:<id>.<field>) and prepare multi-mask list.
            std::vector<ClipMaskItem> evaluated_masks;
            {
                const auto raw_masks = c.effective_masks();
                if (!raw_masks.empty()) {
                    evaluated_masks.reserve(raw_masks.size());
                    for (const auto& m_item : raw_masks) {
                        evaluated_masks.push_back(evaluate_mask_item_at(c, m_item, local_t));
                    }
                }
            }
            if (c.mask.has_value()) {
                ClipMask m_out = *c.mask;
                for (const auto& em : evaluated_masks) {
                    if (em.id == "legacy") {
                        m_out.on = em.enabled;
                        m_out.x = em.x;
                        m_out.y = em.y;
                        m_out.width = em.width;
                        m_out.height = em.height;
                        m_out.rotation = em.rotation;
                        m_out.feather = em.feather;
                        m_out.corners = em.corners;
                        m_out.erode = em.erode;
                        m_out.keep_outside = em.keep_outside;
                        m_out.shadow = em.shadow;
                        break;
                    }
                }
                layer.mask = m_out;
            }
            if (!evaluated_masks.empty()) {
                layer.masks = std::move(evaluated_masks);
            }

            if (c.drop_shadow.has_value())     layer.drop_shadow = c.drop_shadow;
            if (c.flex_crop.has_value())       layer.flex_crop = c.flex_crop;
            if (c.background_fill.has_value()) layer.background_fill = c.background_fill;
            if (c.fx_stack.has_value() && !c.fx_stack->empty()) {
                layer.fx_stack.reserve(c.fx_stack->size());
                for (const auto& fx_item : *c.fx_stack) {
                    // Pass built-in WGSL FX and declarative visual FX packages with full params & intensity;
                    // filter out declarative audio-only and dual-texture transition packages so they never
                    // execute as single-texture FX passes.
                    if (ClipFxItem::is_package_kind(fx_item.kind)) {
                        const auto pkg = FxPackageRegistry::instance().find_package(fx_item.kind);
                        if (pkg.has_value() && (pkg->kind == "audio" || pkg->kind == "transition")) {
                            continue;
                        }
                    }
                    layer.fx_stack.push_back(evaluate_fx_item_at(c, fx_item, local_t));
                }
            }

            const double dst_aspect = static_cast<double>(out_width) / std::max<uint32_t>(1, out_height);
            auto clamp_zoom_offsets = [&](double src_aspect) {
                // Prevent black edges when zoomed in (scale > 1.0) without mask, rotation, non-uniform scale, FlexCrop, BackgroundFill, or explicit x/y keyframes.
                if (layer.scale <= 1.0001) return;
                if (layer.mask.has_value() && layer.mask->on) return;
                for (const auto& em : layer.masks) {
                    if (em.enabled) return;
                }
                if (std::abs(layer.rotation) > 1e-4 || std::abs(layer.scale_x - 1.0) > 1e-4 || std::abs(layer.scale_y - 1.0) > 1e-4) return;
                if (c.flex_crop.has_value() && !c.flex_crop->is_identity()) return;
                if (c.background_fill.has_value() && c.background_fill->is_active()) return;
                if (c.keyframes.has_value() && (c.keyframes->count("x") || c.keyframes->count("y"))) return;
                if (c.motion.has_value() && c.motion->is_active()) return;
                const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
                const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;
                const double eff_sx = fit_sx * layer.scale;
                const double eff_sy = fit_sy * layer.scale;
                const double max_ox = std::max(0.0, 0.5 * (eff_sx - 1.0));
                const double max_oy = std::max(0.0, 0.5 * (eff_sy - 1.0));
                layer.offset_x = std::clamp(layer.offset_x, -max_ox, max_ox);
                layer.offset_y = std::clamp(layer.offset_y, -max_oy, max_oy);
            };

            if (c.kind == ClipKind::Solid) {
                clamp_zoom_offsets(dst_aspect);
                layer.is_solid = true;
                layer.solid_color = c.color;
                layers.push_back(std::move(layer));
            } else if (c.kind == ClipKind::Text) {
                if (!c.text.text.empty()) {
                    const double anim_local_t = std::max(0.0, time_sec - c.start);
                    const int64_t anim_bucket = compute_text_animation_bucket(c.text, anim_local_t, c.duration);
                    auto buf = render_text_layer_rgba_animated_shared(c.text, out_width, out_height, anim_local_t, c.duration);
                    if (buf && !buf->empty()) {
                        layer.is_solid = false;
                        layer.has_alpha = true;
                        layer.src_cache_key = compute_text_cache_key(c.text, out_width, out_height, anim_bucket);
                        layer.src_width = out_width;
                        layer.src_height = out_height;
                        layer.src_rgba = buf->data();
                        pin_storage.text_buffers.push_back(std::move(buf));
                        layers.push_back(std::move(layer));
                        rendered_text_tracks.push_back(track_idx);
                    }
                }
            } else if (c.kind == ClipKind::Shape) {
                const ShapeStyle sh = c.shape.value_or(ShapeStyle{});
                auto buf = render_shape_layer_rgba_shared(sh, out_width, out_height);
                if (buf && !buf->empty()) {
                    layer.is_solid = false;
                    layer.has_alpha = true;
                    layer.src_cache_key = compute_shape_cache_key(sh, out_width, out_height);
                    layer.src_width = out_width;
                    layer.src_height = out_height;
                    layer.src_rgba = buf->data();
                    pin_storage.text_buffers.push_back(std::move(buf));
                    layers.push_back(std::move(layer));
                }
            } else if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) && c.asset_id.has_value()) {
                auto ait = ctx.asset_by_id.find(*c.asset_id);
                const MediaAsset* asset = (ait != ctx.asset_by_id.end()) ? ait->second : project.find_asset(*c.asset_id);
                if (!asset) continue;
                const std::string& path = asset->playable_path.value_or(asset->path);
                // Preview-only transparent proxy resolution; export pipeline ALWAYS sets allow_proxy=false.
                std::string decode_path = path;
                bool using_proxy = false;
                if (allow_proxy && project.is_proxy_enabled() && c.kind == ClipKind::Video) {
                    if (asset->proxy_path.has_value() && !asset->proxy_path->empty()) {
                        std::error_code ec;
                        if (std::filesystem::exists(utf8_to_path(*asset->proxy_path), ec) &&
                            std::filesystem::file_size(utf8_to_path(*asset->proxy_path), ec) > 0) {
                            decode_path = *asset->proxy_path;
                            using_proxy = true;
                        }
                    }
                    if (!using_proxy) {
                        const std::string resolved_px = try_resolve_proxy_path(path, true);
                        if (!resolved_px.empty()) {
                            decode_path = resolved_px;
                            using_proxy = true;
                        }
                    }
                }

                double src_t = 0.0;
                if (c.kind != ClipKind::Image) {
                    src_t = c.is_freeze() ? c.source_start : std::max(0.0, c.source_time_at(time_sec));
                    if (asset->duration > 0.0) {
                        src_t = std::clamp(src_t, 0.0, std::max(0.0, asset->duration - 0.001));
                    }
                    if (c.reversed.value_or(false) && asset->duration > 0.0) {
                        src_t = std::clamp(asset->duration - src_t, 0.0, asset->duration);
                    }
                }
                std::shared_ptr<const VideoFrameRGBA> frame;
                const uint32_t max_edge = std::max(out_width, out_height);
                bool decoded = false;
                if (preloader && preloader->try_take_preloaded(decode_path, src_t, max_edge, frame)) {
                    decoded = true;
                    if (out_preload_hit) *out_preload_hit = true;
                }
                if (!decoded && !using_proxy && allow_scrub_cache && c.kind == ClipKind::Video && max_edge <= 1280) {
                    decoded = ScrubCache::try_decode_cached_shared(decode_path, src_t, max_edge, frame);
                }
                if (!decoded && prefer_nv12_gpu && c.kind == ClipKind::Video &&
                    !fast_exp::clip_needs_cpu_rgba_pixels<Clip, VideoFrameRGBA>(c, layer, using_proxy)) {
                    decoded = decoder_pool.decode_frame_shared_nv12(decode_path, src_t, max_edge, frame);
                }
                if (!decoded) decoded = decoder_pool.decode_frame_shared(decode_path, src_t, max_edge, frame, false);
                if (decoded && frame) {
                    if (c.stabilize.has_value() && c.stabilize->enabled && c.kind == ClipKind::Video) {
                        if (const auto stab_fn = g_video_stabilize_provider.load(std::memory_order_acquire)) {
                            StabilizeFrameTransform st_xf;
                            if (stab_fn(path, src_t, *c.stabilize, st_xf) && st_xf.valid) {
                                layer.stabilize_dx = st_xf.offset_x;
                                layer.stabilize_dy = st_xf.offset_y;
                                layer.stabilize_rotation_rad = st_xf.rotation_deg * (kPi / 180.0);
                                layer.stabilize_zoom = std::max(1.0, st_xf.scale);
                            }
                        }
                    }

                    const double src_aspect = (frame->height > 0)
                        ? static_cast<double>(frame->width) / frame->height
                        : dst_aspect;
                    clamp_zoom_offsets(src_aspect);
                    layer.is_solid = false;
                    layer.has_alpha = (c.kind == ClipKind::Image);
                    layer.src_cache_key = frame->frame_uid;
                    layer.source_color = asset->source_color;
                    fast_exp::bind_frame_pixels_to_layer(*frame, layer);
                    uint64_t matte_base_uid = frame->frame_uid;
                    std::shared_ptr<const std::vector<uint8_t>> pinned_filtered;
                    if (c.ffmpeg_vf.has_value() && !c.ffmpeg_vf->empty() && *c.ffmpeg_vf != "none") {
                        std::string vf_desc;
                        std::string vf_err;
                        if (resolve_ffmpeg_filter_spec(*c.ffmpeg_vf, "video", vf_desc, vf_err)) {
                            std::vector<uint8_t> filtered_rgba;
                            if (apply_ffmpeg_video_filter_rgba(frame->rgba, frame->width, frame->height,
                                                               project.fps, vf_desc, filtered_rgba, vf_err) &&
                                filtered_rgba.size() >= static_cast<size_t>(frame->width) * frame->height * 4) {
                                pinned_filtered = std::make_shared<std::vector<uint8_t>>(std::move(filtered_rgba));
                                layer.src_cache_key = 0;
                                layer.src_rgba = pinned_filtered->data();
                                matte_base_uid = 0;
                                pin_storage.text_buffers.push_back(pinned_filtered);
                            }
                        }
                    }
                    if (c.enhance.has_value() && c.enhance->enabled && !using_proxy) {
                        uint32_t enh_w = layer.src_width;
                        uint32_t enh_h = layer.src_height;
                        uint64_t enh_key = 0;
                        if (auto ebuf = get_or_compute_enhanced_rgba(
                                matte_base_uid, layer.src_rgba, layer.src_width, layer.src_height,
                                *c.enhance, enh_w, enh_h, enh_key)) {
                            layer.src_width = enh_w;
                            layer.src_height = enh_h;
                            layer.src_rgba = ebuf->data();
                            layer.src_cache_key = enh_key;
                            matte_base_uid = enh_key;
                            pinned_filtered = ebuf;
                            pin_storage.text_buffers.push_back(std::move(ebuf));
                        }
                    }
                    if (layer.green_screen.has_value() && layer.green_screen->on &&
                        layer.green_screen->auto_pick.value_or(false) &&
                        !layer.green_screen->key_color.has_value()) {
                        const RGBA picked = sample_chroma_key_corners_rgba(layer.src_rgba, layer.src_width, layer.src_height);
                        layer.green_screen->key_color = picked;
                        if (picked.b > picked.g * 1.10 && picked.b > picked.r * 1.15) {
                            layer.green_screen->blue = true;
                        } else if (picked.g > picked.b * 1.10 && picked.g > picked.r * 1.15) {
                            layer.green_screen->blue = false;
                        }
                        // [Wave5 GPU对接点] ChromaKey V2 (auto_pick key_color/spill/clip_black/clip_white/shadows/restore/view_matte) 已随 layer.green_screen 透传
                    }
                    const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
                    const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;
                    const double drawn_w = static_cast<double>(out_width) * fit_sx * layer.scale;
                    const double drawn_h = static_cast<double>(out_height) * fit_sy * layer.scale;
                    if (allow_layer_fsr1 && drawn_w > static_cast<double>(layer.src_width) * 1.05 &&
                        drawn_h > static_cast<double>(layer.src_height) * 1.05) {
                        layer.enable_fsr1 = true;
                    }
                    const bool pm_on = c.portrait_matte.has_value() && c.portrait_matte->on;
                    if (pm_on && c.portrait_matte->mode != "text_behind") {
                        uint64_t mkey = 0;
                        if (auto mbuf = get_or_compute_matted_rgba(matte_base_uid, layer.src_rgba, layer.src_width, layer.src_height,
                                                                   *c.portrait_matte, mkey)) {
                            layer.has_alpha = true;
                            layer.src_cache_key = mkey;
                            layer.src_rgba = mbuf->data();
                            matte_base_uid = mkey;
                            pin_storage.text_buffers.push_back(std::move(mbuf));
                        }
                    } else if (pm_on && c.portrait_matte->mode == "text_behind") {
                        PendingTextBehindLayer ptb;
                        ptb.track_idx = track_idx;
                        ptb.fg_layer = layer;
                        ptb.fg_layer.background_fill.reset();
                        ptb.fg_layer.drop_shadow.reset();
                        ptb.fg_layer.transition_package_id.clear();
                        ptb.fg_layer.transition_package_params.clear();
                        ptb.fg_layer.has_alpha = true;
                        ptb.frame = frame;
                        ptb.filtered_rgba = pinned_filtered;
                        ptb.base_uid = matte_base_uid;
                        ptb.matte = *c.portrait_matte;
                        pending_text_behind.push_back(std::move(ptb));
                    }
                    // Wave 6/7 interactive point-prompt matte (SlimSAM-77 ONNX / offline Geodesic fallback).
                    // Evaluates dynamic point_tracks at clip-local time so tracked objects stay locked across
                    // scrubbing and export, while keeping zero overhead & full 64-frame LRU reuse for static points.
                    if (c.interactive_matte.has_value() && c.interactive_matte->is_active()) {
                        const InteractiveMatteConfig* matte_cfg = &(*c.interactive_matte);
                        InteractiveMatteConfig eval_cfg;
                        if (c.interactive_matte->has_point_tracks()) {
                            const double clip_local_sec = std::max(0.0, time_sec - c.start);
                            auto eval_points = c.interactive_matte->evaluate_points_at(clip_local_sec);
                            if (!eval_points.empty()) {
                                eval_cfg = *c.interactive_matte;
                                eval_cfg.points = std::move(eval_points);
                                eval_cfg.point_tracks.clear();
                                matte_cfg = &eval_cfg;
                            }
                        }
                        uint64_t imkey = 0;
                        if (auto ibuf = get_or_compute_interactive_matted_rgba(
                                matte_base_uid, layer.src_rgba, layer.src_width, layer.src_height,
                                *matte_cfg, imkey)) {
                            layer.has_alpha = true;
                            layer.src_cache_key = imkey;
                            layer.src_rgba = ibuf->data();
                            matte_base_uid = imkey;
                            pin_storage.text_buffers.push_back(std::move(ibuf));
                        }
                    }
                    pin_storage.decoded_frames.push_back(std::move(frame));
                    layers.push_back(std::move(layer));
                }
            }
        }
    }

    // Sandwich foreground portrait matte back above overlaid Text clips ("Text Behind Person"),
    // strictly before the top-most CaptionTrack so spoken subtitles remain legible above the speaker.
    if (!pending_text_behind.empty()) {
        auto has_overlapping_text_above = [&](size_t fg_track_idx) -> bool {
            if (scope == RenderLayerScope::All) {
                return std::any_of(rendered_text_tracks.begin(), rendered_text_tracks.end(),
                                   [&](size_t tt) { return tt > fg_track_idx; });
            }
            if (scope == RenderLayerScope::VisualOnly && out_reframe_text_behind != nullptr) {
                for (size_t tt = fg_track_idx + 1u; tt < ctx.tracks.size(); ++tt) {
                    for (const Clip* tc : ctx.tracks[tt].clips) {
                        if (tc->kind == ClipKind::Text && !tc->text.text.empty() &&
                            time_sec >= tc->start - fps_tol && time_sec < tc->end() + fps_tol) {
                            return true;
                        }
                    }
                }
            }
            return false;
        };
        for (auto& ptb : pending_text_behind) {
            if (!has_overlapping_text_above(ptb.track_idx)) continue;
            const uint8_t* raw_ptr = ptb.filtered_rgba
                ? ptb.filtered_rgba->data()
                : (ptb.frame ? ptb.frame->rgba.data() : nullptr);
            if (!raw_ptr || ptb.fg_layer.src_width == 0 || ptb.fg_layer.src_height == 0) continue;
            uint64_t mkey = 0;
            if (auto mbuf = get_or_compute_matted_rgba(ptb.base_uid, raw_ptr, ptb.fg_layer.src_width, ptb.fg_layer.src_height,
                                                       ptb.matte, mkey)) {
                ptb.fg_layer.src_cache_key = mkey;
                ptb.fg_layer.src_rgba = mbuf->data();
                if (out_reframe_text_behind != nullptr) {
                    out_reframe_text_behind->push_back({ptb.fg_layer, std::move(mbuf)});
                } else {
                    pin_storage.text_buffers.push_back(std::move(mbuf));
                    layers.push_back(std::move(ptb.fg_layer));
                }
            }
        }
    }

    // Optional top-most CaptionTrack overlay (overrides + clip-bound cached transcripts + sidecar .srt/.vtt + 18 viral presets + 5 frame-deterministic motions + bilingual).
    if (!skip_captions && scope != RenderLayerScope::VisualOnly && project.captions.has_value() && !project.captions->hidden) {
        const ResolvedCaptionCue cue = resolve_caption_cue_at(project, time_sec);
        if (!cue.text.empty()) {
            const CaptionStyle& st = cue.style.has_value() ? *cue.style : project.captions->style;
            const auto preset_spec = resolve_caption_preset(st.preset.value_or("default"));
            const std::string eff_motion = st.motion.value_or(preset_spec.default_motion);
            auto buf = render_caption_cue_rgba_shared(cue, st, out_width, out_height, time_sec);
            if (buf && !buf->empty()) {
                CompositeLayer cap_layer;
                cap_layer.is_solid = false;
                cap_layer.has_alpha = true;
                cap_layer.src_cache_key = compute_caption_cache_key(cue, st, eff_motion, out_width, out_height);
                cap_layer.src_width = out_width;
                cap_layer.src_height = out_height;
                cap_layer.src_rgba = buf->data();
                // Frame-deterministic entry/exit motion (fade_up / pop / karaoke_pulse) applied smoothly in GPU compositor
                const double elapsed = std::max(0.0, time_sec - cue.start);
                const double remaining = std::max(0.0, cue.end - time_sec);
                const double cue_dur = cue.end - cue.start;
                if (eff_motion == "fade_up") {
                    const double u = std::clamp(elapsed / 0.22, 0.0, 1.0);
                    const double ease = 1.0 - std::pow(1.0 - u, 3.0);
                    double op = ease;
                    if (cue_dur > 0.5) {
                        const double fo = std::clamp(remaining / 0.20, 0.0, 1.0);
                        op *= fo;
                    }
                    cap_layer.opacity = op;
                    cap_layer.offset_y = (1.0 - ease) * 0.032;
                } else if (eff_motion == "karaoke_pulse") {
                    const double u = std::clamp(elapsed / 0.26, 0.0, 1.0);
                    const double ease = 1.0 - std::pow(1.0 - u, 3.0);
                    double op = ease;
                    double off_y = (1.0 - ease) * 0.022;
                    if (cue_dur > 0.6 && remaining < 0.24) {
                        const double fo = std::clamp(remaining / 0.24, 0.0, 1.0);
                        op *= fo;
                        off_y += (1.0 - fo) * (-0.008);
                    }
                    cap_layer.opacity = op;
                    cap_layer.offset_y = off_y;
                } else if (eff_motion == "pop") {
                    const double u = std::clamp(elapsed / 0.16, 0.0, 1.0);
                    const double overshoot = (u < 0.7)
                        ? (0.76 + (1.08 - 0.76) * (u / 0.7))
                        : (1.08 - 0.08 * ((u - 0.7) / 0.3));
                    cap_layer.scale = overshoot;
                    cap_layer.opacity = std::clamp(elapsed / 0.06, 0.0, 1.0);
                }
                pin_storage.text_buffers.push_back(std::move(buf));
                layers.push_back(std::move(cap_layer));
            }
        }
    }
}

bool render_project_frame_prepared_into(
    const Project& project,
    const PreparedProjectContext& ctx,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    RenderLayerScope scope,
    bool allow_scrub_cache = false,
    bool allow_layer_fsr1 = false,
    bool prefer_hdr16f = false,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool skip_captions = false,
    bool apply_master_vf = true,
    std::vector<PreparedTextBehindOverlay>* out_reframe_text_behind = nullptr,
    bool allow_proxy = false
) {
    out_width = even_dim(out_width);
    out_height = even_dim(out_height);

    // Active-track segmented decode windowing: release decoders for clips outside [t - 1.5s, t + 1.5s]
    // before decoding the current frame so 20+ track / multi-segment projects stay tightly bounded.
    if (decoder_pool.active_stream_count() > 0 && project.clips.size() > 2) {
        decoder_pool.evict_outside_active_window(project, time_sec, 1.5);
    }

    // Pin immutable shared_ptr frame & text buffers alive until gpu.compose_frame_into() finishes (zero copies).
    FramePinStorage pin_storage;
    std::vector<CompositeLayer> layers;
    build_project_layers(project, ctx, time_sec, out_width, out_height, decoder_pool, scope,
                         pin_storage, layers, allow_scrub_cache, allow_layer_fsr1, preloader, out_preload_hit,
                         skip_captions, out_reframe_text_behind, allow_proxy);

    if (!gpu.compose_frame_into(layers, out_width, out_height, dst_rgba, dst_bytes, prefer_hdr16f || project.hdr.value_or(false))) {
        return false;
    }
    if (apply_master_vf && scope == RenderLayerScope::All &&
        project.master_ffmpeg_vf.has_value() && !project.master_ffmpeg_vf->empty() &&
        *project.master_ffmpeg_vf != "none") {
        const size_t nbytes = static_cast<size_t>(out_width) * out_height * 4;
        if (dst_bytes >= nbytes) {
            std::string vf_desc;
            std::string vf_err;
            if (resolve_ffmpeg_filter_spec(*project.master_ffmpeg_vf, "video", vf_desc, vf_err)) {
                std::vector<uint8_t> in_copy(dst_rgba, dst_rgba + nbytes);
                std::vector<uint8_t> out_filtered;
                if (apply_ffmpeg_video_filter_rgba(in_copy, out_width, out_height, project.fps, vf_desc, out_filtered, vf_err) &&
                    out_filtered.size() >= nbytes) {
                    std::memcpy(dst_rgba, out_filtered.data(), nbytes);
                }
            }
        }
    }
    return true;
}

std::vector<uint8_t> render_project_frame_prepared(
    const Project& project,
    const PreparedProjectContext& ctx,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    RenderLayerScope scope,
    bool allow_scrub_cache = false,
    bool allow_layer_fsr1 = false,
    bool prefer_hdr16f = false,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool skip_captions = false,
    bool apply_master_vf = true,
    std::vector<PreparedTextBehindOverlay>* out_reframe_text_behind = nullptr,
    bool allow_proxy = false
) {
    out_width = even_dim(out_width);
    out_height = even_dim(out_height);
    std::vector<uint8_t> out(static_cast<size_t>(out_width) * out_height * 4, 0);
    if (!render_project_frame_prepared_into(
            project, ctx, time_sec, out_width, out_height, out.data(), out.size(),
            decoder_pool, gpu, scope, allow_scrub_cache, allow_layer_fsr1, prefer_hdr16f, preloader, out_preload_hit,
            skip_captions, apply_master_vf, out_reframe_text_behind, allow_proxy)) {
        out.clear();
    }
    return out;
}

} // namespace

std::vector<uint8_t> render_project_frame(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu
) {
    return render_project_frame_with_preload(project, time_sec, out_width, out_height, decoder_pool, gpu, nullptr, nullptr, false);
}

bool render_project_frame_into(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    DualPreloadDecoder* preloader,
    bool* out_preload_hit,
    bool prefer_hdr16f
) {
    const auto prepared = prepare_project_context(project);
    const bool is_preview = (std::max(out_width, out_height) <= 1280);
    const bool allow_proxy = project.is_proxy_enabled();
    const bool ok = render_project_frame_prepared_into(
        project, prepared, time_sec, out_width, out_height, dst_rgba, dst_bytes,
        decoder_pool, gpu, RenderLayerScope::All, is_preview, false, prefer_hdr16f, preloader, out_preload_hit,
        false, true, nullptr, allow_proxy
    );
    if (preloader) {
        preloader->schedule_next_cut(project, time_sec, std::max(out_width, out_height));
    }
    return ok;
}

std::vector<uint8_t> render_project_frame_with_preload(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    DualPreloadDecoder* preloader,
    bool* out_preload_hit,
    bool prefer_hdr16f
) {
    out_width = even_dim(out_width);
    out_height = even_dim(out_height);
    std::vector<uint8_t> rgba(static_cast<size_t>(out_width) * out_height * 4, 0);
    if (!render_project_frame_into(
            project, time_sec, out_width, out_height, rgba.data(), rgba.size(),
            decoder_pool, gpu, preloader, out_preload_hit, prefer_hdr16f)) {
        rgba.clear();
    }
    return rgba;
}

ExportResult export_project(
    const Project& project,
    WgpuCompositor& gpu,
    const ExportOptions& options
) {
    ExportResult res;
    const double t_start = (options.range_only && project.in_point.has_value()) ? std::max(0.0, *project.in_point) : 0.0;
    const double proj_end = project.duration();
    const double t_end = (options.range_only && project.out_point.has_value()) ? std::min(proj_end, *project.out_point) : proj_end;
    const double span = t_end - t_start;
    if (span <= 1e-3) {
        res.error = "Project timeline is empty (duration <= 0)";
        return res;
    }

    const uint32_t out_w = even_dim(options.width > 0 ? options.width : static_cast<uint32_t>(project.width));
    const uint32_t out_h = even_dim(options.height > 0 ? options.height : static_cast<uint32_t>(project.height));
    const double raw_fps = options.fps > 0.0 ? options.fps : project.fps;
    const AVRational fr = rational_fps_for(raw_fps);
    const double fps = av_q2d(fr);
    const int fps_i = std::max(1, static_cast<int>(std::lround(fps)));
    const uint64_t total_frames = std::max<uint64_t>(1, static_cast<uint64_t>(std::llround(span * fps)));

    auto is_cancelled = [&]() -> bool {
        return options.cancel_flag != nullptr && options.cancel_flag->load(std::memory_order_acquire);
    };
    auto cleanup_partial_output = [&]() {
        if (!options.output_path.empty()) {
            std::error_code ec;
            std::filesystem::remove(utf8_to_path(options.output_path), ec);
        }
    };

    if (is_cancelled()) {
        res.ok = false;
        res.cancelled = true;
        res.error = "Export cancelled";
        return res;
    }

    // Prepare AudioMixerCore + optional BS.1770-4 loudness mastering buffer when audio is included.
    AudioMixerCore mixer;
    std::vector<float> mastered_audio;
    const int64_t audio_start_sample = static_cast<int64_t>(std::llround(t_start * AudioMixerCore::kSampleRate));
    const int64_t audio_total_samples = static_cast<int64_t>(std::llround(span * AudioMixerCore::kSampleRate));
    if (options.include_audio || options.format == ExportFormat::Wav) {
        if (options.on_progress) options.on_progress(0.01, "Preparing audio");
        std::unordered_map<std::string, std::vector<float>> asset_pcm_cache;
        for (const auto& a : project.assets) {
            if (is_cancelled()) {
                res.ok = false;
                res.cancelled = true;
                res.error = "Export cancelled";
                return res;
            }
            if (!a.has_audio && a.kind != MediaKind::Audio) continue;
            auto pcm = decode_audio_48k_stereo(a.playable_path.value_or(a.path), 1800.0);
            if (!pcm.empty()) {
                asset_pcm_cache.emplace(a.id, pcm);
                mixer.register_pcm_asset(a.id, std::move(pcm));
            }
        }

        Project mix_project = project;
        std::unordered_map<std::string, const Clip*> linked_video_by_link_id;
        for (const auto& orig_clip : project.clips) {
            if (orig_clip.kind == ClipKind::Video && orig_clip.link_id.has_value() && !orig_clip.link_id->empty()) {
                linked_video_by_link_id[*orig_clip.link_id] = &orig_clip;
            }
        }

        auto collect_audio_pkg_chains = [](const Clip& src_clip,
                                           std::unordered_set<std::string>& seen_pkg_ids,
                                           std::vector<std::string>& out_chains) {
            if (!src_clip.fx_stack.has_value() || src_clip.fx_stack->empty()) return;
            for (const auto& fx : *src_clip.fx_stack) {
                if (!fx.enabled || !ClipFxItem::is_package_kind(fx.kind)) continue;
                const auto pkg = FxPackageRegistry::instance().find_package(fx.kind);
                if (!pkg.has_value() || pkg->kind != "audio") continue;
                const std::string dedup_id = pkg->id.empty() ? fx.kind : pkg->id;
                if (!seen_pkg_ids.insert(dedup_id).second) continue;
                std::string pkg_chain;
                std::string pkg_err;
                if (FxPackageRegistry::instance().render_audio_filter_chain(
                        fx.kind, fx.params, fx.intensity, pkg_chain, &pkg_err) &&
                    !pkg_chain.empty()) {
                    out_chains.push_back(std::move(pkg_chain));
                }
            }
        };

        std::unordered_map<std::string, std::string> filtered_audio_aliases;
        int next_filtered_idx = 0;
        for (auto& mc : mix_project.clips) {
            if (!mc.asset_id.has_value()) continue;
            auto it_pcm = asset_pcm_cache.find(*mc.asset_id);
            if (it_pcm == asset_pcm_cache.end() || it_pcm->second.empty()) continue;

            std::vector<std::string> filter_chains;
            if (mc.ffmpeg_af.has_value() && !mc.ffmpeg_af->empty() && *mc.ffmpeg_af != "none") {
                std::string af_desc;
                std::string af_err;
                if (resolve_ffmpeg_filter_spec(*mc.ffmpeg_af, "audio", af_desc, af_err) && !af_desc.empty()) {
                    filter_chains.push_back(std::move(af_desc));
                }
            }

            std::unordered_set<std::string> seen_pkg_ids;
            collect_audio_pkg_chains(mc, seen_pkg_ids, filter_chains);
            if (mc.kind == ClipKind::Audio && mc.link_id.has_value() && !mc.link_id->empty()) {
                auto lit = linked_video_by_link_id.find(*mc.link_id);
                if (lit != linked_video_by_link_id.end() && lit->second != nullptr) {
                    collect_audio_pkg_chains(*lit->second, seen_pkg_ids, filter_chains);
                }
            }

            if (filter_chains.empty()) continue;

            std::string cache_key = *mc.asset_id;
            for (const auto& chain : filter_chains) {
                cache_key.push_back('\n');
                cache_key += chain;
            }
            auto it_alias = filtered_audio_aliases.find(cache_key);
            if (it_alias != filtered_audio_aliases.end()) {
                mc.asset_id = it_alias->second;
                continue;
            }

            std::vector<float> filtered_pcm = it_pcm->second;
            bool any_applied = false;
            for (const auto& chain : filter_chains) {
                std::string af_err;
                // apply_ffmpeg_audio_filter_stereo48k leaves filtered_pcm untouched on failure (safe passthrough).
                if (apply_ffmpeg_audio_filter_stereo48k(filtered_pcm, chain, af_err)) {
                    any_applied = true;
                }
            }
            if (any_applied) {
                const std::string virt_id = "__dc_ffaf_" + std::to_string(next_filtered_idx++);
                mixer.register_pcm_asset(virt_id, std::move(filtered_pcm));
                filtered_audio_aliases.emplace(std::move(cache_key), virt_id);
                mc.asset_id = virt_id;
            }
        }
        mixer.set_project(mix_project);

        // Render full timeline stereo mix for ITU-R BS.1770-4 loudness measurement & optional 4-pass mastering.
        if (audio_total_samples > 0) {
            mastered_audio.resize(static_cast<size_t>(audio_total_samples) * 2, 0.0f);
            constexpr int64_t kMixChunk = 8192;
            for (int64_t off = 0; off < audio_total_samples; off += kMixChunk) {
                if (is_cancelled()) {
                    res.ok = false;
                    res.cancelled = true;
                    res.error = "Export cancelled";
                    return res;
                }
                const size_t n = static_cast<size_t>(std::min<int64_t>(kMixChunk, audio_total_samples - off));
                mixer.render_block(audio_start_sample + off, mastered_audio.data() + static_cast<size_t>(off) * 2, n);
            }

            if (project.master_ffmpeg_af.has_value() && !project.master_ffmpeg_af->empty() &&
                *project.master_ffmpeg_af != "none") {
                std::string maf_desc;
                std::string maf_err;
                if (resolve_ffmpeg_filter_spec(*project.master_ffmpeg_af, "master_audio", maf_desc, maf_err)) {
                    (void)apply_ffmpeg_audio_filter_stereo48k(mastered_audio, maf_desc, maf_err);
                }
            }

            LoudnessResult lu;
            const bool use_ffmpeg_limiter = (options.mastering_engine.empty() || options.mastering_engine == "ffmpeg_avfilter");
            if (options.target_lufs.has_value()) {
                // Auto format-specific true-peak ceiling when caller leaves default (>= 0.0):
                // -1.1 dBTP for lossless WAV (PCM) vs -1.8 dBTP for lossy MP4/MOV (leaves headroom for native AAC MDCT transient overshoot).
                const double ceiling_dbtp = (options.true_peak_ceiling_dbtp < 0.0)
                    ? options.true_peak_ceiling_dbtp
                    : (options.format == ExportFormat::Wav ? -1.1 : -1.8);
                lu = normalize_loudness_lufs(mastered_audio, *options.target_lufs, ceiling_dbtp);
                if (use_ffmpeg_limiter) {
                    // 4x true-peak oversampled lookahead brickwall limiting (192kHz -> alimiter -> 48kHz).
                    // MP4/MOV uses limit=0.78 (-2.16 dBTP) to keep post-encode AAC MDCT transients strictly <= -1.3 dBTP.
                    const std::string lim_desc = (options.format == ExportFormat::Wav)
                        ? "aresample=192000,alimiter=level_in=1:level_out=1:limit=0.88:attack=5:release=50:level=disabled:latency=enabled,aresample=48000"
                        : "aresample=192000,alimiter=level_in=1:level_out=1:limit=0.78:attack=5:release=50:level=disabled:latency=enabled,aresample=48000";
                    std::string lim_err;
                    if (apply_ffmpeg_audio_filter_stereo48k(mastered_audio, lim_desc, lim_err)) {
                        lu = measure_loudness_bs1770(mastered_audio.data(), static_cast<size_t>(audio_total_samples));
                    }
                }
            } else {
                lu = measure_loudness_bs1770(mastered_audio.data(), static_cast<size_t>(audio_total_samples));
            }
            if (lu.valid) {
                res.measured_lufs = lu.lufs;
                res.true_peak_dbtp = lu.true_peak_dbtp;
            }
        }
    }

    // WAV 48kHz 24-bit stereo export path.
    if (options.format == ExportFormat::Wav) {
        AVFormatContext* fmt = nullptr;
        if (avformat_alloc_output_context2(&fmt, nullptr, "wav", options.output_path.c_str()) < 0 || !fmt) {
            res.error = "Failed to allocate WAV output context";
            return res;
        }
        const AVCodec* enc = avcodec_find_encoder(AV_CODEC_ID_PCM_S24LE);
        AVCodecContext* actx = avcodec_alloc_context3(enc);
        AVStream* ast = avformat_new_stream(fmt, nullptr);
        actx->sample_rate = AudioMixerCore::kSampleRate;
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        av_channel_layout_copy(&actx->ch_layout, &ch);
        actx->sample_fmt = AV_SAMPLE_FMT_S32; // PCM_S24LE takes S32 input samples shifted left by 8
        actx->time_base = {1, static_cast<int>(AudioMixerCore::kSampleRate)};
        if (avcodec_open2(actx, enc, nullptr) < 0 || avcodec_parameters_from_context(ast->codecpar, actx) < 0) {
            avcodec_free_context(&actx);
            avformat_free_context(fmt);
            res.error = "Failed to open 24-bit WAV encoder";
            return res;
        }
        ast->time_base = actx->time_base;
        if (avio_open(&fmt->pb, options.output_path.c_str(), AVIO_FLAG_WRITE) < 0 || avformat_write_header(fmt, nullptr) < 0) {
            avcodec_free_context(&actx);
            avformat_free_context(fmt);
            res.error = "Failed to open WAV output file";
            return res;
        }

        constexpr size_t kChunk = 2048;
        AVFrame* af = av_frame_alloc();
        AVPacket* pkt = av_packet_alloc();
        int64_t written = 0;
        bool wav_cancelled = false;

        while (written < audio_total_samples) {
            if (is_cancelled()) {
                wav_cancelled = true;
                break;
            }
            const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, audio_total_samples - written));
            const float* src_ptr = mastered_audio.data() + static_cast<size_t>(written) * 2;
            af->format = AV_SAMPLE_FMT_S32;
            av_channel_layout_copy(&af->ch_layout, &ch);
            af->sample_rate = AudioMixerCore::kSampleRate;
            af->nb_samples = static_cast<int>(n);
            av_frame_get_buffer(af, 0);
            auto* dst = reinterpret_cast<int32_t*>(af->data[0]);
            for (size_t i = 0; i < n * 2; ++i) {
                const double clamped = std::clamp(static_cast<double>(src_ptr[i]), -1.0, 1.0);
                dst[i] = static_cast<int32_t>(std::llround(clamped * 2147483392.0));
            }
            af->pts = written;
            avcodec_send_frame(actx, af);
            write_packets(fmt, actx, ast, pkt);
            av_frame_unref(af);
            written += static_cast<int64_t>(n);
            if (options.on_progress) options.on_progress(static_cast<double>(written) / audio_total_samples, "Encoding WAV");
        }
        if (!wav_cancelled) {
            avcodec_send_frame(actx, nullptr);
            write_packets(fmt, actx, ast, pkt);
            av_write_trailer(fmt);
        }

        av_packet_free(&pkt);
        av_frame_free(&af);
        avcodec_free_context(&actx);
        avio_closep(&fmt->pb);
        avformat_free_context(fmt);

        if (wav_cancelled) {
            cleanup_partial_output();
            res.ok = false;
            res.cancelled = true;
            res.error = "Export cancelled";
            return res;
        }
        // Post-encode verification: decode the finalized WAV back to confirm BS.1770-4 loudness & true peak.
        {
            const auto decoded_wav = decode_audio_48k_stereo(options.output_path, span + 10.0);
            if (!decoded_wav.empty()) {
                const auto post_lu = measure_loudness_bs1770(decoded_wav.data(), decoded_wav.size() / 2);
                if (post_lu.valid) {
                    res.measured_lufs = post_lu.lufs;
                    res.true_peak_dbtp = post_lu.true_peak_dbtp;
                }
            }
        }
        if (options.on_progress) options.on_progress(1.0, "Done");
        res.ok = true;
        res.video_encoder_used = "pcm_s24le";
        res.frames_written = static_cast<uint64_t>(written);
        res.duration_sec = span;
        return res;
    }

    // MP4 / MOV (H.264 / HEVC 8&10-bit HDR / ProRes 422HQ & 4444) video + AAC/PCM24 audio export path.
    struct GpuPoolPurgeGuard {
        WgpuCompositor& compositor;
        ~GpuPoolPurgeGuard() { compositor.purge_transient_pools(); }
    } gpu_purge_guard{gpu};

    const bool is_prores = (options.codec == ExportCodec::ProRes422HQ || options.codec == ExportCodec::ProRes4444);
    const bool use_mov = (options.format == ExportFormat::Mov) || is_prores;
    const char* container_fmt = use_mov ? "mov" : "mp4";
    AVFormatContext* fmt = nullptr;
    if (avformat_alloc_output_context2(&fmt, nullptr, container_fmt, options.output_path.c_str()) < 0 || !fmt) {
        res.error = std::string("Failed to allocate ") + container_fmt + " output context";
        return res;
    }

    const bool is_web_quality = (options.quality == "web" || options.quality == "Web");
    const double bpp = is_web_quality
        ? ((options.codec == ExportCodec::Hevc || options.codec == ExportCodec::Hevc10 ||
            options.codec == ExportCodec::Av1 || options.codec == ExportCodec::Av110) ? 0.08 : 0.10)
        : ((options.codec == ExportCodec::Hevc10 || options.codec == ExportCodec::Av110) ? 0.24 : 0.20);
    const int min_kbps = is_web_quality ? 800 : 1500;
    const int auto_kbps = std::max(min_kbps, static_cast<int>((static_cast<double>(out_w) * out_h * std::min(fps, 60.0) * bpp) / 1000.0));
    const int target_kbps = options.video_bitrate_kbps > 0 ? options.video_bitrate_kbps : auto_kbps;
    const bool global_hdr = (fmt->oformat->flags & AVFMT_GLOBALHEADER) != 0;

    std::string chosen_enc;
    AVCodecContext* vctx = open_working_video_encoder(options.codec, options.color_space, out_w, out_h, fps, target_kbps, global_hdr, chosen_enc);
    if (!vctx) {
        avformat_free_context(fmt);
        res.error = "No usable video encoder available";
        return res;
    }

    AVStream* vst = avformat_new_stream(fmt, nullptr);
    avcodec_parameters_from_context(vst->codecpar, vctx);
    vst->time_base = vctx->time_base;
    vst->avg_frame_rate = fr;
    vst->r_frame_rate = fr;

    AVCodecContext* actx = nullptr;
    AVStream* ast = nullptr;
    SwrContext* aswr = nullptr;
    bool audio_is_pcm24 = false;
    if (options.include_audio) {
        const AVCodec* aenc = is_prores
            ? avcodec_find_encoder(AV_CODEC_ID_PCM_S24LE)
            : avcodec_find_encoder(AV_CODEC_ID_AAC);
        if (!aenc) aenc = avcodec_find_encoder(AV_CODEC_ID_AAC);
        if (aenc) {
            audio_is_pcm24 = (aenc->id == AV_CODEC_ID_PCM_S24LE);
            actx = avcodec_alloc_context3(aenc);
            actx->sample_rate = AudioMixerCore::kSampleRate;
            AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
            av_channel_layout_copy(&actx->ch_layout, &ch);
            actx->sample_fmt = audio_is_pcm24 ? AV_SAMPLE_FMT_S32 : AV_SAMPLE_FMT_FLTP;
            const int effective_audio_kbps = (options.quality == "web")
                ? std::min(options.audio_bitrate_kbps, 160)
                : options.audio_bitrate_kbps;
            if (!audio_is_pcm24) actx->bit_rate = static_cast<int64_t>(effective_audio_kbps) * 1000;
            actx->time_base = {1, static_cast<int>(AudioMixerCore::kSampleRate)};
            if (global_hdr) actx->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
            if (avcodec_open2(actx, aenc, nullptr) >= 0) {
                ast = avformat_new_stream(fmt, nullptr);
                avcodec_parameters_from_context(ast->codecpar, actx);
                ast->time_base = actx->time_base;
                if (!audio_is_pcm24) {
                    swr_alloc_set_opts2(&aswr, &ch, AV_SAMPLE_FMT_FLTP, AudioMixerCore::kSampleRate,
                                        &ch, AV_SAMPLE_FMT_FLT, AudioMixerCore::kSampleRate, 0, nullptr);
                    swr_init(aswr);
                }
            } else {
                avcodec_free_context(&actx);
            }
        }
    }

    if (avio_open(&fmt->pb, options.output_path.c_str(), AVIO_FLAG_WRITE) < 0) {
        if (aswr) swr_free(&aswr);
        if (actx) avcodec_free_context(&actx);
        avcodec_free_context(&vctx);
        avformat_free_context(fmt);
        res.error = "Failed to open output file for writing";
        return res;
    }

    AVDictionary* mux_opts = nullptr;
    av_dict_set(&mux_opts, "movflags", "+faststart", 0);
    if (avformat_write_header(fmt, &mux_opts) < 0) {
        av_dict_free(&mux_opts);
        avio_closep(&fmt->pb);
        if (aswr) swr_free(&aswr);
        if (actx) avcodec_free_context(&actx);
        avcodec_free_context(&vctx);
        avformat_free_context(fmt);
        res.error = "avformat_write_header failed";
        return res;
    }
    av_dict_free(&mux_opts);

    SwsContext* vsws = sws_getContext(
        static_cast<int>(out_w), static_cast<int>(out_h), AV_PIX_FMT_RGBA,
        static_cast<int>(out_w), static_cast<int>(out_h), vctx->pix_fmt,
        SWS_BILINEAR, nullptr, nullptr, nullptr
    );
    configure_sws_rgb_to_yuv(vsws, vctx->colorspace, vctx->color_range, static_cast<int>(out_h));
    AVFrame* vframe = av_frame_alloc();
    vframe->format = vctx->pix_fmt;
    vframe->width = static_cast<int>(out_w);
    vframe->height = static_cast<int>(out_h);
    vframe->color_range = vctx->color_range;
    vframe->color_primaries = vctx->color_primaries;
    vframe->colorspace = vctx->colorspace;
    vframe->color_trc = vctx->color_trc;
    av_frame_get_buffer(vframe, 32);

    AVPacket* pkt = av_packet_alloc();
    DecoderPool pool(8);

    // 1. Render & encode all video frames (with optional aspect Reframe crop + FSR 1.0 GPU upscale).
    const double proj_aspect = static_cast<double>(std::max(1, project.width)) / std::max(1, project.height);
    const double out_aspect = static_cast<double>(out_w) / std::max<uint32_t>(1, out_h);
    const bool needs_reframe = std::abs(proj_aspect - out_aspect) > 0.02;
    const uint32_t proj_w = even_dim(static_cast<uint32_t>(std::max(16, project.width)));
    const uint32_t proj_h = even_dim(static_cast<uint32_t>(std::max(16, project.height)));
    const bool needs_upscale = !needs_reframe && options.upscale_fsr1 && (out_w > proj_w || out_h > proj_h);
    const FfmpegCapabilities ff_caps = inspect_ffmpeg_capabilities();
    const bool wants_ass_auto = project.captions.has_value() && !project.captions->hidden &&
        ((project.captions->style.bilingual_style.has_value() && !project.captions->style.bilingual_style->empty()) ||
         (project.captions->style.ass_path.has_value() && !project.captions->style.ass_path->empty()));
    const bool explicit_native = (!options.subtitle_engine.empty() && options.subtitle_engine == "native");
    const std::string sub_engine = !options.subtitle_engine.empty()
        ? options.subtitle_engine
        : project.subtitle_render_engine.value_or(wants_ass_auto ? "ffmpeg_ass" : "native");
    const bool ass_filter_ok = (ff_caps.filters.count("ass") && ff_caps.filters.at("ass"));
    bool use_ffmpeg_ass = !explicit_native && (sub_engine == "ffmpeg_ass" || wants_ass_auto) &&
        project.captions.has_value() && !project.captions->hidden && ass_filter_ok;

    std::filesystem::path temp_ass_path;
    struct TempFileCleanupGuard {
        std::filesystem::path& path;
        ~TempFileCleanupGuard() {
            if (!path.empty()) {
                std::error_code ec;
                std::filesystem::remove(path, ec);
            }
        }
    } temp_ass_guard{temp_ass_path};

    std::string active_master_vf;
    if (project.master_ffmpeg_vf.has_value() && !project.master_ffmpeg_vf->empty() &&
        *project.master_ffmpeg_vf != "none") {
        std::string vf_err;
        if (!resolve_ffmpeg_filter_spec(*project.master_ffmpeg_vf, "video", active_master_vf, vf_err)) {
            active_master_vf.clear();
        }
    }

    ScopedAsciiFilterStaging ass_ascii_staging;
    if (use_ffmpeg_ass) {
        const std::string ass_text = build_ass_from_project_captions(project, out_w, out_h, t_start, t_end);
        if (!ass_text.empty()) {
            std::error_code ec;
            const auto tmp_dir = std::filesystem::temp_directory_path(ec);
            const auto uniq = std::chrono::steady_clock::now().time_since_epoch().count();
            temp_ass_path = (ec ? utf8_to_path(options.output_path).parent_path() : tmp_dir) /
                ("directcut_sub_" + std::to_string(uniq) + ".ass");
            std::ofstream ofs(temp_ass_path, std::ios::binary);
            if (ofs.is_open()) {
                ofs.write(ass_text.data(), static_cast<std::streamsize>(ass_text.size()));
                ofs.close();
                const auto u8s = temp_ass_path.generic_u8string();
                const std::string ass_utf8 = ass_ascii_staging.stage_file_if_needed(
                    std::string(reinterpret_cast<const char*>(u8s.data()), u8s.size()));
                const std::string ass_filter = "ass=filename='" + escape_libavfilter_ass_path(ass_utf8) + "'";
                active_master_vf = active_master_vf.empty() ? ass_filter : (active_master_vf + "," + ass_filter);
            } else {
                temp_ass_path.clear();
                use_ffmpeg_ass = false;
            }
        } else {
            use_ffmpeg_ass = false;
        }
    }

    FfmpegVideoFilterSession master_vf_session;
    bool master_vf_ready = false;
    if (!active_master_vf.empty()) {
        std::string mf_err;
        master_vf_ready = master_vf_session.init(out_w, out_h, fps, active_master_vf, mf_err);
        if (!master_vf_ready) {
            use_ffmpeg_ass = false;
        }
    }

    bool has_text_clips = false;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Text && !c.text.text.empty()) {
            has_text_clips = true;
            break;
        }
    }
    const bool has_text_or_captions = has_text_clips ||
        (!use_ffmpeg_ass && project.captions.has_value() && !project.captions->hidden);

    const auto prepared = prepare_project_context(project);
    SwsContext* rsws = nullptr;
    uint32_t rsws_cw = 0, rsws_ch = 0;
    std::vector<uint8_t> cropped;
    std::vector<uint8_t> work_rgba;
    std::vector<uint8_t> base_work_rgba;
    std::vector<uint8_t> master_filtered_rgba;
    std::vector<uint8_t> last_gpu_rgba;
    bool has_last_gpu_rgba = false;
    bool has_emitted_new_yuv = false;
    std::vector<CompositeLayer> prev_layers;

    const bool export_hdr16f = (options.color_space != ExportColorSpace::Sdr709) || project.hdr.value_or(false);
    StallGuard watchdog(std::max(0.05, options.stall_timeout_sec));
    bool video_cancelled = false;
    bool video_stalled = false;

    const size_t frame_bytes = static_cast<size_t>(out_w) * out_h * 4;
    const bool use_gpu_nv12_async = !needs_reframe && !needs_upscale && !master_vf_ready && !export_hdr16f &&
        (vctx->pix_fmt == AV_PIX_FMT_NV12) && gpu.is_ready() && gpu.is_nv12_export_ready();
    Nv12OutputSpec nv12_spec{};
    nv12_spec.width = out_w; nv12_spec.height = out_h;
    nv12_spec.bt601 = (vctx->colorspace == AVCOL_SPC_BT470BG || vctx->colorspace == AVCOL_SPC_SMPTE170M);
    nv12_spec.full_range = (vctx->color_range == AVCOL_RANGE_JPEG);
    const size_t nv12_bytes = nv12_spec.required_bytes();

    struct ExportPipeSlot {
        std::vector<uint8_t> rgba;
        std::vector<uint8_t> nv12;
        int64_t pts = 0;
        bool reuse_prev_yuv = false;
        bool is_nv12 = false;
    };
    constexpr size_t kPipeDepth = 4;
    std::array<ExportPipeSlot, kPipeDepth> pipe_slots{};
    for (auto& s : pipe_slots) {
        if (use_gpu_nv12_async) s.nv12.resize(nv12_bytes, 0);
        else s.rgba.resize(frame_bytes, 0);
    }

    std::mutex pipe_mu;
    std::condition_variable pipe_cv;
    std::deque<size_t> free_slots{0, 1, 2, 3};
    std::deque<size_t> ready_slots;
    bool pipe_producer_done = false;
    bool pipe_abort = false;
    std::atomic<uint64_t> frames_encoded_atomic{0};

    AVFrame* prev_yuv_ref = av_frame_alloc();
    AVFrame* dup_yuv_ref = av_frame_alloc();

    std::thread encoder_thread([&]() {
        bool has_prev_yuv = false;
        while (true) {
            size_t si = 0;
            {
                std::unique_lock<std::mutex> lk(pipe_mu);
                pipe_cv.wait(lk, [&]() { return pipe_abort || !ready_slots.empty() || pipe_producer_done; });
                if (pipe_abort) break;
                if (ready_slots.empty()) {
                    if (pipe_producer_done) break;
                    continue;
                }
                si = ready_slots.front();
                ready_slots.pop_front();
            }

            ExportPipeSlot& slot = pipe_slots[si];
            if (slot.reuse_prev_yuv && has_prev_yuv && prev_yuv_ref && dup_yuv_ref) {
                av_frame_unref(dup_yuv_ref);
                if (av_frame_ref(dup_yuv_ref, prev_yuv_ref) >= 0) {
                    dup_yuv_ref->pts = slot.pts;
                    avcodec_send_frame(vctx, dup_yuv_ref);
                    write_packets(fmt, vctx, vst, pkt);
                    av_frame_unref(dup_yuv_ref);
                }
            } else {
                av_frame_make_writable(vframe);
                if (slot.is_nv12 && fast_exp::copy_nv12_to_avframe(slot.nv12.data(), slot.nv12.size(), nv12_spec, vframe)) {
                    // Direct GPU NV12 -> NVENC zero-sws path.
                } else {
                    const uint8_t* src_planes[4] = {slot.rgba.data(), nullptr, nullptr, nullptr};
                    int src_stride[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
                    sws_scale(vsws, src_planes, src_stride, 0, static_cast<int>(out_h), vframe->data, vframe->linesize);
                }
                vframe->pts = slot.pts;
                if (prev_yuv_ref) {
                    av_frame_unref(prev_yuv_ref);
                    has_prev_yuv = (av_frame_ref(prev_yuv_ref, vframe) >= 0);
                }
                avcodec_send_frame(vctx, vframe);
                write_packets(fmt, vctx, vst, pkt);
            }

            const uint64_t enc_idx = static_cast<uint64_t>(slot.pts);
            frames_encoded_atomic.fetch_add(1, std::memory_order_relaxed);
            watchdog.tick();

            if (options.on_progress && (enc_idx % static_cast<uint64_t>(std::max(1, fps_i / 4)) == 0 || enc_idx + 1 == total_frames)) {
                const double p_ratio = 0.03 + 0.87 * (static_cast<double>(enc_idx + 1) / static_cast<double>(total_frames));
                options.on_progress(actx ? p_ratio : (0.03 + 0.96 * (static_cast<double>(enc_idx + 1) / static_cast<double>(total_frames))),
                                    "Encoding video (" + chosen_enc + ")");
            }

            {
                std::lock_guard<std::mutex> lk(pipe_mu);
                free_slots.push_back(si);
            }
            pipe_cv.notify_all();
        }
    });

    auto acquire_free_slot = [&](size_t& out_idx) -> bool {
        std::unique_lock<std::mutex> lk(pipe_mu);
        while (free_slots.empty()) {
            if (is_cancelled()) {
                video_cancelled = true;
                return false;
            }
            if (watchdog.is_stalled()) {
                video_stalled = true;
                return false;
            }
            pipe_cv.wait_for(lk, std::chrono::milliseconds(20), [&]() {
                return !free_slots.empty() || pipe_abort;
            });
            if (pipe_abort) return false;
        }
        out_idx = free_slots.front();
        free_slots.pop_front();
        return true;
    };

    auto push_ready_slot = [&](size_t si) {
        {
            std::lock_guard<std::mutex> lk(pipe_mu);
            ready_slots.push_back(si);
        }
        pipe_cv.notify_all();
    };

    if (use_gpu_nv12_async) {
        // 3-Stage Parallel Pipeline: [Thread 1: Async Decode] -> [Main + GPU: Async NV12] -> [Thread 3: Zero-Sws NVENC]
        struct PrefetchedFrame {
            uint64_t fi = 0;
            FramePinStorage pins;
            std::vector<CompositeLayer> layers;
        };
        fast_exp::AsyncFrameProducer<PrefetchedFrame> decode_producer(
            total_frames, 3u,
            [&](uint64_t fi, PrefetchedFrame& out) {
                out.fi = fi;
                const double t = t_start + static_cast<double>(fi) * static_cast<double>(fr.den) / static_cast<double>(fr.num);
                if (pool.active_stream_count() > 0 && project.clips.size() > 2) {
                    pool.evict_outside_active_window(project, t, 1.5);
                }
                build_project_layers(project, prepared, t, out_w, out_h, pool, RenderLayerScope::All,
                                     out.pins, out.layers, false, options.upscale_fsr1, nullptr, nullptr, use_ffmpeg_ass, nullptr, false, true);
            });

        struct InFlight { bool active = false; uint32_t gpu_slot = 0; size_t pipe_slot = 0; } inflight{};
        uint32_t submit_seq = 0;
        auto flush_inflight = [&]() {
            if (!inflight.active) return;
            auto& pslot = pipe_slots[inflight.pipe_slot];
            if (!gpu.collect_compose_nv12(inflight.gpu_slot, pslot.nv12.data(), pslot.nv12.size())) {
                fast_exp::fill_black_nv12(pslot.nv12, nv12_spec, out_h);
            }
            push_ready_slot(inflight.pipe_slot);
            inflight.active = false;
        };

        PrefetchedFrame pf;
        while (decode_producer.pop(pf)) {
            if (is_cancelled()) { video_cancelled = true; break; }
            if (watchdog.is_stalled()) { video_stalled = true; break; }

            const bool layer_eq = (pf.fi > 0) && layers_semantically_equal(prev_layers, pf.layers);
            if (layer_eq && has_emitted_new_yuv) {
                flush_inflight();
                size_t si = 0;
                if (!acquire_free_slot(si)) break;
                ExportPipeSlot& slot = pipe_slots[si];
                slot.pts = static_cast<int64_t>(pf.fi);
                slot.reuse_prev_yuv = true;
                slot.is_nv12 = true;
                ++res.frames_reused_fastpath;
                push_ready_slot(si);
            } else {
                size_t si = 0;
                if (!acquire_free_slot(si)) break;
                ExportPipeSlot& slot = pipe_slots[si];
                slot.pts = static_cast<int64_t>(pf.fi);
                slot.reuse_prev_yuv = false;
                slot.is_nv12 = true;
                if (slot.nv12.size() != nv12_bytes) slot.nv12.resize(nv12_bytes, 0);

                const uint32_t gslot = (submit_seq++) & 1u;
                const bool submitted = gpu.submit_compose_nv12_async(pf.layers, nv12_spec, gslot, false);
                flush_inflight();
                if (submitted) {
                    inflight = {true, gslot, si};
                } else {
                    fast_exp::fill_black_nv12(slot.nv12, nv12_spec, out_h);
                    push_ready_slot(si);
                }
                has_emitted_new_yuv = true;
            }
            for (auto& l : pf.layers) { l.src_rgba = nullptr; l.src_nv12_y = nullptr; l.src_nv12_uv = nullptr; }
            prev_layers = std::move(pf.layers);
            pf.pins = FramePinStorage{};
        }
        decode_producer.stop();
        if (video_cancelled || video_stalled) {
            if (inflight.active) { gpu.discard_compose_nv12(inflight.gpu_slot); inflight.active = false; }
        } else {
            flush_inflight();
        }
    } else for (uint64_t fi = 0; fi < total_frames; ++fi) {
        if (is_cancelled()) { video_cancelled = true; break; }
        if (watchdog.is_stalled()) { video_stalled = true; break; }
        size_t si = 0;
        if (!acquire_free_slot(si)) break;
        ExportPipeSlot& slot = pipe_slots[si];
        slot.pts = static_cast<int64_t>(fi);
        slot.reuse_prev_yuv = false;
        slot.is_nv12 = false;
        if (slot.rgba.size() != frame_bytes) slot.rgba.resize(frame_bytes, 0);

        const double t = t_start + static_cast<double>(fi) * static_cast<double>(fr.den) / static_cast<double>(fr.num);
        bool used_yuv_reuse = false;

        if (!needs_reframe && !needs_upscale) {
            if (pool.active_stream_count() > 0 && project.clips.size() > 2) {
                pool.evict_outside_active_window(project, t, 1.5);
            }
            FramePinStorage pin_storage;
            std::vector<CompositeLayer> cur_layers;
            build_project_layers(project, prepared, t, out_w, out_h, pool, RenderLayerScope::All,
                                 pin_storage, cur_layers, false, options.upscale_fsr1, nullptr, nullptr, use_ffmpeg_ass, nullptr, false);

            const bool layer_eq = (fi > 0) && layers_semantically_equal(prev_layers, cur_layers);
            if (layer_eq && !master_vf_ready && has_emitted_new_yuv) {
                // Fast path Layer A + B: identical GPU composition & no master filter -> zero-copy YUV ref reuse.
                slot.reuse_prev_yuv = true;
                used_yuv_reuse = true;
                ++res.frames_reused_fastpath;
            } else if (layer_eq && master_vf_ready && has_last_gpu_rgba) {
                // Fast path Layer A: skip GPU render + readback, re-run only master filter (e.g. libass captions).
                std::memcpy(slot.rgba.data(), last_gpu_rgba.data(), frame_bytes);
                ++res.frames_reused_fastpath;
            } else {
                if (!gpu.compose_frame_into(cur_layers, out_w, out_h, slot.rgba.data(), frame_bytes, export_hdr16f)) {
                    std::fill(slot.rgba.begin(), slot.rgba.end(), 0);
                }
                if (master_vf_ready) {
                    if (last_gpu_rgba.size() != frame_bytes) last_gpu_rgba.resize(frame_bytes);
                    std::memcpy(last_gpu_rgba.data(), slot.rgba.data(), frame_bytes);
                    has_last_gpu_rgba = true;
                }
            }
            for (auto& l : cur_layers) l.src_rgba = nullptr;
            prev_layers = std::move(cur_layers);
            if (!used_yuv_reuse) {
                has_emitted_new_yuv = true;
            }
        } else if (needs_reframe) {
            // Pass 1: Render visual layers (video/image/solid) in project native aspect, crop around (reframe_x, reframe_y),
            // then scale to (out_w, out_h). Text titles & captions are separated out so narrow vertical/square exports never clip letters.
            const uint32_t rw = proj_w;
            const uint32_t rh = proj_h;
            std::vector<PreparedTextBehindOverlay> reframe_text_behind;
            const auto full = render_project_frame_prepared(
                project, prepared, t, rw, rh, pool, gpu,
                has_text_or_captions ? RenderLayerScope::VisualOnly : RenderLayerScope::All,
                false, options.upscale_fsr1, export_hdr16f, nullptr, nullptr, use_ffmpeg_ass, false,
                has_text_or_captions ? &reframe_text_behind : nullptr
            );
            uint32_t crop_w = rw;
            uint32_t crop_h = rh;
            if (out_aspect < proj_aspect) {
                crop_w = std::max<uint32_t>(2, std::min(rw, even_dim(static_cast<uint32_t>(std::lround(rh * out_aspect)))));
            } else {
                crop_h = std::max<uint32_t>(2, std::min(rh, even_dim(static_cast<uint32_t>(std::lround(rw / out_aspect)))));
            }
            const double fx = std::clamp(options.reframe_x, 0.0, 1.0);
            const double fy = std::clamp(options.reframe_y, 0.0, 1.0);
            const uint32_t x0 = static_cast<uint32_t>(std::llround((rw - crop_w) * fx));
            const uint32_t y0 = static_cast<uint32_t>(std::llround((rh - crop_h) * fy));

            cropped.resize(static_cast<size_t>(crop_w) * crop_h * 4);
            for (uint32_t y = 0; y < crop_h; ++y) {
                std::memcpy(
                    cropped.data() + static_cast<size_t>(y) * crop_w * 4,
                    full.data() + (static_cast<size_t>(y0 + y) * rw + x0) * 4,
                    static_cast<size_t>(crop_w) * 4
                );
            }
            if (crop_w == out_w && crop_h == out_h) {
                std::memcpy(slot.rgba.data(), cropped.data(), frame_bytes);
            } else if (options.upscale_fsr1 && (out_w > crop_w || out_h > crop_h)) {
                work_rgba = gpu.upscale_fsr1(cropped, crop_w, crop_h, out_w, out_h, 0.25f);
                if (work_rgba.size() >= frame_bytes) slot.rgba.swap(work_rgba);
            } else {
                if (!rsws || rsws_cw != crop_w || rsws_ch != crop_h) {
                    if (rsws) sws_freeContext(rsws);
                    rsws = sws_getContext(
                        static_cast<int>(crop_w), static_cast<int>(crop_h), AV_PIX_FMT_RGBA,
                        static_cast<int>(out_w), static_cast<int>(out_h), AV_PIX_FMT_RGBA,
                        SWS_BICUBIC, nullptr, nullptr, nullptr
                    );
                    rsws_cw = crop_w;
                    rsws_ch = crop_h;
                }
                if (rsws) {
                    const uint8_t* sp[4] = {cropped.data(), nullptr, nullptr, nullptr};
                    int ss[4] = {static_cast<int>(crop_w * 4), 0, 0, 0};
                    uint8_t* dp[4] = {slot.rgba.data(), nullptr, nullptr, nullptr};
                    int ds[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
                    sws_scale(rsws, sp, ss, 0, static_cast<int>(crop_h), dp, ds);
                }
            }

            // Pass 2: Rasterize active Text titles & CaptionTrack natively at target (out_w, out_h)
            // with 88% safe-area auto-wrap/shrink and GPU alpha-composite onto the reframed canvas.
            if (has_text_or_captions) {
                FramePinStorage ov_pins;
                std::vector<CompositeLayer> ov_layers;
                CompositeLayer base_layer;
                base_layer.is_solid = false;
                base_layer.has_alpha = false;
                base_layer.src_width = out_w;
                base_layer.src_height = out_h;
                base_layer.src_rgba = slot.rgba.data();
                ov_layers.push_back(base_layer);

                build_project_layers(project, prepared, t, out_w, out_h, pool, RenderLayerScope::OverlayOnly,
                                     ov_pins, ov_layers, false, false, nullptr, nullptr, !reframe_text_behind.empty() || use_ffmpeg_ass);
                for (auto& tb : reframe_text_behind) {
                    if (!tb.matted_rgba) continue;
                    tb.fg_layer.src_rgba = tb.matted_rgba->data();
                    const auto fg_full = gpu.compose_frame({tb.fg_layer}, rw, rh);
                    if (fg_full.size() < static_cast<size_t>(rw) * rh * 4) continue;
                    std::vector<uint8_t> fg_cropped(static_cast<size_t>(crop_w) * crop_h * 4);
                    for (uint32_t y = 0; y < crop_h; ++y) {
                        std::memcpy(
                            fg_cropped.data() + static_cast<size_t>(y) * crop_w * 4,
                            fg_full.data() + (static_cast<size_t>(y0 + y) * rw + x0) * 4,
                            static_cast<size_t>(crop_w) * 4
                        );
                    }
                    auto fg_scaled = std::make_shared<std::vector<uint8_t>>(frame_bytes, 0);
                    if (crop_w == out_w && crop_h == out_h) {
                        std::memcpy(fg_scaled->data(), fg_cropped.data(), frame_bytes);
                    } else if (rsws) {
                        const uint8_t* sp[4] = {fg_cropped.data(), nullptr, nullptr, nullptr};
                        int ss[4] = {static_cast<int>(crop_w * 4), 0, 0, 0};
                        uint8_t* dp[4] = {fg_scaled->data(), nullptr, nullptr, nullptr};
                        int ds[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
                        sws_scale(rsws, sp, ss, 0, static_cast<int>(crop_h), dp, ds);
                    }
                    CompositeLayer fg_ov;
                    fg_ov.is_solid = false;
                    fg_ov.has_alpha = true;
                    fg_ov.src_width = out_w;
                    fg_ov.src_height = out_h;
                    fg_ov.src_rgba = fg_scaled->data();
                    ov_pins.text_buffers.push_back(std::move(fg_scaled));
                    ov_layers.push_back(std::move(fg_ov));
                }
                if (!reframe_text_behind.empty() && !use_ffmpeg_ass &&
                    project.captions.has_value() && !project.captions->hidden) {
                    const ResolvedCaptionCue cue = resolve_caption_cue_at(project, t);
                    if (!cue.text.empty()) {
                        const CaptionStyle& st = cue.style.has_value() ? *cue.style : project.captions->style;
                        const auto preset_spec = resolve_caption_preset(st.preset.value_or("default"));
                        const std::string eff_motion = st.motion.value_or(preset_spec.default_motion);
                        if (auto buf = render_caption_cue_rgba_shared(cue, st, out_w, out_h, t); buf && !buf->empty()) {
                            CompositeLayer cap_layer;
                            cap_layer.is_solid = false;
                            cap_layer.has_alpha = true;
                            cap_layer.src_cache_key = compute_caption_cache_key(cue, st, eff_motion, out_w, out_h);
                            cap_layer.src_width = out_w;
                            cap_layer.src_height = out_h;
                            cap_layer.src_rgba = buf->data();
                            ov_pins.text_buffers.push_back(std::move(buf));
                            ov_layers.push_back(std::move(cap_layer));
                        }
                    }
                }
                if (ov_layers.size() > 1) {
                    work_rgba = gpu.compose_frame(ov_layers, out_w, out_h);
                    if (work_rgba.size() >= frame_bytes) slot.rgba.swap(work_rgba);
                }
            }
            has_emitted_new_yuv = true;
        } else {
            const size_t base_bytes = static_cast<size_t>(proj_w) * proj_h * 4;
            if (base_work_rgba.size() != base_bytes) base_work_rgba.resize(base_bytes);
            if (render_project_frame_prepared_into(
                    project, prepared, t, proj_w, proj_h, base_work_rgba.data(), base_bytes, pool, gpu,
                    RenderLayerScope::All, false, options.upscale_fsr1, export_hdr16f,
                    nullptr, nullptr, use_ffmpeg_ass, false)) {
                work_rgba = gpu.upscale_fsr1(base_work_rgba, proj_w, proj_h, out_w, out_h, 0.25f);
                if (work_rgba.size() >= frame_bytes) slot.rgba.swap(work_rgba);
            }
            has_emitted_new_yuv = true;
        }

        if (!used_yuv_reuse && master_vf_ready) {
            const int64_t pts_us = static_cast<int64_t>(std::llround((t - t_start) * 1000000.0));
            std::string mf_err;
            if (master_vf_session.process_frame_rgba(slot.rgba, pts_us, master_filtered_rgba, mf_err, false) &&
                master_filtered_rgba.size() >= frame_bytes) {
                slot.rgba.swap(master_filtered_rgba);
            }
        }
        push_ready_slot(si);
    }

    {
        std::lock_guard<std::mutex> lk(pipe_mu);
        if (video_cancelled || video_stalled) pipe_abort = true;
        pipe_producer_done = true;
    }
    pipe_cv.notify_all();
    if (encoder_thread.joinable()) encoder_thread.join();

    if (prev_yuv_ref) av_frame_free(&prev_yuv_ref);
    if (dup_yuv_ref) av_frame_free(&dup_yuv_ref);
    const uint64_t frames_encoded = frames_encoded_atomic.load(std::memory_order_relaxed);
    if (rsws) sws_freeContext(rsws);
    if (!video_cancelled && !video_stalled) {
        avcodec_send_frame(vctx, nullptr);
        write_packets(fmt, vctx, vst, pkt);
    }

    // 2. Render & encode AAC (MP4) or lossless 24-bit PCM (MOV/ProRes) audio track from mastered_audio buffer.
    if (!video_cancelled && !video_stalled && actx && ast && (audio_is_pcm24 || aswr)) {
        const int frame_sz = actx->frame_size > 0 ? actx->frame_size : 1024;
        AVFrame* aframe = av_frame_alloc();
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        int64_t written = 0;

        while (written < audio_total_samples) {
            if (is_cancelled()) {
                video_cancelled = true;
                break;
            }
            if (watchdog.is_stalled()) {
                video_stalled = true;
                break;
            }
            const int n = static_cast<int>(std::min<int64_t>(frame_sz, audio_total_samples - written));
            const float* src_ptr = mastered_audio.data() + static_cast<size_t>(written) * 2;
            aframe->format = audio_is_pcm24 ? AV_SAMPLE_FMT_S32 : AV_SAMPLE_FMT_FLTP;
            av_channel_layout_copy(&aframe->ch_layout, &ch);
            aframe->sample_rate = AudioMixerCore::kSampleRate;
            aframe->nb_samples = n;
            av_frame_get_buffer(aframe, 0);
            if (audio_is_pcm24) {
                auto* dst = reinterpret_cast<int32_t*>(aframe->data[0]);
                for (int i = 0; i < n * 2; ++i) {
                    const double clamped = std::clamp(static_cast<double>(src_ptr[i]), -1.0, 1.0);
                    dst[i] = static_cast<int32_t>(std::llround(clamped * 2147483392.0));
                }
            } else {
                const uint8_t* in_ptrs[1] = {reinterpret_cast<const uint8_t*>(src_ptr)};
                swr_convert(aswr, aframe->extended_data, n, in_ptrs, n);
            }
            aframe->pts = written;
            avcodec_send_frame(actx, aframe);
            write_packets(fmt, actx, ast, pkt);
            av_frame_unref(aframe);
            written += n;
            watchdog.tick();
            if (options.on_progress && audio_total_samples > 0 && (written % (frame_sz * 16) == 0 || written >= audio_total_samples)) {
                options.on_progress(0.90 + 0.09 * (static_cast<double>(written) / static_cast<double>(audio_total_samples)), "Encoding audio");
            }
        }
        if (!video_cancelled && !video_stalled) {
            avcodec_send_frame(actx, nullptr);
            write_packets(fmt, actx, ast, pkt);
        }
        av_frame_free(&aframe);
    }

    if (!video_cancelled && !video_stalled) {
        av_write_trailer(fmt);
    }
    av_packet_free(&pkt);
    av_frame_free(&vframe);
    sws_freeContext(vsws);
    if (aswr) swr_free(&aswr);
    if (actx) avcodec_free_context(&actx);
    avcodec_free_context(&vctx);
    avio_closep(&fmt->pb);
    avformat_free_context(fmt);

    if (video_stalled) {
        cleanup_partial_output();
        res.ok = false;
        res.cancelled = false;
        res.error = "Export stalled: encoder watchdog timeout";
        res.frames_written = frames_encoded;
        return res;
    }

    if (video_cancelled) {
        cleanup_partial_output();
        res.ok = false;
        res.cancelled = true;
        res.error = "Export cancelled";
        res.frames_written = frames_encoded;
        return res;
    }

    // Post-encode loudness re-measurement (v1.4.0): decode finalized MP4/MOV audio stream back through
    // ITU-R BS.1770-4 to report true delivered LUFS & true-peak (capturing AAC ISP/gain shifts accurately).
    if (options.include_audio && ast != nullptr) {
        const auto post_pcm = decode_audio_48k_stereo(options.output_path, span + 10.0);
        if (!post_pcm.empty()) {
            const auto post_lu = measure_loudness_bs1770(post_pcm.data(), post_pcm.size() / 2);
            if (post_lu.valid) {
                res.measured_lufs = post_lu.lufs;
                res.true_peak_dbtp = post_lu.true_peak_dbtp;
            }
        }
    }

    if (options.on_progress) options.on_progress(1.0, "Done");
    res.ok = true;
    res.video_encoder_used = chosen_enc;
    res.frames_written = frames_encoded;
    res.duration_sec = span;
    return res;
}

bool generate_synthetic_test_mp4(
    const std::string& output_path,
    uint32_t width,
    uint32_t height,
    double fps,
    double duration_sec,
    double tone_hz
) {
    width = even_dim(width);
    height = even_dim(height);
    const int fps_i = std::max(1, static_cast<int>(std::lround(fps)));
    const uint64_t total_frames = std::max<uint64_t>(2, static_cast<uint64_t>(std::llround(duration_sec * fps_i)));

    AVFormatContext* fmt = nullptr;
    if (avformat_alloc_output_context2(&fmt, nullptr, "mp4", output_path.c_str()) < 0 || !fmt) return false;

    const bool global_hdr = (fmt->oformat->flags & AVFMT_GLOBALHEADER) != 0;
    std::string enc_name;
    AVCodecContext* vctx = open_working_video_encoder(ExportCodec::H264, ExportColorSpace::Sdr709, width, height, fps_i, 4000, global_hdr, enc_name);
    if (!vctx) {
        avformat_free_context(fmt);
        return false;
    }
    AVStream* vst = avformat_new_stream(fmt, nullptr);
    avcodec_parameters_from_context(vst->codecpar, vctx);
    vst->time_base = vctx->time_base;

    const AVCodec* aenc = avcodec_find_encoder(AV_CODEC_ID_AAC);
    AVCodecContext* actx = nullptr;
    AVStream* ast = nullptr;
    if (aenc) {
        actx = avcodec_alloc_context3(aenc);
        actx->sample_rate = 48000;
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        av_channel_layout_copy(&actx->ch_layout, &ch);
        actx->sample_fmt = AV_SAMPLE_FMT_FLTP;
        actx->bit_rate = 192000;
        actx->time_base = {1, 48000};
        if (global_hdr) actx->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        if (avcodec_open2(actx, aenc, nullptr) >= 0) {
            ast = avformat_new_stream(fmt, nullptr);
            avcodec_parameters_from_context(ast->codecpar, actx);
            ast->time_base = actx->time_base;
        } else {
            avcodec_free_context(&actx);
        }
    }

    if (avio_open(&fmt->pb, output_path.c_str(), AVIO_FLAG_WRITE) < 0 || avformat_write_header(fmt, nullptr) < 0) {
        if (actx) avcodec_free_context(&actx);
        avcodec_free_context(&vctx);
        avformat_free_context(fmt);
        return false;
    }

    SwsContext* sws = sws_getContext(
        static_cast<int>(width), static_cast<int>(height), AV_PIX_FMT_RGBA,
        static_cast<int>(width), static_cast<int>(height), vctx->pix_fmt,
        SWS_POINT, nullptr, nullptr, nullptr
    );
    configure_sws_rgb_to_yuv(sws, vctx->colorspace, vctx->color_range, static_cast<int>(height));
    AVFrame* vf = av_frame_alloc();
    vf->format = vctx->pix_fmt;
    vf->width = static_cast<int>(width);
    vf->height = static_cast<int>(height);
    vf->color_range = vctx->color_range;
    vf->color_primaries = vctx->color_primaries;
    vf->colorspace = vctx->colorspace;
    vf->color_trc = vctx->color_trc;
    av_frame_get_buffer(vf, 32);
    AVPacket* pkt = av_packet_alloc();

    // First half = vivid red (220, 30, 30), second half = vivid blue (30, 50, 220) for frame-truth checks.
    std::vector<uint8_t> rgba(static_cast<size_t>(width) * height * 4, 255);
    for (uint64_t fi = 0; fi < total_frames; ++fi) {
        const bool second_half = (fi >= total_frames / 2);
        const uint8_t r = second_half ? 30 : 220;
        const uint8_t g = second_half ? 50 : 30;
        const uint8_t b = second_half ? 220 : 30;
        for (size_t i = 0; i < rgba.size(); i += 4) {
            rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
        }
        av_frame_make_writable(vf);
        const uint8_t* sp[4] = {rgba.data(), nullptr, nullptr, nullptr};
        int ss[4] = {static_cast<int>(width * 4), 0, 0, 0};
        sws_scale(sws, sp, ss, 0, static_cast<int>(height), vf->data, vf->linesize);
        vf->pts = static_cast<int64_t>(fi);
        avcodec_send_frame(vctx, vf);
        write_packets(fmt, vctx, vst, pkt);
    }
    avcodec_send_frame(vctx, nullptr);
    write_packets(fmt, vctx, vst, pkt);

    if (actx && ast) {
        const int64_t total_samples = static_cast<int64_t>(std::llround(duration_sec * 48000.0));
        const int frame_sz = actx->frame_size > 0 ? actx->frame_size : 1024;
        AVFrame* af = av_frame_alloc();
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        int64_t s = 0;
        while (s < total_samples) {
            const int n = static_cast<int>(std::min<int64_t>(frame_sz, total_samples - s));
            af->format = AV_SAMPLE_FMT_FLTP;
            av_channel_layout_copy(&af->ch_layout, &ch);
            af->sample_rate = 48000;
            af->nb_samples = n;
            av_frame_get_buffer(af, 0);
            auto* ch0 = reinterpret_cast<float*>(af->data[0]);
            auto* ch1 = reinterpret_cast<float*>(af->data[1]);
            for (int i = 0; i < n; ++i) {
                const float val = 0.5f * static_cast<float>(std::sin(2.0 * kPi * tone_hz * (s + i) / 48000.0));
                ch0[i] = val;
                ch1[i] = val;
            }
            af->pts = s;
            avcodec_send_frame(actx, af);
            write_packets(fmt, actx, ast, pkt);
            av_frame_unref(af);
            s += n;
        }
        avcodec_send_frame(actx, nullptr);
        write_packets(fmt, actx, ast, pkt);
        av_frame_free(&af);
    }

    av_write_trailer(fmt);
    av_packet_free(&pkt);
    av_frame_free(&vf);
    sws_freeContext(sws);
    if (actx) avcodec_free_context(&actx);
    avcodec_free_context(&vctx);
    avio_closep(&fmt->pb);
    avformat_free_context(fmt);
    return true;
}

void register_portrait_matte_provider(PortraitMatteProviderFn fn) {
    g_portrait_matte_provider.store(fn, std::memory_order_release);
}

void invalidate_portrait_matte_cache() {
    g_portrait_matte_epoch.fetch_add(1, std::memory_order_acq_rel);
    auto& st = portrait_matte_cache();
    std::lock_guard<std::mutex> lk(st.mu);
    st.entries.clear();
}

void register_subject_matte_provider(SubjectMatteProviderFn fn) {
    g_subject_matte_provider.store(fn, std::memory_order_release);
}

void register_video_enhance_provider(VideoEnhanceProviderFn fn) {
    g_video_enhance_provider.store(fn, std::memory_order_release);
}

void invalidate_video_enhance_cache() {
    g_video_enhance_epoch.fetch_add(1, std::memory_order_acq_rel);
    auto& st = video_enhance_cache();
    std::lock_guard<std::mutex> lk(st.mu);
    st.entries.clear();
}

void register_video_stabilize_provider(VideoStabilizeProviderFn fn) {
    g_video_stabilize_provider.store(fn, std::memory_order_release);
}

void register_interactive_matte_provider(InteractiveMatteProviderFn fn) {
    g_interactive_matte_provider.store(fn, std::memory_order_release);
}

void invalidate_interactive_matte_cache() {
    g_interactive_matte_epoch.fetch_add(1, std::memory_order_acq_rel);
    auto& st = interactive_matte_cache();
    std::lock_guard<std::mutex> lk(st.mu);
    st.entries.clear();
}

} // namespace directcut
