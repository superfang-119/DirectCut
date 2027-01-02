// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

inline void fc_blend_px(uint8_t* dst, uint8_t sr, uint8_t sg, uint8_t sb, uint8_t sa) {
    if (sa == 0) return;
    if (sa == 255) { dst[0] = sr; dst[1] = sg; dst[2] = sb; dst[3] = 255; return; }
    const uint32_t a = sa;
    const uint32_t inv = 255u - a;
    const uint32_t out_a = a + (static_cast<uint32_t>(dst[3]) * inv + 127u) / 255u;
    if (out_a == 0) { dst[0] = dst[1] = dst[2] = dst[3] = 0; return; }
    dst[0] = static_cast<uint8_t>((sr * a + dst[0] * inv + 127u) / 255u);
    dst[1] = static_cast<uint8_t>((sg * a + dst[1] * inv + 127u) / 255u);
    dst[2] = static_cast<uint8_t>((sb * a + dst[2] * inv + 127u) / 255u);
    dst[3] = static_cast<uint8_t>(std::min<uint32_t>(255u, out_a));
}

void fc_blit_over(std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
                  const std::vector<uint8_t>& src, uint32_t sw, uint32_t sh, int dx, int dy) {
    if (src.size() < static_cast<size_t>(sw) * sh * 4u) return;
    const int x0 = std::max(0, -dx), y0 = std::max(0, -dy);
    const int x1 = std::min(static_cast<int>(sw), static_cast<int>(dw) - dx);
    const int y1 = std::min(static_cast<int>(sh), static_cast<int>(dh) - dy);
    for (int sy = y0; sy < y1; ++sy) {
        const size_t drow = static_cast<size_t>(dy + sy) * dw;
        const size_t srow = static_cast<size_t>(sy) * sw;
        for (int sx = x0; sx < x1; ++sx) {
            const uint8_t* sp = src.data() + (srow + static_cast<size_t>(sx)) * 4u;
            if (sp[3] == 0) continue;
            fc_blend_px(dst.data() + (drow + static_cast<size_t>(dx + sx)) * 4u, sp[0], sp[1], sp[2], sp[3]);
        }
    }
}

void fc_fill_rect(std::vector<uint8_t>& dst, uint32_t w, uint32_t h,
                  int x0, int y0, int rw, int rh, uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    const int ix0 = std::max(0, x0), iy0 = std::max(0, y0);
    const int ix1 = std::min(static_cast<int>(w), x0 + rw);
    const int iy1 = std::min(static_cast<int>(h), y0 + rh);
    for (int y = iy0; y < iy1; ++y) {
        for (int x = ix0; x < ix1; ++x) {
            fc_blend_px(dst.data() + (static_cast<size_t>(y) * w + static_cast<size_t>(x)) * 4u, r, g, b, a);
        }
    }
}

// Cover-crop resize (matches dp_resize_cover_crop_rgba) while optionally reporting crop offsets.
std::vector<uint8_t> fc_resize_cover_crop(
    const uint8_t* src, uint32_t sw, uint32_t sh, uint32_t dw, uint32_t dh,
    double* out_crop_x0 = nullptr, double* out_crop_y0 = nullptr,
    double* out_crop_w = nullptr, double* out_crop_h = nullptr
) {
    std::vector<uint8_t> out(static_cast<size_t>(dw) * dh * 4u, 255);
    if (!src || sw == 0 || sh == 0 || dw == 0 || dh == 0) return out;
    const double src_aspect = static_cast<double>(sw) / static_cast<double>(sh);
    const double dst_aspect = static_cast<double>(dw) / static_cast<double>(dh);
    double crop_x0 = 0.0, crop_y0 = 0.0, crop_w = static_cast<double>(sw), crop_h = static_cast<double>(sh);
    if (src_aspect > dst_aspect) {
        crop_w = static_cast<double>(sh) * dst_aspect;
        crop_x0 = (static_cast<double>(sw) - crop_w) * 0.5;
    } else if (src_aspect < dst_aspect) {
        crop_h = static_cast<double>(sw) / dst_aspect;
        crop_y0 = (static_cast<double>(sh) - crop_h) * 0.5;
    }
    if (out_crop_x0) *out_crop_x0 = crop_x0 / static_cast<double>(sw);
    if (out_crop_y0) *out_crop_y0 = crop_y0 / static_cast<double>(sh);
    if (out_crop_w) *out_crop_w = crop_w / static_cast<double>(sw);
    if (out_crop_h) *out_crop_h = crop_h / static_cast<double>(sh);

    for (uint32_t dy = 0; dy < dh; ++dy) {
        const double sy = std::clamp(crop_y0 + (static_cast<double>(dy) + 0.5) * crop_h / static_cast<double>(dh) - 0.5, 0.0, static_cast<double>(sh - 1));
        const uint32_t y0 = static_cast<uint32_t>(std::floor(sy));
        const uint32_t y1 = std::min(sh - 1u, y0 + 1u);
        const double fy = sy - static_cast<double>(y0);
        for (uint32_t dx = 0; dx < dw; ++dx) {
            const double sx = std::clamp(crop_x0 + (static_cast<double>(dx) + 0.5) * crop_w / static_cast<double>(dw) - 0.5, 0.0, static_cast<double>(sw - 1));
            const uint32_t x0 = static_cast<uint32_t>(std::floor(sx));
            const uint32_t x1 = std::min(sw - 1u, x0 + 1u);
            const double fx = sx - static_cast<double>(x0);
            const uint8_t* p00 = src + (static_cast<size_t>(y0) * sw + x0) * 4u;
            const uint8_t* p10 = src + (static_cast<size_t>(y0) * sw + x1) * 4u;
            const uint8_t* p01 = src + (static_cast<size_t>(y1) * sw + x0) * 4u;
            const uint8_t* p11 = src + (static_cast<size_t>(y1) * sw + x1) * 4u;
            uint8_t* dp = out.data() + (static_cast<size_t>(dy) * dw + dx) * 4u;
            for (int c = 0; c < 4; ++c) {
                const double top = p00[c] * (1.0 - fx) + p10[c] * fx;
                const double bot = p01[c] * (1.0 - fx) + p11[c] * fx;
                dp[c] = static_cast<uint8_t>(std::clamp(std::lround(top * (1.0 - fy) + bot * fy), 0L, 255L));
            }
        }
    }
    return out;
}

