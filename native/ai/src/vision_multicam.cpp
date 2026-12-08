#include "directcut/vision_multicam.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <ctime>
#include <iomanip>
#include <numeric>
#include <sstream>
#include <stack>

extern "C" {
#include <libavformat/avformat.h>
#include <libavutil/dict.h>
}

namespace directcut {

namespace {

inline double luma_u8(const uint8_t* px) {
    return (0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]) / 255.0;
}

/// Lightweight clean-room YCbCr skin-cluster bounding-box detector (zero external deps) for safe-zone / auto-reframe.
std::vector<FaceBox> detect_skin_face_boxes_rgba(const uint8_t* rgba, uint32_t width, uint32_t height) {
    std::vector<FaceBox> boxes;
    if (!rgba || width < 16 || height < 16) return boxes;

    constexpr int GW = 64;
    constexpr int GH = 36;
    std::array<uint8_t, GW * GH> skin{};
    for (int gy = 0; gy < GH; ++gy) {
        const uint32_t y0 = static_cast<uint32_t>((static_cast<uint64_t>(gy) * height) / GH);
        const uint32_t y1 = std::max(y0 + 1, static_cast<uint32_t>((static_cast<uint64_t>(gy + 1) * height) / GH));
        for (int gx = 0; gx < GW; ++gx) {
            const uint32_t x0 = static_cast<uint32_t>((static_cast<uint64_t>(gx) * width) / GW);
            const uint32_t x1 = std::max(x0 + 1, static_cast<uint32_t>((static_cast<uint64_t>(gx + 1) * width) / GW));
            int skin_cnt = 0;
            int total = 0;
            for (uint32_t y = y0; y < y1; y += std::max<uint32_t>(1, (y1 - y0) / 3)) {
                for (uint32_t x = x0; x < x1; x += std::max<uint32_t>(1, (x1 - x0) / 3)) {
                    const uint8_t* p = rgba + (static_cast<size_t>(y) * width + x) * 4;
                    const double r = p[0], g = p[1], b = p[2];
                    const double Y  =  0.299 * r + 0.587 * g + 0.114 * b;
                    const double Cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
                    const double Cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
                    if (Y > 55.0 && Y < 235.0 && Cb >= 77.0 && Cb <= 127.0 && Cr >= 133.0 && Cr <= 173.0 && r > g && r > b) {
                        ++skin_cnt;
                    }
                    ++total;
                }
            }
            if (total > 0 && skin_cnt * 2 >= total) {
                skin[static_cast<size_t>(gy * GW + gx)] = 1;
            }
        }
    }

    // Connected components (4-connected BFS) to extract plausible face/head regions.
    std::array<uint8_t, GW * GH> visited{};
    for (int gy = 0; gy < GH; ++gy) {
        for (int gx = 0; gx < GW; ++gx) {
            const size_t idx = static_cast<size_t>(gy * GW + gx);
            if (!skin[idx] || visited[idx]) continue;
            std::vector<std::pair<int, int>> q;
            q.push_back({gx, gy});
            visited[idx] = 1;
            int minx = gx, maxx = gx, miny = gy, maxy = gy;
            size_t head = 0;
            while (head < q.size()) {
                auto [cx, cy] = q[head++];
                minx = std::min(minx, cx); maxx = std::max(maxx, cx);
                miny = std::min(miny, cy); maxy = std::max(maxy, cy);
                static constexpr int kDx[4] = {1, -1, 0, 0};
                static constexpr int kDy[4] = {0, 0, 1, -1};
                for (int d = 0; d < 4; ++d) {
                    const int nx = cx + kDx[d], ny = cy + kDy[d];
                    if (nx < 0 || nx >= GW || ny < 0 || ny >= GH) continue;
                    const size_t ni = static_cast<size_t>(ny * GW + nx);
                    if (skin[ni] && !visited[ni]) {
                        visited[ni] = 1;
                        q.push_back({nx, ny});
                    }
                }
            }
            const int bw = maxx - minx + 1;
            const int bh = maxy - miny + 1;
            const double fill = static_cast<double>(q.size()) / std::max(1, bw * bh);
            const double nw = static_cast<double>(bw) / GW;
            const double nh = static_cast<double>(bh) / GH;
            const double aspect = (nw * width) / std::max(1.0, nh * height);
            if (q.size() >= 6 && nw >= 0.04 && nh >= 0.06 && nw <= 0.65 && nh <= 0.75 && fill >= 0.40 && aspect >= 0.45 && aspect <= 2.2) {
                FaceBox fb;
                fb.x = static_cast<double>(minx) / GW;
                fb.y = static_cast<double>(miny) / GH;
                fb.w = nw;
                fb.h = nh;
                fb.score = std::min(1.0, fill * 1.15);
                boxes.push_back(fb);
            }
        }
    }
    std::sort(boxes.begin(), boxes.end(), [](const FaceBox& a, const FaceBox& b) {
        return (a.w * a.h) > (b.w * b.h);
    });
    if (boxes.size() > 8) boxes.resize(8);
    return boxes;
}

std::string classify_region(double cx, double cy) {
    const char* row = (cy < 0.34) ? "top" : ((cy > 0.66) ? "bottom" : "middle");
    const char* col = (cx < 0.34) ? "left" : ((cx > 0.66) ? "right" : "center");
    if (std::string(row) == "middle" && std::string(col) == "center") return "center";
    return std::string(row) + "_" + col;
}

double rect_iou(const SafeZoneRect& a, const SafeZoneRect& b) {
    const double ix0 = std::max(a.x, b.x);
    const double iy0 = std::max(a.y, b.y);
    const double ix1 = std::min(a.x + a.w, b.x + b.w);
    const double iy1 = std::min(a.y + a.h, b.y + b.h);
    if (ix1 <= ix0 || iy1 <= iy0) return 0.0;
    const double inter = (ix1 - ix0) * (iy1 - iy0);
    const double uni = a.area + b.area - inter;
    return uni > 1e-9 ? inter / uni : 0.0;
}

void rgba_to_gray(const uint8_t* rgba, uint32_t w, uint32_t h, std::vector<uint8_t>& gray) {
    gray.resize(static_cast<size_t>(w) * h);
    for (size_t i = 0; i < static_cast<size_t>(w) * h; ++i) {
        const uint8_t* p = rgba + i * 4;
        const int g = static_cast<int>(std::lround(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]));
        gray[i] = static_cast<uint8_t>(std::clamp(g, 0, 255));
    }
}

double compute_ncc_patch(
    const std::vector<float>& tpl_zm,
    double tpl_norm,
    int tw,
    int th,
    const uint8_t* img,
    int iw,
    int ih,
    int x0,
    int y0
) {
    if (x0 < 0 || y0 < 0 || x0 + tw > iw || y0 + th > ih || tpl_norm < 1e-6) return -1.0;
    const int n = tw * th;
    double sum = 0.0;
    for (int dy = 0; dy < th; ++dy) {
        const uint8_t* row = img + static_cast<size_t>(y0 + dy) * iw + x0;
        for (int dx = 0; dx < tw; ++dx) sum += row[dx];
    }
    const double mean = sum / static_cast<double>(n);

    double dot = 0.0;
    double img_sq = 0.0;
    size_t idx = 0;
    for (int dy = 0; dy < th; ++dy) {
        const uint8_t* row = img + static_cast<size_t>(y0 + dy) * iw + x0;
        for (int dx = 0; dx < tw; ++dx, ++idx) {
            const double v = static_cast<double>(row[dx]) - mean;
            dot += v * tpl_zm[idx];
            img_sq += v * v;
        }
    }
    const double denom = tpl_norm * std::sqrt(img_sq);
    return (denom > 1e-6) ? (dot / denom) : -1.0;
}

