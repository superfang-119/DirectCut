// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "directcut/gpu_compositor.hpp"
#include "directcut/text_renderer.hpp"
#include "directcut/types.hpp"

namespace directcut_perf_wave1_tests {

template <typename CheckFn>
inline void run_perf_wave1_tests(directcut::WgpuCompositor& gpu, CheckFn&& check) {
    using namespace directcut;

    // 1. GPU NV12 Compute Shader Color Accuracy & Dual-Slot Async Isolation (BT.709 Limited Range)
    if (gpu.is_ready() && gpu.is_nv12_export_ready()) {
        Nv12OutputSpec spec;
        spec.width = 160;
        spec.height = 90;
        spec.bt601 = false;
        spec.full_range = false;
        const uint32_t stride = spec.effective_stride();
        const size_t nbytes = spec.required_bytes();

        CompositeLayer red_layer;
        red_layer.is_solid = true;
        red_layer.solid_color = RGBA{1.0, 0.0, 0.0, 1.0};

        CompositeLayer blue_layer;
        blue_layer.is_solid = true;
        blue_layer.solid_color = RGBA{0.0, 0.0, 1.0, 1.0};

        std::vector<uint8_t> nv12_red(nbytes, 0);
        std::vector<uint8_t> nv12_blue(nbytes, 0);
        const bool sub0 = gpu.submit_compose_nv12_async({red_layer}, spec, 0u, false);
        const bool sub1 = gpu.submit_compose_nv12_async({blue_layer}, spec, 1u, false);
        const bool col0 = sub0 && gpu.collect_compose_nv12(0u, nv12_red.data(), nv12_red.size());
        const bool col1 = sub1 && gpu.collect_compose_nv12(1u, nv12_blue.data(), nv12_blue.size());

        // BT.709 Limited Range exact targets:
        // Pure Red  (1,0,0): Y=63, U=102, V=240
        // Pure Blue (0,0,1): Y=32, U=240, V=118
        const size_t uv_off = static_cast<size_t>(stride) * spec.height;
        const int r_y = col0 ? nv12_red[stride * 10 + 10] : -1;
        const int r_u = col0 ? nv12_red[uv_off + stride * 5 + 10] : -1;
        const int r_v = col0 ? nv12_red[uv_off + stride * 5 + 11] : -1;
        const int b_y = col1 ? nv12_blue[stride * 10 + 10] : -1;
        const int b_u = col1 ? nv12_blue[uv_off + stride * 5 + 10] : -1;
        const int b_v = col1 ? nv12_blue[uv_off + stride * 5 + 11] : -1;

        const bool red_ok = (std::abs(r_y - 63) <= 1 && std::abs(r_u - 102) <= 1 && std::abs(r_v - 240) <= 1);
        const bool blue_ok = (std::abs(b_y - 32) <= 1 && std::abs(b_u - 240) <= 1 && std::abs(b_v - 118) <= 1);
        check("PERF_W1.gpu_nv12_async_dual_slot_color_truth",
              col0 && col1 && red_ok && blue_ok,
              "red=(" + std::to_string(r_y) + "," + std::to_string(r_u) + "," + std::to_string(r_v) + ") " +
              "blue=(" + std::to_string(b_y) + "," + std::to_string(b_u) + "," + std::to_string(b_v) + ")");
    }

    // 2. Pooled Tight Text Rasterization Zero-Ghosting Reuse Check (top title -> bottom title on 1920x1080)
    {
        TextStyle top_ts;
        top_ts.text = "TOP BAND TITLE REUSE";
        top_ts.size = 72.0;
        top_ts.x = 0.5;
        top_ts.y = 0.15;
        top_ts.color = RGBA::white();
        top_ts.outline = TextOutline{true, RGBA::black(), 4.0};

        TextStyle bot_ts = top_ts;
        bot_ts.text = "BOTTOM BAND CLEAN CHECK";
        bot_ts.y = 0.85;

        auto top_buf = render_text_layer_rgba_shared(top_ts, 1920, 1080);
        // Trigger several allocations to exercise pooled buffer recycle & dirty-rect zeroing
        for (int i = 0; i < 6; ++i) {
            TextStyle tmp = top_ts;
            tmp.text = "REUSE_POOL_" + std::to_string(i);
            (void)render_text_layer_rgba_shared(tmp, 1920, 1080);
        }
        auto bot_buf = render_text_layer_rgba_shared(bot_ts, 1920, 1080);

        uint64_t top_ink_in_bot = 0;
        uint64_t bot_ink_in_bot = 0;
        if (bot_buf && bot_buf->size() == 1920u * 1080u * 4u) {
            for (uint32_t y = 0; y < 360; ++y) {
                for (uint32_t x = 0; x < 1920; ++x) {
                    if ((*bot_buf)[(static_cast<size_t>(y) * 1920 + x) * 4 + 3] > 0) ++top_ink_in_bot;
                }
            }
            for (uint32_t y = 720; y < 1080; ++y) {
                for (uint32_t x = 0; x < 1920; ++x) {
                    if ((*bot_buf)[(static_cast<size_t>(y) * 1920 + x) * 4 + 3] > 10) ++bot_ink_in_bot;
                }
            }
        }
        check("PERF_W1.pooled_tight_text_zero_ghosting",
              top_buf != nullptr && bot_buf != nullptr && top_ink_in_bot == 0 && bot_ink_in_bot > 5000,
              "ghost_top_px=" + std::to_string(top_ink_in_bot) + " bot_ink_px=" + std::to_string(bot_ink_in_bot));
    }
}

} // namespace directcut_perf_wave1_tests
