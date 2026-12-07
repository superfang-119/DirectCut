#include "openeditroom/text_renderer.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <list>
#include <mutex>
#include <set>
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
    static constexpr size_t kMaxBytes = 128ULL * 1024ULL * 1024ULL; // 128 MB byte cap (prevents 4K 1.59GB blowup)
    using Payload = std::shared_ptr<const std::vector<uint8_t>>;
    struct Item {
        std::string key;
        Payload data;
        size_t bytes = 0;
    };
    std::mutex mu;
    std::list<Item> lru;
    std::unordered_map<std::string, decltype(lru)::iterator> index;
    size_t total_bytes = 0;

    Payload find(const std::string& key) {
        std::lock_guard<std::mutex> lk(mu);
        auto it = index.find(key);
        if (it == index.end()) return nullptr;
        lru.splice(lru.begin(), lru, it->second);
        return it->second->data;
    }

    void put(const std::string& key, const Payload& val) {
        if (!val) return;
        const size_t bytes = val->size();
        std::lock_guard<std::mutex> lk(mu);
        auto it = index.find(key);
        if (it != index.end()) {
            total_bytes = (total_bytes >= it->second->bytes) ? (total_bytes - it->second->bytes) : 0;
            it->second->data = val;
            it->second->bytes = bytes;
            total_bytes += bytes;
            lru.splice(lru.begin(), lru, it->second);
        } else {
            lru.push_front({key, val, bytes});
            index[key] = lru.begin();
            total_bytes += bytes;
        }
        while (lru.size() > 1 && (lru.size() > kMaxEntries || total_bytes > kMaxBytes)) {
            total_bytes = (total_bytes >= lru.back().bytes) ? (total_bytes - lru.back().bytes) : 0;
            index.erase(lru.back().key);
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

bool is_cjk_or_breakable(wchar_t ch) {
    return (ch >= 0x2E80 && ch <= 0x9FFF) ||
           (ch >= 0xF900 && ch <= 0xFAFF) ||
           (ch >= 0x3000 && ch <= 0x30FF) ||
           (ch >= 0xFF00 && ch <= 0xFFEF) ||
           (ch >= 0xAC00 && ch <= 0xD7AF);
}

bool is_no_line_start_punct(wchar_t ch) {
    switch (ch) {
        case L',': case L'.': case L'!': case L'?': case L';': case L':':
        case L')': case L']': case L'}': case L'%':
        case 0xFF0C: case 0x3002: case 0xFF01: case 0xFF1F:
        case 0x3001: case 0xFF1B: case 0xFF1A: case 0xFF09:
        case 0x300B: case 0x300D: case 0x300F: case 0x3011:
            return true;
        default:
            return false;
    }
}

struct WideToken {
    std::wstring text;
    bool space_before = false;
};

std::vector<WideToken> tokenize_wide_line(const std::wstring& line) {
    std::vector<WideToken> tokens;
    size_t i = 0;
    bool pending_space = false;
    while (i < line.size()) {
        if (line[i] == L' ' || line[i] == L'\t') {
            pending_space = true;
            ++i;
            continue;
        }
        if (is_cjk_or_breakable(line[i])) {
            std::wstring tok(1, line[i]);
            ++i;
            while (i < line.size() && is_no_line_start_punct(line[i])) {
                tok.push_back(line[i]);
                ++i;
            }
            if (!tokens.empty() && tok.size() == 1 && is_no_line_start_punct(tok[0]) && !pending_space) {
                tokens.back().text += tok;
            } else {
                tokens.push_back({std::move(tok), pending_space});
            }
            pending_space = false;
        } else {
            size_t start = i;
            ++i;
            while (i < line.size() && line[i] != L' ' && line[i] != L'\t' && !is_cjk_or_breakable(line[i])) {
                ++i;
            }
            while (i < line.size() && is_no_line_start_punct(line[i])) {
                ++i;
            }
            tokens.push_back({line.substr(start, i - start), pending_space});
            pending_space = false;
        }
    }
    return tokens;
}

float measure_line_width(
    const std::wstring& line,
    const Gdiplus::FontFamily* family,
    INT font_style,
    float em_size
) {
    if (line.empty()) return 0.0f;
    Gdiplus::GraphicsPath p(Gdiplus::FillModeWinding);
    Gdiplus::StringFormat sf(Gdiplus::StringFormat::GenericTypographic());
    sf.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap | Gdiplus::StringFormatFlagsNoClip | Gdiplus::StringFormatFlagsMeasureTrailingSpaces);
    p.AddString(line.c_str(), static_cast<INT>(line.size()), family, font_style, em_size, Gdiplus::PointF(0.0f, 0.0f), &sf);
    Gdiplus::RectF rc{};
    if (p.GetBounds(&rc) != Gdiplus::Ok) return 0.0f;
    return std::max(0.0f, std::max(rc.Width, rc.X + rc.Width));
}

std::vector<std::wstring> wrap_paragraphs(
    const std::vector<std::wstring>& raw_lines,
    const Gdiplus::FontFamily* family,
    INT font_style,
    float em_size,
    float max_w,
    float& out_max_line_w,
    bool& out_had_oversize_token
) {
    std::vector<std::wstring> result;
    out_max_line_w = 0.0f;
    out_had_oversize_token = false;

    for (const auto& raw : raw_lines) {
        if (raw.empty()) {
            result.push_back(L"");
            continue;
        }
        const float full_w = measure_line_width(raw, family, font_style, em_size);
        if (full_w <= max_w) {
            result.push_back(raw);
            out_max_line_w = std::max(out_max_line_w, full_w);
            continue;
        }

        const auto tokens = tokenize_wide_line(raw);
        if (tokens.empty()) {
            result.push_back(L"");
            continue;
        }

        std::wstring cur;
        float cur_w = 0.0f;
        for (const auto& tok : tokens) {
            if (cur.empty()) {
                cur = tok.text;
                cur_w = measure_line_width(cur, family, font_style, em_size);
                if (cur_w > max_w) out_had_oversize_token = true;
            } else {
                const std::wstring cand = cur + (tok.space_before ? L" " : L"") + tok.text;
                const float cand_w = measure_line_width(cand, family, font_style, em_size);
                if (cand_w <= max_w) {
                    cur = cand;
                    cur_w = cand_w;
                } else {
                    result.push_back(cur);
                    out_max_line_w = std::max(out_max_line_w, cur_w);
                    cur = tok.text;
                    cur_w = measure_line_width(cur, family, font_style, em_size);
                    if (cur_w > max_w) out_had_oversize_token = true;
                }
            }
        }
        if (!cur.empty()) {
            result.push_back(cur);
            out_max_line_w = std::max(out_max_line_w, cur_w);
        }
    }
    return result;
}

std::vector<uint8_t> rasterize_text_gdiplus(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    int highlight_word_idx = -1,
    const RGBA* highlight_color = nullptr
) {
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

    const double base_scale = static_cast<double>(out_h) / 1080.0;
    const double out_aspect = static_cast<double>(out_w) / std::max<double>(1.0, static_cast<double>(out_h));
    // Adapt base em-size gracefully for narrow aspect ratios (e.g., 9:16 vertical, 4:5 portrait, 1:1 square)
    // while keeping 16:9 landscape layout untouched.
    const double narrow_factor = (out_aspect < 1.35)
        ? std::clamp(std::sqrt(out_aspect / (16.0 / 9.0)), 0.56, 1.0)
        : 1.0;
    const double initial_scale = base_scale * narrow_factor;
    const float initial_em = static_cast<float>(std::clamp(style.size * initial_scale, 8.0, static_cast<double>(out_h) * 0.80));
    const INT font_style = style.bold ? Gdiplus::FontStyleBold : Gdiplus::FontStyleRegular;
    auto family = resolve_font_family(style.font_name, contains_non_ascii(style.text));
    if (!family || !family->IsAvailable()) return rgba;

    // Split explicit user paragraphs on '\n'.
    std::vector<std::wstring> raw_lines;
    {
        std::istringstream iss(style.text);
        std::string line;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            raw_lines.push_back(utf8_to_wide(line));
        }
        if (raw_lines.empty()) raw_lines.push_back(utf8_to_wide(style.text));
    }

    const float safe_w = static_cast<float>(out_w) * 0.88f;
    const float safe_h = static_cast<float>(out_h) * 0.86f;
    const float margin_x = static_cast<float>(out_w) * 0.055f;
    const float margin_y = static_cast<float>(out_h) * 0.045f;

    auto compute_effect_pad = [&](double eff_scale, float& pad_x, float& pad_y) {
        float ox = 0.0f, oy = 0.0f;
        if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
            const float pen_w = static_cast<float>(std::max(1.0, style.outline->width * eff_scale * 2.0));
            ox += pen_w + 2.0f;
            oy += pen_w + 2.0f;
        }
        if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
            const float dist = static_cast<float>(std::max(0.0, style.shadow->distance) * eff_scale);
            const float blur = static_cast<float>(std::max(0.0, style.shadow->blur) * eff_scale);
            ox += dist * 0.65f + blur * 0.55f + 2.0f;
            oy += dist * 0.95f + blur * 0.55f + 2.0f;
        }
        pad_x = ox;
        pad_y = oy;
    };

    // Iteratively word/CJK-wrap and proportionally shrink font size until all lines fit inside safe area.
    float em_size = initial_em;
    std::vector<std::wstring> lines;
    for (int attempt = 0; attempt < 10; ++attempt) {
        const double eff_scale = initial_scale * (static_cast<double>(em_size) / std::max(1.0f, initial_em));
        float pad_x = 0.0f, pad_y = 0.0f;
        compute_effect_pad(eff_scale, pad_x, pad_y);
        const float max_glyph_w = std::max(12.0f, safe_w - pad_x);

        float max_line_w = 0.0f;
        bool had_oversize = false;
        lines = wrap_paragraphs(raw_lines, family.get(), font_style, em_size, max_glyph_w, max_line_w, had_oversize);

        const float line_h = em_size * 1.24f;
        const float total_h = line_h * static_cast<float>(lines.size()) + pad_y;
        const bool w_ok = (!had_oversize) && (max_line_w <= max_glyph_w + 0.5f);
        const bool h_ok = (total_h <= safe_h + 0.5f);
        if (w_ok && h_ok) break;
        if (em_size <= 8.05f) break;

        float shrink = 0.88f;
        if (max_line_w > max_glyph_w && max_line_w > 1.0f) {
            shrink = std::min(shrink, (max_glyph_w / max_line_w) * 0.94f);
        }
        if (total_h > safe_h && total_h > 1.0f) {
            shrink = std::min(shrink, (safe_h / total_h) * 0.94f);
        }
        em_size = std::max(8.0f, em_size * std::clamp(shrink, 0.50f, 0.92f));
    }

    const double final_scale = initial_scale * (static_cast<double>(em_size) / std::max(1.0f, initial_em));
    const float line_height = em_size * 1.24f;
    const float total_h = line_height * static_cast<float>(lines.size());
    const float cx = static_cast<float>(style.x * static_cast<double>(out_w));
    const float cy = static_cast<float>(style.y * static_cast<double>(out_h));
    const float top_y = cy - total_h * 0.5f;

    Gdiplus::StringFormat sf(Gdiplus::StringFormat::GenericTypographic());
    sf.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap | Gdiplus::StringFormatFlagsNoClip | Gdiplus::StringFormatFlagsMeasureTrailingSpaces);

    const bool use_karaoke = (highlight_word_idx >= 0 && highlight_color != nullptr);
    Gdiplus::GraphicsPath path(Gdiplus::FillModeWinding);
    Gdiplus::GraphicsPath norm_path(Gdiplus::FillModeWinding);
    Gdiplus::GraphicsPath hl_path(Gdiplus::FillModeWinding);
    int global_tok_idx = 0;

    for (size_t i = 0; i < lines.size(); ++i) {
        if (lines[i].empty()) continue;
        Gdiplus::GraphicsPath line_path(Gdiplus::FillModeWinding);
        line_path.AddString(lines[i].c_str(), static_cast<INT>(lines[i].size()), family.get(), font_style, em_size, Gdiplus::PointF(0.0f, 0.0f), &sf);
        Gdiplus::RectF lrc{};
        if (line_path.GetBounds(&lrc) != Gdiplus::Ok || lrc.Width <= 0.0f) continue;
        const float ly = top_y + (static_cast<float>(i) + 0.5f) * line_height;
        const float dx = cx - (lrc.X + lrc.Width * 0.5f);
        const float dy = ly - (lrc.Y + lrc.Height * 0.5f);

        if (!use_karaoke) {
            Gdiplus::Matrix lm;
            lm.Translate(dx, dy);
            line_path.Transform(&lm);
            path.AddPath(&line_path, FALSE);
        } else {
            const auto line_tokens = tokenize_wide_line(lines[i]);
            std::wstring prefix;
            for (const auto& tok : line_tokens) {
                std::wstring with_space = prefix;
                if (!with_space.empty() && tok.space_before) with_space.push_back(L' ');
                const std::wstring prefix_and_tok = with_space + tok.text;
                const float tok_w = measure_line_width(tok.text, family.get(), font_style, em_size);
                const float end_w = measure_line_width(prefix_and_tok, family.get(), font_style, em_size);
                const float x_off = with_space.empty() ? 0.0f : std::max(0.0f, end_w - tok_w);

                Gdiplus::GraphicsPath tpath(Gdiplus::FillModeWinding);
                tpath.AddString(tok.text.c_str(), static_cast<INT>(tok.text.size()), family.get(), font_style, em_size, Gdiplus::PointF(x_off, 0.0f), &sf);
                Gdiplus::Matrix lm;
                lm.Translate(dx, dy);
                tpath.Transform(&lm);
                path.AddPath(&tpath, FALSE);
                if (global_tok_idx == highlight_word_idx) {
                    hl_path.AddPath(&tpath, FALSE);
                } else {
                    norm_path.AddPath(&tpath, FALSE);
                }
                prefix = prefix_and_tok;
                ++global_tok_idx;
            }
        }
    }

    // Hard safety-box guarantee: account for outline stroke + drop shadow halo so no pixel is clipped at canvas edges.
    float outline_half = 0.0f;
    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
        outline_half = static_cast<float>(std::max(1.0, style.outline->width * final_scale * 2.0)) * 0.5f + 1.0f;
    }
    float sh_left = 0.0f, sh_right = 0.0f, sh_top = 0.0f, sh_bottom = 0.0f;
    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        const float dist = static_cast<float>(std::max(0.0, style.shadow->distance) * final_scale);
        const float blur = static_cast<float>(std::max(0.0, style.shadow->blur) * final_scale);
        const float bdx = dist * 0.55f;
        const float bdy = dist * 0.85f;
        const float halo = blur * 0.25f;
        sh_left = std::max(0.0f, -(bdx - halo));
        sh_right = std::max(0.0f, bdx + halo);
        sh_top = std::max(0.0f, -(bdy - halo));
        sh_bottom = std::max(0.0f, bdy + halo);
    }

    Gdiplus::RectF bounds{};
    if (path.GetBounds(&bounds) == Gdiplus::Ok && bounds.Width > 0.5f && bounds.Height > 0.5f) {
        const float max_inner_w = std::max(8.0f, static_cast<float>(out_w) - 2.0f * margin_x - 2.0f * outline_half - sh_left - sh_right);
        const float max_inner_h = std::max(8.0f, static_cast<float>(out_h) - 2.0f * margin_y - 2.0f * outline_half - sh_top - sh_bottom);
        if (bounds.Width > max_inner_w || bounds.Height > max_inner_h) {
            const float s = std::min(max_inner_w / bounds.Width, max_inner_h / bounds.Height);
            const float bcx = bounds.X + bounds.Width * 0.5f;
            const float bcy = bounds.Y + bounds.Height * 0.5f;
            Gdiplus::Matrix sm;
            sm.Translate(bcx, bcy);
            sm.Scale(s, s);
            sm.Translate(-bcx, -bcy);
            path.Transform(&sm);
            if (use_karaoke) {
                norm_path.Transform(&sm);
                hl_path.Transform(&sm);
            }
            path.GetBounds(&bounds);
        }
        const float eff_left = bounds.X - outline_half - sh_left;
        const float eff_right = bounds.X + bounds.Width + outline_half + sh_right;
        const float eff_top = bounds.Y - outline_half - sh_top;
        const float eff_bottom = bounds.Y + bounds.Height + outline_half + sh_bottom;
        float shift_x = 0.0f;
        float shift_y = 0.0f;
        if (eff_left < margin_x) shift_x = margin_x - eff_left;
        else if (eff_right > static_cast<float>(out_w) - margin_x) shift_x = (static_cast<float>(out_w) - margin_x) - eff_right;
        if (eff_top < margin_y) shift_y = margin_y - eff_top;
        else if (eff_bottom > static_cast<float>(out_h) - margin_y) shift_y = (static_cast<float>(out_h) - margin_y) - eff_bottom;
        if (std::abs(shift_x) > 0.25f || std::abs(shift_y) > 0.25f) {
            Gdiplus::Matrix tm;
            tm.Translate(shift_x, shift_y);
            path.Transform(&tm);
            if (use_karaoke) {
                norm_path.Transform(&tm);
                hl_path.Transform(&tm);
            }
        }
    }

    // 1. Optional drop shadow (multi-tap soft halo + offset)
    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        const auto& sh = *style.shadow;
        const float dist = static_cast<float>(std::max(0.0, sh.distance) * final_scale);
        const float blur = static_cast<float>(std::max(0.0, sh.blur) * final_scale);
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
        const float pen_w = static_cast<float>(std::max(1.0, o.width * final_scale * 2.0));
        Gdiplus::Pen pen(Gdiplus::Color(to_u8(o.color.a), to_u8(o.color.r), to_u8(o.color.g), to_u8(o.color.b)), pen_w);
        pen.SetLineJoin(Gdiplus::LineJoinRound);
        g.DrawPath(&pen, &path);
    }

    // 3. Main crisp fill (splits active karaoke word into highlight_color when enabled)
    Gdiplus::SolidBrush brush(Gdiplus::Color(to_u8(style.color.a), to_u8(style.color.r), to_u8(style.color.g), to_u8(style.color.b)));
    if (use_karaoke) {
        g.FillPath(&brush, &norm_path);
        Gdiplus::SolidBrush hl_brush(Gdiplus::Color(
            to_u8(highlight_color->a), to_u8(highlight_color->r),
            to_u8(highlight_color->g), to_u8(highlight_color->b)
        ));
        g.FillPath(&hl_brush, &hl_path);
    } else {
        g.FillPath(&brush, &path);
    }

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