std::optional<double> parse_smpte_timecode_sec(const std::string& tc, double fps) {
    int hh = 0, mm = 0, ss = 0, ff = 0;
    char s1 = 0, s2 = 0, s3 = 0;
    std::istringstream iss(tc);
    if (!(iss >> hh >> s1 >> mm >> s2 >> ss >> s3 >> ff)) return std::nullopt;
    if (hh < 0 || mm < 0 || mm >= 60 || ss < 0 || ss >= 60 || ff < 0) return std::nullopt;
    const double eff_fps = (fps > 1.0 && fps < 240.0) ? fps : 30.0;
    return hh * 3600.0 + mm * 60.0 + ss + static_cast<double>(ff) / eff_fps;
}

std::optional<double> parse_iso8601_utc_epoch(const std::string& iso) {
    // Parse YYYY-MM-DDTHH:MM:SS(.fff)Z
    if (iso.size() < 19) return std::nullopt;
    int Y = 0, M = 0, D = 0, h = 0, m = 0, s = 0;
    char c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0;
    std::istringstream iss(iso);
    if (!(iss >> Y >> c1 >> M >> c2 >> D >> c3 >> h >> c4 >> m >> c5 >> s)) return std::nullopt;
    if (c1 != '-' || c2 != '-' || c4 != ':' || c5 != ':') return std::nullopt;
    double frac = 0.0;
    if (iss.peek() == '.') {
        iss >> frac;
    }
    std::tm tm_utc{};
    tm_utc.tm_year = Y - 1900;
    tm_utc.tm_mon = M - 1;
    tm_utc.tm_mday = D;
    tm_utc.tm_hour = h;
    tm_utc.tm_min = m;
    tm_utc.tm_sec = s;
#ifdef _WIN32
    const time_t ep = _mkgmtime(&tm_utc);
#else
    const time_t ep = timegm(&tm_utc);
#endif
    if (ep < 0) return std::nullopt;
    return static_cast<double>(ep) + frac;
}

} // namespace

// ============================================================================
// 1. 18x32 Occupancy Grid & Monotonic-Stack Largest Empty Rectangle Safe Zones
// ============================================================================

SafeZoneAnalysis analyze_frame_safe_zones(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::vector<FaceBox>& extra_occupied,
    bool include_saliency_clutter
) {
    SafeZoneAnalysis out;
    out.grid.fill(0);
    constexpr int R = SafeZoneAnalysis::kGridRows; // 18
    constexpr int C = SafeZoneAnalysis::kGridCols; // 32

    // 1. Collect detected faces + caller-supplied occupied boxes
    if (rgba && width >= 16 && height >= 16) {
        out.occupied_boxes = detect_skin_face_boxes_rgba(rgba, width, height);
    }
    for (const auto& eb : extra_occupied) {
        if (eb.w > 1e-4 && eb.h > 1e-4) out.occupied_boxes.push_back(eb);
    }

    // 2. Mark occupied boxes (with 1-cell margin for clean breathing room)
    for (const auto& b : out.occupied_boxes) {
        const int c0 = std::clamp(static_cast<int>(std::floor(b.x * C)) - 1, 0, C - 1);
        const int c1 = std::clamp(static_cast<int>(std::ceil((b.x + b.w) * C)), 0, C - 1);
        const int r0 = std::clamp(static_cast<int>(std::floor(b.y * R)) - 1, 0, R - 1);
        const int r1 = std::clamp(static_cast<int>(std::ceil((b.y + b.h) * R)), 0, R - 1);
        for (int r = r0; r <= r1; ++r) {
            for (int c = c0; c <= c1; ++c) {
                out.grid[static_cast<size_t>(r * C + c)] = 1;
            }
        }
    }

    // 3. Optional high-frequency clutter/text occupancy (top 20% highest gradient variance cells)
    if (include_saliency_clutter && rgba && width >= 32 && height >= 18) {
        std::array<double, R * C> grad{};
        double sum_g = 0.0;
        for (int r = 0; r < R; ++r) {
            const uint32_t y0 = static_cast<uint32_t>((static_cast<uint64_t>(r) * height) / R);
            const uint32_t y1 = std::max(y0 + 1, static_cast<uint32_t>((static_cast<uint64_t>(r + 1) * height) / R));
            for (int c = 0; c < C; ++c) {
                const uint32_t x0 = static_cast<uint32_t>((static_cast<uint64_t>(c) * width) / C);
                const uint32_t x1 = std::max(x0 + 1, static_cast<uint32_t>((static_cast<uint64_t>(c + 1) * width) / C));
                double acc = 0.0;
                int cnt = 0;
                const uint32_t sy = std::max<uint32_t>(1, (y1 - y0) / 4);
                const uint32_t sx = std::max<uint32_t>(1, (x1 - x0) / 4);
                for (uint32_t y = y0; y + 1 < y1; y += sy) {
                    for (uint32_t x = x0; x + 1 < x1; x += sx) {
                        const double l0 = luma_u8(rgba + (static_cast<size_t>(y) * width + x) * 4);
                        const double lx = luma_u8(rgba + (static_cast<size_t>(y) * width + (x + 1)) * 4);
                        const double ly = luma_u8(rgba + (static_cast<size_t>(y + 1) * width + x) * 4);
                        acc += std::abs(lx - l0) + std::abs(ly - l0);
                        ++cnt;
                    }
                }
                const double gval = (cnt > 0) ? (acc / cnt) : 0.0;
                grad[static_cast<size_t>(r * C + c)] = gval;
                sum_g += gval;
            }
        }
        const double mean_g = sum_g / static_cast<double>(R * C);
        if (mean_g > 0.025) {
            const double thresh = mean_g * 2.1;
            for (int i = 0; i < R * C; ++i) {
                if (grad[static_cast<size_t>(i)] > thresh) out.grid[static_cast<size_t>(i)] = 1;
            }
        }
    }

    // 4. O(R * C) Monotonic-Stack Largest Empty Rectangle Enumeration
    std::array<int, C> heights{};
    heights.fill(0);
    std::vector<SafeZoneRect> candidates;
    candidates.reserve(256);

    for (int r = 0; r < R; ++r) {
        for (int c = 0; c < C; ++c) {
            heights[static_cast<size_t>(c)] = out.grid[static_cast<size_t>(r * C + c)] ? 0 : (heights[static_cast<size_t>(c)] + 1);
        }
        std::vector<int> st;
        st.reserve(C + 1);
        for (int c = 0; c <= C; ++c) {
            const int cur_h = (c == C) ? 0 : heights[static_cast<size_t>(c)];
            while (!st.empty() && heights[static_cast<size_t>(st.back())] > cur_h) {
                const int h_cells = heights[static_cast<size_t>(st.back())];
                st.pop_back();
                const int left_c = st.empty() ? 0 : (st.back() + 1);
                const int right_c = c;
                const int w_cells = right_c - left_c;
                if (w_cells >= 4 && h_cells >= 2) {
                    const int top_r = r - h_cells + 1;
                    SafeZoneRect rect;
                    rect.x = static_cast<double>(left_c) / C;
                    rect.y = static_cast<double>(top_r) / R;
                    rect.w = static_cast<double>(w_cells) / C;
                    rect.h = static_cast<double>(h_cells) / R;
                    rect.area = rect.w * rect.h;
                    rect.center_x = rect.x + rect.w * 0.5;
                    rect.center_y = rect.y + rect.h * 0.5;
                    // Prefer usable overlay boxes (not extreme slivers)
                    const double shape_bonus = std::min(1.0, std::min(rect.w, rect.h) / 0.14);
                    rect.score = rect.area * (0.75 + 0.25 * shape_bonus);
                    rect.region = classify_region(rect.center_x, rect.center_y);
                    candidates.push_back(rect);
                }
            }
            st.push_back(c);
        }
    }

    std::sort(candidates.begin(), candidates.end(), [](const SafeZoneRect& a, const SafeZoneRect& b) {
        return a.score > b.score;
    });

    for (const auto& cand : candidates) {
        bool overlaps = false;
        for (const auto& kept : out.top_zones) {
            if (rect_iou(cand, kept) > 0.30) {
                overlaps = true;
                break;
            }
        }
        if (!overlaps) {
            out.top_zones.push_back(cand);
            if (out.top_zones.size() >= 3) break;
        }
    }

    if (out.top_zones.empty()) {
        SafeZoneRect fb;
        fb.x = 0.08; fb.y = 0.76; fb.w = 0.84; fb.h = 0.16;
        fb.area = fb.w * fb.h; fb.center_x = 0.5; fb.center_y = 0.84;
        fb.score = fb.area; fb.region = "bottom_center";
        out.top_zones.push_back(fb);
    }
    return out;
}

