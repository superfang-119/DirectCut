// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/ai_engine.hpp"
#include "directcut/base64.hpp"
#include "directcut/room_io.hpp"
#include "directcut/str_util.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <unordered_map>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#include <spawn.h>
#include <sys/wait.h>
extern char** environ;
#endif

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
}

namespace fs = std::filesystem;

namespace directcut {

namespace {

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
        {"portal", {"door", "doorway", "entrance", "gate", "archway"}},
        {"conveyance", {"vehicle", "transport", "commute"}},
        {"people", {"person", "man", "woman", "guy", "girl", "friends", "crowd", "human", "humans", "人", "人物", "人像"}},
        {"portrait", {"face", "person", "selfie", "headshot", "closeup", "人像", "特写", "人脸"}},
        {"adult", {"person", "man", "woman", "guy", "girl"}},
        {"child", {"kid", "kids", "boy", "girl", "baby", "toddler", "儿童", "小孩"}},
        {"crowd", {"people", "audience", "group", "gathering", "人群"}},
        {"structure", {"building", "architecture", "tower", "facade", "建筑"}},
        {"housing", {"house", "home", "building", "apartment", "villa"}},
        {"building", {"house", "architecture", "office", "tower", "大楼"}},
        {"sky", {"clouds", "outdoors", "blue sky", "heaven", "weather", "天空", "蓝天"}},
        {"cloud", {"clouds", "sky", "overcast", "cloudy", "云"}},
        {"water body", {"water", "lake", "sea", "ocean", "river", "pond", "水"}},
        {"swimming pool", {"pool", "swim", "swimming", "resort", "泳池"}},
        {"river", {"stream", "creek", "water", "canal", "河流"}},
        {"waterfall", {"falls", "cascade", "water", "nature", "瀑布"}},
        {"automobile", {"car", "vehicle", "sedan", "suv", "driving", "汽车"}},
        {"vehicle", {"car", "truck", "bus", "van", "transport", "车辆"}},
        {"bicycle", {"bike", "cycling", "cyclist", "自行车"}},
        {"motorcycle", {"motorbike", "scooter", "bike", "摩托车"}},
        {"train", {"railway", "subway", "metro", "locomotive", "火车", "地铁"}},
        {"boat", {"ship", "yacht", "sailing", "ferry", "kayak", "船"}},
        {"aircraft", {"plane", "airplane", "helicopter", "jet", "flight", "飞机"}},
        {"foliage", {"plants", "leaves", "trees", "nature", "outdoors", "greenery", "树叶", "绿植"}},
        {"plant", {"plants", "greenery", "nature", "botanical", "garden", "植物"}},
        {"flower", {"flowers", "bloom", "blossom", "petal", "rose", "花"}},
        {"tree", {"trees", "forest", "woods", "park", "树"}},
        {"grass", {"lawn", "meadow", "field", "park", "草地"}},
        {"food", {"meal", "eating", "dinner", "lunch", "breakfast", "dish", "cuisine", "美食", "食物"}},
        {"coffee", {"cafe", "espresso", "latte", "cup", "mug", "咖啡"}},
        {"dessert", {"cake", "pastry", "ice cream", "sweet", "bakery", "甜点"}},
        {"fruit", {"apple", "orange", "berry", "produce", "水果"}},
        {"drink", {"drinks", "cocktail", "bar", "beverage", "wine", "beer", "饮料"}},
        {"restaurant", {"dining", "cafe", "bistro", "kitchen", "餐厅"}},
        {"kitchen", {"cooking", "chef", "stove", "home", "厨房"}},
        {"concert", {"gig", "show", "music", "festival", "stage", "live", "演唱会"}},
        {"music", {"instrument", "guitar", "piano", "band", "singer", "音乐"}},
        {"dance", {"dancing", "dancer", "ballet", "choreography", "跳舞"}},
        {"sports", {"game", "match", "athlete", "fitness", "gym", "workout", "运动"}},
        {"running", {"jogging", "runner", "marathon", "track", "跑步"}},
        {"soccer", {"football", "pitch", "stadium", "goal", "足球"}},
        {"basketball", {"court", "hoop", "nba", "篮球"}},
        {"surfing", {"wave", "surf", "ocean", "beach", "冲浪"}},
        {"skiing", {"snowboard", "slopes", "winter", "snow", "滑雪"}},
        {"selfie", {"vlog", "talking", "camera", "portrait", "自拍"}},
        {"interview", {"talking", "podcast", "speaker", "host", "mic", "访谈", "口播"}},
        {"presentation", {"keynote", "slides", "talk", "conference", "演讲"}},
        {"sunset sunrise", {"sunset", "sunrise", "golden hour", "warm", "dusk", "dawn", "twilight", "日落", "日出", "黄昏"}},
        {"snow", {"winter", "cold", "ice", "frost", "snowy", "雪", "冬天"}},
        {"rain", {"rainy", "wet", "umbrella", "storm", "puddle", "雨"}},
        {"fog", {"mist", "haze", "foggy", "moody", "雾"}},
        {"fire", {"flame", "campfire", "bonfire", "sparks", "candle", "火"}},
        {"fireworks", {"celebration", "night", "festival", "sparks", "烟花"}},
        {"beach", {"sand", "ocean", "sea", "coast", "shore", "tropical", "海滩", "沙滩"}},
        {"desert", {"dunes", "sand", "arid", "canyon", "沙漠"}},
        {"dog", {"puppy", "canine", "pet", "hound", "狗"}},
        {"cat", {"kitten", "feline", "pet", "猫"}},
        {"bird", {"eagle", "seagull", "flock", "wildlife", "鸟"}},
        {"animal", {"wildlife", "pet", "zoo", "fauna", "动物"}},
        {"celebration", {"party", "birthday", "celebrate", "festival", "wedding", "庆祝", "派对"}},
        {"wedding", {"bride", "groom", "ceremony", "bouquet", "婚礼"}},
        {"cityscape", {"city", "skyline", "downtown", "urban", "metropolis", "城市", "夜景"}},
        {"urban", {"city", "street", "downtown", "architecture", "modern", "都市"}},
        {"street", {"city", "road", "avenue", "sidewalk", "crosswalk", "街道"}},
        {"highway", {"freeway", "road", "traffic", "driving", "高速"}},
        {"bridge", {"overpass", "viaduct", "architecture", "river", "桥"}},
        {"night sky", {"stars", "night", "dark", "moon", "galaxy", "milky way", "星空", "夜晚"}},
        {"night", {"dark", "evening", "neon", "nocturne", "nighttime", "夜", "夜景"}},
        {"neon", {"cyberpunk", "sign", "night", "glow", "lights", "霓虹"}},
        {"ocean", {"sea", "water", "waves", "marine", "coast", "大海", "海洋"}},
        {"lake", {"water", "pond", "reflection", "shore", "湖"}},
        {"forest", {"woods", "trees", "nature", "jungle", "trail", "森林"}},
        {"mountain", {"hills", "nature", "peak", "summit", "alps", "hiking", "山", "山峰"}},
        {"valley", {"canyon", "landscape", "scenic", "vista", "山谷"}},
        {"landscape", {"scenery", "panorama", "vista", "nature", "outdoors", "风景"}},
        {"outdoor", {"outdoors", "outside", "exterior", "nature", "daylight", "户外"}},
        {"indoor", {"indoors", "inside", "interior", "room", "studio", "室内"}},
        {"office", {"desk", "workspace", "work", "meeting", "corporate", "办公室"}},
        {"studio", {"lighting", "backdrop", "production", "film", "影棚"}},
        {"bedroom", {"bed", "room", "home", "cozy", "卧室"}},
        {"living room", {"sofa", "couch", "home", "interior", "客厅"}},
        {"library", {"books", "bookshelf", "study", "reading", "图书馆"}},
        {"classroom", {"school", "lecture", "university", "education", "教室"}},
        {"museum", {"gallery", "art", "exhibit", "sculpture", "博物馆"}},
        {"market", {"shop", "store", "mall", "bazaar", "shopping", "市场", "商店"}},
        {"park", {"garden", "playground", "bench", "trees", "公园"}},
        {"farm", {"barn", "field", "agriculture", "countryside", "rural", "农场"}},
        {"airport", {"terminal", "travel", "flight", "luggage", "机场"}},
        {"hotel", {"resort", "lobby", "vacation", "travel", "酒店"}},
        {"travel", {"trip", "vacation", "tourism", "adventure", "journey", "旅行"}},
        {"camping", {"tent", "hiking", "bonfire", "outdoors", "露营"}},
        {"screenshot", {"screen", "recording", "document", "desktop", "ui", "interface", "software", "截屏", "录屏"}},
        {"laptop", {"computer", "screen", "macbook", "keyboard", "coding", "笔记本", "电脑"}},
        {"phone", {"smartphone", "mobile", "iphone", "screen", "app", "手机"}},
        {"camera", {"lens", "photography", "filming", "cinema", "相机"}},
        {"code", {"programming", "developer", "terminal", "ide", "software", "代码"}},
        {"text", {"title", "typography", "sign", "poster", "slide", "文字"}},
        {"chart", {"graph", "data", "analytics", "diagram", "presentation", "图表"}},
        {"document", {"paper", "pdf", "page", "report", "whiteboard", "文档"}},
        {"product", {"unboxing", "gadget", "hardware", "showcase", "commercial", "产品"}},
        {"fashion", {"style", "outfit", "model", "clothing", "runway", "时尚"}},
        {"makeup", {"beauty", "cosmetics", "skincare", "mirror", "美妆"}},
        {"art", {"painting", "drawing", "sketch", "canvas", "creative", "艺术"}},
        {"craft", {"diy", "handmade", "workshop", "tools", "手工"}},
        {"science", {"lab", "microscope", "experiment", "tech", "科学"}},
        {"space", {"astronomy", "planet", "rocket", "stars", "cosmos", "太空"}},
        {"robot", {"ai", "automation", "drone", "futuristic", "tech", "机器人"}},
        {"drone", {"aerial", "topdown", "birdseye", "flyover", "航拍"}},
        {"closeup", {"macro", "detail", "tight", "focus", "微距", "特写"}},
        {"wide", {"establishing", "panoramic", "vista", "full", "广角", "全景"}},
        {"action", {"fast", "motion", "dynamic", "chase", "speed", "动作"}},
        {"calm", {"peaceful", "serene", "still", "quiet", "zen", "宁静"}},
        {"bright", {"daylight", "sunny", "day", "highkey", "luminous", "明亮", "阳光"}},
        {"dark", {"night", "lowkey", "shadow", "moody", "dim", "暗调", "黑夜"}},
        {"warm", {"indoor", "sunset", "golden", "amber", "cozy", "暖色", "暖调"}},
        {"cool", {"blue", "night", "cold", "cyan", "teal", "冷色", "冷调"}},
        {"colorful", {"vibrant", "vivid", "saturated", "rainbow", "neon", "多彩", "鲜艳"}},
        {"monochrome", {"black and white", "bw", "grayscale", "noir", "黑白"}},
        {"high contrast", {"dramatic", "punchy", "cinematic", "silhouette", "高对比"}},
        {"minimal", {"clean", "simple", "modern", "flat", "极简"}},
        {"vintage", {"retro", "film", "analog", "nostalgic", "grain", "复古"}},
        {"cinematic", {"film", "movie", "dramatic", "anamorphic", "电影感"}},
        {"sunny", {"sun", "sunlight", "bright", "clear", "summer", "晴天"}},
        {"cloudy", {"overcast", "gray", "soft light", "阴天"}},
        {"autumn", {"fall", "leaves", "orange", "october", "秋天"}},
        {"spring", {"blossom", "flowers", "fresh", "green", "春天"}},
        {"summer", {"beach", "sun", "warm", "vacation", "夏天"}},
        {"winter", {"snow", "cold", "ice", "holiday", "冬天"}},
        {"holiday", {"christmas", "new year", "festive", "lights", "节日"}},
        {"medical", {"hospital", "doctor", "clinic", "health", "医疗"}},
        {"architecture", {"building", "design", "bridge", "interior", "exterior", "建筑"}},
        {"traffic", {"cars", "road", "commute", "street", "lights", "交通"}},
        {"harbor", {"port", "dock", "boats", "marina", "water", "港口"}},
        {"cafe", {"coffee", "bakery", "table", "latte", "indoors", "咖啡馆"}},
        {"gym", {"fitness", "weights", "workout", "training", "exercise", "健身房"}},
        {"stage", {"theater", "spotlight", "performance", "concert", "舞台"}},
        {"gaming", {"esports", "controller", "monitor", "setup", "游戏"}}
    };
    return kAliases;
}

