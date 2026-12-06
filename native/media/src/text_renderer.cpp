#include "openeditroom/text_renderer.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <list>
#include <mutex>
#include <sstream>
#include <unordered_map>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#endif

namespace openeditroom {

namespace {

std::string build_cache_key(const TextStyle& s, uint32_t w, uint32_t h) {
    std::ostringstream oss;
    oss << w << "x" << h << "|" << s.text << "|" << s.font_name << "|" << s.bold << "|"
        << static_cast<int>(std::lround(s.size * 10.0)) << "|"
        << static_cast<int>(std::lround(s.color.r * 255)) << ","
        << static_cast<int>(std::lround(s.color.g * 255)) << ","
        << static_cast<int>(std::lround(s.color.b * 255)) << ","
        << static_cast<int>(std::lround(s.color.a * 255)) << "|"
        << static_cast<int>(std::lround(s.x * 1000)) << ","
        << static_cast<int>(std::lround(s.y * 1000));
    if (s.outline.has_value() && s.outline->on) {
        const auto& o = *s.outline;
        oss << "|O:" << static_cast<int>(std::lround(o.width * 10)) << ","
            << static_cast<int>(std::lround(o.color.r * 255)) << ","
            << static_cast<int>(std::lround(o.color.g * 255)) << ","
            << static_cast<int>(std::lround(o.color.b * 255)) << ","
            << static_cast<int>(std::lround(o.color.a * 255));
    }
    if (s.shadow.has_value() && s.shadow->on) {
        const auto& sh = *s.shadow;
        oss << "|S:" << static_cast<int>(std::lround(sh.opacity * 100)) << ","
            << static_cast<int>(std::lround(sh.blur * 10)) << ","
            << static_cast<int>(std::lround(sh.distance * 10)) << ","
            << static_cast<int>(std::lround(sh.color.r * 255)) << ","
            << static_cast<int>(std::lround(sh.color.g * 255)) << ","
            << static_cast<int>(std::lround(sh.color.b * 255));
    }
    return oss.str();
}

struct TextRenderCache {
    static constexpr size_t kMaxEntries = 48;
    std::mutex mu;
    std::list<std::pair<std::string, std::vector<uint8_t>>> lru;
    std::unordered_map<std::string, decltype(lru)::iterator> index;

    bool find(const std::string& key, std::vector<uint8_t>& out) {
        std::lock_guard<std::mutex> lk(mu);
        auto it = index.find(key);
        if (it == index.end()) return false;
        lru.splice(lru.begin(), lru, it->second);
        out = it->second->second;
        return true;
    }

    void put(const std::string& key, const std::vector<uint8_t>& val) {
        std::lock_guard<std::mutex> lk(mu);
        auto it = index.find(key);
        if (it != index.end()) {
            it->second->second = val;
            lru.splice(lru.begin(), lru, it->second);
            return;
        }
        lru.emplace_front(key, val);
        index[key] = lru.begin();
        while (lru.size() > kMaxEntries) {
            index.erase(lru.back().first);
            lru.pop_back();
        }
    }
};

TextRenderCache& text_cache() {
    static TextRenderCache cache;
    return cache;
}

#ifdef _WIN32

struct GdiplusRuntime {
    ULONG_PTR token = 0;
    bool ok = false;
    std::mutex mu;