CaptionAvoidancePlan plan_caption_avoidance(const SafeZoneAnalysis& analysis, double current_y) {
    CaptionAvoidancePlan plan;
    plan.recommended_y = std::clamp(current_y, 0.12, 0.90);
    plan.recommended_anchor = "bottom_center";

    // Check if the default bottom caption band around current_y overlaps any occupied face/subject box
    const double band_y0 = std::max(0.0, plan.recommended_y - 0.07);
    const double band_y1 = std::min(1.0, plan.recommended_y + 0.07);
    bool collides = false;
    for (const auto& b : analysis.occupied_boxes) {
        const double ox = std::min(0.88, b.x + b.w) - std::max(0.12, b.x);
        const double oy = std::min(band_y1, b.y + b.h) - std::max(band_y0, b.y);
        if (ox > 0.03 && oy > 0.015) {
            collides = true;
            break;
        }
    }
    if (!collides) {
        plan.moved = false;
        plan.reason = "Current caption band is already clear of detected faces/subjects.";
        return plan;
    }

    // Choose the widest safe zone with good horizontal span (>= 0.35), preferring bottom -> top -> middle
    const SafeZoneRect* best = nullptr;
    double best_score = -1.0;
    for (const auto& z : analysis.top_zones) {
        if (z.w < 0.25 || z.h < 0.10) continue;
        const double horiz_pref = (z.center_y > 0.65) ? 1.20 : ((z.center_y < 0.32) ? 1.10 : 0.85);
        const double sc = z.area * horiz_pref * (0.5 + z.w);
        if (sc > best_score) {
            best_score = sc;
            best = &z;
        }
    }
    if (best) {
        plan.recommended_y = std::clamp(best->center_y, 0.14, 0.88);
        plan.recommended_anchor = (plan.recommended_y < 0.33)
            ? "top_center"
            : ((plan.recommended_y > 0.66) ? "bottom_center" : "center");
        plan.moved = std::abs(plan.recommended_y - current_y) > 0.02;
        plan.reason = "Moved captions into clear safe zone (" + best->region + ") to avoid face/subject overlap.";
    } else {
        // Fallback: flip between bottom and top
        plan.recommended_y = (current_y > 0.5) ? 0.16 : 0.82;
        plan.recommended_anchor = (plan.recommended_y < 0.5) ? "top_center" : "bottom_center";
        plan.moved = true;
        plan.reason = "Flipped caption band away from occupied subject region.";
    }
    return plan;
}

// ============================================================================
// 2. Dynamic Subject Auto-Reframe (Face + 16x9 Energy Centroid + EMA)
// ============================================================================

std::pair<double, double> estimate_frame_subject_centroid(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    bool* out_used_face
) {
    if (out_used_face) *out_used_face = false;
    if (!rgba || width < 16 || height < 9) return {0.5, 0.5};

    // 1. Priority: detected faces weighted by area * score
    const auto faces = detect_skin_face_boxes_rgba(rgba, width, height);
    if (!faces.empty()) {
        double wx = 0.0, wy = 0.0, wsum = 0.0;
        for (const auto& f : faces) {
            const double wt = std::max(1e-4, f.w * f.h * std::max(0.2, f.score));
            wx += (f.x + f.w * 0.5) * wt;
            wy += (f.y + f.h * 0.5) * wt;
            wsum += wt;
        }
        if (wsum > 1e-6) {
            if (out_used_face) *out_used_face = true;
            return {std::clamp(wx / wsum, 0.05, 0.95), std::clamp(wy / wsum, 0.05, 0.95)};
        }
    }

    // 2. Fallback: 16x9 block luminance variance + spatial gradient energy centroid
    constexpr int GX = 16;
    constexpr int GY = 9;
    double wx = 0.0, wy = 0.0, wsum = 0.0;
    for (int gy = 0; gy < GY; ++gy) {
        const uint32_t y0 = static_cast<uint32_t>((static_cast<uint64_t>(gy) * height) / GY);
        const uint32_t y1 = std::max(y0 + 1, static_cast<uint32_t>((static_cast<uint64_t>(gy + 1) * height) / GY));
        for (int gx = 0; gx < GX; ++gx) {
            const uint32_t x0 = static_cast<uint32_t>((static_cast<uint64_t>(gx) * width) / GX);
            const uint32_t x1 = std::max(x0 + 1, static_cast<uint32_t>((static_cast<uint64_t>(gx + 1) * width) / GX));
            double sum = 0.0, sum2 = 0.0, grad = 0.0;
            int cnt = 0;
            const uint32_t sy = std::max<uint32_t>(1, (y1 - y0) / 4);
            const uint32_t sx = std::max<uint32_t>(1, (x1 - x0) / 4);
            for (uint32_t y = y0; y + 1 < y1; y += sy) {
                for (uint32_t x = x0; x + 1 < x1; x += sx) {
                    const double l = luma_u8(rgba + (static_cast<size_t>(y) * width + x) * 4);
                    const double lx = luma_u8(rgba + (static_cast<size_t>(y) * width + (x + 1)) * 4);
                    const double ly = luma_u8(rgba + (static_cast<size_t>(y + 1) * width + x) * 4);
                    sum += l;
                    sum2 += l * l;
                    grad += std::abs(lx - l) + std::abs(ly - l);
                    ++cnt;
                }
            }
            if (cnt <= 0) continue;
            const double mean = sum / cnt;
            const double var = std::max(0.0, sum2 / cnt - mean * mean);
            const double energy = std::sqrt(var) + (grad / cnt) * 1.5;
            const double cx = (gx + 0.5) / GX;
            const double cy = (gy + 0.5) / GY;
            // Subtle center-bias prior so uniform backgrounds remain centered
            const double center_prior = 1.0 - 0.15 * std::hypot(cx - 0.5, cy - 0.5);
            const double wt = energy * energy * center_prior;
            wx += cx * wt;
            wy += cy * wt;
            wsum += wt;
        }
    }
    if (wsum <= 1e-9) return {0.5, 0.5};
    return {std::clamp(wx / wsum, 0.05, 0.95), std::clamp(wy / wsum, 0.05, 0.95)};
}