// Compact 5x7 bitmap font for timestamp & contact-sheet badge labels.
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
        {':', {0x00, 0x0C, 0x0C, 0x00, 0x0C, 0x0C, 0x00}},
        {'[', {0x0E, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0E}},
        {']', {0x0E, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0E}},
        {'-', {0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00}},
        {'+', {0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00}},
        {'/', {0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10}},
        {' ', {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}},
        {'s', {0x00, 0x00, 0x0F, 0x10, 0x0E, 0x01, 0x1E}},
        {'A', {0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11}},
        {'B', {0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E}},
        {'C', {0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E}},
        {'D', {0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E}},
        {'E', {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F}},
        {'F', {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10}},
        {'G', {0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F}},
        {'H', {0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11}},
        {'I', {0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E}},
        {'L', {0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F}},
        {'M', {0x11, 0x1B, 0x15, 0x11, 0x11, 0x11, 0x11}},
        {'N', {0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11}},
        {'O', {0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E}},
        {'P', {0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10}},
        {'Q', {0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D}},
        {'R', {0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11}},
        {'S', {0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E}},
        {'T', {0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04}},
        {'U', {0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E}},
        {'V', {0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04}},
        {'W', {0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11}},
        {'X', {0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11}},
        {'Y', {0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04}},
        {'Z', {0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F}}
    };
    auto it = kFont.find(ch);
    if (it == kFont.end() && ch >= 'a' && ch <= 'z') {
        it = kFont.find(static_cast<char>(ch - 'a' + 'A'));
    }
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
    } else if (codec_id == AV_CODEC_ID_PNG) {
        // Fast deflate level 1 with single-threaded immediate frame output (avoids frame-thread pool startup & EAGAIN delay).
        ctx->compression_level = 1;
        ctx->thread_count = 1;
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

    if (dst_fmt == AV_PIX_FMT_RGBA) {
        // Direct row copy avoids redundant RGBA -> RGBA sws_getContext + sws_scale overhead.
        const size_t row_bytes = static_cast<size_t>(width) * 4;
        if (frame->linesize[0] == static_cast<int>(row_bytes)) {
            std::memcpy(frame->data[0], rgba, row_bytes * height);
        } else {
            for (uint32_t y = 0; y < height; ++y) {
                std::memcpy(
                    frame->data[0] + static_cast<size_t>(y) * static_cast<size_t>(frame->linesize[0]),
                    rgba + static_cast<size_t>(y) * row_bytes,
                    row_bytes
                );
            }
        }
    } else {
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
    }
    frame->pts = 0;

    AVPacket* pkt = av_packet_alloc();
    if (avcodec_send_frame(ctx, frame) >= 0) {
        int r = avcodec_receive_packet(ctx, pkt);
        if (r == AVERROR(EAGAIN)) {
            avcodec_send_frame(ctx, nullptr);
            r = avcodec_receive_packet(ctx, pkt);
        }
        if (r >= 0) {
            out.assign(pkt->data, pkt->data + pkt->size);
        }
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
    if (const std::string env_dir = get_env_directcut("CACHE_DIR"); !env_dir.empty()) {
        return env_dir;
    }
#ifdef _WIN32
    if (const std::string local = get_env_utf8("LOCALAPPDATA"); !local.empty()) {
        return path_to_generic_utf8(utf8_to_path(local) / "DirectCut");
    }
#else
    if (const std::string home = get_env_utf8("HOME"); !home.empty()) {
        return path_to_generic_utf8(utf8_to_path(home) / ".cache" / "DirectCut");
    }
#endif
    return path_to_generic_utf8(fs::temp_directory_path() / "DirectCutCache");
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
    return base64_encode_bytes(data, len);
}

std::vector<uint8_t> encode_rgba_to_jpeg(const uint8_t* rgba, uint32_t width, uint32_t height, int quality) {
    return encode_rgba_codec(rgba, width, height, AV_CODEC_ID_MJPEG, AV_PIX_FMT_YUVJ420P, quality);
}

void draw_badge_label_rgba(
    std::vector<uint8_t>& canvas,
    uint32_t canvas_w,
    uint32_t canvas_h,
    uint32_t bx,
    uint32_t by,
    const std::string& label
) {
    draw_label_rgba(canvas, canvas_w, canvas_h, bx, by, label);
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

namespace {

bool transcript_words_need_space(const std::string& a, const std::string& b) {
    if (a.empty() || b.empty()) return false;
    const unsigned char la = static_cast<unsigned char>(a.back());
    const unsigned char fb = static_cast<unsigned char>(b.front());
    return (la < 0x80u && fb < 0x80u);
}

bool has_non_ascii_utf8(const std::string& s) {
    for (unsigned char ch : s) {
        if (ch >= 0x80u) return true;
    }
    return false;
}

// Strip whitespace and ASCII/CJK punctuation & lowercase ASCII for robust CJK cross-token phrase search.
std::string normalize_cjk_search_text(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    size_t i = 0;
    const size_t n = s.size();
    while (i < n) {
        const unsigned char b = static_cast<unsigned char>(s[i]);
        if (b < 0x80u) {
            if (std::isalnum(b)) out.push_back(static_cast<char>(std::tolower(b)));
            ++i;
            continue;
        }
        const size_t len = ((b & 0xF8u) == 0xF0u) ? 4u : (((b & 0xF0u) == 0xE0u) ? 3u : 2u);
        const size_t take = std::min(len, n - i);
        const std::string ch = s.substr(i, take);
        i += take;
        if (ch == "\xEF\xBC\x8C" || ch == "\xE3\x80\x82" || ch == "\xEF\xBC\x81" || ch == "\xEF\xBC\x9F" ||
            ch == "\xEF\xBC\x9B" || ch == "\xEF\xBC\x9A" || ch == "\xE3\x80\x81" || ch == "\xE2\x80\xA6" ||
            ch == "\xE2\x80\x9C" || ch == "\xE2\x80\x9D" || ch == "\xE2\x80\x98" || ch == "\xE2\x80\x99" ||
            ch == "\xEF\xBC\x88" || ch == "\xEF\xBC\x89" || ch == "\xE3\x80\x8A" || ch == "\xE3\x80\x8B") {
            continue;
        }
        out += ch;
    }
    return out;
}

} // namespace

std::string Transcript::full_text() const {
    std::string out;
    for (size_t i = 0; i < words.size(); ++i) {
        if (transcript_words_need_space(out, words[i].text)) out.push_back(' ');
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
            if (!ended && last_w.size() >= 3) {
                const std::string t3 = last_w.substr(last_w.size() - 3);
                if (t3 == "\xE3\x80\x82" || t3 == "\xEF\xBC\x81" || t3 == "\xEF\xBC\x9F") ended = true; // 。！？
            }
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
            if (transcript_words_need_space(txt, b.ws[i])) txt.push_back(' ');
            txt += b.ws[i];
        }
        out.push_back({b.start, b.end, std::move(txt)});
    }
    return out;
}

bool Transcript::says(const std::string& phrase, bool typing) const {
    if (has_non_ascii_utf8(phrase)) {
        const std::string want_norm = normalize_cjk_search_text(phrase);
        if (want_norm.empty()) return false;
        const std::string full_norm = normalize_cjk_search_text(full_text());
        return full_norm.find(want_norm) != std::string::npos;
    }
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
    if (has_non_ascii_utf8(phrase)) {
        const std::string want_norm = normalize_cjk_search_text(phrase);
        if (want_norm.empty() || words.empty()) return out;
        std::string flat;
        std::vector<size_t> byte_to_word;
        for (size_t wi = 0; wi < words.size(); ++wi) {
            const std::string wn = normalize_cjk_search_text(words[wi].text);
            for (char ch : wn) {
                flat.push_back(ch);
                byte_to_word.push_back(wi);
            }
        }
        size_t pos = 0;
        while ((pos = flat.find(want_norm, pos)) != std::string::npos) {
            const size_t w_start = byte_to_word[pos];
            const size_t w_end = byte_to_word[pos + want_norm.size() - 1];
            const size_t from = (w_start > 6) ? (w_start - 6) : 0;
            const size_t to = std::min(words.size(), w_end + 7);
            std::string ctx;
            for (size_t j = from; j < to; ++j) {
                if (transcript_words_need_space(ctx, words[j].text)) ctx.push_back(' ');
                ctx += words[j].text;
            }
            out.push_back({words[w_start].start, words[w_end].end, std::move(ctx)});
            pos += want_norm.size();
        }
        return out;
    }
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
            if (transcript_words_need_space(ctx, words[j].text)) ctx.push_back(' ');
            ctx += words[j].text;
        }
        out.push_back({words[i].start, words[i + want.size() - 1].end, std::move(ctx)});
    }
    return out;
}