bool fc_write_binary(const fs::path& p, const void* data, size_t n) {
    std::error_code ec;
    if (p.has_parent_path()) fs::create_directories(p.parent_path(), ec);
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    if (!ofs.is_open()) return false;
    ofs.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(n));
    return ofs.good();
}

std::string fc_pick_font(std::initializer_list<const char*> cands, const char* fallback) {
    for (const char* f : cands) {
        if (verify_system_font(f).installed) return f;
    }
    return fallback;
}

std::vector<std::array<double, 4>> detect_cover_face_boxes(const uint8_t* rgba, uint32_t w, uint32_t h, std::string& backend_out) {
    std::vector<std::array<double, 4>> boxes;
    if (!rgba || w < 32 || h < 32) return boxes;
    const std::string face_onnx = resolve_active_model_path("face_onnx");
    if (!face_onnx.empty() && onnx_runtime_available()) {
        std::vector<FaceBox> fbs;
        bool ok = false;
        if (detect_faces_onnx_yunet(rgba, w, h, face_onnx, fbs, ok) && ok && !fbs.empty()) {
            backend_out = "onnx_yunet";
            for (const auto& fb : fbs) boxes.push_back({fb.x, fb.y, fb.w, fb.h});
            return boxes;
        }
    }
    // Lightweight skin-tone primary face box fallback when YuNet model is not installed
    uint32_t min_x = w, max_x = 0, min_y = h, max_y = 0;
    uint64_t hits = 0;
    for (uint32_t y = 0; y < h; ++y) {
        const uint8_t* row = rgba + static_cast<size_t>(y) * w * 4u;
        for (uint32_t x = 0; x < w; ++x) {
            const uint8_t r = row[x * 4u], g = row[x * 4u + 1u], b = row[x * 4u + 2u];
            const double yl = 0.299 * r + 0.587 * g + 0.114 * b;
            const double cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
            const double cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
            if (yl >= 52.0 && yl <= 245.0 && cb >= 78.0 && cb <= 126.0 && cr >= 134.0 && cr <= 174.0) {
                ++hits;
                min_x = std::min(min_x, x); max_x = std::max(max_x, x);
                min_y = std::min(min_y, y); max_y = std::max(max_y, y);
            }
        }
    }
    const double frac = static_cast<double>(hits) / static_cast<double>(std::max<uint32_t>(1, w * h));
    if (frac >= 0.02 && max_x > min_x && max_y > min_y) {
        const double bw = static_cast<double>(max_x - min_x + 1u) / static_cast<double>(w);
        const double bh = static_cast<double>(max_y - min_y + 1u) / static_cast<double>(h);
        if (bw >= 0.07 && bh >= 0.12 && bw <= 0.75) {
            backend_out = "skin_heuristic";
            boxes.push_back({
                static_cast<double>(min_x) / static_cast<double>(w),
                static_cast<double>(min_y) / static_cast<double>(h),
                bw, bh
            });
            return boxes;
        }
    }
    backend_out = "none";
    return boxes;
}