AutoReframeResult compute_auto_reframe_keyframes(
    const Project& project,
    const Clip& clip,
    DecoderPool& decoders,
    double target_aspect,
    double sample_step_sec,
    double ema_alpha
) {
    AutoReframeResult res;
    res.target_aspect = std::clamp(target_aspect, 0.25, 4.0);
    if (!clip.asset_id.has_value()) {
        res.error = "auto_reframe requires a video or image clip with an asset.";
        return res;
    }
    const auto* asset = project.find_asset(*clip.asset_id);
    if (!asset) {
        res.error = "Clip asset not found.";
        return res;
    }

    const double src_aspect = (asset->width > 0 && asset->height > 0)
        ? (static_cast<double>(asset->width) / static_cast<double>(asset->height))
        : (static_cast<double>(project.width) / std::max(1, project.height));
    const double cover_scale = std::max(1.0, std::max(src_aspect / res.target_aspect, res.target_aspect / src_aspect));
    res.recommended_scale = cover_scale;

    const double step = std::clamp(sample_step_sec, 0.15, 2.0);
    const int n_samples = std::clamp(static_cast<int>(std::ceil(clip.duration / step)) + 1, 2, 120);
    const double eff_step = clip.duration / static_cast<double>(n_samples - 1);
    const double alpha = std::clamp(ema_alpha, 0.05, 0.95);

    const std::string& path = asset->playable_path.value_or(asset->path);
    bool any_face = false;
    double ema_x = 0.5, ema_y = 0.5;
    bool initialized = false;

    const double max_ox = std::max(0.0, 0.5 * (cover_scale - 1.0));
    const double max_oy = std::max(0.0, 0.5 * (cover_scale - 1.0));

    for (int i = 0; i < n_samples; ++i) {
        const double local_t = std::min(clip.duration, i * eff_step);
        double src_t = (clip.kind == ClipKind::Image) ? 0.0 : std::max(0.0, clip.source_time_at(clip.start + local_t));
        if (clip.kind != ClipKind::Image && clip.is_reversed() && asset->duration > 0.0) {
            src_t = std::clamp(asset->duration - src_t, 0.0, asset->duration);
        }
        std::shared_ptr<const VideoFrameRGBA> frame;
        if (!decoders.decode_frame_shared(path, src_t, 256, frame) || !frame || frame->rgba.empty()) continue;

        bool used_face = false;
        const auto [cx, cy] = estimate_frame_subject_centroid(frame->rgba.data(), frame->width, frame->height, &used_face);
        if (used_face) any_face = true;

        if (!initialized) {
            ema_x = cx; ema_y = cy;
            initialized = true;
        } else {
            ema_x = alpha * cx + (1.0 - alpha) * ema_x;
            ema_y = alpha * cy + (1.0 - alpha) * ema_y;
        }

        // Shift frame so subject centroid lands at canvas center (0.5, 0.5)
        const double ox = std::clamp((0.5 - ema_x) * cover_scale, -max_ox, max_ox);
        const double oy = std::clamp((0.5 - ema_y) * cover_scale, -max_oy, max_oy);

        auto push_if_meaningful = [&](std::vector<KeyframePoint>& trk, double val) {
            const bool is_end = (i == 0 || i == n_samples - 1);
            if (is_end || trk.empty() || std::abs(val - trk.back().value) >= 0.008) {
                KeyframePoint kp;
                kp.time = std::round(local_t * 1000.0) / 1000.0;
                kp.value = std::round(val * 10000.0) / 10000.0;
                kp.easing = "ease_in_out";
                trk.push_back(std::move(kp));
            }
        };
        push_if_meaningful(res.x_keyframes, ox);
        push_if_meaningful(res.y_keyframes, oy);
        ++res.samples_analyzed;
    }

    if (res.samples_analyzed == 0) {
        res.error = "Unable to decode frames for auto_reframe.";
        return res;
    }
    res.method = any_face ? "face_and_energy_ema" : "energy_centroid_ema";
    res.ok = true;
    return res;
}

// ============================================================================
// 3. Two-Level Pyramid NCC Object Tracker (stride=4 coarse + stride=1 fine)
// ============================================================================