namespace {

struct CacheFileVersion {
    bool exists = false;
    fs::file_time_type modified = fs::file_time_type::min();
    uintmax_t size = 0;
    bool operator==(const CacheFileVersion&) const = default;
};

struct CachedJsonFile {
    CacheFileVersion version;
    std::shared_ptr<const nlohmann::json> document;
};

CacheFileVersion cache_file_version(const fs::path& file) {
    CacheFileVersion version;
    std::error_code ec;
    version.exists = fs::exists(file, ec) && !ec;
    if (!version.exists) return version;
    version.modified = fs::last_write_time(file, ec);
    if (ec) return CacheFileVersion{};
    version.size = fs::file_size(file, ec);
    if (ec) return CacheFileVersion{};
    return version;
}

struct JsonFileReadCache {
    std::mutex mu;
    std::unordered_map<fs::path, CachedJsonFile> entries;
};

JsonFileReadCache& json_file_read_cache() {
    static JsonFileReadCache cache;
    return cache;
}

std::shared_ptr<const nlohmann::json> read_cached_json_file(const fs::path& file) {
    auto& cache = json_file_read_cache();
    std::lock_guard<std::mutex> lk(cache.mu);
    const CacheFileVersion version = cache_file_version(file);
    auto it = cache.entries.find(file);
    if (it != cache.entries.end() && it->second.version == version) return it->second.document;
    auto document = std::make_shared<nlohmann::json>();
    if (version.exists) {
        try {
            std::ifstream ifs(file, std::ios::binary);
            *document = nlohmann::json::parse(ifs);
        } catch (...) {
            document.reset();
        }
    }
    if (cache.entries.size() >= 256) cache.entries.clear();
    return cache.entries.insert_or_assign(file, CachedJsonFile{version, std::move(document)}).first->second.document;
}

void invalidate_cached_json_file(const fs::path& file) {
    auto& cache = json_file_read_cache();
    std::lock_guard<std::mutex> lk(cache.mu);
    cache.entries.erase(file);
}

fs::path transcript_cache_file(const std::string& file_path) {
    return utf8_to_path(ai_cache_root()) / "Transcripts" / (fnv1a_cache_key(file_path) + ".json");
}

std::optional<Transcript> read_transcript_cache(const std::string& file_path) {
    const auto document = read_cached_json_file(transcript_cache_file(file_path));
    if (!document || !document->is_object()) return std::nullopt;
    try {
        Transcript t;
        t.language = document->value("language", "en");
        if (document->contains("words") && (*document)["words"].is_array()) {
            for (const auto& wj : (*document)["words"]) {
                TranscriptWord tw{wj.value("start", 0.0), wj.value("end", 0.0), wj.value("text", ""), std::nullopt};
                if (wj.contains("speaker") && wj["speaker"].is_string() && !wj["speaker"].get<std::string>().empty()) {
                    tw.speaker = wj["speaker"].get<std::string>();
                }
                t.words.push_back(std::move(tw));
            }
        }
        return t;
    } catch (...) {
        return std::nullopt;
    }
}

} // namespace