    GdiplusRuntime() {
        Gdiplus::GdiplusStartupInput input;
        ok = (Gdiplus::GdiplusStartup(&token, &input, nullptr) == Gdiplus::Ok);
    }
    ~GdiplusRuntime() {
        if (ok) Gdiplus::GdiplusShutdown(token);
    }
};

GdiplusRuntime& gdiplus_runtime() {
    static GdiplusRuntime rt;
    return rt;
}

std::wstring utf8_to_wide(const std::string& s) {
    if (s.empty()) return L"";
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return L"";
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

BYTE to_u8(double v) {
    return static_cast<BYTE>(std::clamp(static_cast<int>(std::lround(v * 255.0)), 0, 255));
}

bool contains_non_ascii(const std::string& s) {
    for (unsigned char c : s) {
        if (c >= 0x80) return true;
    }
    return false;
}

std::unique_ptr<Gdiplus::FontFamily> resolve_font_family(const std::string& requested, bool needs_cjk) {
    auto try_name = [](const std::wstring& w) -> std::unique_ptr<Gdiplus::FontFamily> {
        if (w.empty()) return nullptr;
        auto fam = std::make_unique<Gdiplus::FontFamily>(w.c_str());
        if (fam->IsAvailable()) return fam;
        return nullptr;
    };

    // If CJK characters are present and requested font is Helvetica/System/Arial, prefer Microsoft YaHei UI for crisp glyphs.
    const bool generic_latin = requested.empty() || requested == "System" || requested == "Helvetica" || requested == "Helvetica Neue";
    if (!generic_latin && !needs_cjk) {
        if (auto f = try_name(utf8_to_wide(requested))) return f;
    }
    if (!generic_latin && needs_cjk) {
        if (auto f = try_name(utf8_to_wide(requested))) return f;
    }
    if (auto f = try_name(L"Microsoft YaHei UI")) return f;
    if (auto f = try_name(L"Microsoft YaHei")) return f;
    if (auto f = try_name(L"Segoe UI")) return f;
    if (auto f = try_name(L"Arial")) return f;
    return std::unique_ptr<Gdiplus::FontFamily>(Gdiplus::FontFamily::GenericSansSerif()->Clone());
}

std::vector<uint8_t> rasterize_text_gdiplus(const TextStyle& style, uint32_t out_w, uint32_t out_h) {
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;

    auto& rt = gdiplus_runtime();
    if (!rt.ok) return rgba;

    std::lock_guard<std::mutex> lk(rt.mu);

    Gdiplus::Bitmap bmp(static_cast<INT>(out_w), static_cast<INT>(out_h), PixelFormat32bppPARGB);
    if (bmp.GetLastStatus() != Gdiplus::Ok) return rgba;

    Gdiplus::Graphics g(&bmp);
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
    g.SetPixelOffsetMode(Gdiplus::PixelOffsetModeHighQuality);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintAntiAliasGridFit);
    g.Clear(Gdiplus::Color(0, 0, 0, 0));

    const double scale = static_cast<double>(out_h) / 1080.0;
    const float em_size = static_cast<float>(std::clamp(style.size * scale, 8.0, static_cast<double>(out_h) * 0.85));
    const INT font_style = style.bold ? Gdiplus::FontStyleBold : Gdiplus::FontStyleRegular;
    auto family = resolve_font_family(style.font_name, contains_non_ascii(style.text));
    if (!family || !family->IsAvailable()) return rgba;

    // Split multi-line text on '\n' so each line is centered cleanly around (style.x, style.y).
    std::vector<std::wstring> lines;
    {
        std::istringstream iss(style.text);
        std::string line;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            lines.push_back(utf8_to_wide(line));
        }
        if (lines.empty()) lines.push_back(utf8_to_wide(style.text));
    }

    const float line_height = em_size * 1.24f;
    const float total_h = line_height * static_cast<float>(lines.size());
    const float cx = static_cast<float>(style.x * static_cast<double>(out_w));
    const float cy = static_cast<float>(style.y * static_cast<double>(out_h));
    const float top_y = cy - total_h * 0.5f;

    Gdiplus::StringFormat sf(Gdiplus::StringFormat::GenericTypographic());
    sf.SetAlignment(Gdiplus::StringAlignmentCenter);
    sf.SetLineAlignment(Gdiplus::StringAlignmentCenter);
    sf.SetFormatFlags(Gdiplus::StringFormatFlagsNoClip | Gdiplus::StringFormatFlagsMeasureTrailingSpaces);

    Gdiplus::GraphicsPath path(Gdiplus::FillModeWinding);
    for (size_t i = 0; i < lines.size(); ++i) {
        if (lines[i].empty()) continue;
        const float ly = top_y + (static_cast<float>(i) + 0.5f) * line_height;
        const Gdiplus::RectF rect(cx - static_cast<float>(out_w) * 0.48f, ly - line_height * 0.6f,
                                  static_cast<float>(out_w) * 0.96f, line_height * 1.2f);
        path.AddString(lines[i].c_str(), static_cast<INT>(lines[i].size()), family.get(), font_style, em_size, rect, &sf);
    }

    // 1. Optional drop shadow (multi-tap soft halo + offset)
    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        const auto& sh = *style.shadow;
        const float dist = static_cast<float>(std::max(0.0, sh.distance) * scale);
        const float blur = static_cast<float>(std::max(0.0, sh.blur) * scale);
        const float base_dx = dist * 0.55f;
        const float base_dy = dist * 0.85f;
        const int taps = blur > 1.5f ? 5 : 1;
        const float tap_alpha = static_cast<float>(std::clamp(sh.opacity, 0.0, 1.0)) / static_cast<float>(taps);
        const Gdiplus::Color sh_col(
            to_u8(tap_alpha * sh.color.a),
            to_u8(sh.color.r),
            to_u8(sh.color.g),
            to_u8(sh.color.b)
        );
        Gdiplus::SolidBrush sh_brush(sh_col);
        static constexpr float kOff[5][2] = {{0.0f, 0.0f}, {-0.6f, 0.0f}, {0.6f, 0.0f}, {0.0f, -0.6f}, {0.0f, 0.6f}};
        for (int t = 0; t < taps; ++t) {
            Gdiplus::Matrix m;
            m.Translate(base_dx + kOff[t][0] * blur * 0.35f, base_dy + kOff[t][1] * blur * 0.35f);
            Gdiplus::GraphicsPath sp;
            sp.AddPath(&path, FALSE);
            sp.Transform(&m);
            g.FillPath(&sh_brush, &sp);
        }
    }