// Portable minimal fallback for non-Windows headless builds (respects 88% safe width).
std::vector<uint8_t> rasterize_text_gdiplus(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    int highlight_word_idx = -1,
    const RGBA* highlight_color = nullptr
) {
    (void)highlight_word_idx;
    (void)highlight_color;
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;
    const int margin_x = std::max(2, static_cast<int>(std::lround(out_w * 0.06)));
    const int margin_y = std::max(2, static_cast<int>(std::lround(out_h * 0.05)));
    const int max_bw = std::max(8, static_cast<int>(out_w) - 2 * margin_x);
    const int max_bh = std::max(6, static_cast<int>(out_h) - 2 * margin_y);
    const int bw = std::max(8, std::min<int>(max_bw, static_cast<int>(style.text.size() * style.size * 0.25)));
    const int bh = std::max(6, std::min<int>(max_bh, static_cast<int>(style.size * out_h / 1080.0)));
    const int cx = std::clamp(static_cast<int>(style.x * out_w), margin_x + bw / 2, static_cast<int>(out_w) - margin_x - bw / 2);
    const int cy = std::clamp(static_cast<int>(style.y * out_h), margin_y + bh / 2, static_cast<int>(out_h) - margin_y - bh / 2);
    const int x0 = std::max(margin_x, cx - bw / 2);
    const int x1 = std::min<int>(static_cast<int>(out_w) - margin_x, cx + bw / 2);
    const int y0 = std::max(margin_y, cy - bh / 2);
    const int y1 = std::min<int>(static_cast<int>(out_h) - margin_y, cy + bh / 2);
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

struct CachedTranscriptWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

std::string media_cache_root_local() {
#ifdef _WIN32
    auto get_env_str = [](const char* name) -> std::string {
        char* val = nullptr;
        size_t len = 0;
        if (_dupenv_s(&val, &len, name) == 0 && val) {
            std::string s(val);
            free(val);
            return s;
        }
        return "";
    };
    if (std::string env_dir = get_env_str("OPENEDITROOM_CACHE_DIR"); !env_dir.empty()) return env_dir;
    if (std::string local = get_env_str("LOCALAPPDATA"); !local.empty()) {
        return (std::filesystem::path(local) / "OpenEditroom").generic_string();
    }
#else
    if (const char* env_dir = std::getenv("OPENEDITROOM_CACHE_DIR"); env_dir && *env_dir) return env_dir;
    if (const char* home = std::getenv("HOME"); home && *home) {
        return (std::filesystem::path(home) / ".cache" / "OpenEditroom").generic_string();
    }
#endif
    return (std::filesystem::temp_directory_path() / "OpenEditroomCache").generic_string();
}

std::string media_fnv1a_key_local(const std::string& file_path) {
    std::error_code ec;
    const std::filesystem::path p = utf8_to_path(file_path);
    uint64_t size = 0;
    int64_t mtime = 0;
    if (std::filesystem::exists(p, ec)) {
        size = std::filesystem::file_size(p, ec);
        mtime = std::filesystem::last_write_time(p, ec).time_since_epoch().count();
    }
    const std::string stamp = file_path + "|" + std::to_string(size) + "|" + std::to_string(mtime);
    uint64_t hash = 0xcbf29ce484222325ULL;
    for (unsigned char b : stamp) {
        hash = (hash ^ b) * 0x100000001b3ULL;
    }
    std::ostringstream oss;
    oss << std::hex << hash;
    return oss.str();
}

std::vector<CachedTranscriptWord> load_cached_transcript_words(const std::string& media_path) {
    struct Entry {
        int64_t json_mtime = -1;
        std::vector<CachedTranscriptWord> words;
    };
    static std::mutex mu;
    static std::unordered_map<std::string, Entry> cache;

    std::error_code ec;
    const std::filesystem::path json_path =
        utf8_to_path(media_cache_root_local()) / "Transcripts" / (media_fnv1a_key_local(media_path) + ".json");
    if (!std::filesystem::exists(json_path, ec)) return {};
    const int64_t mtime = std::filesystem::last_write_time(json_path, ec).time_since_epoch().count();

    {
        std::lock_guard<std::mutex> lk(mu);
        auto it = cache.find(media_path);
        if (it != cache.end() && it->second.json_mtime == mtime) {
            return it->second.words;
        }
    }

    std::vector<CachedTranscriptWord> words;
    try {
        std::ifstream ifs(json_path, std::ios::binary);
        if (ifs) {
            const auto j = nlohmann::json::parse(ifs);
            if (j.contains("words") && j["words"].is_array()) {
                words.reserve(j["words"].size());
                for (const auto& wj : j["words"]) {
                    if (!wj.is_object()) continue;
                    const std::string txt = wj.value("text", "");
                    if (txt.empty()) continue;
                    const double st = wj.value("start", 0.0);
                    const double en = std::max(st + 0.04, wj.value("end", st + 0.25));
                    words.push_back({st, en, txt});
                }
            }
        }
    } catch (...) {}

    {
        std::lock_guard<std::mutex> lk(mu);
        cache[media_path] = {mtime, words};
    }
    return words;
}

std::vector<SrtCue> load_sidecar_srt_cached(const std::string& media_path) {
    struct Entry {
        std::string found_path;
        int64_t mtime = -1;
        std::vector<SrtCue> cues;
    };
    static std::mutex mu;
    static std::unordered_map<std::string, Entry> cache;

    const std::filesystem::path mp = utf8_to_path(media_path);
    std::error_code ec;
    std::filesystem::path chosen;
    int64_t cur_mtime = -1;
    for (const char* ext : {".srt", ".vtt"}) {
        std::filesystem::path sub_path = mp;
        sub_path.replace_extension(ext);
        if (std::filesystem::exists(sub_path, ec)) {
            chosen = sub_path;
            cur_mtime = std::filesystem::last_write_time(sub_path, ec).time_since_epoch().count();
            break;
        }
    }
    const std::string chosen_utf8 = chosen.empty() ? "" : path_to_utf8(chosen);

    {
        std::lock_guard<std::mutex> lk(mu);
        auto it = cache.find(media_path);
        if (it != cache.end() && it->second.found_path == chosen_utf8 && it->second.mtime == cur_mtime) {
            return it->second.cues;
        }
    }

    std::vector<SrtCue> cues;
    if (!chosen.empty()) {
        std::ifstream ifs(chosen, std::ios::binary);
        if (ifs) {
            std::ostringstream oss;
            oss << ifs.rdbuf();
            const auto parsed = parse_subtitle_text(oss.str());
            for (const auto& sc : parsed) {
                cues.push_back({sc.start, sc.end, sc.text});
            }
        }
    }

    {
        std::lock_guard<std::mutex> lk(mu);
        cache[media_path] = {chosen_utf8, cur_mtime, cues};
    }
    return cues;
}

// Splits UTF-8 cue text into display tokens aligned with tokenize_wide_line() for uniform karaoke interpolation.
std::vector<std::string> split_utf8_display_tokens(const std::string& text) {
    std::vector<std::string> out;
    size_t i = 0;
    const size_t n = text.size();
    auto is_space = [](unsigned char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; };
    while (i < n) {
        while (i < n && is_space(static_cast<unsigned char>(text[i]))) ++i;
        if (i >= n) break;
        const unsigned char b = static_cast<unsigned char>(text[i]);
        if (b >= 0xE2) {
            // Decode 3-byte or 4-byte UTF-8 CJK/symbol codepoint as its own karaoke token.
            size_t len = (b >= 0xF0) ? 4 : 3;
            if (i + len > n) len = n - i;
            out.push_back(text.substr(i, len));
            i += len;
        } else {
            const size_t st = i;
            while (i < n && !is_space(static_cast<unsigned char>(text[i])) && static_cast<unsigned char>(text[i]) < 0xE2) {
                ++i;
            }
            out.push_back(text.substr(st, i - st));
        }
    }
    return out;
}

ResolvedCaptionCue make_interpolated_cue(
    const std::string& text,
    double cue_start,
    double cue_end,
    double time_sec
) {
    ResolvedCaptionCue cue;
    cue.start = cue_start;
    cue.end = cue_end;
    cue.text = text;
    const auto toks = split_utf8_display_tokens(text);
    if (toks.empty()) return cue;
    const double span = std::max(0.05, cue_end - cue_start);
    const double step = span / static_cast<double>(toks.size());
    cue.words.reserve(toks.size());
    for (size_t i = 0; i < toks.size(); ++i) {
        const double ws = cue_start + step * static_cast<double>(i);
        const double we = cue_start + step * static_cast<double>(i + 1);
        cue.words.push_back({ws, we, toks[i]});
        if (time_sec >= ws && time_sec < we) {
            cue.active_word_index = static_cast<int>(i);
        }
    }
    if (cue.active_word_index < 0 && time_sec >= cue_start && time_sec <= cue_end) {
        const double frac = std::clamp((time_sec - cue_start) / span, 0.0, 0.9999);
        cue.active_word_index = std::min<int>(static_cast<int>(toks.size()) - 1, static_cast<int>(frac * toks.size()));
    }
    return cue;
}

} // namespace