void store_transcript_cache(const std::string& file_path, const Transcript& t) {
    const fs::path file = transcript_cache_file(file_path);
    try {
        nlohmann::json ws = nlohmann::json::array();
        for (const auto& w : t.words) {
            nlohmann::json wj = {{"start", w.start}, {"end", w.end}, {"text", w.text}};
            if (w.speaker.has_value() && !w.speaker->empty()) wj["speaker"] = *w.speaker;
            ws.push_back(std::move(wj));
        }
        nlohmann::json j = {{"language", t.language}, {"words", ws}};
        std::error_code ec;
        fs::create_directories(file.parent_path(), ec);
        std::ofstream ofs(file, std::ios::binary | std::ios::trunc);
        ofs << j.dump();
        ofs.close();
    } catch (...) {
    }
    invalidate_cached_json_file(file);
}

// Forward-declared in ai_engine.hpp; helper implementation below.
namespace {

std::string find_whisper_binary(const std::string& explicit_bin) {
    if (explicit_bin == "__disabled__") return {};
    std::error_code ec;
    if (!explicit_bin.empty() && fs::exists(utf8_to_path(explicit_bin), ec)) return explicit_bin;
    if (const std::string env_bin = get_env_directcut("WHISPER_BIN"); !env_bin.empty()) {
        if (fs::exists(utf8_to_path(env_bin), ec)) return env_bin;
    }
    const fs::path cache_bin_dir = utf8_to_path(ai_cache_root()) / "bin";
    const std::vector<fs::path> candidates = {
        cache_bin_dir / "whisper-cli.exe",
        cache_bin_dir / "whisper.exe",
        cache_bin_dir / "whisper-cli",
        fs::current_path(ec) / "third_party" / "whisper" / "whisper-cli.exe",
        fs::current_path(ec) / "whisper-cli.exe"
    };
    for (const auto& c : candidates) {
        if (fs::exists(c, ec)) return path_to_utf8(c);
    }
    return {};
}

std::string find_whisper_model(const std::string& explicit_model, std::string* out_model_id = nullptr) {
    std::error_code ec;
    if (!explicit_model.empty() && fs::exists(utf8_to_path(explicit_model), ec)) {
        if (out_model_id) *out_model_id = explicit_model;
        return explicit_model;
    }
    // 1. Prefer active whisper model registered in shared `<ai_cache_root>/Models/registry.json`.
    {
        std::string reg_id;
        const std::string reg_path = resolve_active_model_path("whisper", &reg_id);
        if (!reg_path.empty() && fs::exists(utf8_to_path(reg_path), ec)) {
            if (out_model_id) *out_model_id = reg_id.empty() ? reg_path : reg_id;
            return reg_path;
        }
    }
    // 2. Fallback to environment variable.
    if (const std::string env_m = get_env_directcut("WHISPER_MODEL"); !env_m.empty()) {
        if (fs::exists(utf8_to_path(env_m), ec)) {
            if (out_model_id) *out_model_id = env_m;
            return env_m;
        }
    }
    // 3. Fallback directory scan (`Models/`, `models/`, `./models/`).
    const std::vector<fs::path> dirs = {
        utf8_to_path(ai_cache_root()) / "Models",
        utf8_to_path(ai_cache_root()) / "models",
        fs::current_path(ec) / "models"
    };
    for (const auto& d : dirs) {
        if (!fs::exists(d, ec) || !fs::is_directory(d, ec)) continue;
        for (const auto& entry : fs::directory_iterator(d, ec)) {
            if (!entry.is_regular_file(ec)) continue;
            const std::string ext = to_lower_ascii(entry.path().extension().string());
            const std::string fname = to_lower_ascii(entry.path().filename().string());
            if ((ext == ".bin" || ext == ".gguf") && (fname.find("ggml") != std::string::npos || fname.find("whisper") != std::string::npos)) {
                if (out_model_id) *out_model_id = path_to_utf8(entry.path().filename());
                return path_to_utf8(entry.path());
            }
        }
    }
    if (out_model_id) out_model_id->clear();
    return {};
}

std::optional<Transcript> parse_whisper_json_output(const fs::path& json_path, const std::string& fallback_lang) {
    std::ifstream ifs(json_path, std::ios::binary);
    if (!ifs) return std::nullopt;
    try {
        nlohmann::json j = nlohmann::json::parse(ifs);
        Transcript t;
        t.language = fallback_lang == "auto" ? "en" : fallback_lang;
        if (j.contains("result") && j["result"].is_object() && j["result"].contains("language") && j["result"]["language"].is_string()) {
            t.language = j["result"]["language"].get<std::string>();
        }
        auto push_word = [&](double s, double e, const std::string& raw) {
            std::string w = raw;
            while (!w.empty() && std::isspace(static_cast<unsigned char>(w.front()))) w.erase(w.begin());
            while (!w.empty() && std::isspace(static_cast<unsigned char>(w.back()))) w.pop_back();
            if (w.empty()) return;
            if (w.front() == '[' && w.back() == ']') return; // skip special whisper control tokens like [_BEG_]
            t.words.push_back({std::max(0.0, s), std::max(s + 0.05, e), std::move(w)});
        };

        if (j.contains("transcription") && j["transcription"].is_array()) {
            for (const auto& seg : j["transcription"]) {
                if (!seg.is_object()) continue;
                bool added_tokens = false;
                if (seg.contains("tokens") && seg["tokens"].is_array()) {
                    for (const auto& tok : seg["tokens"]) {
                        if (!tok.is_object() || !tok.contains("offsets")) continue;
                        const auto& off = tok["offsets"];
                        const double s = off.value("from", 0.0) / 1000.0;
                        const double e = off.value("to", 0.0) / 1000.0;
                        const std::string txt = tok.value("text", "");
                        if (!txt.empty() && txt.front() != '[') {
                            push_word(s, e, txt);
                            added_tokens = true;
                        }
                    }
                }
                if (!added_tokens && seg.contains("offsets") && seg.contains("text")) {
                    const auto& off = seg["offsets"];
                    const double s = off.value("from", 0.0) / 1000.0;
                    const double e = off.value("to", 0.0) / 1000.0;
                    const std::string txt = seg.value("text", "");
                    std::istringstream iss(txt);
                    std::vector<std::string> parts;
                    std::string tok;
                    while (iss >> tok) parts.push_back(tok);
                    if (parts.empty() && !txt.empty()) parts.push_back(txt);
                    const double span = std::max(0.1, e - s);
                    for (size_t i = 0; i < parts.size(); ++i) {
                        const double ws = s + span * (static_cast<double>(i) / static_cast<double>(parts.size()));
                        const double we = s + span * (static_cast<double>(i + 1) / static_cast<double>(parts.size()));
                        push_word(ws, we, parts[i]);
                    }
                }
            }
        }
        if (t.empty()) return std::nullopt;
        return t;
    } catch (...) {
        return std::nullopt;
    }
}

} // namespace

bool write_pcm_16k_mono_wav(const std::string& media_path, const std::string& wav_out_path, double max_seconds) {
    const auto mono = decode_audio_mono(media_path, 16000, max_seconds);
    if (mono.empty()) return false;

    const uint32_t num_samples = static_cast<uint32_t>(mono.size());
    const uint32_t data_bytes = num_samples * 2u;
    const uint32_t riff_size = 36u + data_bytes;
    const uint32_t fmt_sz = 16u, sr = 16000u, byte_rate = 32000u;
    const uint16_t pcm_fmt = 1u, channels = 1u, align = 2u, bits = 16u;

    std::ofstream ofs(utf8_to_path(wav_out_path), std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    ofs.write("RIFF", 4); ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
    ofs.write("WAVE", 4); ofs.write("fmt ", 4);
    ofs.write(reinterpret_cast<const char*>(&fmt_sz), 4);
    ofs.write(reinterpret_cast<const char*>(&pcm_fmt), 2);
    ofs.write(reinterpret_cast<const char*>(&channels), 2);
    ofs.write(reinterpret_cast<const char*>(&sr), 4);
    ofs.write(reinterpret_cast<const char*>(&byte_rate), 4);
    ofs.write(reinterpret_cast<const char*>(&align), 2);
    ofs.write(reinterpret_cast<const char*>(&bits), 2);
    ofs.write("data", 4); ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);

    std::vector<int16_t> s16(num_samples);
    for (size_t i = 0; i < num_samples; ++i) {
        s16[i] = static_cast<int16_t>(std::lround(std::clamp(static_cast<double>(mono[i]), -1.0, 1.0) * 32767.0));
    }
    ofs.write(reinterpret_cast<const char*>(s16.data()), static_cast<std::streamsize>(s16.size() * 2));
    return ofs.good();
}