ObjectTrackResult track_object_in_rgba_frames(
    const std::vector<std::pair<double, std::vector<uint8_t>>>& frames_rgba,
    uint32_t width,
    uint32_t height,
    double init_cx,
    double init_cy,
    double box_w,
    double box_h,
    int search_radius_px
) {
    ObjectTrackResult res;
    if (frames_rgba.empty() || width < 16 || height < 16) {
        res.error = "Insufficient frames or dimensions for NCC tracking.";
        return res;
    }
    const size_t expected_bytes = static_cast<size_t>(width) * height * 4;
    if (frames_rgba[0].second.size() != expected_bytes) {
        res.error = "Frame buffer size mismatch in NCC tracker.";
        return res;
    }

    const int iw = static_cast<int>(width);
    const int ih = static_cast<int>(height);
    const int tw = std::clamp(static_cast<int>(std::lround(box_w * iw)), 8, std::max(8, iw / 2));
    const int th = std::clamp(static_cast<int>(std::lround(box_h * ih)), 8, std::max(8, ih / 2));
    const int rad = std::clamp(search_radius_px, 8, std::max(iw, ih) / 2);

    std::vector<uint8_t> gray;
    rgba_to_gray(frames_rgba[0].second.data(), width, height, gray);

    double cur_x0 = std::clamp(init_cx * iw - tw * 0.5, 0.0, static_cast<double>(iw - tw));
    double cur_y0 = std::clamp(init_cy * ih - th * 0.5, 0.0, static_cast<double>(ih - th));

    // Build zero-mean reference template from frame 0
    std::vector<float> tpl_zm(static_cast<size_t>(tw) * th, 0.0f);
    double tpl_norm = 0.0;
    auto extract_template = [&](const std::vector<uint8_t>& img, int x0, int y0, double blend_alpha) {
        double sum = 0.0;
        for (int dy = 0; dy < th; ++dy) {
            const uint8_t* row = img.data() + static_cast<size_t>(y0 + dy) * iw + x0;
            for (int dx = 0; dx < tw; ++dx) sum += row[dx];
        }
        const double mean = sum / static_cast<double>(tw * th);
        double sq = 0.0;
        size_t idx = 0;
        for (int dy = 0; dy < th; ++dy) {
            const uint8_t* row = img.data() + static_cast<size_t>(y0 + dy) * iw + x0;
            for (int dx = 0; dx < tw; ++dx, ++idx) {
                const float v = static_cast<float>(static_cast<double>(row[dx]) - mean);
                tpl_zm[idx] = (blend_alpha >= 0.999) ? v : static_cast<float>((1.0 - blend_alpha) * tpl_zm[idx] + blend_alpha * v);
                sq += static_cast<double>(tpl_zm[idx]) * tpl_zm[idx];
            }
        }
        tpl_norm = std::sqrt(sq);
    };
    extract_template(gray, static_cast<int>(std::lround(cur_x0)), static_cast<int>(std::lround(cur_y0)), 1.0);

    TrackPoint p0;
    p0.time = frames_rgba[0].first;
    p0.cx = (cur_x0 + tw * 0.5) / iw;
    p0.cy = (cur_y0 + th * 0.5) / ih;
    p0.w = static_cast<double>(tw) / iw;
    p0.h = static_cast<double>(th) / ih;
    p0.score = 1.0;
    res.points.push_back(p0);

    double score_sum = 1.0;
    for (size_t fi = 1; fi < frames_rgba.size(); ++fi) {
        if (frames_rgba[fi].second.size() != expected_bytes) continue;
        rgba_to_gray(frames_rgba[fi].second.data(), width, height, gray);

        const int cx_i = static_cast<int>(std::lround(cur_x0));
        const int cy_i = static_cast<int>(std::lround(cur_y0));
        const int sx0 = std::max(0, cx_i - rad);
        const int sx1 = std::min(iw - tw, cx_i + rad);
        const int sy0 = std::max(0, cy_i - rad);
        const int sy1 = std::min(ih - th, cy_i + rad);

        // Level 1: Coarse search (stride = 4)
        int best_x = std::clamp(cx_i, sx0, sx1);
        int best_y = std::clamp(cy_i, sy0, sy1);
        double best_ncc = -2.0;
        for (int y = sy0; y <= sy1; y += 4) {
            for (int x = sx0; x <= sx1; x += 4) {
                const double s = compute_ncc_patch(tpl_zm, tpl_norm, tw, th, gray.data(), iw, ih, x, y);
                if (s > best_ncc) {
                    best_ncc = s;
                    best_x = x;
                    best_y = y;
                }
            }
        }

        // Level 2: Fine search (stride = 1) in [-4..+4] around coarse peak
        const int fx0 = std::max(0, best_x - 4);
        const int fx1 = std::min(iw - tw, best_x + 4);
        const int fy0 = std::max(0, best_y - 4);
        const int fy1 = std::min(ih - th, best_y + 4);
        int fine_x = best_x;
        int fine_y = best_y;
        double fine_ncc = best_ncc;
        for (int y = fy0; y <= fy1; ++y) {
            for (int x = fx0; x <= fx1; ++x) {
                const double s = compute_ncc_patch(tpl_zm, tpl_norm, tw, th, gray.data(), iw, ih, x, y);
                if (s > fine_ncc) {
                    fine_ncc = s;
                    fine_x = x;
                    fine_y = y;
                }
            }
        }

        // Sub-pixel 1D parabolic interpolation around (fine_x, fine_y)
        double sub_dx = 0.0, sub_dy = 0.0;
        if (fine_x > 0 && fine_x + tw < iw) {
            const double sl = compute_ncc_patch(tpl_zm, tpl_norm, tw, th, gray.data(), iw, ih, fine_x - 1, fine_y);
            const double sr = compute_ncc_patch(tpl_zm, tpl_norm, tw, th, gray.data(), iw, ih, fine_x + 1, fine_y);
            const double denom = 2.0 * (sl - 2.0 * fine_ncc + sr);
            if (std::abs(denom) > 1e-6) sub_dx = std::clamp((sl - sr) / denom, -0.5, 0.5);
        }
        if (fine_y > 0 && fine_y + th < ih) {
            const double su = compute_ncc_patch(tpl_zm, tpl_norm, tw, th, gray.data(), iw, ih, fine_x, fine_y - 1);
            const double sd = compute_ncc_patch(tpl_zm, tpl_norm, tw, th, gray.data(), iw, ih, fine_x, fine_y + 1);
            const double denom = 2.0 * (su - 2.0 * fine_ncc + sd);
            if (std::abs(denom) > 1e-6) sub_dy = std::clamp((su - sd) / denom, -0.5, 0.5);
        }

        cur_x0 = std::clamp(static_cast<double>(fine_x) + sub_dx, 0.0, static_cast<double>(iw - tw));
        cur_y0 = std::clamp(static_cast<double>(fine_y) + sub_dy, 0.0, static_cast<double>(ih - th));

        // Gentle adaptive template blend only on high-confidence matches (prevents drift)
        if (fine_ncc > 0.85) {
            extract_template(gray, fine_x, fine_y, 0.08);
        }

        TrackPoint pt;
        pt.time = frames_rgba[fi].first;
        pt.cx = (cur_x0 + tw * 0.5) / iw;
        pt.cy = (cur_y0 + th * 0.5) / ih;
        pt.w = static_cast<double>(tw) / iw;
        pt.h = static_cast<double>(th) / ih;
        pt.score = std::clamp(fine_ncc, -1.0, 1.0);
        res.points.push_back(pt);
        score_sum += std::max(0.0, pt.score);
    }

    res.mean_score = res.points.empty() ? 0.0 : (score_sum / static_cast<double>(res.points.size()));
    res.ok = true;
    return res;
}

ObjectTrackResult track_object_in_clip(
    const Project& project,
    const Clip& clip,
    DecoderPool& decoders,
    double init_cx,
    double init_cy,
    double box_w,
    double box_h,
    double step_sec,
    double start_offset_sec,
    double duration_sec
) {
    ObjectTrackResult res;
    if (!clip.asset_id.has_value()) {
        res.error = "track_object requires a video clip with an asset.";
        return res;
    }
    const auto* asset = project.find_asset(*clip.asset_id);
    if (!asset) {
        res.error = "Clip asset not found.";
        return res;
    }
    const double t0 = std::clamp(start_offset_sec, 0.0, std::max(0.0, clip.duration - 0.05));
    const double span = (duration_sec > 0.0) ? std::min(duration_sec, clip.duration - t0) : (clip.duration - t0);
    const double step = std::clamp(step_sec, 0.04, 1.0);
    const int n_frames = std::clamp(static_cast<int>(std::ceil(span / step)) + 1, 2, 180);
    const double eff_step = span / static_cast<double>(n_frames - 1);

    const std::string& path = asset->playable_path.value_or(asset->path);
    std::vector<std::pair<double, std::vector<uint8_t>>> seq;
    seq.reserve(static_cast<size_t>(n_frames));
    uint32_t fw = 0, fh = 0;

    for (int i = 0; i < n_frames; ++i) {
        const double local_t = t0 + i * eff_step;
        double src_t = std::max(0.0, clip.source_time_at(clip.start + local_t));
        if (clip.is_reversed() && asset->duration > 0.0) {
            src_t = std::clamp(asset->duration - src_t, 0.0, asset->duration);
        }
        std::shared_ptr<const VideoFrameRGBA> frame;
        if (!decoders.decode_frame_shared(path, src_t, 320, frame) || !frame || frame->rgba.empty()) continue;
        if (fw == 0) { fw = frame->width; fh = frame->height; }
        if (frame->width == fw && frame->height == fh) {
            seq.push_back({local_t, frame->rgba});
        }
    }
    if (seq.empty()) {
        res.error = "Failed to decode frames from clip for object tracking.";
        return res;
    }
    return track_object_in_rgba_frames(seq, fw, fh, init_cx, init_cy, box_w, box_h, 48);
}

// ============================================================================
// 4. Multicam 3-Tier Sync (Timecode -> creation_time -> 4kHz/200Hz Audio NCC)
// ============================================================================

MediaSyncMetadata probe_media_sync_metadata(const std::string& file_path) {
    MediaSyncMetadata m;
    AVFormatContext* fmt = nullptr;
    if (avformat_open_input(&fmt, file_path.c_str(), nullptr, nullptr) != 0 || !fmt) {
        return m;
    }
    struct FmtGuard { AVFormatContext* f; ~FmtGuard() { if (f) avformat_close_input(&f); } } fg{fmt};
    avformat_find_stream_info(fmt, nullptr);

    double fps = 30.0;
    for (unsigned i = 0; i < fmt->nb_streams; ++i) {
        if (fmt->streams[i]->codecpar->codec_type == AVMEDIA_TYPE_VIDEO) {
            const AVRational r = fmt->streams[i]->avg_frame_rate.num > 0
                ? fmt->streams[i]->avg_frame_rate
                : fmt->streams[i]->r_frame_rate;
            if (r.num > 0 && r.den > 0) fps = av_q2d(r);
            break;
        }
    }

    auto read_dict = [](AVDictionary* d, const char* key) -> std::string {
        if (!d) return "";
        if (const AVDictionaryEntry* e = av_dict_get(d, key, nullptr, 0); e && e->value) return e->value;
        return "";
    };

    m.timecode_str = read_dict(fmt->metadata, "timecode");
    if (m.timecode_str.empty()) {
        for (unsigned i = 0; i < fmt->nb_streams; ++i) {
            m.timecode_str = read_dict(fmt->streams[i]->metadata, "timecode");
            if (!m.timecode_str.empty()) break;
        }
    }
    if (!m.timecode_str.empty()) {
        if (auto sec = parse_smpte_timecode_sec(m.timecode_str, fps)) {
            m.has_timecode = true;
            m.timecode_sec = *sec;
        }
    }

    m.creation_time_str = read_dict(fmt->metadata, "creation_time");
    if (m.creation_time_str.empty()) {
        for (unsigned i = 0; i < fmt->nb_streams; ++i) {
            m.creation_time_str = read_dict(fmt->streams[i]->metadata, "creation_time");
            if (!m.creation_time_str.empty()) break;
        }
    }
    if (!m.creation_time_str.empty()) {
        if (auto ep = parse_iso8601_utc_epoch(m.creation_time_str)) {
            m.has_creation_time = true;
            m.creation_epoch_sec = *ep;
        }
    }
    return m;
}