// Applies warm gold-to-amber vertical gradient tint to bright foreground glyphs while keeping dark outline crisp.
void tint_viral_gradient_headline(std::vector<uint8_t>& layer, uint32_t w, uint32_t h) {
    uint32_t min_y = h, max_y = 0;
    for (uint32_t y = 0; y < h; ++y) {
        const uint8_t* row = layer.data() + static_cast<size_t>(y) * w * 4u;
        for (uint32_t x = 0; x < w; ++x) {
            if (row[x * 4u + 3u] > 40 && row[x * 4u] > 180) {
                min_y = std::min(min_y, y);
                max_y = std::max(max_y, y);
            }
        }
    }
    if (max_y <= min_y) return;
    const double span = static_cast<double>(max_y - min_y);
    for (uint32_t y = min_y; y <= max_y; ++y) {
        const double t = static_cast<double>(y - min_y) / span;
        // Top: creamy white-gold (255, 252, 214) -> Bottom: rich tangerine gold (255, 178, 38)
        const double tr = 1.0;
        const double tg = 0.99 - 0.29 * t;
        const double tb = 0.84 - 0.69 * t;
        uint8_t* row = layer.data() + static_cast<size_t>(y) * w * 4u;
        for (uint32_t x = 0; x < w; ++x) {
            uint8_t* px = row + x * 4u;
            if (px[3] > 20 && px[0] > 120 && px[1] > 120 && px[2] > 120) {
                px[0] = static_cast<uint8_t>(std::clamp(std::lround(px[0] * tr), 0L, 255L));
                px[1] = static_cast<uint8_t>(std::clamp(std::lround(px[1] * tg), 0L, 255L));
                px[2] = static_cast<uint8_t>(std::clamp(std::lround(px[2] * tb), 0L, 255L));
            }
        }
    }
}

void draw_placeholder_gradient(std::vector<uint8_t>& rgba, uint32_t w, uint32_t h, int variant) {
    rgba.resize(static_cast<size_t>(w) * h * 4u);
    for (uint32_t y = 0; y < h; ++y) {
        const double fy = static_cast<double>(y) / static_cast<double>(std::max<uint32_t>(1, h - 1));
        for (uint32_t x = 0; x < w; ++x) {
            const double fx = static_cast<double>(x) / static_cast<double>(std::max<uint32_t>(1, w - 1));
            uint8_t* px = rgba.data() + (static_cast<size_t>(y) * w + x) * 4u;
            px[0] = static_cast<uint8_t>(26 + ((variant * 23) % 45) + 52 * fx);
            px[1] = static_cast<uint8_t>(32 + ((variant * 19) % 38) + 38 * fy);
            px[2] = static_cast<uint8_t>(48 + 64 * (1.0 - fy));
            px[3] = 255;
        }
    }
}

} // namespace