AsrTranscribeResult transcribe_media_offline(const std::string& file_path, const AsrOptions& opts) {
    AsrTranscribeResult res;
    std::error_code ec;

    auto norm_lang_code = [](std::string s) {
        while (!s.empty() && std::isspace(static_cast<unsigned char>(s.front()))) s.erase(s.begin());
        while (!s.empty() && std::isspace(static_cast<unsigned char>(s.back()))) s.pop_back();
        for (char& ch : s) {
            if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            if (ch == '_') ch = '-';
        }
        return s;
    };
    const std::string req_lang = norm_lang_code(opts.language);

    // 1. Check disk cache unless force=true or requested language differs from cached language.
    if (!opts.force) {
        if (auto cached = read_transcript_cache(file_path)) {
            const std::string cached_lang = norm_lang_code(cached->language);
            const bool lang_matches = req_lang.empty() || req_lang == "auto" ||
                                      cached_lang == req_lang ||
                                      (cached_lang.size() >= 2 && req_lang.size() >= 2 &&
                                       cached_lang.substr(0, 2) == req_lang.substr(0, 2));
            if (lang_matches) {
                res.ok = true;
                res.status = cached->empty() ? "no_speech" : "ready";
                res.backend = "cache";
                res.transcript = std::move(*cached);
                return res;
            }
        }
    }

    // 2. Check sidecar .srt / .vtt beside source media.
    const fs::path src = utf8_to_path(file_path);
    for (const char* ext : {".srt", ".vtt"}) {
        fs::path sidecar = src;
        sidecar.replace_extension(ext);
        if (fs::exists(sidecar, ec)) {
            if (auto parsed = parse_sidecar_subtitles(sidecar)) {
                if (!req_lang.empty() && req_lang != "auto") parsed->language = opts.language;
                store_transcript_cache(file_path, *parsed);
                res.ok = true;
                res.status = parsed->empty() ? "no_speech" : "ready";
                res.backend = "sidecar";
                res.note = "Imported sidecar subtitles.";
                res.transcript = std::move(*parsed);
                return res;
            }
        }
    }

    // 3. Prefer native in-process sherpa-onnx C-API ASR (SenseVoice / Paraformer + Silero-VAD) when available
    //    and caller has not explicitly pinned/disabled whisper_bin.
    if (opts.whisper_bin.empty()) {
        const auto sherpa_res = transcribe_with_sherpa_onnx(file_path, opts);
        if (sherpa_res.ok) {
            return sherpa_res;
        }
    }

    // 4. Fallback to local whisper.cpp CLI if both binary & model are configured/discovered.
    const std::string bin = find_whisper_binary(opts.whisper_bin);
    std::string resolved_model_id;
    const std::string model = find_whisper_model(opts.model_path, &resolved_model_id);
    if (!resolved_model_id.empty()) {
        res.model_used = resolved_model_id;
    }
    if (!bin.empty() && !model.empty()) {
        auto permit = BlockingWork::shared().acquire();
        PlaybackGate::shared().wait_until_idle();
        // Pre-Whisper VAD speech gate: skip Whisper only when real Silero-VAD ONNX confirms no speech,
        // or when audio peak is true near-digital silence (< -50 dBFS), avoiding false skips on quiet speech (-36..-45 dBFS).
        const auto pre_mono = decode_audio_mono(file_path, 16000, opts.max_seconds);
        if (!pre_mono.empty()) {
            float peak_abs = 0.0f;
            for (float s : pre_mono) peak_abs = std::max(peak_abs, std::abs(s));
            const auto pre_vad = run_silero_vad_onnx(pre_mono, 16000, 0.45, 0.18, 0.30);
            res.vad_backend = pre_vad.backend;
            const bool true_silence = (peak_abs < 0.00316f); // < -50 dBFS
            if (pre_vad.ok && pre_vad.speech_spans.empty() && (pre_vad.executed || true_silence)) {
                res.ok = true;
                res.status = "no_speech";
                res.backend = "whisper.cpp";
                res.note = "Pre-ASR VAD gate (" + res.vad_backend + ") found no speech; skipped Whisper to prevent hallucination.";
                return res;
            }
        }
        const fs::path work_dir = fs::temp_directory_path(ec) / ("directcut_asr_" + fnv1a_cache_key(file_path));
        fs::create_directories(work_dir, ec);
        const fs::path wav_path = work_dir / "audio_16k.wav";
        const fs::path out_prefix = work_dir / "whisper_out";
        const fs::path out_json = work_dir / "whisper_out.json";

        if (write_pcm_16k_mono_wav(file_path, path_to_utf8(wav_path), opts.max_seconds)) {
            const std::string lang_flag = (opts.language.empty() || opts.language == "auto") ? "auto" : opts.language;
            int rc = -1;
            const fs::path bin_p = utf8_to_path(bin);
            const fs::path model_p = utf8_to_path(model);
#ifdef _WIN32
            {
                auto quote_warg = [](const std::wstring& s) -> std::wstring {
                    std::wstring out = L"\"";
                    size_t backslashes = 0;
                    for (wchar_t c : s) {
                        if (c == L'\\') {
                            ++backslashes;
                        } else if (c == L'"') {
                            out.append(backslashes * 2 + 1, L'\\');
                            out.push_back(L'"');
                            backslashes = 0;
                        } else {
                            if (backslashes > 0) { out.append(backslashes, L'\\'); backslashes = 0; }
                            out.push_back(c);
                        }
                    }
                    if (backslashes > 0) out.append(backslashes * 2, L'\\');
                    out.push_back(L'"');
                    return out;
                };
                auto utf8_to_wide = [](const std::string& s) -> std::wstring {
                    if (s.empty()) return {};
                    const int need = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
                    if (need <= 0) return {};
                    std::wstring w(static_cast<size_t>(need), L'\0');
                    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), w.data(), need);
                    return w;
                };

                const std::vector<std::wstring> wargs = {
                    bin_p.wstring(),
                    L"-m", model_p.wstring(),
                    L"-f", wav_path.wstring(),
                    L"-l", utf8_to_wide(lang_flag),
                    L"-ojf",
                    L"-of", out_prefix.wstring()
                };
                std::wstring cmdline;
                for (size_t i = 0; i < wargs.size(); ++i) {
                    if (i > 0) cmdline.push_back(L' ');
                    cmdline += quote_warg(wargs[i]);
                }
                STARTUPINFOW si{};
                si.cb = sizeof(si);
                PROCESS_INFORMATION pi{};
                if (CreateProcessW(
                        bin_p.wstring().c_str(),
                        cmdline.data(),
                        nullptr, nullptr, FALSE,
                        CREATE_NO_WINDOW,
                        nullptr, nullptr, &si, &pi)) {
                    const DWORD wr = WaitForSingleObject(pi.hProcess, 180000);
                    if (wr == WAIT_TIMEOUT) {
                        TerminateProcess(pi.hProcess, 1);
                        rc = -2;
                    } else {
                        DWORD exit_code = 1;
                        if (GetExitCodeProcess(pi.hProcess, &exit_code)) {
                            rc = static_cast<int>(exit_code);
                        }
                    }
                    CloseHandle(pi.hThread);
                    CloseHandle(pi.hProcess);
                }
            }
#else
            {
                std::vector<std::string> sargs = {
                    bin_p.string(),
                    "-m", model_p.string(),
                    "-f", wav_path.string(),
                    "-l", lang_flag,
                    "-ojf",
                    "-of", out_prefix.string()
                };
                std::vector<char*> argv;
                argv.reserve(sargs.size() + 1);
                for (auto& a : sargs) argv.push_back(a.data());
                argv.push_back(nullptr);
                pid_t pid = 0;
                if (posix_spawn(&pid, bin_p.c_str(), nullptr, nullptr, argv.data(), environ) == 0) {
                    int status = 0;
                    if (waitpid(pid, &status, 0) >= 0 && WIFEXITED(status)) {
                        rc = WEXITSTATUS(status);
                    }
                }
            }
#endif
            if (rc == 0 && fs::exists(out_json, ec)) {
                if (auto parsed = parse_whisper_json_output(out_json, opts.language)) {
                    store_transcript_cache(file_path, *parsed);
                    fs::remove_all(work_dir, ec);
                    res.ok = true;
                    res.status = "ready";
                    res.backend = "whisper.cpp";
                    res.model_used = resolved_model_id.empty() ? model : resolved_model_id;
                    res.note = "Transcribed offline via whisper.cpp (" + res.model_used + ").";
                    res.transcript = std::move(*parsed);
                    return res;
                }
            }
        }
        fs::remove_all(work_dir, ec);
    }

    // 4. Optional local VAD speech-segment caption slot fallback (Silero-VAD ONNX preferred, energy fallback built-in).
    if (opts.vad_fallback) {
        auto permit = BlockingWork::shared().acquire();
        PlaybackGate::shared().wait_until_idle();
        const auto mono = decode_audio_mono(file_path, 16000, opts.max_seconds);
        if (mono.empty()) {
            res.ok = false;
            res.status = "no_speech";
            res.backend = "vad_segments";
            res.vad_backend = "energy_fallback";
            res.note = "No audio stream decoded from media.";
            return res;
        }
        const auto vad = run_silero_vad_onnx(mono, 16000, 0.5, 0.25, 0.40);
        res.vad_backend = vad.backend;
        const auto& merged = vad.speech_spans;

        Transcript t;
        t.language = (opts.language.empty() || opts.language == "auto") ? "en" : opts.language;
        for (size_t i = 0; i < merged.size(); ++i) {
            t.words.push_back({
                std::round(merged[i].first * 100.0) / 100.0,
                std::round(merged[i].second * 100.0) / 100.0,
                "[Speech " + std::to_string(i + 1) + "]",
                std::nullopt
            });
        }
        res.ok = true;
        res.status = t.empty() ? "no_speech" : "ready";
        res.backend = "vad_segments";
        res.note = t.empty()
            ? ("No active speech detected (" + res.vad_backend + ").")
            : ("Generated " + std::to_string(t.words.size()) + " speech-activity caption slots via " + res.vad_backend +
               " (configure DIRECTCUT_WHISPER_BIN + DIRECTCUT_WHISPER_MODEL for full word-level ASR).");
        res.transcript = std::move(t);
        return res;
    }

    res.ok = false;
    res.status = "unavailable";
    res.backend = "none";
    res.note = "No cached transcript, sidecar .srt/.vtt, sherpa-onnx model, or whisper.cpp binary+model found. Install sherpa-sensevoice-small-int8 via model_manager or enable vad_fallback.";
    return res;
}