AudioOffsetEstimate estimate_audio_offset_two_stage(
    const std::vector<float>& ref_mono,
    const std::vector<float>& cand_mono,
    int sample_rate,
    double max_lag_sec
) {
    AudioOffsetEstimate out;
    if (sample_rate < 400 || ref_mono.size() < static_cast<size_t>(sample_rate / 4) ||
        cand_mono.size() < static_cast<size_t>(sample_rate / 4)) {
        return out;
    }

    // Stage 1: Decimate to 200Hz non-negative RMS energy envelope for fast coarse alignment over [-max_lag, +max_lag].
    // Keep raw non-negative RMS values (do NOT subtract global mean, which would turn leading/trailing silence
    // into non-zero negative constants whose overlap yields a false +1.0 cosine peak!).
    const int env_hop = std::max(1, sample_rate / 200);
    const double env_rate = static_cast<double>(sample_rate) / static_cast<double>(env_hop);

    struct EnvStats {
        std::vector<double> env;
        double total_energy = 0.0;
        double total_var = 0.0;
    };
    auto make_env = [&](const std::vector<float>& pcm) {
        EnvStats st;
        const size_t n = pcm.size() / static_cast<size_t>(env_hop);
        st.env.resize(n, 0.0);
        double sum = 0.0;
        for (size_t i = 0; i < n; ++i) {
            double sq = 0.0;
            const size_t base = i * static_cast<size_t>(env_hop);
            for (int k = 0; k < env_hop; ++k) {
                const double v = static_cast<double>(pcm[base + static_cast<size_t>(k)]);
                sq += v * v;
            }
            const double rms = std::sqrt(sq / static_cast<double>(env_hop));
            st.env[i] = rms;
            sum += rms;
            st.total_energy += rms * rms;
        }
        if (n > 0) {
            const double mean = sum / static_cast<double>(n);
            for (double v : st.env) {
                const double d = v - mean;
                st.total_var += d * d;
            }
        }
        return st;
    };

    const auto env_r = make_env(ref_mono);
    const auto env_c = make_env(cand_mono);
    if (env_r.env.size() < 20 || env_c.env.size() < 20) return out;

    const int min_len_env = static_cast<int>(std::min(env_r.env.size(), env_c.env.size()));
    const int min_ov_env = std::min(min_len_env, std::max(16, std::min(min_len_env / 3, 100)));
    const int max_lag_env = std::min<int>(
        static_cast<int>(std::lround(max_lag_sec * env_rate)),
        std::max(0, static_cast<int>(std::max(env_r.env.size(), env_c.env.size())) - min_ov_env)
    );

    auto ncc_lag_d = [&](int lag) -> double {
        // Overlap where b[i + lag] aligns with a[i]
        const int i0 = std::max(0, -lag);
        const int i1 = std::min(static_cast<int>(env_r.env.size()), static_cast<int>(env_c.env.size()) - lag);
        const int ov = i1 - i0;
        if (ov < min_ov_env) return -1.0;

        double sum_a = 0.0, sum_b = 0.0;
        double raw_ea = 0.0, raw_eb = 0.0;
        for (int i = i0; i < i1; ++i) {
            const double va = env_r.env[static_cast<size_t>(i)];
            const double vb = env_c.env[static_cast<size_t>(i + lag)];
            sum_a += va;
            sum_b += vb;
            raw_ea += va * va;
            raw_eb += vb * vb;
        }
        // Reject silence-only overlaps (near-zero RMS energy relative to full clip)
        if (env_r.total_energy <= 1e-12 || env_c.total_energy <= 1e-12 ||
            raw_ea < 1e-6 * env_r.total_energy || raw_eb < 1e-6 * env_c.total_energy) {
            return 0.0;
        }

        const double ma = sum_a / static_cast<double>(ov);
        const double mb = sum_b / static_cast<double>(ov);
        double cov = 0.0, va_sum = 0.0, vb_sum = 0.0;
        for (int i = i0; i < i1; ++i) {
            const double da = env_r.env[static_cast<size_t>(i)] - ma;
            const double db = env_c.env[static_cast<size_t>(i + lag)] - mb;
            cov += da * db;
            va_sum += da * da;
            vb_sum += db * db;
        }
        // Reject flat/silent sub-windows with negligible local variance
        if (va_sum <= 1e-12 || vb_sum <= 1e-12) return 0.0;
        if (env_r.total_var > 1e-10 && va_sum < 1e-4 * env_r.total_var) return 0.0;
        if (env_c.total_var > 1e-10 && vb_sum < 1e-4 * env_c.total_var) return 0.0;

        const double r_pearson = cov / std::sqrt(va_sum * vb_sum);
        if (r_pearson <= 0.0) return r_pearson;

        // Weight by fraction of total signal modulation variance captured in overlap so full multi-clap
        // alignment always beats single-event partial overlap while preserving full score for short-in-long clips.
        const double frac_a = (env_r.total_var > 1e-12) ? std::clamp(va_sum / env_r.total_var, 0.0, 1.0) : 1.0;
        const double frac_b = (env_c.total_var > 1e-12) ? std::clamp(vb_sum / env_c.total_var, 0.0, 1.0) : 1.0;
        const double cov_weight = 0.25 + 0.75 * std::max(frac_a, frac_b);
        return r_pearson * cov_weight;
    };

    int best_env_lag = 0;
    double best_env_score = 0.0;
    for (int lag = -max_lag_env; lag <= max_lag_env; ++lag) {
        const double sc = ncc_lag_d(lag);
        if (sc > best_env_score) {
            best_env_score = sc;
            best_env_lag = lag;
        }
    }

    // Stage 2: Fine 4kHz waveform local-zero-mean Pearson correlation in +/- 0.18s window around coarse lag
    double total_pcm_e_r = 0.0, total_pcm_e_c = 0.0;
    for (float s : ref_mono) total_pcm_e_r += static_cast<double>(s) * static_cast<double>(s);
    for (float s : cand_mono) total_pcm_e_c += static_cast<double>(s) * static_cast<double>(s);

    const int min_len_pcm = static_cast<int>(std::min(ref_mono.size(), cand_mono.size()));
    const int min_ov_pcm = std::min(min_len_pcm, std::max(sample_rate / 10, std::min(min_len_pcm / 3, sample_rate / 2)));

    const int center_lag = best_env_lag * env_hop;
    const int fine_win = std::min<int>(static_cast<int>(std::lround(0.18 * sample_rate)),
                                       static_cast<int>(std::lround(max_lag_sec * sample_rate)));
    const int lag_lo = std::max(-static_cast<int>(ref_mono.size()) + min_ov_pcm, center_lag - fine_win);
    const int lag_hi = std::min(static_cast<int>(cand_mono.size()) - min_ov_pcm, center_lag + fine_win);

    // Limit evaluation span to at most 15s, centered on the highest-energy segment inside the coarse overlap
    // (avoids evaluating only leading silence on long clips).
    const int max_eval_samples = sample_rate * 15;
    int preferred_eval_start = 0;
    {
        const int c_i0 = std::max(0, -center_lag);
        const int c_i1 = std::min(static_cast<int>(ref_mono.size()), static_cast<int>(cand_mono.size()) - center_lag);
        if (c_i1 - c_i0 > max_eval_samples) {
            const int win_env = std::max(1, max_eval_samples / env_hop);
            const int e0 = std::clamp(c_i0 / env_hop, 0, static_cast<int>(env_r.env.size()));
            const int e1 = std::clamp(c_i1 / env_hop, e0, static_cast<int>(env_r.env.size()));
            double cur_e = 0.0, best_win_e = -1.0;
            int best_e_start = e0;
            for (int ei = e0; ei < e1; ++ei) {
                cur_e += env_r.env[static_cast<size_t>(ei)] * env_r.env[static_cast<size_t>(ei)];
                if (ei - e0 >= win_env) {
                    const double old_v = env_r.env[static_cast<size_t>(ei - win_env)];
                    cur_e -= old_v * old_v;
                }
                if (ei - e0 + 1 >= win_env && cur_e > best_win_e) {
                    best_win_e = cur_e;
                    best_e_start = ei - win_env + 1;
                }
            }
            preferred_eval_start = best_e_start * env_hop;
        }
    }

    auto ncc_lag_f = [&](int lag) -> double {
        const int i0 = std::max(0, -lag);
        const int i1 = std::min(static_cast<int>(ref_mono.size()), static_cast<int>(cand_mono.size()) - lag);
        if (i1 - i0 < min_ov_pcm) return -1.0;

        int eval_s = i0;
        int eval_e = i1;
        if (eval_e - eval_s > max_eval_samples) {
            eval_s = std::clamp(preferred_eval_start, i0, i1 - max_eval_samples);
            eval_e = eval_s + max_eval_samples;
        }
        const int n = eval_e - eval_s;
        double sum_a = 0.0, sum_b = 0.0;
        for (int i = eval_s; i < eval_e; ++i) {
            sum_a += static_cast<double>(ref_mono[static_cast<size_t>(i)]);
            sum_b += static_cast<double>(cand_mono[static_cast<size_t>(i + lag)]);
        }
        const double ma = sum_a / static_cast<double>(n);
        const double mb = sum_b / static_cast<double>(n);

        double cov = 0.0, va = 0.0, vb = 0.0;
        for (int i = eval_s; i < eval_e; ++i) {
            const double da = static_cast<double>(ref_mono[static_cast<size_t>(i)]) - ma;
            const double db = static_cast<double>(cand_mono[static_cast<size_t>(i + lag)]) - mb;
            cov += da * db;
            va += da * da;
            vb += db * db;
        }
        // Reject near-silent windows below noise floor relative to full clip waveform energy
        if (va <= 1e-10 || vb <= 1e-10 ||
            (total_pcm_e_r > 1e-10 && va < 1e-5 * total_pcm_e_r) ||
            (total_pcm_e_c > 1e-10 && vb < 1e-5 * total_pcm_e_c)) {
            return 0.0;
        }
        return cov / std::sqrt(va * vb);
    };

    int best_lag = center_lag;
    double best_score = -2.0;
    for (int lag = lag_lo; lag <= lag_hi; ++lag) {
        const double sc = ncc_lag_f(lag);
        if (sc > best_score) {
            best_score = sc;
            best_lag = lag;
        }
    }

    double offset_sec = 0.0;
    if (best_score >= 0.20 || best_env_score < 0.50) {
        // 3-point parabolic sub-sample peak refinement on Stage 2 waveform correlation
        double sub_lag = static_cast<double>(best_lag);
        if (best_lag > lag_lo && best_lag < lag_hi) {
            const double sl = ncc_lag_f(best_lag - 1);
            const double sr = ncc_lag_f(best_lag + 1);
            const double denom = 2.0 * (sl - 2.0 * best_score + sr);
            if (std::abs(denom) > 1e-9) {
                sub_lag += std::clamp((sl - sr) / denom, -0.5, 0.5);
            }
        }
        offset_sec = sub_lag / static_cast<double>(sample_rate);
    } else {
        // Strong envelope match with phase-decorrelated acoustics: refine Stage 1 envelope peak directly
        double sub_env = static_cast<double>(best_env_lag);
        if (best_env_lag > -max_lag_env && best_env_lag < max_lag_env) {
            const double sl = ncc_lag_d(best_env_lag - 1);
            const double sr = ncc_lag_d(best_env_lag + 1);
            const double denom = 2.0 * (sl - 2.0 * best_env_score + sr);
            if (std::abs(denom) > 1e-9) {
                sub_env += std::clamp((sl - sr) / denom, -0.5, 0.5);
            }
        }
        offset_sec = sub_env / env_rate;
    }

    out.ok = true;
    out.offset_sec = offset_sec;
    out.confidence = std::clamp(std::max(best_score, best_env_score * 0.85), 0.0, 1.0);
    return out;
}

