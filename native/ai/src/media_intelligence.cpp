#include "openeditroom/ai_engine.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <set>
#include <sstream>
#include <unordered_map>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
}

namespace fs = std::filesystem;

namespace openeditroom {

namespace {

std::string to_lower_ascii(std::string s) {
    for (char& ch : s) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    return s;
}

std::vector<std::string> tokenize_words(const std::string& s) {
    std::vector<std::string> out;
    std::string cur;
    for (unsigned char ch : s) {
        if (std::isalnum(ch) || ch == '\'' || ch >= 0x80) {
            cur.push_back(static_cast<char>(ch < 0x80 ? std::tolower(ch) : ch));
        } else if (!cur.empty()) {
            out.push_back(std::move(cur));
            cur.clear();
        }
    }
    if (!cur.empty()) out.push_back(std::move(cur));
    return out;
}

std::string singular_en(const std::string& w) {
    if (w.size() > 3 && w.back() == 's' && !(w.size() >= 2 && w[w.size() - 2] == 's')) {
        return w.substr(0, w.size() - 1);
    }
    return w;
}

bool same_stem_en(const std::string& a, const std::string& b) {
    if (a.size() < 5 || b.size() < 5) return false;
    auto stem = [](std::string w) {
        static const char* kEnds[] = {"ing", "ter", "ers", "er", "ed", "es", "s"};
        for (const char* end : kEnds) {
            const size_t len = std::char_traits<char>::length(end);
            if (w.size() > len + 3 && w.compare(w.size() - len, len, end) == 0) {
                w.resize(w.size() - len);
                break;
            }
        }
        if (w.size() > 4 && w.back() == 'e') w.pop_back();
        return w;
    };
    return stem(a) == stem(b);
}

const std::unordered_map<std::string, std::vector<std::string>>& scene_aliases() {
    static const std::unordered_map<std::string, std::vector<std::string>> kAliases = {
        {"portal", {"door", "doorway", "entrance", "gate"}},
        {"conveyance", {"vehicle", "transport"}},
        {"people", {"person", "man", "woman", "guy", "girl", "friends", "crowd"}},
        {"adult", {"person", "man", "woman", "guy", "girl"}},
        {"child", {"kid", "kids", "boy", "girl", "baby"}},
        {"structure", {"building", "architecture"}},
        {"housing", {"house", "home", "building"}},
        {"building", {"house"}},
        {"sky", {"clouds", "outdoors"}},
        {"water body", {"water", "lake", "sea", "ocean"}},
        {"swimming pool", {"pool", "swim"}},
        {"automobile", {"car", "vehicle"}},
        {"vehicle", {"car"}},
        {"aircraft", {"plane", "airplane", "helicopter", "vehicle"}},
        {"foliage", {"plants", "leaves", "trees", "nature", "outdoors"}},
        {"plant", {"plants", "greenery", "nature"}},
        {"food", {"meal", "eating", "dinner", "lunch", "breakfast"}},
        {"drink", {"drinks", "cocktail", "bar"}},
        {"concert", {"gig", "show", "music", "festival"}},
        {"selfie", {"vlog", "talking"}},
        {"sunset sunrise", {"sunset", "sunrise", "golden hour", "warm"}},
        {"snow", {"winter", "cold"}},
        {"beach", {"sand", "ocean", "sea"}},
        {"dog", {"puppy"}},
        {"cat", {"kitten"}},
        {"celebration", {"party", "birthday", "celebrate", "festival"}},
        {"cityscape", {"city", "skyline", "downtown", "urban"}},
        {"street", {"city", "road"}},
        {"night sky", {"stars", "night", "dark"}},
        {"ocean", {"sea", "water"}},
        {"lake", {"water"}},
        {"forest", {"woods", "trees", "nature"}},
        {"mountain", {"hills", "nature"}},
        {"screenshot", {"screen", "recording", "document", "desktop"}},
        {"laptop", {"computer", "screen"}},
        {"bright", {"daylight", "sunny", "day"}},
        {"dark", {"night", "lowkey", "shadow"}},
        {"warm", {"indoor", "sunset", "golden"}},
        {"cool", {"blue", "night", "cold"}}
    };
    return kAliases;
}

// Compact 5x7 bitmap font for timestamp labels ("0123456789.s").
const uint8_t* glyph_5x7(char ch) {
    static const std::unordered_map<char, std::array<uint8_t, 7>> kFont = {
        {'0', {0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E}},
        {'1', {0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E}},
        {'2', {0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F}},
        {'3', {0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E}},
        {'4', {0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02}},
        {'5', {0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E}},
        {'6', {0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E}},
        {'7', {0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08}},
        {'8', {0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E}},
        {'9', {0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C}},
        {'.', {0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C}},
        {'s', {0x00, 0x00, 0x0F, 0x10, 0x0E, 0x01, 0x1E}}
    };
    auto it = kFont.find(ch);
    return it == kFont.end() ? nullptr : it->second.data();
}

void draw_label_rgba(
    std::vector<uint8_t>& canvas,
    uint32_t cw,
    uint32_t ch,
    uint32_t bx,
    uint32_t by,
    const std::string& label
) {
    constexpr uint32_t scale = 2;
    const uint32_t pad = 4;
    const uint32_t box_w = static_cast<uint32_t>(label.size()) * (6 * scale) + pad * 2;
    const uint32_t box_h = 7 * scale + pad * 2;

    for (uint32_t y = by; y < std::min(ch, by + box_h); ++y) {
        for (uint32_t x = bx; x < std::min(cw, bx + box_w); ++x) {
            const size_t idx = (static_cast<size_t>(y) * cw + x) * 4;
            canvas[idx + 0] = static_cast<uint8_t>(canvas[idx + 0] * 0.35);
            canvas[idx + 1] = static_cast<uint8_t>(canvas[idx + 1] * 0.35);
            canvas[idx + 2] = static_cast<uint8_t>(canvas[idx + 2] * 0.35);
            canvas[idx + 3] = 255;
        }
    }

    uint32_t pen_x = bx + pad;
    const uint32_t pen_y = by + pad;
    for (char c : label) {
        const uint8_t* bits = glyph_5x7(c);
        if (bits) {
            for (uint32_t r = 0; r < 7; ++r) {
                for (uint32_t col = 0; col < 5; ++col) {
                    if ((bits[r] & (1u << (4 - col))) == 0) continue;
                    for (uint32_t sy = 0; sy < scale; ++sy) {
                        for (uint32_t sx = 0; sx < scale; ++sx) {
                            const uint32_t px = pen_x + col * scale + sx;
                            const uint32_t py = pen_y + r * scale + sy;
                            if (px < cw && py < ch) {
                                const size_t idx = (static_cast<size_t>(py) * cw + px) * 4;
                                canvas[idx + 0] = 255;
                                canvas[idx + 1] = 255;
                                canvas[idx + 2] = 255;
                                canvas[idx + 3] = 255;
                            }
                        }
                    }
                }
            }
        }
        pen_x += 6 * scale;
    }
}

std::vector<uint8_t> encode_rgba_codec(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    AVCodecID codec_id,
    AVPixelFormat dst_fmt,
    int quality
) {
    std::vector<uint8_t> out;
    if (!rgba || width == 0 || height == 0) return out;
    const AVCodec* codec = avcodec_find_encoder(codec_id);
    if (!codec) return out;
    AVCodecContext* ctx = avcodec_alloc_context3(codec);
    if (!ctx) return out;

    ctx->width = static_cast<int>(width);
    ctx->height = static_cast<int>(height);
    ctx->time_base = AVRational{1, 25};
    ctx->pix_fmt = dst_fmt;
    if (codec_id == AV_CODEC_ID_MJPEG) {
        ctx->flags |= AV_CODEC_FLAG_QSCALE;
        ctx->global_quality = FF_QP2LAMBDA * std::clamp(quality, 2, 15);
        ctx->strict_std_compliance = FF_COMPLIANCE_UNOFFICIAL;
    }

    if (avcodec_open2(ctx, codec, nullptr) < 0) {
        avcodec_free_context(&ctx);
        return out;
    }

    AVFrame* frame = av_frame_alloc();
    frame->format = dst_fmt;
    frame->width = ctx->width;
    frame->height = ctx->height;
    if (av_frame_get_buffer(frame, 0) < 0) {
        av_frame_free(&frame);
        avcodec_free_context(&ctx);
        return out;
    }

    SwsContext* sws = sws_getContext(
        ctx->width, ctx->height, AV_PIX_FMT_RGBA,
        ctx->width, ctx->height, dst_fmt,
        SWS_BILINEAR, nullptr, nullptr, nullptr
    );
    if (sws) {
        const uint8_t* src_data[1] = {rgba};
        const int src_linesize[1] = {static_cast<int>(width * 4)};
        sws_scale(sws, src_data, src_linesize, 0, ctx->height, frame->data, frame->linesize);
        sws_freeContext(sws);
    }
    frame->pts = 0;

    AVPacket* pkt = av_packet_alloc();
    if (avcodec_send_frame(ctx, frame) >= 0 && avcodec_receive_packet(ctx, pkt) >= 0) {
        out.assign(pkt->data, pkt->data + pkt->size);
    }

    av_packet_free(&pkt);
    av_frame_free(&frame);
    avcodec_free_context(&ctx);
    return out;
}

double parse_srt_timestamp(const std::string& ts) {
    // Supports HH:MM:SS,mmm or HH:MM:SS.mmm or MM:SS.mmm
    std::string s = ts;
    std::replace(s.begin(), s.end(), ',', '.');
    int h = 0, m = 0;
    double sec = 0.0;
    const auto c1 = s.find(':');
    if (c1 == std::string::npos) return 0.0;
    const auto c2 = s.find(':', c1 + 1);
    try {
        if (c2 != std::string::npos) {
            h = std::stoi(s.substr(0, c1));
            m = std::stoi(s.substr(c1 + 1, c2 - c1 - 1));
            sec = std::stod(s.substr(c2 + 1));
        } else {
            m = std::stoi(s.substr(0, c1));
            sec = std::stod(s.substr(c1 + 1));
        }
    } catch (...) {
        return 0.0;
    }
    return h * 3600.0 + m * 60.0 + sec;
}

std::optional<Transcript> parse_sidecar_subtitles(const fs::path& sub_path) {
    std::ifstream ifs(sub_path);
    if (!ifs) return std::nullopt;
    Transcript t;
    t.language = "auto";
    std::string line;
    double cur_start = -1.0;
    double cur_end = -1.0;
    std::vector<std::string> text_lines;

    auto flush_block = [&]() {
        if (cur_start < 0.0 || cur_end <= cur_start || text_lines.empty()) {
            text_lines.clear();
            return;
        }
        std::string joined;
        for (const auto& l : text_lines) {
            if (!joined.empty()) joined.push_back(' ');
            joined += l;
        }
        std::istringstream iss(joined);
        std::vector<std::string> ws;
        std::string w;
        while (iss >> w) ws.push_back(w);
        if (!ws.empty()) {
            const double step = (cur_end - cur_start) / static_cast<double>(ws.size());
            for (size_t i = 0; i < ws.size(); ++i) {
                t.words.push_back({cur_start + step * i, cur_start + step * (i + 1), ws[i]});
            }
        }
        text_lines.clear();
        cur_start = -1.0;
        cur_end = -1.0;
    };

    while (std::getline(ifs, line)) {
        while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.pop_back();
        if (line.empty()) {
            flush_block();
            continue;
        }
        const auto arrow = line.find("-->");
        if (arrow != std::string::npos) {
            flush_block();
            std::string lhs = line.substr(0, arrow);
            std::string rhs = line.substr(arrow + 3);
            auto trim = [](std::string v) {
                const auto a = v.find_first_not_of(" \t");
                if (a == std::string::npos) return std::string{};
                const auto b = v.find_last_not_of(" \t");
                return v.substr(a, b - a + 1);
            };
            cur_start = parse_srt_timestamp(trim(lhs));
            const auto space_in_rhs = trim(rhs).find(' ');
            const std::string rhs_ts = space_in_rhs == std::string::npos ? trim(rhs) : trim(rhs).substr(0, space_in_rhs);
            cur_end = parse_srt_timestamp(rhs_ts);
        } else if (cur_start >= 0.0) {
            text_lines.push_back(line);
        }
    }
    flush_block();
    return t.words.empty() ? std::nullopt : std::optional<Transcript>(std::move(t));
}

} // namespace

// ============================================================================
// Cache & Encoding Helpers
// ============================================================================

std::string ai_cache_root() {
    if (const char* env_dir = std::getenv("OPENEDITROOM_CACHE_DIR")) {
        if (*env_dir) return env_dir;
    }
#ifdef _WIN32
    if (const char* local = std::getenv("LOCALAPPDATA")) {
        return (fs::path(local) / "OpenEditroom").generic_string();
    }
#else
    if (const char* home = std::getenv("HOME")) {
        return (fs::path(home) / ".cache" / "OpenEditroom").generic_string();
    }
#endif
    return (fs::temp_directory_path() / "OpenEditroomCache").generic_string();
}

std::string fnv1a_cache_key(const std::string& file_path) {
    std::error_code ec;
    const fs::path p = utf8_to_path(file_path);
    uint64_t size = 0;
    int64_t mtime = 0;
    if (fs::exists(p, ec)) {
        size = fs::file_size(p, ec);
        mtime = fs::last_write_time(p, ec).time_since_epoch().count();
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

std::string base64_encode(const uint8_t* data, size_t len) {
    static constexpr char kTab[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve(((len + 2) / 3) * 4);
    for (size_t i = 0; i < len; i += 3) {
        const uint32_t v0 = data[i];
        const uint32_t v1 = (i + 1 < len) ? data[i + 1] : 0;
        const uint32_t v2 = (i + 2 < len) ? data[i + 2] : 0;
        const uint32_t triple = (v0 << 16) | (v1 << 8) | v2;
        out.push_back(kTab[(triple >> 18) & 0x3F]);
        out.push_back(kTab[(triple >> 12) & 0x3F]);
        out.push_back((i + 1 < len) ? kTab[(triple >> 6) & 0x3F] : '=');
        out.push_back((i + 2 < len) ? kTab[triple & 0x3F] : '=');
    }
    return out;
}

std::vector<uint8_t> encode_rgba_to_jpeg(const uint8_t* rgba, uint32_t width, uint32_t height, int quality) {
    return encode_rgba_codec(rgba, width, height, AV_CODEC_ID_MJPEG, AV_PIX_FMT_YUVJ420P, quality);
}

std::vector<uint8_t> encode_rgba_to_png(const uint8_t* rgba, uint32_t width, uint32_t height) {
    return encode_rgba_codec(rgba, width, height, AV_CODEC_ID_PNG, AV_PIX_FMT_RGBA, 0);
}

// ============================================================================
// Contact Sheet (Timestamped Grid JPEG)
// ============================================================================

std::optional<ContactSheetResult> make_contact_sheet(
    const MediaAsset& asset,
    DecoderPool& decoders,
    int frames,
    const std::vector<double>& explicit_times
) {
    const std::string src_path = asset.playable_path.value_or(asset.path);
    if (asset.kind == MediaKind::Image) {
        VideoFrameRGBA f;
        if (!decoders.decode_frame(src_path, 0.0, 768, f)) return std::nullopt;
        ContactSheetResult r;
        r.jpeg = encode_rgba_to_jpeg(f.rgba.data(), f.width, f.height, 4);
        r.width = f.width;
        r.height = f.height;
        return r.jpeg.empty() ? std::nullopt : std::optional<ContactSheetResult>(std::move(r));
    }
    if (asset.kind != MediaKind::Video || asset.duration <= 0.0) return std::nullopt;

    std::vector<double> wanted;
    if (!explicit_times.empty()) {
        for (double t : explicit_times) {
            if (wanted.size() >= 12) break;
            wanted.push_back(std::clamp(t, 0.0, std::max(0.0, asset.duration - 0.05)));
        }
    } else {
        const int n = std::clamp(frames, 1, 12);
        for (int i = 0; i < n; ++i) {
            wanted.push_back((static_cast<double>(i) + 0.5) * asset.duration / static_cast<double>(n));
        }
    }

    std::vector<std::pair<double, VideoFrameRGBA>> got;
    for (double t : wanted) {
        VideoFrameRGBA f;
        if (decoders.decode_frame(src_path, t, 360, f)) {
            got.push_back({t, std::move(f)});
        }
    }
    if (got.empty()) return std::nullopt;

    const uint32_t count = static_cast<uint32_t>(got.size());
    const uint32_t cols = std::min<uint32_t>(4, count <= 4 ? count : (count <= 6 ? 3 : 4));
    const uint32_t rows = (count + cols - 1) / cols;
    const uint32_t cell_w = got[0].second.width;
    const uint32_t cell_h = got[0].second.height;
    constexpr uint32_t gap = 4;

    const uint32_t sheet_w = ((cols * cell_w + (cols - 1) * gap) / 2) * 2;
    const uint32_t sheet_h = ((rows * cell_h + (rows - 1) * gap) / 2) * 2;
    std::vector<uint8_t> canvas(static_cast<size_t>(sheet_w) * sheet_h * 4, 26);
    for (size_t i = 3; i < canvas.size(); i += 4) canvas[i] = 255;

    ContactSheetResult res;
    res.width = sheet_w;
    res.height = sheet_h;

    for (uint32_t i = 0; i < count; ++i) {
        const double t = got[i].first;
        const auto& f = got[i].second;
        res.times.push_back(t);

        const uint32_t cx = (i % cols) * (cell_w + gap);
        const uint32_t cy = (i / cols) * (cell_h + gap);
        const double scale = std::min(static_cast<double>(cell_w) / f.width, static_cast<double>(cell_h) / f.height);
        const uint32_t dw = std::max<uint32_t>(1, static_cast<uint32_t>(std::lround(f.width * scale)));
        const uint32_t dh = std::max<uint32_t>(1, static_cast<uint32_t>(std::lround(f.height * scale)));
        const uint32_t ox = cx + (cell_w - dw) / 2;
        const uint32_t oy = cy + (cell_h - dh) / 2;

        for (uint32_t y = 0; y < dh; ++y) {
            const uint32_t sy = std::min(f.height - 1, static_cast<uint32_t>(y * f.height / dh));
            const uint32_t dy = oy + y;
            if (dy >= sheet_h) continue;
            for (uint32_t x = 0; x < dw; ++x) {
                const uint32_t sx = std::min(f.width - 1, static_cast<uint32_t>(x * f.width / dw));
                const uint32_t dx = ox + x;
                if (dx >= sheet_w) continue;
                const size_t si = (static_cast<size_t>(sy) * f.width + sx) * 4;
                const size_t di = (static_cast<size_t>(dy) * sheet_w + dx) * 4;
                canvas[di + 0] = f.rgba[si + 0];
                canvas[di + 1] = f.rgba[si + 1];
                canvas[di + 2] = f.rgba[si + 2];
                canvas[di + 3] = 255;
            }
        }

        std::ostringstream ts;
        ts << std::fixed << std::setprecision(1) << t << "s";
        draw_label_rgba(canvas, sheet_w, sheet_h, cx + 4, cy + 4, ts.str());
    }

    res.jpeg = encode_rgba_to_jpeg(canvas.data(), sheet_w, sheet_h, 5);
    return res.jpeg.empty() ? std::nullopt : std::optional<ContactSheetResult>(std::move(res));
}

// ============================================================================
// Transcript Methods & Storage
// ============================================================================

std::string Transcript::full_text() const {
    std::string out;
    for (size_t i = 0; i < words.size(); ++i) {
        if (i > 0) out.push_back(' ');
        out += words[i].text;
    }
    return out;
}

std::vector<std::pair<double, double>> Transcript::speech_spans(double gap) const {
    std::vector<std::pair<double, double>> out;
    for (const auto& w : words) {
        if (!out.empty() && w.start - out.back().second < gap) {
            out.back().second = std::max(out.back().second, w.end);
        } else {
            out.push_back({w.start, w.end});
        }
    }
    return out;
}

std::vector<TranscriptSentence> Transcript::sentences(double gap) const {
    struct Build { double start; double end; std::vector<std::string> ws; };
    std::vector<Build> tmp;
    for (const auto& w : words) {
        bool ended = true;
        if (!tmp.empty() && !tmp.back().ws.empty()) {
            const auto& last_w = tmp.back().ws.back();
            const char tail = last_w.empty() ? '\0' : last_w.back();
            ended = (tail == '.' || tail == '?' || tail == '!');
        }
        if (!tmp.empty() && !ended && w.start - tmp.back().end < gap) {
            tmp.back().end = w.end;
            tmp.back().ws.push_back(w.text);
        } else {
            tmp.push_back({w.start, w.end, {w.text}});
        }
    }
    std::vector<TranscriptSentence> out;
    for (const auto& b : tmp) {
        std::string txt;
        for (size_t i = 0; i < b.ws.size(); ++i) {
            if (i > 0) txt.push_back(' ');
            txt += b.ws[i];
        }
        out.push_back({b.start, b.end, std::move(txt)});
    }
    return out;
}

bool Transcript::says(const std::string& phrase, bool typing) const {
    const auto want = tokenize_words(phrase);
    if (want.empty()) return false;
    const auto have = tokenize_words(full_text());
    if (have.size() < want.size()) return false;
    for (size_t i = 0; i + want.size() <= have.size(); ++i) {
        bool ok = true;
        for (size_t k = 0; k + 1 < want.size(); ++k) {
            if (have[i + k] != want[k]) { ok = false; break; }
        }
        if (!ok) continue;
        const auto& last_have = have[i + want.size() - 1];
        const auto& last_want = want.back();
        if (typing ? (last_have.rfind(last_want, 0) == 0) : (last_have == last_want)) {
            return true;
        }
    }
    return false;
}

std::vector<TranscriptOccurrence> Transcript::occurrences(const std::string& phrase) const {
    std::vector<TranscriptOccurrence> out;
    const auto want = tokenize_words(phrase);
    if (want.empty() || words.size() < want.size()) return out;
    std::vector<std::string> have;
    have.reserve(words.size());
    for (const auto& w : words) {
        const auto tk = tokenize_words(w.text);
        have.push_back(tk.empty() ? "" : tk.front());
    }
    for (size_t i = 0; i + want.size() <= words.size(); ++i) {
        bool match = true;
        for (size_t k = 0; k < want.size(); ++k) {
            if (have[i + k] != want[k]) { match = false; break; }
        }
        if (!match) continue;
        const size_t from = i > 4 ? i - 4 : 0;
        const size_t to = std::min(words.size(), i + want.size() + 5);
        std::string ctx;
        for (size_t j = from; j < to; ++j) {
            if (j > from) ctx.push_back(' ');
            ctx += words[j].text;
        }
        out.push_back({words[i].start, words[i + want.size() - 1].end, std::move(ctx)});
    }
    return out;
}

namespace {
fs::path transcript_cache_file(const std::string& file_path) {
    fs::path dir = utf8_to_path(ai_cache_root()) / "Transcripts";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return dir / (fnv1a_cache_key(file_path) + ".json");
}
} // namespace

void store_transcript_cache(const std::string& file_path, const Transcript& t) {
    try {
        nlohmann::json ws = nlohmann::json::array();
        for (const auto& w : t.words) {
            ws.push_back({{"start", w.start}, {"end", w.end}, {"text", w.text}});
        }
        nlohmann::json j = {{"language", t.language}, {"words", ws}};
        std::ofstream ofs(transcript_cache_file(file_path), std::ios::binary | std::ios::trunc);
        ofs << j.dump();
    } catch (...) {
    }
}

TranscriptLookup get_or_create_transcript(const std::string& file_path, bool /*allow_external_whisper*/) {
    // 1. Check disk cache.
    const fs::path cache = transcript_cache_file(file_path);
    if (fs::exists(cache)) {
        try {
            std::ifstream ifs(cache, std::ios::binary);
            nlohmann::json j = nlohmann::json::parse(ifs);
            Transcript t;
            t.language = j.value("language", "en");
            if (j.contains("words") && j["words"].is_array()) {
                for (const auto& wj : j["words"]) {
                    t.words.push_back({wj.value("start", 0.0), wj.value("end", 0.0), wj.value("text", "")});
                }
            }
            return {t.empty() ? "no_speech" : "ready", "", t};
        } catch (...) {
        }
    }

    // 2. Check sidecar .srt / .vtt next to source media.
    const fs::path src = utf8_to_path(file_path);
    for (const char* ext : {".srt", ".vtt"}) {
        fs::path sidecar = src;
        sidecar.replace_extension(ext);
        if (fs::exists(sidecar)) {
            if (auto parsed = parse_sidecar_subtitles(sidecar)) {
                store_transcript_cache(file_path, *parsed);
                return {"ready", "Imported sidecar subtitles.", *parsed};
            }
        }
    }

    // 3. Report pluggable local ASR setup guidance cleanly (zero crash, zero external network).
    return {
        "unavailable",
        "No cached transcript or sidecar .srt/.vtt found. Place a whisper.cpp model (OPENEDITROOM_WHISPER_MODEL) or sidecar .srt beside the media to enable offline word-level transcription.",
        std::nullopt
    };
}

// ============================================================================
// SceneTags & Media Notes
// ============================================================================

std::vector<std::string> SceneTags::top(size_t n) const {
    std::vector<SceneTag> sorted = tags;
    std::sort(sorted.begin(), sorted.end(), [](const SceneTag& a, const SceneTag& b) {
        return a.confidence > b.confidence;
    });
    std::vector<std::string> out;
    for (size_t i = 0; i < std::min(n, sorted.size()); ++i) out.push_back(sorted[i].name);
    return out;
}

bool SceneTags::shows(const std::string& word, bool typing) const {
    const std::string w = singular_en(to_lower_ascii(word));
    if (w.size() < 2) return false;
    const auto& aliases = scene_aliases();
    for (const auto& tag : tags) {
        std::vector<std::string> candidates = tokenize_words(tag.name);
        auto it = aliases.find(to_lower_ascii(tag.name));
        if (it != aliases.end()) {
            candidates.insert(candidates.end(), it->second.begin(), it->second.end());
        }
        for (const auto& p : candidates) {
            if (p == w || singular_en(p) == w || (typing && p.rfind(w, 0) == 0) || same_stem_en(p, w)) {
                return true;
            }
        }
    }
    return false;
}

std::vector<SceneTag> SceneTags::matching(const std::string& word) const {
    std::vector<SceneTag> out;
    const std::string w = singular_en(to_lower_ascii(word));
    if (w.size() < 2) return out;
    const auto& aliases = scene_aliases();
    for (const auto& tag : tags) {
        std::vector<std::string> candidates = tokenize_words(tag.name);
        auto it = aliases.find(to_lower_ascii(tag.name));
        if (it != aliases.end()) {
            candidates.insert(candidates.end(), it->second.begin(), it->second.end());
        }
        for (const auto& p : candidates) {
            if (p == w || singular_en(p) == w || same_stem_en(p, w)) {
                out.push_back(tag);
                break;
            }
        }
    }
    return out;
}

namespace {
fs::path scene_cache_file(const std::string& file_path) {
    fs::path dir = utf8_to_path(ai_cache_root()) / "Scenes";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return dir / (fnv1a_cache_key(file_path) + "-3.json");
}

fs::path notes_cache_file() {
    fs::path dir = utf8_to_path(ai_cache_root());
    std::error_code ec;
    fs::create_directories(dir, ec);
    return dir / "media_notes.json";
}
} // namespace

void store_scene_tags_cache(const std::string& file_path, const SceneTags& tags) {
    try {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& t : tags.tags) {
            arr.push_back({{"name", t.name}, {"confidence", t.confidence}, {"times", t.times}});
        }
        std::ofstream ofs(scene_cache_file(file_path), std::ios::binary | std::ios::trunc);
        ofs << nlohmann::json({{"tags", arr}}).dump();
    } catch (...) {
    }
}

std::optional<SceneTags> get_or_create_scene_tags(
    const std::string& file_path,
    MediaKind kind,
    double duration,
    DecoderPool& decoders,
    bool compute_if_missing
) {
    const fs::path cache = scene_cache_file(file_path);
    if (fs::exists(cache)) {
        try {
            std::ifstream ifs(cache, std::ios::binary);
            nlohmann::json j = nlohmann::json::parse(ifs);
            SceneTags out;
            if (j.contains("tags") && j["tags"].is_array()) {
                for (const auto& tj : j["tags"]) {
                    out.tags.push_back({
                        tj.value("name", ""),
                        tj.value("confidence", 0.5),
                        tj.value("times", std::vector<double>{})
                    });
                }
            }
            return out;
        } catch (...) {
        }
    }

    if (!compute_if_missing || kind == MediaKind::Audio) return std::nullopt;

    // Zero-dependency baseline visual tagger (colour/lighting/sky/foliage/screenshot cues)
    // complementing pluggable SigLIP 2 / YuNet ONNX & agent `note_media`.
    std::unordered_map<std::string, SceneTag> acc;
    auto push_tag = [&](const std::string& name, double conf, double t) {
        auto& entry = acc[name];
        entry.name = name;
        entry.confidence = std::max(entry.confidence, conf);
        if (entry.times.size() < 12) entry.times.push_back(std::round(t * 100.0) / 100.0);
    };

    const int n = (kind == MediaKind::Image) ? 1 : std::clamp(static_cast<int>(std::lround(duration)), 3, 8);
    std::vector<uint8_t> prev_gray;
    for (int i = 0; i < n; ++i) {
        const double t = (kind == MediaKind::Image) ? 0.0 : (duration * (static_cast<double>(i) + 0.5) / static_cast<double>(n));
        VideoFrameRGBA f;
        if (!decoders.decode_frame(file_path, t, 320, f)) continue;
        const auto smp = measure_rgba_frame(f.rgba.data(), f.width, f.height, t, prev_gray);
        if (smp.luma > 0.62) push_tag("bright", 0.72, t);
        if (smp.luma < 0.25) push_tag("dark", 0.75, t);
        if (smp.utility.value_or(false)) push_tag("screenshot", 0.80, t);

        double r_sum = 0.0, g_sum = 0.0, b_sum = 0.0;
        double top_blue = 0.0, green_px = 0.0;
        const size_t total_px = static_cast<size_t>(f.width) * f.height;
        const uint32_t top_h = std::max<uint32_t>(1, f.height / 3);
        for (uint32_t y = 0; y < f.height; ++y) {
            for (uint32_t x = 0; x < f.width; ++x) {
                const size_t idx = (static_cast<size_t>(y) * f.width + x) * 4;
                const uint8_t r = f.rgba[idx], g = f.rgba[idx + 1], b = f.rgba[idx + 2];
                r_sum += r; g_sum += g; b_sum += b;
                if (y < top_h && b > r + 25 && b > g + 10) top_blue += 1.0;
                if (g > r + 18 && g > b + 18 && g > 50) green_px += 1.0;
            }
        }
        const double inv = 1.0 / std::max<size_t>(1, total_px);
        const double mr = r_sum * inv, mb = b_sum * inv;
        (void)g_sum;
        if (top_blue / (static_cast<double>(f.width) * top_h) > 0.35) push_tag("sky", 0.68, t);
        if (green_px * inv > 0.25) push_tag("foliage", 0.65, t);
        if (mr > mb + 24.0) push_tag("warm", 0.62, t);
        if (mb > mr + 24.0) push_tag("cool", 0.62, t);
        if (smp.color > 0.65) push_tag("colorful", 0.60, t);
    }

    SceneTags res;
    for (auto& [k, v] : acc) res.tags.push_back(std::move(v));
    if (!res.tags.empty()) store_scene_tags_cache(file_path, res);
    return res;
}

std::optional<std::string> load_media_note(const std::string& file_path) {
    const fs::path f = notes_cache_file();
    if (!fs::exists(f)) return std::nullopt;
    try {
        std::ifstream ifs(f, std::ios::binary);
        nlohmann::json j = nlohmann::json::parse(ifs);
        const std::string key = fnv1a_cache_key(file_path);
        if (j.contains(key) && j[key].is_object() && j[key].contains("text")) {
            return j[key]["text"].get<std::string>();
        }
    } catch (...) {
    }
    return std::nullopt;
}

void save_media_note(const std::string& file_path, const std::string& notes, const std::string& author) {
    const fs::path f = notes_cache_file();
    nlohmann::json root = nlohmann::json::object();
    if (fs::exists(f)) {
        try {
            std::ifstream ifs(f, std::ios::binary);
            root = nlohmann::json::parse(ifs);
            if (!root.is_object()) root = nlohmann::json::object();
        } catch (...) {
            root = nlohmann::json::object();
        }
    }
    const std::string key = fnv1a_cache_key(file_path);
    root[key] = {{"path", file_path}, {"text", notes}, {"by", author}};
    std::ofstream ofs(f, std::ios::binary | std::ios::trunc);
    ofs << root.dump(2);
}

} // namespace openeditroom