TranscriptLookup get_cached_transcript(const std::string& file_path) {
    auto cached = read_transcript_cache(file_path);
    if (!cached) {
        std::error_code ec;
        fs::path sidecar = utf8_to_path(file_path);
        for (const char* ext : {".srt", ".vtt"}) {
            sidecar.replace_extension(ext);
            if (!fs::exists(sidecar, ec)) continue;
            if (auto parsed = parse_sidecar_subtitles(sidecar)) {
                store_transcript_cache(file_path, *parsed);
                return {parsed->empty() ? "no_speech" : "ready", "Imported sidecar subtitles.", std::move(*parsed)};
            }
        }
        return {"unavailable", "No cached transcript.", std::nullopt};
    }
    const std::string status = cached->empty() ? "no_speech" : "ready";
    return {status, "", std::move(cached)};
}

TranscriptLookup get_or_create_transcript(const std::string& file_path, bool allow_external_whisper) {
    AsrOptions opts;
    opts.force = false;
    opts.vad_fallback = false;
    if (!allow_external_whisper) {
        opts.whisper_bin = "__disabled__";
    }
    const auto r = transcribe_media_offline(file_path, opts);
    if (r.ok && !r.transcript.empty()) {
        return {r.status, r.note, r.transcript};
    }
    return {r.status, r.note, std::nullopt};
}

int apply_transcript_to_captions(
    Project& project,
    const std::string& asset_id,
    const Transcript& transcript,
    int max_chars_per_line,
    bool replace_existing
) {
    if (transcript.empty()) return 0;
    const bool is_portrait = (project.width > 0 && project.height > 0 && project.width < project.height);
    // Count display columns (CJK/wide char = 2 cols, ASCII = 1 col) instead of raw UTF-8 bytes,
    // and cap per-page density so captions never pile up into multi-line walls of text.
    const int requested_cols = std::clamp(max_chars_per_line, 12, 96);
    const int max_cols = std::min(requested_cols, is_portrait ? 26 : 36);

    auto utf8_display_cols = [](const std::string& s) -> int {
        int cols = 0;
        size_t i = 0;
        const size_t n = s.size();
        while (i < n) {
            const unsigned char b = static_cast<unsigned char>(s[i]);
            if (b < 0x80u) {
                cols += 1;
                ++i;
            } else {
                const size_t len = ((b & 0xF8u) == 0xF0u) ? 4u : (((b & 0xF0u) == 0xE0u) ? 3u : 2u);
                cols += 2;
                i += std::min(len, n - i);
            }
        }
        return cols;
    };
    auto needs_space_between = [](const std::string& a, const std::string& b) -> bool {
        if (a.empty() || b.empty()) return false;
        const unsigned char la = static_cast<unsigned char>(a.back());
        const unsigned char fb = static_cast<unsigned char>(b.front());
        return (la < 0x80u && fb < 0x80u);
    };
    auto ends_sentence = [](const std::string& s) -> bool {
        if (s.empty()) return false;
        const char ch = s.back();
        if (ch == '.' || ch == '!' || ch == '?' || ch == ';') return true;
        if (s.size() >= 3) {
            const std::string tail = s.substr(s.size() - 3);
            if (tail == "\xE3\x80\x82" || tail == "\xEF\xBC\x81" || tail == "\xEF\xBC\x9F" || tail == "\xEF\xBC\x9B") {
                return true; // 。！？；
            }
        }
        return false;
    };

    auto to_caption_word = [](const TranscriptWord& source) {
        CaptionWord word;
        word.start = source.start;
        word.end = source.end;
        word.text = source.text;
        return word;
    };

    // Group words into concise single-page caption cues respecting display width, punctuation & pause gaps.
    struct Cue { double start; double end; std::string text; std::vector<CaptionWord> words; };
    std::vector<Cue> cues;
    Cue cur{0.0, 0.0, ""};
    int cur_cols = 0;
    for (const auto& w : transcript.words) {
        if (w.text.empty()) continue;
        const int w_cols = utf8_display_cols(w.text);
        const bool sp_gap = needs_space_between(cur.text, w.text);
        const bool gap_break = !cur.text.empty() && ((w.start - cur.end) > 0.24);
        const bool punct_break = !cur.text.empty() && ends_sentence(cur.text);
        const bool len_break = !cur.text.empty() && (cur_cols + (sp_gap ? 1 : 0) + w_cols > max_cols);
        if (gap_break || punct_break || len_break) {
            cues.push_back(cur);
            cur = {w.start, w.end, w.text, {to_caption_word(w)}};
            cur_cols = w_cols;
        } else {
            if (cur.text.empty()) {
                cur.start = w.start;
            } else if (sp_gap) {
                cur.text.push_back(' ');
                cur_cols += 1;
            }
            cur.text += w.text;
            cur_cols += w_cols;
            cur.end = w.end;
            cur.words.push_back(to_caption_word(w));
        }
    }
    if (!cur.text.empty()) cues.push_back(cur);
    if (cues.empty()) return 0;

    // Collect clips referencing `asset_id` (dedupe linked A/V pairs by choosing primary video/first clip)
    // and mark them captioned so dynamic clip-bound fallback stays aligned.
    std::vector<const Clip*> matching_clips;
    std::set<std::string> seen_links;
    for (auto& c : project.clips) {
        if (!asset_id.empty() && (!c.asset_id.has_value() || *c.asset_id != asset_id)) continue;
        if (c.kind != ClipKind::Video && c.kind != ClipKind::Audio) continue;
        c.captioned = true;
        if (c.link_id.has_value()) {
            if (seen_links.count(*c.link_id)) continue;
            seen_links.insert(*c.link_id);
        }
        matching_clips.push_back(&c);
    }

    CaptionTrack ct = project.captions.value_or(CaptionTrack{});
    ct.hidden = false;
    if (replace_existing) ct.overrides.clear();

    struct PlacedCue { double start; double end; std::string text; std::vector<CaptionWord> words; };
    std::vector<PlacedCue> placed;
    if (matching_clips.empty()) {
        for (const auto& q : cues) {
            placed.push_back({std::round(q.start * 1000.0) / 1000.0, std::round(q.end * 1000.0) / 1000.0, q.text, q.words});
        }
    } else {
        for (const Clip* c : matching_clips) {
            const double src_lo = c->source_start;
            const double src_hi = c->source_start + c->source_length();
            for (const auto& q : cues) {
                if (q.end < src_lo + 0.02 || q.start > src_hi - 0.02) continue;
                const double clamped_s = std::max(src_lo, q.start);
                const double clamped_e = std::min(src_hi, q.end);
                const double tl_s = c->timeline_time_for_source(clamped_s);
                const double tl_e = std::min(c->end(), std::max(tl_s + 0.08, c->timeline_time_for_source(clamped_e)));
                std::vector<CaptionWord> mapped_words;
                for (const auto& source_word : q.words) {
                    if (source_word.end < src_lo + 0.02 || source_word.start > src_hi - 0.02) continue;
                    const double word_start = std::max(src_lo, source_word.start);
                    const double word_end = std::min(src_hi, source_word.end);
                    CaptionWord mapped = source_word;
                    mapped.start = std::round(c->timeline_time_for_source(word_start) * 1000.0) / 1000.0;
                    mapped.end = std::round(c->timeline_time_for_source(word_end) * 1000.0) / 1000.0;
                    if (mapped.end > mapped.start) mapped_words.push_back(std::move(mapped));
                }
                placed.push_back({std::round(tl_s * 1000.0) / 1000.0, std::round(tl_e * 1000.0) / 1000.0, q.text, std::move(mapped_words)});
            }
        }
    }
    std::sort(placed.begin(), placed.end(), [](const PlacedCue& a, const PlacedCue& b) {
        return a.start < b.start;
    });

    int added = 0;
    for (size_t i = 0; i < placed.size(); ++i) {
        CaptionOverride override;
        override.time = placed[i].start;
        override.end = placed[i].end;
        override.text = placed[i].text;
        if (!placed[i].words.empty()) override.words = placed[i].words;
        ct.overrides.push_back(std::move(override));
        ++added;
        // Insert an explicit silent clear anchor whenever speech pauses > 0.12s before the next cue (or at end)
        // so captions vanish right when speech stops instead of lingering for 3.0s into silence.
        const double next_start = (i + 1 < placed.size()) ? placed[i + 1].start : 1e9;
        if (placed[i].end > placed[i].start + 0.05 && next_start - placed[i].end > 0.12) {
            ct.overrides.push_back({placed[i].end, " "});
        }
    }

    std::sort(ct.overrides.begin(), ct.overrides.end(), [](const CaptionOverride& a, const CaptionOverride& b) {
        return a.time < b.time;
    });
    project.captions = std::move(ct);
    return added;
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
    return utf8_to_path(ai_cache_root()) / "Scenes" / (fnv1a_cache_key(file_path) + "-3.json");
}