std::shared_ptr<const std::vector<uint8_t>> render_text_layer_rgba_shared(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    if (style.text.empty() || out_width == 0 || out_height == 0) {
        return std::make_shared<std::vector<uint8_t>>(static_cast<size_t>(out_width) * out_height * 4, 0);
    }
    const std::string key = build_cache_key(style, out_width, out_height);
    if (auto cached = text_cache().find(key)) return cached;

    auto rendered = std::make_shared<std::vector<uint8_t>>(rasterize_text_gdiplus(style, out_width, out_height));
    text_cache().put(key, rendered);
    return rendered;
}

std::vector<uint8_t> render_text_layer_rgba(const TextStyle& style, uint32_t out_width, uint32_t out_height) {
    auto shared = render_text_layer_rgba_shared(style, out_width, out_height);
    return shared ? *shared : std::vector<uint8_t>{};
}

std::string apply_caption_fixes_text(const Project& project, std::string text) {
    if (text.empty() || !project.caption_fixes.has_value() || project.caption_fixes->empty()) {
        return text;
    }
    // Sort keys longest-first so longer phrases replace before shorter substrings.
    std::vector<std::pair<std::string, std::string>> rules(
        project.caption_fixes->begin(), project.caption_fixes->end()
    );
    std::sort(rules.begin(), rules.end(), [](const auto& a, const auto& b) {
        return a.first.size() > b.first.size();
    });
    for (const auto& [from, to] : rules) {
        if (from.empty() || from == to) continue;
        size_t pos = 0;
        while ((pos = text.find(from, pos)) != std::string::npos) {
            text.replace(pos, from.size(), to);
            pos += to.size();
        }
    }
    return text;
}