    // 2. Optional rounded vector outline (drawn before fill so interior stays sharp)
    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
        const auto& o = *style.outline;
        const float pen_w = static_cast<float>(std::max(1.0, o.width * scale * 2.0));
        Gdiplus::Pen pen(Gdiplus::Color(to_u8(o.color.a), to_u8(o.color.r), to_u8(o.color.g), to_u8(o.color.b)), pen_w);
        pen.SetLineJoin(Gdiplus::LineJoinRound);
        g.DrawPath(&pen, &path);
    }

    // 3. Main crisp fill
    Gdiplus::SolidBrush brush(Gdiplus::Color(to_u8(style.color.a), to_u8(style.color.r), to_u8(style.color.g), to_u8(style.color.b)));
    g.FillPath(&brush, &path);

    // 4. Lock bits and convert PARGB (BGRA premultiplied) -> Straight RGBA8 for WGSL compositor
    Gdiplus::BitmapData bd{};
    Gdiplus::Rect lock_rc(0, 0, static_cast<INT>(out_w), static_cast<INT>(out_h));
    if (bmp.LockBits(&lock_rc, Gdiplus::ImageLockModeRead, PixelFormat32bppPARGB, &bd) == Gdiplus::Ok) {
        const auto* base = static_cast<const uint8_t*>(bd.Scan0);
        for (uint32_t y = 0; y < out_h; ++y) {
            const uint8_t* row = base + static_cast<ptrdiff_t>(y) * bd.Stride;
            uint8_t* dst = rgba.data() + static_cast<size_t>(y) * out_w * 4;
            for (uint32_t x = 0; x < out_w; ++x) {
                const uint8_t pb = row[x * 4 + 0];
                const uint8_t pg = row[x * 4 + 1];
                const uint8_t pr = row[x * 4 + 2];
                const uint8_t a  = row[x * 4 + 3];
                if (a == 0) {
                    dst[x * 4 + 0] = 0;
                    dst[x * 4 + 1] = 0;
                    dst[x * 4 + 2] = 0;
                    dst[x * 4 + 3] = 0;
                } else if (a == 255) {
                    dst[x * 4 + 0] = pr;
                    dst[x * 4 + 1] = pg;
                    dst[x * 4 + 2] = pb;
                    dst[x * 4 + 3] = 255;
                } else {
                    const uint32_t half = a / 2;
                    dst[x * 4 + 0] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(pr) * 255 + half) / a));
                    dst[x * 4 + 1] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(pg) * 255 + half) / a));
                    dst[x * 4 + 2] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(pb) * 255 + half) / a));
                    dst[x * 4 + 3] = a;
                }
            }
        }
        bmp.UnlockBits(&bd);
    }

    return rgba;
}

#else

// Portable minimal fallback for non-Windows headless builds.
std::vector<uint8_t> rasterize_text_gdiplus(const TextStyle& style, uint32_t out_w, uint32_t out_h) {
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;
    const int cx = static_cast<int>(style.x * out_w);
    const int cy = static_cast<int>(style.y * out_h);
    const int bw = std::max(8, std::min<int>(static_cast<int>(out_w) - 4, static_cast<int>(style.text.size() * style.size * 0.25)));
    const int bh = std::max(6, std::min<int>(static_cast<int>(out_h) - 4, static_cast<int>(style.size * out_h / 1080.0)));
    const int x0 = std::max(0, cx - bw / 2);
    const int x1 = std::min<int>(static_cast<int>(out_w), cx + bw / 2);
    const int y0 = std::max(0, cy - bh / 2);
    const int y1 = std::min<int>(static_cast<int>(out_h), cy + bh / 2);
    const uint8_t r = static_cast<uint8_t>(std::clamp(style.color.r * 255.0, 0.0, 255.0));
    const uint8_t g = static_cast<uint8_t>(std::clamp(style.color.g * 255.0, 0.0, 255.0));
    const uint8_t b = static_cast<uint8_t>(std::clamp(style.color.b * 255.0, 0.0, 255.0));
    const uint8_t a = static_cast<uint8_t>(std::clamp(style.color.a * 255.0, 0.0, 255.0));
    for (int y = y0; y < y1; ++y) {
        for (int x = x0; x < x1; ++x) {
            const size_t o = (static_cast<size_t>(y) * out_w + static_cast<size_t>(x)) * 4;
            rgba[o + 0] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a;
        }
    }
    return rgba;
}

#endif