MulticamSyncReport sync_multicam_group_assets(
    const Project& project,
    MulticamGroup& group,
    const std::string& prefer_method
) {
    MulticamSyncReport rep;
    if (group.angles.size() < 2) {
        rep.error = "Multicam group requires at least 2 angles to sync.";
        return rep;
    }

    std::vector<const MediaAsset*> assets(group.angles.size(), nullptr);
    std::vector<MediaSyncMetadata> metas(group.angles.size());
    bool all_tc = true;
    bool all_ct = true;
    for (size_t i = 0; i < group.angles.size(); ++i) {
        assets[i] = project.find_asset(group.angles[i].asset_id);
        if (!assets[i]) {
            rep.error = "Missing asset in multicam group: " + group.angles[i].asset_id;
            return rep;
        }
        metas[i] = probe_media_sync_metadata(assets[i]->path);
        if (!metas[i].has_timecode) all_tc = false;
        if (!metas[i].has_creation_time) all_ct = false;
    }

    // Tier 1: Timecode alignment
    if ((prefer_method == "auto" || prefer_method == "timecode") && all_tc) {
        const double base_tc = metas[0].timecode_sec;
        bool reasonable = true;
        for (size_t i = 1; i < metas.size(); ++i) {
            if (std::abs(metas[i].timecode_sec - base_tc) > 43200.0) reasonable = false;
        }
        if (reasonable) {
            for (size_t i = 0; i < group.angles.size(); ++i) {
                group.angles[i].offset_sec = base_tc - metas[i].timecode_sec;
                group.angles[i].confidence = 1.0;
            }
            group.sync_method = "timecode";
            rep.ok = true;
            rep.sync_method = "timecode";
            rep.angles = group.angles;
            return rep;
        }
    }

    // Tier 2: creation_time alignment (only when explicitly preferred or audio fails/unavailable)
    if (prefer_method == "creation_time" && all_ct) {
        const double base_ct = metas[0].creation_epoch_sec;
        for (size_t i = 0; i < group.angles.size(); ++i) {
            group.angles[i].offset_sec = base_ct - metas[i].creation_epoch_sec;
            group.angles[i].confidence = 0.85;
        }
        group.sync_method = "creation_time";
        rep.ok = true;
        rep.sync_method = "creation_time";
        rep.angles = group.angles;
        return rep;
    }

    // Tier 3 (and auto default when timecode absent): 4kHz -> 200Hz two-stage audio cross-correlation
    const auto ref_pcm = decode_audio_mono(assets[0]->path, 4000, 90.0);
    if (ref_pcm.size() >= 1000) {
        group.angles[0].offset_sec = 0.0;
        group.angles[0].confidence = 1.0;
        bool all_audio_ok = true;
        for (size_t i = 1; i < group.angles.size(); ++i) {
            const auto cand_pcm = decode_audio_mono(assets[i]->path, 4000, 90.0);
            const auto est = estimate_audio_offset_two_stage(ref_pcm, cand_pcm, 4000, 20.0);
            if (!est.ok) {
                all_audio_ok = false;
                break;
            }
            group.angles[i].offset_sec = std::round(est.offset_sec * 10000.0) / 10000.0;
            group.angles[i].confidence = std::round(est.confidence * 1000.0) / 1000.0;
        }
        if (all_audio_ok) {
            group.sync_method = "audio";
            rep.ok = true;
            rep.sync_method = "audio";
            rep.angles = group.angles;
            return rep;
        }
    }

    // Fallback to creation_time if audio streams are missing
    if (all_ct) {
        const double base_ct = metas[0].creation_epoch_sec;
        for (size_t i = 0; i < group.angles.size(); ++i) {
            group.angles[i].offset_sec = base_ct - metas[i].creation_epoch_sec;
            group.angles[i].confidence = 0.80;
        }
        group.sync_method = "creation_time";
        rep.ok = true;
        rep.sync_method = "creation_time";
        rep.angles = group.angles;
        return rep;
    }

    group.sync_method = "manual";
    for (size_t i = 0; i < group.angles.size(); ++i) {
        group.angles[i].offset_sec = 0.0;
        group.angles[i].confidence = 0.0;
    }
    rep.ok = true;
    rep.sync_method = "manual";
    rep.angles = group.angles;
    return rep;
}