ResolvedCaptionCue resolve_caption_cue_at(const Project& project, double time_sec) {
    if (!project.captions.has_value() || project.captions->hidden) return {};
    const auto& cap = *project.captions;

    // 1. Check explicit CaptionOverride entries (exact match within [ov.time, ov.time + 3.0s] or next override).
    if (!cap.overrides.empty()) {
        std::vector<const CaptionOverride*> sorted;
        for (const auto& ov : cap.overrides) sorted.push_back(&ov);
        std::sort(sorted.begin(), sorted.end(), [](const auto* a, const auto* b) { return a->time < b->time; });
        for (size_t i = 0; i < sorted.size(); ++i) {
            const double st = sorted[i]->time;
            const double en = (i + 1 < sorted.size()) ? std::min(st + 3.0, sorted[i + 1]->time) : (st + 3.0);
            if (time_sec >= st && time_sec < en) {
                const std::string fixed = apply_caption_fixes_text(project, sorted[i]->text);
                return make_interpolated_cue(fixed, st, en, time_sec);
            }
        }
    }

    // 2. Dynamic clip-bound captions: follow active media clips across move, trim, sourceStart, speed & reverse.
    //    Pass 0 prefers explicitly captioned clips; pass 1 falls back to any active media clip with transcript/sidecar.
    for (int pass = 0; pass < 2; ++pass) {
        for (const auto& c : project.clips) {
            if (!c.asset_id.has_value() || !clip_uses_source(c.kind)) continue;
            if (pass == 0 && !c.captioned.value_or(false)) continue;
            if (time_sec < c.start || time_sec >= c.end()) continue;
            const auto* asset = project.find_asset(*c.asset_id);
            if (!asset) continue;

            double src_t = c.source_time_at(time_sec);
            if (c.is_reversed() && asset->duration > 0.0) {
                src_t = std::clamp(asset->duration - src_t, 0.0, asset->duration);
            }
            const double sp = std::max(0.05, c.speed);

            // 2a. Cached word-level transcript JSON (true per-word karaoke timestamps)
            const auto twords = load_cached_transcript_words(asset->path);
            if (!twords.empty()) {
                // Group transcript words into compact phrase windows (<= 7 words, split on >0.65s pause or sentence punctuation).
                std::vector<std::pair<size_t, size_t>> phrases;
                size_t ps = 0;
                for (size_t i = 0; i < twords.size(); ++i) {
                    const bool gap_break = (i + 1 < twords.size()) && ((twords[i + 1].start - twords[i].end) > 0.65);
                    const char last_ch = twords[i].text.empty() ? '\0' : twords[i].text.back();
                    const bool punct_break = (last_ch == '.' || last_ch == '!' || last_ch == '?');
                    const bool len_break = (i - ps + 1 >= 7);
                    if (gap_break || punct_break || len_break || i + 1 == twords.size()) {
                        phrases.push_back({ps, i + 1});
                        ps = i + 1;
                    }
                }
                for (const auto& [b, e] : phrases) {
                    const double win_src_start = twords[b].start;
                    const double win_src_end = twords[e - 1].end;
                    if (src_t >= win_src_start - 0.02 && src_t < win_src_end + 0.12) {
                        const double tl_s = c.start + (win_src_start - c.source_start) / sp;
                        const double tl_e = c.start + (win_src_end - c.source_start) / sp;

                        // Check original Editroom per-asset captionFixes override first
                        if (project.asset_caption_fixes.has_value()) {
                            auto fit = project.asset_caption_fixes->find(asset->id);
                            if (fit != project.asset_caption_fixes->end()) {
                                for (const auto& afx : fit->second) {
                                    if (std::abs(afx.start - win_src_start) < 0.25 && !afx.text.empty()) {
                                        return make_interpolated_cue(apply_caption_fixes_text(project, afx.text), tl_s, tl_e, time_sec);
                                    }
                                }
                            }
                        }

                        ResolvedCaptionCue cue;
                        cue.start = tl_s;
                        cue.end = tl_e;
                        int active_idx = -1;
                        std::string joined;
                        for (size_t wi = b; wi < e; ++wi) {
                            const std::string wtxt = apply_caption_fixes_text(project, twords[wi].text);
                            if (!joined.empty()) joined.push_back(' ');
                            joined += wtxt;
                            const double w_tl_s = c.start + (twords[wi].start - c.source_start) / sp;
                            const double w_tl_e = c.start + (twords[wi].end - c.source_start) / sp;
                            cue.words.push_back({w_tl_s, w_tl_e, wtxt});
                            if (src_t >= twords[wi].start - 0.02 && src_t <= twords[wi].end + 0.04) {
                                active_idx = static_cast<int>(wi - b);
                            } else if (src_t >= twords[wi].start) {
                                active_idx = static_cast<int>(wi - b);
                            }
                        }
                        cue.text = apply_caption_fixes_text(project, joined);
                        cue.active_word_index = (active_idx >= 0) ? active_idx : 0;
                        return cue;
                    }
                }
            }

            // 2b. Sidecar .srt / .vtt fallback bound dynamically to clip source_time_at()
            const auto cues = load_sidecar_srt_cached(asset->path);
            for (const auto& sc : cues) {
                if (src_t >= sc.start && src_t < sc.end) {
                    const double tl_s = c.start + (sc.start - c.source_start) / sp;
                    const double tl_e = c.start + (sc.end - c.source_start) / sp;
                    return make_interpolated_cue(apply_caption_fixes_text(project, sc.text), tl_s, tl_e, time_sec);
                }
            }
        }
    }
    return {};
}