fs::path notes_cache_file() {
    return utf8_to_path(ai_cache_root()) / "media_notes.json";
}
} // namespace

void store_scene_tags_cache(const std::string& file_path, const SceneTags& tags) {
    const fs::path file = scene_cache_file(file_path);
    try {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& t : tags.tags) {
            arr.push_back({{"name", t.name}, {"confidence", t.confidence}, {"times", t.times}});
        }
        std::error_code ec;
        fs::create_directories(file.parent_path(), ec);
        std::ofstream ofs(file, std::ios::binary | std::ios::trunc);
        ofs << nlohmann::json({{"tags", arr}}).dump();
        ofs.close();
    } catch (...) {
    }
    invalidate_cached_json_file(file);
}

size_t scene_alias_count() {
    return scene_aliases().size();
}

// `onnx_runtime_available()` is defined in onnx_runtime_runner.cpp.

int detect_faces_rgba(const uint8_t* rgba, uint32_t width, uint32_t height) {
    if (!rgba || width < 16 || height < 16) return 0;

    // Downsample to 96x54 working grid for fast, deterministic YCbCr skin + facial contrast detection.
    constexpr int gw = 96;
    constexpr int gh = 54;
    std::vector<uint8_t> skin(gw * gh, 0);
    std::vector<float> luma(gw * gh, 0.0f);

    for (int y = 0; y < gh; ++y) {
        const uint32_t sy = std::min(height - 1, static_cast<uint32_t>((y + 0.5) * height / gh));
        for (int x = 0; x < gw; ++x) {
            const uint32_t sx = std::min(width - 1, static_cast<uint32_t>((x + 0.5) * width / gw));
            const size_t idx = (static_cast<size_t>(sy) * width + sx) * 4;
            const double r = rgba[idx + 0];
            const double g = rgba[idx + 1];
            const double b = rgba[idx + 2];
            const double Y  = 0.299 * r + 0.587 * g + 0.114 * b;
            const double Cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
            const double Cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
            luma[static_cast<size_t>(y) * gw + x] = static_cast<float>(Y / 255.0);
            const bool ycbcr_skin = (Y > 45.0 && Cb >= 77.0 && Cb <= 127.0 && Cr >= 133.0 && Cr <= 175.0);
            const bool rgb_skin = (r > 65.0 && g > 35.0 && b > 20.0 && r > g && r > b && (r - g) > 10.0);
            if (ycbcr_skin && rgb_skin) {
                skin[static_cast<size_t>(y) * gw + x] = 1;
            }
        }
    }

    std::vector<uint8_t> visited(gw * gh, 0);
    std::vector<std::pair<int, int>> stack;
    stack.reserve(256);
    int faces = 0;

    for (int y = 0; y < gh; ++y) {
        for (int x = 0; x < gw; ++x) {
            const size_t pos = static_cast<size_t>(y) * gw + x;
            if (!skin[pos] || visited[pos]) continue;
            visited[pos] = 1;
            stack.clear();
            stack.emplace_back(x, y);
            int min_x = x, max_x = x, min_y = y, max_y = y;
            int area = 0;
            while (!stack.empty()) {
                const auto [cx, cy] = stack.back();
                stack.pop_back();
                ++area;
                if (cx < min_x) min_x = cx;
                if (cx > max_x) max_x = cx;
                if (cy < min_y) min_y = cy;
                if (cy > max_y) max_y = cy;
                constexpr int dx[4] = {-1, 1, 0, 0};
                constexpr int dy[4] = {0, 0, -1, 1};
                for (int k = 0; k < 4; ++k) {
                    const int nx = cx + dx[k], ny = cy + dy[k];
                    if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
                    const size_t npos = static_cast<size_t>(ny) * gw + nx;
                    if (skin[npos] && !visited[npos]) {
                        visited[npos] = 1;
                        stack.emplace_back(nx, ny);
                    }
                }
            }

            const int bw = max_x - min_x + 1;
            const int bh = max_y - min_y + 1;
            if (bw < 6 || bh < 7 || area < 36) continue;
            if (bw > gw * 9 / 10 && bh > gh * 9 / 10) continue;

            const double aspect = static_cast<double>(bh) / static_cast<double>(bw);
            const double fill = static_cast<double>(area) / static_cast<double>(bw * bh);
            if (aspect < 0.72 || aspect > 2.15 || fill < 0.42) continue;

            double band_upper = 0.0, band_eye = 0.0, band_cheek = 0.0;
            int cnt_u = 0, cnt_e = 0, cnt_c = 0;
            double mean_l = 0.0, sq_l = 0.0;
            int cnt_all = 0;
            for (int ry = min_y; ry <= max_y; ++ry) {
                const double rel_y = static_cast<double>(ry - min_y) / std::max(1, bh - 1);
                for (int rx = min_x; rx <= max_x; ++rx) {
                    const float lv = luma[static_cast<size_t>(ry) * gw + rx];
                    mean_l += lv; sq_l += static_cast<double>(lv) * lv; ++cnt_all;
                    if (rel_y < 0.25) { band_upper += lv; ++cnt_u; }
                    else if (rel_y >= 0.28 && rel_y <= 0.48) { band_eye += lv; ++cnt_e; }
                    else if (rel_y >= 0.52 && rel_y <= 0.72) { band_cheek += lv; ++cnt_c; }
                }
            }
            const double m_all = mean_l / std::max(1, cnt_all);
            const double std_l = std::sqrt(std::max(0.0, sq_l / std::max(1, cnt_all) - m_all * m_all));
            const double m_u = cnt_u > 0 ? band_upper / cnt_u : m_all;
            const double m_e = cnt_e > 0 ? band_eye / cnt_e : m_all;
            const double m_c = cnt_c > 0 ? band_cheek / cnt_c : m_all;
            const bool has_eye_dip = (m_e < m_c - 0.015) || (m_e < m_u - 0.015);
            if (std_l > 0.035 && (has_eye_dip || std_l > 0.075)) {
                ++faces;
            }
        }
    }
    return std::min(faces, 12);
}