MulticamSwitchResult switch_multicam_angle_at(
    Project& project,
    const std::string& group_id,
    double time_sec,
    int target_angle_index,
    bool keep_master_audio
) {
    MulticamSwitchResult res;
    if (!project.multicam_groups.has_value()) {
        res.error = "No multicam groups exist in project.";
        return res;
    }
    const MulticamGroup* grp = nullptr;
    for (const auto& g : *project.multicam_groups) {
        if (g.id == group_id) { grp = &g; break; }
    }
    if (!grp) {
        res.error = "Multicam group not found: " + group_id;
        return res;
    }
    const MulticamAngle* target_angle = nullptr;
    for (const auto& a : grp->angles) {
        if (a.angle_index == target_angle_index) { target_angle = &a; break; }
    }
    if (!target_angle) {
        res.error = "Angle index out of range in multicam group.";
        return res;
    }
    const auto* target_asset = project.find_asset(target_angle->asset_id);
    if (!target_asset) {
        res.error = "Target angle asset not found in project library.";
        return res;
    }

    // Locate the active video clip belonging to this multicam group at `time_sec`
    size_t clip_idx = project.clips.size();
    for (size_t i = 0; i < project.clips.size(); ++i) {
        const auto& c = project.clips[i];
        if (c.kind != ClipKind::Video) continue;
        if (!c.multicam_group_id.has_value() || *c.multicam_group_id != group_id) continue;
        if (time_sec >= c.start - 1e-4 && time_sec < c.end() - 1e-4) {
            clip_idx = i;
            break;
        }
    }
    if (clip_idx == project.clips.size()) {
        res.error = "No active multicam video clip at the requested time.";
        return res;
    }
    if (project.is_track_locked(project.clips[clip_idx].track_id)) {
        res.error = "Target multicam video track is locked.";
        return res;
    }

    const double min_dur = 1.0 / std::max(1.0, project.fps);
    Clip* target_clip = &project.clips[clip_idx];
    const int old_angle_idx = target_clip->multicam_angle_index.value_or(0);
    double old_offset = 0.0;
    for (const auto& a : grp->angles) {
        if (a.angle_index == old_angle_idx) { old_offset = a.offset_sec; break; }
    }

    // Compute exact reversible source_start via group master clock: master_t = old_src - old_offset.
    // Pre-validate bounds BEFORE splitting/mutating so out-of-range switches never cause irreversible clamp drift.
    const double seg_start_src = (time_sec > target_clip->start + min_dur && time_sec < target_clip->end() - min_dur)
        ? target_clip->source_time_at(time_sec)
        : target_clip->source_start;
    const double master_t_check = seg_start_src - old_offset;
    const double raw_target_src = master_t_check + target_angle->offset_sec;
    const double max_valid_src = std::max(0.0, target_asset->duration - min_dur);
    if (raw_target_src < -1e-4 || raw_target_src > max_valid_src + 1e-4) {
        res.error = "Target angle does not cover timeline time " + std::to_string(time_sec) +
                    "s (computed source offset " + std::to_string(raw_target_src) +
                    "s outside [0, " + std::to_string(max_valid_src) + "s]).";
        return res;
    }

    // If cutting strictly inside clip body, split the video clip cleanly (leaving master audio untouched when keep_master_audio=true)
    if (time_sec > target_clip->start + min_dur && time_sec < target_clip->end() - min_dur) {
        Clip right = *target_clip;
        right.id = generate_uuid();
        right.transition_in.reset();
        if (keep_master_audio) {
            // Detach link_id on the switched right segment so master audio continues unbroken across camera cuts
            right.link_id.reset();
        } else if (target_clip->link_id.has_value()) {
            const std::string new_link = generate_uuid();
            const std::string old_link = *target_clip->link_id;
            right.link_id = new_link;
            // Also split linked audio clip if unlocked
            for (size_t ai = 0; ai < project.clips.size(); ++ai) {
                auto& ac = project.clips[ai];
                if (ac.kind == ClipKind::Audio && ac.link_id.has_value() && *ac.link_id == old_link && !project.is_track_locked(ac.track_id)) {
                    Clip aright = ac;
                    aright.id = generate_uuid();
                    aright.link_id = new_link;
                    aright.trim_head_to(time_sec);
                    ac.trim_tail_to(time_sec);
                    project.clips.push_back(std::move(aright));
                    target_clip = &project.clips[clip_idx];
                    break;
                }
            }
        }
        right.trim_head_to(time_sec);
        target_clip->trim_tail_to(time_sec);
        res.split_created_clip_id = right.id;
        project.clips.push_back(std::move(right));
        target_clip = &project.clips.back();
    }

    // Compute exact reversible source_start via group master clock: master_t = old_src - old_offset
    const double master_t = target_clip->source_start - old_offset;
    const double new_src = std::clamp(
        master_t + target_angle->offset_sec,
        0.0,
        max_valid_src
    );

    target_clip->asset_id = target_angle->asset_id;
    target_clip->source_start = new_src;
    target_clip->multicam_angle_index = target_angle_index;

    if (!keep_master_audio && target_clip->link_id.has_value()) {
        const std::string lid = *target_clip->link_id;
        for (auto& ac : project.clips) {
            if (ac.kind == ClipKind::Audio && ac.link_id.has_value() && *ac.link_id == lid && !project.is_track_locked(ac.track_id)) {
                ac.asset_id = target_angle->asset_id;
                ac.source_start = new_src;
                ac.multicam_angle_index = target_angle_index;
            }
        }
    }

    res.ok = true;
    res.switched_clip_id = target_clip->id;
    res.prev_angle = old_angle_idx;
    res.new_angle = target_angle_index;
    res.new_source_start = new_src;
    return res;
}

} // namespace directcut