std::string resolve_caption_text_at(const Project& project, double time_sec) {
    return resolve_caption_cue_at(project, time_sec).text;
}

std::shared_ptr<const std::vector<uint8_t>> render_caption_cue_rgba_shared(
    const ResolvedCaptionCue& cue,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    if (cue.text.empty() || out_width == 0 || out_height == 0) {
        return std::make_shared<std::vector<uint8_t>>(static_cast<size_t>(out_width) * out_height * 4, 0);
    }

    TextStyle ts;
    ts.text = cue.text;
    ts.font_name = "Microsoft YaHei UI";
    ts.bold = true;
    ts.size = std::clamp(style.size, 20.0, 220.0);
    ts.color = style.text_color.value_or(RGBA::white());
    ts.x = 0.5;
    ts.y = std::clamp(style.y, 0.1, 0.95);

    const double out_w_px = !style.outline
        ? 0.0
        : std::clamp(style.outline_width.value_or(std::max(3.0, ts.size * 0.08)), 0.0, 40.0);
    if (out_w_px > 0.05) {
        ts.outline = TextOutline{true, style.outline_color.value_or(RGBA::black()), out_w_px};
    } else {
        ts.outline.reset();
    }
    ts.shadow = TextShadow{true, RGBA::black(), 0.72, 10.0, 4.0};

    const RGBA hl_color = style.highlight_color.value_or(RGBA{1.0, 0.86, 0.18, 1.0});
    const int hl_idx = (style.highlight && cue.active_word_index >= 0) ? cue.active_word_index : -1;
    if (hl_idx < 0) {
        return render_text_layer_rgba_shared(ts, out_width, out_height);
    }

    std::ostringstream key_oss;
    key_oss << build_cache_key(ts, out_width, out_height)
            << "|K:" << hl_idx << "|"
            << static_cast<int>(std::lround(hl_color.r * 255)) << ","
            << static_cast<int>(std::lround(hl_color.g * 255)) << ","
            << static_cast<int>(std::lround(hl_color.b * 255)) << ","
            << static_cast<int>(std::lround(hl_color.a * 255));
    const std::string key = key_oss.str();
    if (auto cached = text_cache().find(key)) return cached;

    auto rendered = std::make_shared<std::vector<uint8_t>>(
        rasterize_text_gdiplus(ts, out_width, out_height, hl_idx, &hl_color)
    );
    text_cache().put(key, rendered);
    return rendered;
}