std::string summarize_scene_tags(const SceneTags& tags, int faces, size_t max_words) {
    const size_t limit = std::clamp<size_t>(max_words, 3, 24);
    std::vector<std::string> words;
    if (faces == 1) {
        words.push_back("Portrait");
        words.push_back("shot");
        words.push_back("with");
        words.push_back("one");
        words.push_back("person;");
    } else if (faces > 1) {
        words.push_back("Group");
        words.push_back("scene");
        words.push_back("with");
        words.push_back(std::to_string(faces));
        words.push_back("people;");
    }
    const auto top_tags = tags.top(8);
    for (const auto& t : top_tags) {
        if (faces > 0 && (t == "people" || t == "portrait")) continue;
        std::istringstream iss(t);
        std::string w;
        while (iss >> w) {
            if (words.size() >= limit) break;
            words.push_back(w);
        }
        if (words.size() >= limit) break;
    }
    if (words.empty()) return "Visual clip";
    std::ostringstream oss;
    for (size_t i = 0; i < words.size() && i < limit; ++i) {
        if (i > 0) oss << ' ';
        oss << words[i];
    }
    return oss.str();
}

std::optional<SceneTags> get_or_create_scene_tags(
    const std::string& file_path,
    MediaKind kind,
    double duration,
    DecoderPool& decoders,
    bool compute_if_missing
) {
    const fs::path cache = scene_cache_file(file_path);
    if (const auto document = read_cached_json_file(cache)) {
        SceneTags out;
        if (document->contains("tags") && (*document)["tags"].is_array()) {
            for (const auto& tj : (*document)["tags"]) {
                out.tags.push_back({
                    tj.value("name", ""),
                    tj.value("confidence", 0.5),
                    tj.value("times", std::vector<double>{})
                });
            }
        }
        return out;
    }

    if (!compute_if_missing || kind == MediaKind::Audio) return std::nullopt;

    auto permit = BlockingWork::shared().acquire();
    PlaybackGate::shared().wait_until_idle();

    std::unordered_map<std::string, SceneTag> acc;
    auto push_tag = [&](const std::string& name, double conf, double t) {
        auto& entry = acc[name];
        entry.name = name;
        entry.confidence = std::max(entry.confidence, conf);
        if (entry.times.size() < 12) entry.times.push_back(std::round(t * 100.0) / 100.0);
    };

    const std::string clip_onnx_path = resolve_active_model_path("vision_onnx");
    const bool use_clip_onnx = !clip_onnx_path.empty() && onnx_runtime_available();
    const int n = (kind == MediaKind::Image) ? 1 : std::clamp(static_cast<int>(std::lround(duration)), 3, 8);
    std::vector<uint8_t> prev_gray;
    for (int i = 0; i < n; ++i) {
        PlaybackGate::shared().wait_until_idle();
        const double t = (kind == MediaKind::Image) ? 0.0 : (duration * (static_cast<double>(i) + 0.5) / static_cast<double>(n));
        VideoFrameRGBA f;
        if (!decoders.decode_frame(file_path, t, 320, f)) continue;
        if (use_clip_onnx) {
            std::vector<float> emb;
            std::vector<std::pair<std::string, double>> clip_tags;
            bool clip_exec = false;
            if (run_clip_vision_onnx(f.rgba.data(), f.width, f.height, clip_onnx_path, emb, clip_tags, clip_exec) && clip_exec) {
                for (const auto& [tname, tconf] : clip_tags) {
                    push_tag(tname, tconf, t);
                }
            }
        }
        const auto smp = measure_rgba_frame(f.rgba.data(), f.width, f.height, t, prev_gray);
        if (smp.faces > 0) {
            push_tag("people", 0.85, t);
            push_tag(smp.faces == 1 ? "portrait" : "crowd", 0.80, t);
        }
        if (smp.luma > 0.62) push_tag("bright", 0.72, t);
        if (smp.luma < 0.25) {
            push_tag("dark", 0.75, t);
            push_tag("night", 0.65, t);
        }
        if (smp.utility.value_or(false)) push_tag("screenshot", 0.82, t);
        if (smp.motion > 0.08) push_tag("action", 0.66, t);

        double r_sum = 0.0, g_sum = 0.0, b_sum = 0.0;
        double top_blue = 0.0, top_orange = 0.0, bot_blue = 0.0, green_px = 0.0, gray_px = 0.0;
        const size_t total_px = static_cast<size_t>(f.width) * f.height;
        const uint32_t top_h = std::max<uint32_t>(1, f.height / 3);
        const uint32_t bot_y = f.height - top_h;
        for (uint32_t y = 0; y < f.height; ++y) {
            for (uint32_t x = 0; x < f.width; ++x) {
                const size_t idx = (static_cast<size_t>(y) * f.width + x) * 4;
                const uint8_t r = f.rgba[idx], g = f.rgba[idx + 1], b = f.rgba[idx + 2];
                r_sum += r; g_sum += g; b_sum += b;
                if (std::abs(int(r) - int(g)) < 12 && std::abs(int(g) - int(b)) < 12) gray_px += 1.0;
                if (y < top_h && b > r + 22 && b > g + 8) top_blue += 1.0;
                if (y < top_h && r > 160 && g > 75 && b < 110 && r > b + 50) top_orange += 1.0;
                if (y >= bot_y && b > r + 18 && b > 60) bot_blue += 1.0;
                if (g > r + 16 && g > b + 16 && g > 48) green_px += 1.0;
            }
        }
        const double inv = 1.0 / std::max<size_t>(1, total_px);
        const double mr = r_sum * inv, mb = b_sum * inv;
        (void)g_sum;
        const double top_den = static_cast<double>(f.width) * top_h;
        if (top_blue / top_den > 0.30) {
            push_tag("sky", 0.72, t);
            push_tag("outdoor", 0.66, t);
        }
        if (top_orange / top_den > 0.28) push_tag("sunset sunrise", 0.74, t);
        if (bot_blue / top_den > 0.30) push_tag("ocean", 0.68, t);
        if (green_px * inv > 0.22) {
            push_tag("foliage", 0.70, t);
            push_tag("outdoor", 0.64, t);
        }
        if (gray_px * inv > 0.85 && smp.color < 0.08) push_tag("monochrome", 0.76, t);
        if (mr > mb + 24.0) push_tag("warm", 0.62, t);
        if (mb > mr + 24.0) push_tag("cool", 0.62, t);
        if (smp.color > 0.65) push_tag("colorful", 0.64, t);
    }

    SceneTags res;
    for (auto& [k, v] : acc) res.tags.push_back(std::move(v));
    if (!res.tags.empty()) store_scene_tags_cache(file_path, res);
    return res;
}

std::optional<std::string> load_media_note(const std::string& file_path) {
    const auto root = read_cached_json_file(notes_cache_file());
    if (!root || !root->is_object()) return std::nullopt;
    const std::string key = fnv1a_cache_key(file_path);
    if (root->contains(key) && (*root)[key].is_object() && (*root)[key].contains("text")) {
        return (*root)[key]["text"].get<std::string>();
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
    std::error_code ec;
    fs::create_directories(f.parent_path(), ec);
    std::ofstream ofs(f, std::ios::binary | std::ios::trunc);
    ofs << root.dump(2);
    ofs.close();
    invalidate_cached_json_file(f);
}

} // namespace directcut