nlohmann::json McpEngine::handle_delivery_covers_v31_locked(
    const nlohmann::json& args,
    const Project& p,
    const std::function<void(std::vector<uint8_t>&, uint32_t, uint32_t, const std::string&, const std::string&, const std::string&, const std::string&)>& draw_plaque_fn
) {
    fs::path out_dir;
    const std::string req_dir = trim_str(args.value("output_dir", ""));
    if (!req_dir.empty()) out_dir = utf8_to_path(req_dir);
    else if (!project_file_path_.empty()) out_dir = utf8_to_path(project_file_path_).parent_path() / "covers";
    else out_dir = utf8_to_path(ai_cache_root()) / "Exports" / "covers";
    std::error_code ec;
    fs::create_directories(out_dir, ec);

    std::string title = trim_str(args.value("title", ""));
    if (title.empty()) title = path_to_utf8(utf8_to_path(project_title_).stem());
    if (title.empty()) title = "DirectCut 本地原生交付";
    const std::string subtitle = trim_str(args.value("subtitle", "全本地原生渲染 · 帧级卡点交付"));
    const std::string subtitle_en = trim_str(args.value("cover_subtitle_en", ""));
    const std::string cover_style = to_lower(trim_str(args.value("cover_style", "classic_plaque")));
    const bool viral_mode = (cover_style == "viral_gradient");
    const bool face_avoidance = args.value("face_avoidance", true);

    std::string vtext = trim_str(args.value("vertical_text", ""));
    if (vtext.empty()) {
        size_t cnt = 0, i = 0;
        while (i < title.size() && cnt < 6) {
            const unsigned char b = static_cast<unsigned char>(title[i]);
            const size_t len = (b < 0x80u) ? 1u : (((b & 0xF8u) == 0xF0u) ? 4u : (((b & 0xF0u) == 0xE0u) ? 3u : 2u));
            const std::string cp = title.substr(i, std::min(len, title.size() - i));
            i += cp.size();
            if (cp != " " && cp != "\t") { vtext += cp; ++cnt; }
        }
        if (vtext.empty()) vtext = "全本地卡点";
    }
    const std::string seal = trim_str(args.value("seal_text", "原创"));
    std::string style_id = to_lower(trim_str(args.value("plaque_style", "xuan_paper")));
    if (style_id != "xuan_paper" && style_id != "dark_gold" && style_id != "minimal_ink") style_id = "xuan_paper";

    uint32_t hero_w = 1280, hero_h = 720;
    double hero_t = std::max(0.0, opt_num(args, "hero_time_sec").value_or(0.5));
    std::vector<uint8_t> hero_rgba;
    bool used_timeline = false;
    if (!p.clips.empty()) {
        Project hero_proj = p;
        if (hero_proj.captions.has_value()) hero_proj.captions->hidden = true;
        const std::string ov_track = to_upper(trim_str(args.value("overlay_track", "V2")));
        if (ov_track.size() >= 2 && ov_track[0] == 'V') {
            int v_idx = 0;
            try { v_idx = std::stoi(ov_track.substr(1)); } catch (...) { v_idx = 0; }
            if (v_idx >= 2 && v_idx <= static_cast<int>(hero_proj.video_tracks.size())) {
                hero_proj.video_tracks[static_cast<size_t>(v_idx - 1)].hidden = true;
            }
        }
        const double dur = hero_proj.duration();
        if (dur > 0.05) hero_t = std::clamp(hero_t, 0.0, std::max(0.0, dur - 0.04));
        const double aspect = static_cast<double>(std::max(1, hero_proj.width)) / static_cast<double>(std::max(1, hero_proj.height));
        if (aspect >= 1.0) {
            hero_w = 1280;
            hero_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(1280.0 / aspect)) / 2u) * 2u);
        } else {
            hero_h = 1280;
            hero_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(1280.0 * aspect)) / 2u) * 2u);
        }
        hero_rgba = render_project_frame(hero_proj, hero_t, hero_w, hero_h, decoders_, gpu_);
        if (hero_rgba.size() == static_cast<size_t>(hero_w) * hero_h * 4u) used_timeline = true;
    }
    if (!used_timeline) draw_placeholder_gradient(hero_rgba, hero_w, hero_h, 0);

    std::string face_backend = "disabled";
    std::vector<std::array<double, 4>> hero_faces;
    if (face_avoidance) {
        hero_faces = detect_cover_face_boxes(hero_rgba.data(), hero_w, hero_h, face_backend);
    }

    std::vector<std::string> ratios;
    if (args.contains("ratios") && args["ratios"].is_array() && !args["ratios"].empty()) {
        for (const auto& rj : args["ratios"]) {
            if (rj.is_string()) {
                const std::string rs = trim_str(rj.get<std::string>());
                if (rs == "3:4" || rs == "4:3" || rs == "16:9") ratios.push_back(rs);
            }
        }
    }
    if (ratios.empty()) ratios = {"3:4", "4:3", "16:9"};

    const std::string font_sans = fc_pick_font({"Microsoft YaHei", "Noto Sans SC", "PingFang SC", "SimHei"}, "Microsoft YaHei");
    nlohmann::json covers_arr = nlohmann::json::array();
    std::unordered_map<std::string, std::string> cover_by_ratio;

    for (const auto& ratio : ratios) {
        uint32_t cw = 1600, ch = 900;
        std::string fname = "cover_16x9.png";
        if (ratio == "3:4") { cw = 1080; ch = 1440; fname = "cover_3x4.png"; }
        else if (ratio == "4:3") { cw = 1440; ch = 1080; fname = "cover_4x3.png"; }

        double cx0 = 0.0, cy0 = 0.0, cw_n = 1.0, ch_n = 1.0;
        auto canvas = fc_resize_cover_crop(hero_rgba.data(), hero_w, hero_h, cw, ch, &cx0, &cy0, &cw_n, &ch_n);

        // Project detected faces into cropped canvas space to pick a non-occluding title band
        bool face_hits_bottom = false;
        bool face_hits_top = false;
        for (const auto& fb : hero_faces) {
            const double fy0 = (fb[1] - cy0) / std::max(1e-4, ch_n);
            const double fy1 = (fb[1] + fb[3] - cy0) / std::max(1e-4, ch_n);
            if (fy1 >= 0.68 && fy0 <= 0.96) face_hits_bottom = true;
            if (fy0 <= 0.30 && fy1 >= 0.05) face_hits_top = true;
        }
        const bool place_top = face_avoidance && face_hits_bottom && !face_hits_top;
        const double title_y = place_top ? 0.16 : ((ratio == "3:4") ? 0.81 : 0.80);
        const double sub_y = place_top ? 0.245 : ((ratio == "3:4") ? 0.895 : 0.90);

        // Scrim behind title zone (top or bottom according to face avoidance)
        if (place_top) {
            const uint32_t scrim_h = static_cast<uint32_t>(ch * 0.36);
            for (uint32_t y = 0; y < scrim_h; ++y) {
                const float t = 1.0f - static_cast<float>(y) / static_cast<float>(std::max<uint32_t>(1, scrim_h));
                const uint8_t a = static_cast<uint8_t>(std::clamp(std::lround(t * t * 210.0f), 0L, 218L));
                for (uint32_t x = 0; x < cw; ++x) {
                    fc_blend_px(canvas.data() + (static_cast<size_t>(y) * cw + x) * 4u, 8, 10, 14, a);
                }
            }
        } else {
            const uint32_t scrim_y0 = static_cast<uint32_t>(ch * 0.56);
            for (uint32_t y = scrim_y0; y < ch; ++y) {
                const float t = static_cast<float>(y - scrim_y0) / static_cast<float>(std::max<uint32_t>(1, ch - scrim_y0));
                const uint8_t a = static_cast<uint8_t>(std::clamp(std::lround(t * t * 212.0f), 0L, 220L));
                for (uint32_t x = 0; x < cw; ++x) {
                    fc_blend_px(canvas.data() + (static_cast<size_t>(y) * cw + x) * 4u, 8, 10, 14, a);
                }
            }
        }

        if (!viral_mode && draw_plaque_fn) {
            draw_plaque_fn(canvas, cw, ch, vtext, seal, "", style_id);
        }

        // Headline typography
        {
            TextStyle ts;
            ts.text = title;
            ts.font_name = font_sans;
            ts.bold = true;
            ts.size = viral_mode ? ((ratio == "3:4") ? 96.0 : 104.0) : ((ratio == "3:4") ? 76.0 : 84.0);
            ts.color = RGBA::white();
            ts.x = 0.50;
            ts.y = title_y;
            ts.outline = TextOutline{true, RGBA{0.04, 0.04, 0.06, 0.96}, viral_mode ? 9.5 : 5.0};
            ts.shadow = TextShadow{true, RGBA::black(), 0.85, viral_mode ? 20.0 : 16.0, viral_mode ? 8.0 : 6.0};
            auto layer = render_text_layer_rgba(ts, cw, ch);
            if (layer.size() == static_cast<size_t>(cw) * ch * 4u) {
                if (viral_mode) tint_viral_gradient_headline(layer, cw, ch);
                fc_blit_over(canvas, cw, ch, layer, cw, ch, 0, 0);
            }
        }

        const std::string eff_sub = (viral_mode && !subtitle_en.empty()) ? subtitle_en : subtitle;
        if (!eff_sub.empty()) {
            TextStyle ss;
            ss.text = eff_sub;
            ss.font_name = font_sans;
            ss.bold = viral_mode;
            ss.size = (ratio == "3:4") ? 36.0 : 40.0;
            ss.color = viral_mode ? RGBA{1.0, 1.0, 1.0, 0.98} : RGBA{0.96, 0.88, 0.68, 0.96};
            ss.x = 0.50;
            ss.y = sub_y;
            ss.outline = TextOutline{viral_mode, RGBA{0.05, 0.05, 0.08, 0.9}, 3.0};
            ss.background = TextBackground{true, RGBA{0.06, 0.06, 0.08, 1.0}, viral_mode ? 0.72 : 0.62, 24.0, 10.0, 14.0};
            const auto layer = render_text_layer_rgba(ss, cw, ch);
            if (layer.size() == static_cast<size_t>(cw) * ch * 4u) {
                fc_blit_over(canvas, cw, ch, layer, cw, ch, 0, 0);
            }
        }

        const auto png = encode_rgba_to_png(canvas.data(), cw, ch);
        if (png.empty()) throw ToolError("Failed to encode cover PNG for ratio " + ratio);
        const fs::path fp = out_dir / fname;
        if (!fc_write_binary(fp, png.data(), png.size())) throw ToolError("Failed to write cover PNG: " + path_to_generic_utf8(fp));
        const std::string saved_p = path_to_generic_utf8(fp);
        cover_by_ratio[ratio] = saved_p;
        covers_arr.push_back({
            {"ratio", ratio}, {"width", cw}, {"height", ch}, {"bytes", png.size()},
            {"path", saved_p}, {"title_y", round3(title_y)}, {"face_avoided_to_top", place_top}
        });
    }

    std::vector<std::string> tags;
    if (args.contains("tags") && args["tags"].is_array()) {
        for (const auto& tj : args["tags"]) {
            if (tj.is_string() && !trim_str(tj.get<std::string>()).empty()) tags.push_back(trim_str(tj.get<std::string>()));
        }
    }
    if (tags.empty()) tags = {"AI视频", "本地工作流", "DirectCut"};

    const std::string c34 = cover_by_ratio.count("3:4") ? cover_by_ratio["3:4"] : "";
    const std::string c43 = cover_by_ratio.count("4:3") ? cover_by_ratio["4:3"] : "";
    const std::string c169 = cover_by_ratio.count("16:9") ? cover_by_ratio["16:9"] : "";
    nlohmann::json drafts = {
        {"title", title}, {"subtitle", subtitle}, {"cover_style", viral_mode ? "viral_gradient" : "classic_plaque"}, {"tags", tags},
        {"platforms", {
            {"douyin", {{"preferred_cover_ratio", "3:4"}, {"cover_path", c34}, {"alt_cover_path", c43}, {"title", title}, {"caption", title + " — " + subtitle}}},
            {"xiaohongshu", {{"preferred_cover_ratio", "3:4"}, {"cover_path", c34}, {"title", title}, {"caption", title + "\n" + subtitle}}},
            {"bilibili", {{"preferred_cover_ratio", "16:9"}, {"cover_path", c169}, {"alt_cover_path", c43}, {"title", title}, {"caption", subtitle}}},
            {"x_twitter", {{"preferred_cover_ratio", "16:9"}, {"cover_path", c169}, {"text", title + " | " + subtitle}}}
        }}
    };
    const fs::path drafts_fp = out_dir / "platform_publish_drafts.json";
    const std::string drafts_str = drafts.dump(2);
    if (!fc_write_binary(drafts_fp, drafts_str.data(), drafts_str.size())) throw ToolError("Failed to write platform_publish_drafts.json");

    nlohmann::json faces_j = nlohmann::json::array();
    for (const auto& fb : hero_faces) {
        faces_j.push_back({{"x", round3(fb[0])}, {"y", round3(fb[1])}, {"w", round3(fb[2])}, {"h", round3(fb[3])}});
    }

    return json_content({
        {"ok", true},
        {"action", "generate_covers"},
        {"cover_style", viral_mode ? "viral_gradient" : "classic_plaque"},
        {"face_avoidance", face_avoidance},
        {"face_detector_backend", face_backend},
        {"face_boxes", std::move(faces_j)},
        {"output_dir", path_to_generic_utf8(out_dir)},
        {"hero_time_sec", round3(hero_t)},
        {"used_timeline_frame", used_timeline},
        {"cover_count", covers_arr.size()},
        {"covers", std::move(covers_arr)},
        {"publish_drafts_path", path_to_generic_utf8(drafts_fp)}
    });
}