std::shared_ptr<const std::vector<uint8_t>> render_caption_layer_rgba_shared(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    ResolvedCaptionCue cue;
    cue.text = text;
    cue.active_word_index = -1;
    return render_caption_cue_rgba_shared(cue, style, out_width, out_height);
}

std::vector<uint8_t> render_caption_layer_rgba(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    auto shared = render_caption_layer_rgba_shared(text, style, out_width, out_height);
    return shared ? *shared : std::vector<uint8_t>{};
}

namespace {

double parse_subtitle_timestamp(std::string s) {
    auto trim = [](std::string& x) {
        const auto a = x.find_first_not_of(" \t\r\n");
        if (a == std::string::npos) { x.clear(); return; }
        const auto b = x.find_last_not_of(" \t\r\n");
        x = x.substr(a, b - a + 1);
    };
    trim(s);
    // Strip optional trailing WebVTT cue settings (e.g. "00:00:03.500 align:center position:50%")
    const auto sp = s.find_first_of(" \t");
    if (sp != std::string::npos) s.resize(sp);
    if (s.empty()) return -1.0;

    // Normalize decimal separator ',' -> '.'
    for (char& ch : s) if (ch == ',') ch = '.';

    // Split by ':' -> supports HH:MM:SS.mmm and MM:SS.mmm
    std::vector<std::string> parts;
    std::istringstream iss(s);
    std::string tok;
    while (std::getline(iss, tok, ':')) parts.push_back(tok);
    try {
        if (parts.size() == 3) {
            const double h = std::stod(parts[0]);
            const double m = std::stod(parts[1]);
            const double sec = std::stod(parts[2]);
            if (h < 0.0 || m < 0.0 || sec < 0.0) return -1.0;
            return h * 3600.0 + m * 60.0 + sec;
        }
        if (parts.size() == 2) {
            const double m = std::stod(parts[0]);
            const double sec = std::stod(parts[1]);
            if (m < 0.0 || sec < 0.0) return -1.0;
            return m * 60.0 + sec;
        }
    } catch (...) {
        return -1.0;
    }
    return -1.0;
}

std::string format_subtitle_timestamp(double sec, char decimal_sep) {
    sec = std::max(0.0, sec);
    const int64_t total_ms = static_cast<int64_t>(std::llround(sec * 1000.0));
    const int64_t ms = total_ms % 1000;
    const int64_t total_s = total_ms / 1000;
    const int64_t s = total_s % 60;
    const int64_t m = (total_s / 60) % 60;
    const int64_t h = total_s / 3600;
    std::ostringstream oss;
    oss << std::setfill('0')
        << std::setw(2) << h << ':'
        << std::setw(2) << m << ':'
        << std::setw(2) << s << decimal_sep
        << std::setw(3) << ms;
    return oss.str();
}

std::vector<SubtitleCue> collect_project_export_cues(const Project& project, bool apply_fixes) {
    std::vector<SubtitleCue> cues;
    if (project.captions.has_value() && !project.captions->overrides.empty()) {
        std::vector<CaptionOverride> sorted = project.captions->overrides;
        std::sort(sorted.begin(), sorted.end(), [](const CaptionOverride& a, const CaptionOverride& b) {
            return a.time < b.time;
        });
        for (size_t i = 0; i < sorted.size(); ++i) {
            const double st = std::max(0.0, sorted[i].time);
            double en = st + 3.0;
            if (i + 1 < sorted.size()) {
                en = std::max(st + 0.25, std::min(st + 3.0, sorted[i + 1].time));
            }
            std::string body = apply_fixes ? apply_caption_fixes_text(project, sorted[i].text) : sorted[i].text;
            if (!body.empty()) cues.push_back({st, en, std::move(body)});
        }
        return cues;
    }

    // Dynamic clip-bound captions: prefer disk word-level Transcripts/*.json, falling back to sidecar .srt/.vtt.
    bool any_captioned = false;
    for (const auto& c : project.clips) {
        if (c.captioned.value_or(false)) { any_captioned = true; break; }
    }
    std::set<std::string> seen_links;
    for (const auto& c : project.clips) {
        if (!c.asset_id.has_value() || !clip_uses_source(c.kind) || c.is_reversed()) continue;
        if (any_captioned && !c.captioned.value_or(false)) continue;
        // Avoid duplicating cues when linked video + audio share the same source interval.
        if (c.link_id.has_value()) {
            if (seen_links.count(*c.link_id)) continue;
            seen_links.insert(*c.link_id);
        }
        const auto* asset = project.find_asset(*c.asset_id);
        if (!asset) continue;
        const double sp = std::max(0.05, c.speed);
        const double src_start = c.source_start;
        const double src_end = c.source_start + c.source_length();

        const auto twords = load_cached_transcript_words(asset->path);
        if (!twords.empty()) {
            // Collect transcript words overlapping this clip's source span.
            std::vector<CachedTranscriptWord> in_span;
            for (const auto& w : twords) {
                const double mid = 0.5 * (w.start + w.end);
                if (mid >= src_start && mid < src_end) in_span.push_back(w);
            }
            size_t ps = 0;
            for (size_t i = 0; i < in_span.size(); ++i) {
                const bool gap_break = (i + 1 < in_span.size()) && ((in_span[i + 1].start - in_span[i].end) > 0.65);
                const char last_ch = in_span[i].text.empty() ? '\0' : in_span[i].text.back();
                const bool punct_break = (last_ch == '.' || last_ch == '!' || last_ch == '?');
                const bool len_break = (i - ps + 1 >= 7);
                if (gap_break || punct_break || len_break || i + 1 == in_span.size()) {
                    const double s0 = std::max(in_span[ps].start, src_start);
                    const double s1 = std::min(in_span[i].end, src_end);
                    const double tl_s = c.start + (s0 - src_start) / sp;
                    const double tl_e = std::min(c.end(), std::max(tl_s + 0.15, c.start + (s1 - src_start) / sp));
                    std::string joined;
                    if (apply_fixes && project.asset_caption_fixes.has_value()) {
                        auto fit = project.asset_caption_fixes->find(asset->id);
                        if (fit != project.asset_caption_fixes->end()) {
                            for (const auto& afx : fit->second) {
                                if (std::abs(afx.start - in_span[ps].start) < 0.25 && !afx.text.empty()) {
                                    joined = afx.text;
                                    break;
                                }
                            }
                        }
                    }
                    if (joined.empty()) {
                        for (size_t wi = ps; wi <= i; ++wi) {
                            if (!joined.empty()) joined.push_back(' ');
                            joined += in_span[wi].text;
                        }
                    }
                    std::string body = apply_fixes ? apply_caption_fixes_text(project, joined) : joined;
                    if (!body.empty() && tl_e > tl_s + 0.05) {
                        cues.push_back({tl_s, tl_e, std::move(body)});
                    }
                    ps = i + 1;
                }
            }
            continue;
        }

        const auto sidecar = load_sidecar_srt_cached(asset->path);
        for (const auto& sc : sidecar) {
            if (sc.end <= src_start || sc.start >= src_end) continue;
            const double s0 = std::max(sc.start, src_start);
            const double s1 = std::min(sc.end, src_end);
            const double tl_s = c.start + (s0 - src_start) / sp;
            const double tl_e = c.start + (s1 - src_start) / sp;
            if (tl_e > tl_s + 0.05) {
                std::string body = apply_fixes ? apply_caption_fixes_text(project, sc.text) : sc.text;
                if (!body.empty()) cues.push_back({tl_s, tl_e, std::move(body)});
            }
        }
    }
    std::sort(cues.begin(), cues.end(), [](const SubtitleCue& a, const SubtitleCue& b) { return a.start < b.start; });
    return cues;
}

} // namespace