struct SrtCue {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

double parse_srt_ts(const std::string& s) {
    int h = 0, m = 0, sec = 0, ms = 0;
    char sep1 = 0, sep2 = 0, sep3 = 0;
    std::istringstream iss(s);
    if (iss >> h >> sep1 >> m >> sep2 >> sec >> sep3 >> ms) {
        return h * 3600.0 + m * 60.0 + sec + ms / 1000.0;
    }
    return -1.0;
}

std::vector<SrtCue> load_sidecar_srt_cached(const std::string& media_path) {
    static std::mutex mu;
    static std::unordered_map<std::string, std::vector<SrtCue>> cache;
    std::lock_guard<std::mutex> lk(mu);
    auto it = cache.find(media_path);
    if (it != cache.end()) return it->second;

    std::vector<SrtCue> cues;
    std::filesystem::path mp(std::u8string_view(reinterpret_cast<const char8_t*>(media_path.data()), media_path.size()));
    std::filesystem::path srt_path = mp;
    srt_path.replace_extension(".srt");
    std::error_code ec;
    if (std::filesystem::exists(srt_path, ec)) {
        std::ifstream ifs(srt_path);
        std::string line;
        while (std::getline(ifs, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            const size_t arrow = line.find("-->");
            if (arrow == std::string::npos) continue;
            const double st = parse_srt_ts(line.substr(0, arrow));
            const double en = parse_srt_ts(line.substr(arrow + 3));
            if (st < 0.0 || en <= st) continue;
            std::string body;
            while (std::getline(ifs, line)) {
                if (!line.empty() && line.back() == '\r') line.pop_back();
                if (line.empty()) break;
                if (!body.empty()) body += "\n";
                body += line;
            }
            if (!body.empty()) cues.push_back({st, en, body});
        }
    }
    cache[media_path] = cues;
    return cues;
}

} // namespace

std::vector<uint8_t> render_text_layer_rgba(const TextStyle& style, uint32_t out_width, uint32_t out_height) {
    if (style.text.empty() || out_width == 0 || out_height == 0) {
        return std::vector<uint8_t>(static_cast<size_t>(out_width) * out_height * 4, 0);
    }
    const std::string key = build_cache_key(style, out_width, out_height);
    std::vector<uint8_t> cached;
    if (text_cache().find(key, cached)) return cached;

    auto rendered = rasterize_text_gdiplus(style, out_width, out_height);
    text_cache().put(key, rendered);
    return rendered;
}

std::string resolve_caption_text_at(const Project& project, double time_sec) {
    if (!project.captions.has_value() || project.captions->hidden) return "";
    const auto& cap = *project.captions;

    // 1. Check explicit CaptionOverride entries (exact match within [ov.time, ov.time + 2.5s] or next override).
    if (!cap.overrides.empty()) {
        std::vector<const CaptionOverride*> sorted;
        for (const auto& ov : cap.overrides) sorted.push_back(&ov);
        std::sort(sorted.begin(), sorted.end(), [](const auto* a, const auto* b) { return a->time < b->time; });
        for (size_t i = 0; i < sorted.size(); ++i) {
            const double st = sorted[i]->time;
            const double en = (i + 1 < sorted.size()) ? std::min(st + 3.0, sorted[i + 1]->time) : (st + 3.0);
            if (time_sec >= st && time_sec < en) {
                return sorted[i]->text;
            }
        }
    }

    // 2. Fall back to sidecar .srt of active clips at time_sec (prefer clips marked captioned, else any active media clip).
    for (int pass = 0; pass < 2; ++pass) {
        for (const auto& c : project.clips) {
            if (!c.asset_id.has_value() || !clip_uses_source(c.kind)) continue;
            if (pass == 0 && !c.captioned.value_or(false)) continue;
            if (time_sec < c.start || time_sec >= c.end()) continue;
            const auto* asset = project.find_asset(*c.asset_id);
            if (!asset) continue;
            const auto cues = load_sidecar_srt_cached(asset->path);
            if (cues.empty()) continue;
            const double src_t = c.source_time_at(time_sec);
            for (const auto& cue : cues) {
                if (src_t >= cue.start && src_t < cue.end) return cue.text;
            }
        }
    }
    return "";
}

std::vector<uint8_t> render_caption_layer_rgba(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    TextStyle ts;
    ts.text = text;
    ts.font_name = "Microsoft YaHei UI";
    ts.bold = true;
    ts.size = std::clamp(style.size, 20.0, 220.0);
    ts.color = RGBA::white();
    ts.x = 0.5;
    ts.y = std::clamp(style.y, 0.1, 0.95);
    ts.outline = TextOutline{true, RGBA::black(), std::max(3.0, ts.size * 0.08)};
    ts.shadow = TextShadow{true, RGBA::black(), 0.72, 10.0, 4.0};
    return render_text_layer_rgba(ts, out_width, out_height);
}

} // namespace openeditroom