nlohmann::json McpEngine::handle_delivery_flashcard_v31_locked(const nlohmann::json& args, const Project& p) {
    constexpr uint32_t kSize = 1440;
    const std::string layout = (to_lower(trim_str(args.value("flashcard_layout", "1x4"))) == "2x2") ? "2x2" : "1x4";

    fs::path out_file;
    const std::string explicit_p = trim_str(args.value("output_path", ""));
    if (!explicit_p.empty()) {
        out_file = utf8_to_path(explicit_p);
    } else {
        fs::path out_dir = !trim_str(args.value("output_dir", "")).empty()
            ? utf8_to_path(trim_str(args.value("output_dir", "")))
            : (!project_file_path_.empty() ? utf8_to_path(project_file_path_).parent_path() / "covers"
                                           : utf8_to_path(ai_cache_root()) / "Exports" / "covers");
        out_file = out_dir / "comment_flashcard_1x1.png";
    }
    std::error_code ec;
    if (out_file.has_parent_path()) fs::create_directories(out_file.parent_path(), ec);

    std::string title = trim_str(args.value("title", ""));
    if (title.empty()) title = path_to_utf8(utf8_to_path(project_title_).stem());
    if (title.empty()) title = "双语高频句 · 收藏跟读卡";

    struct PanelSpec { double time = 0.0; std::string primary; std::string secondary; };
    std::vector<PanelSpec> panels;

    if (args.contains("flashcard_lines") && args["flashcard_lines"].is_array()) {
        for (const auto& item : args["flashcard_lines"]) {
            if (!item.is_object()) continue;
            PanelSpec ps;
            ps.time = std::max(0.0, opt_num(item, "time").value_or(-1.0));
            ps.primary = trim_str(item.value("en", item.value("text", "")));
            ps.secondary = trim_str(item.value("zh", item.value("second", "")));
            panels.push_back(std::move(ps));
            if (panels.size() >= 4) break;
        }
    }

    // Pull caption midpoints from project.captions if caller did not supply 4 explicit lines
    const auto proj_cues = collect_project_export_cues(p, true);
    const double proj_dur = std::max(0.4, p.duration());
    if (panels.empty() && !proj_cues.empty()) {
        const size_t n = proj_cues.size();
        for (size_t k = 0; k < 4; ++k) {
            const size_t idx = (n <= 4) ? std::min(k, n - 1) : ((k * (n - 1)) / 3u);
            const auto& cue = proj_cues[idx];
            PanelSpec ps;
            ps.time = 0.5 * (cue.start + cue.end);
            ps.primary = cue.text;
            if (p.captions.has_value() && p.captions->style.bilingual_lines.has_value()) {
                auto it = p.captions->style.bilingual_lines->find(cue.text);
                if (it != p.captions->style.bilingual_lines->end()) ps.secondary = it->second;
            }
            panels.push_back(std::move(ps));
        }
    }

    // Override explicit flashcard_times if supplied, or pad to exactly 4 evenly distributed panels
    if (args.contains("flashcard_times") && args["flashcard_times"].is_array()) {
        size_t ti = 0;
        for (const auto& tv : args["flashcard_times"]) {
            if (!tv.is_number() || ti >= 4) continue;
            if (ti >= panels.size()) panels.push_back({std::max(0.0, tv.get<double>()), "", ""});
            else panels[ti].time = std::max(0.0, tv.get<double>());
            ++ti;
        }
    }
    while (panels.size() < 4) {
        const double frac = (static_cast<double>(panels.size()) + 0.5) / 4.0;
        panels.push_back({std::clamp(proj_dur * frac, 0.0, std::max(0.0, proj_dur - 0.04)), "", ""});
    }
    for (size_t i = 0; i < 4; ++i) {
        if (panels[i].time < 0.0) {
            panels[i].time = std::clamp(proj_dur * ((static_cast<double>(i) + 0.5) / 4.0), 0.0, std::max(0.0, proj_dur - 0.04));
        }
    }

    // Deep slate card background
    std::vector<uint8_t> canvas(static_cast<size_t>(kSize) * kSize * 4u, 255);
    for (uint32_t y = 0; y < kSize; ++y) {
        for (uint32_t x = 0; x < kSize; ++x) {
            uint8_t* px = canvas.data() + (static_cast<size_t>(y) * kSize + x) * 4u;
            px[0] = 16; px[1] = 18; px[2] = 24; px[3] = 255;
        }
    }

    const std::string font_sans = fc_pick_font({"Microsoft YaHei", "Noto Sans SC", "PingFang SC", "SimHei"}, "Microsoft YaHei");

    // Top header banner (height 118px)
    fc_fill_rect(canvas, kSize, kSize, 0, 0, static_cast<int>(kSize), 118, 24, 28, 38, 255);
    fc_fill_rect(canvas, kSize, kSize, 0, 114, static_cast<int>(kSize), 4, 245, 190, 66, 255);
    {
        TextStyle hdr;
        hdr.text = title;
        hdr.font_name = font_sans;
        hdr.bold = true;
        hdr.size = 44.0;
        hdr.color = RGBA{1.0, 0.94, 0.72, 1.0};
        hdr.x = 0.50;
        hdr.y = 0.036;
        const auto hl = render_text_layer_rgba(hdr, kSize, kSize);
        if (hl.size() == canvas.size()) fc_blit_over(canvas, kSize, kSize, hl, kSize, kSize, 0, 0);
    }

    // Render clean timeline frame without captions so flashcard typography stays ultra-crisp
    Project clean_p = p;
    if (clean_p.captions.has_value()) clean_p.captions->hidden = true;
    const uint32_t render_w = 960;
    const uint32_t render_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(960.0 * std::max(1, p.height) / std::max(1, p.width))) / 2u) * 2u);

    nlohmann::json panels_j = nlohmann::json::array();
    for (size_t i = 0; i < 4; ++i) {
        int px0 = 28, py0 = 136, pw = 1384, ph = 304;
        if (layout == "1x4") {
            pw = 1384; ph = 304;
            px0 = 28;
            py0 = 136 + static_cast<int>(i) * (ph + 20);
        } else {
            pw = 682; ph = 620;
            px0 = 28 + static_cast<int>(i % 2) * (pw + 20);
            py0 = 136 + static_cast<int>(i / 2) * (ph + 20);
        }

        std::vector<uint8_t> frame;
        if (!clean_p.clips.empty()) {
            frame = render_project_frame(clean_p, panels[i].time, render_w, render_h, decoders_, gpu_);
        }
        if (frame.size() != static_cast<size_t>(render_w) * render_h * 4u) {
            draw_placeholder_gradient(frame, render_w, render_h, static_cast<int>(i + 1));
        }

        auto cropped = fc_resize_cover_crop(frame.data(), render_w, render_h, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph));

        // Bottom gradient scrim for bilingual text legibility
        const int scrim_h = static_cast<int>(ph * 0.50);
        for (int y = ph - scrim_h; y < ph; ++y) {
            const float t = static_cast<float>(y - (ph - scrim_h)) / static_cast<float>(std::max(1, scrim_h));
            const uint8_t a = static_cast<uint8_t>(std::clamp(std::lround(t * 218.0f), 0L, 224L));
            for (int x = 0; x < pw; ++x) {
                fc_blend_px(cropped.data() + (static_cast<size_t>(y) * pw + x) * 4u, 6, 8, 12, a);
            }
        }

        // Index badge top-left of panel (render centered inside dedicated 76x46 tile)
        constexpr uint32_t kBw = 76, kBh = 46;
        fc_fill_rect(cropped, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), 18, 16, static_cast<int>(kBw), static_cast<int>(kBh), 245, 190, 66, 242);
        {
            TextStyle bdg;
            bdg.text = "0" + std::to_string(i + 1);
            bdg.font_name = font_sans;
            bdg.bold = true;
            bdg.size = 640.0;
            bdg.color = RGBA{0.08, 0.08, 0.10, 1.0};
            bdg.x = 0.50;
            bdg.y = 0.48;
            const auto bl = render_text_layer_rgba(bdg, kBw, kBh);
            if (bl.size() == static_cast<size_t>(kBw) * kBh * 4u) {
                fc_blit_over(cropped, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), bl, kBw, kBh, 18, 16);
            }
        }

        // Bilingual cue text inside panel (scaled to panel short edge so text is bold & mobile-readable)
        if (!panels[i].primary.empty()) {
            TextStyle p1;
            p1.text = panels[i].primary;
            p1.font_name = font_sans;
            p1.bold = true;
            p1.size = (layout == "1x4") ? 136.0 : 78.0;
            p1.color = RGBA::white();
            p1.x = 0.50;
            p1.y = panels[i].secondary.empty() ? 0.80 : 0.65;
            p1.outline = TextOutline{true, RGBA::black(), (layout == "1x4") ? 11.0 : 7.0};
            p1.shadow = TextShadow{true, RGBA::black(), 0.82, 14.0, 5.0};
            const auto l1 = render_text_layer_rgba(p1, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph));
            if (l1.size() == cropped.size()) fc_blit_over(cropped, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), l1, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), 0, 0);
        }
        if (!panels[i].secondary.empty()) {
            TextStyle p2;
            p2.text = panels[i].secondary;
            p2.font_name = font_sans;
            p2.bold = true;
            p2.size = (layout == "1x4") ? 98.0 : 58.0;
            p2.color = RGBA{1.0, 0.91, 0.54, 1.0};
            p2.x = 0.50;
            p2.y = 0.85;
            p2.outline = TextOutline{true, RGBA::black(), (layout == "1x4") ? 8.5 : 5.5};
            const auto l2 = render_text_layer_rgba(p2, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph));
            if (l2.size() == cropped.size()) fc_blit_over(cropped, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), l2, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), 0, 0);
        }

        // Subtle gold border + blit panel onto 1440x1440 canvas
        fc_fill_rect(canvas, kSize, kSize, px0 - 2, py0 - 2, pw + 4, ph + 4, 245, 190, 66, 90);
        fc_blit_over(canvas, kSize, kSize, cropped, static_cast<uint32_t>(pw), static_cast<uint32_t>(ph), px0, py0);

        panels_j.push_back({
            {"index", i + 1},
            {"time", round3(panels[i].time)},
            {"en", panels[i].primary},
            {"zh", panels[i].secondary}
        });
    }

    const auto png = encode_rgba_to_png(canvas.data(), kSize, kSize);
    if (png.empty()) throw ToolError("Failed to encode 1440x1440 flashcard PNG.");
    if (!fc_write_binary(out_file, png.data(), png.size())) {
        throw ToolError("Failed to write flashcard PNG: " + path_to_generic_utf8(out_file));
    }

    return json_content({
        {"ok", true},
        {"action", "generate_flashcard"},
        {"layout", layout},
        {"width", kSize},
        {"height", kSize},
        {"bytes", png.size()},
        {"path", path_to_generic_utf8(out_file)},
        {"panels", std::move(panels_j)}
    });
}

} // namespace directcut