std::vector<SubtitleCue> parse_subtitle_text(const std::string& content) {
    std::string text = content;
    // Strip UTF-8 BOM if present
    if (text.size() >= 3 &&
        static_cast<unsigned char>(text[0]) == 0xEF &&
        static_cast<unsigned char>(text[1]) == 0xBB &&
        static_cast<unsigned char>(text[2]) == 0xBF) {
        text.erase(0, 3);
    }

    std::vector<SubtitleCue> cues;
    std::istringstream iss(text);
    std::string line;
    bool skipping_vtt_block = false;

    while (std::getline(iss, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (skipping_vtt_block) {
            if (line.empty()) skipping_vtt_block = false;
            continue;
        }
        if (line.rfind("WEBVTT", 0) == 0) continue;
        if (line.rfind("NOTE", 0) == 0 || line.rfind("STYLE", 0) == 0 || line.rfind("REGION", 0) == 0) {
            skipping_vtt_block = true;
            continue;
        }
        const size_t arrow = line.find("-->");
        if (arrow == std::string::npos) continue;

        const double st = parse_subtitle_timestamp(line.substr(0, arrow));
        const double en = parse_subtitle_timestamp(line.substr(arrow + 3));
        if (st < 0.0 || en <= st) continue;

        std::string body;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) break;
            if (!body.empty()) body += "\n";
            body += line;
        }
        if (!body.empty()) {
            cues.push_back({st, en, std::move(body)});
        }
    }

    std::sort(cues.begin(), cues.end(), [](const SubtitleCue& a, const SubtitleCue& b) { return a.start < b.start; });
    return cues;
}

std::string serialize_captions_srt(const Project& project, bool apply_fixes) {
    const auto cues = collect_project_export_cues(project, apply_fixes);
    std::ostringstream oss;
    for (size_t i = 0; i < cues.size(); ++i) {
        oss << (i + 1) << "\n"
            << format_subtitle_timestamp(cues[i].start, ',') << " --> "
            << format_subtitle_timestamp(cues[i].end, ',') << "\n"
            << cues[i].text << "\n\n";
    }
    return oss.str();
}

std::string serialize_captions_vtt(const Project& project, bool apply_fixes) {
    const auto cues = collect_project_export_cues(project, apply_fixes);
    std::ostringstream oss;
    oss << "WEBVTT\n\n";
    for (size_t i = 0; i < cues.size(); ++i) {
        oss << format_subtitle_timestamp(cues[i].start, '.') << " --> "
            << format_subtitle_timestamp(cues[i].end, '.') << "\n"
            << cues[i].text << "\n\n";
    }
    return oss.str();
}

} // namespace openeditroom
