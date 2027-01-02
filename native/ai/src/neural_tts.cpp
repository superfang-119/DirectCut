// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/neural_tts.hpp"
#include "directcut/ai_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/room_io.hpp"
#include "directcut/str_util.hpp"
#include "kokoro_g2p_lexicon.hpp"
#include "kokoro_en_lexicon.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <sstream>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

namespace fs = std::filesystem;

namespace directcut {

namespace {

constexpr int kNeuralTtsRate = 24000;
constexpr int kOutputTtsRate = 48000;
constexpr size_t kKokoroStyleDim = 256;
constexpr size_t kKokoroMaxTotalTokens = 510; // Including leading and trailing 0 PAD tokens
constexpr size_t kKokoroMaxBodyTokens = kKokoroMaxTotalTokens - 2; // 508 interior IPA tokens

// ============================================================================
// UTF-8 Decoding & Encoding Helpers
// ============================================================================

std::vector<uint32_t> decode_utf8_codepoints(const std::string& s) {
    std::vector<uint32_t> cps;
    cps.reserve(s.size());
    size_t i = 0;
    const size_t n = s.size();
    while (i < n) {
        const unsigned char b0 = static_cast<unsigned char>(s[i]);
        if (b0 < 0x80u) {
            cps.push_back(b0);
            ++i;
        } else if ((b0 & 0xE0u) == 0xC0u && i + 1 < n) {
            const uint32_t cp = (static_cast<uint32_t>(b0 & 0x1Fu) << 6) |
                                static_cast<uint32_t>(static_cast<unsigned char>(s[i + 1]) & 0x3Fu);
            cps.push_back(cp);
            i += 2;
        } else if ((b0 & 0xF0u) == 0xE0u && i + 2 < n) {
            const uint32_t cp = (static_cast<uint32_t>(b0 & 0x0Fu) << 12) |
                                (static_cast<uint32_t>(static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 6) |
                                static_cast<uint32_t>(static_cast<unsigned char>(s[i + 2]) & 0x3Fu);
            cps.push_back(cp);
            i += 3;
        } else if ((b0 & 0xF8u) == 0xF0u && i + 3 < n) {
            const uint32_t cp = (static_cast<uint32_t>(b0 & 0x07u) << 18) |
                                (static_cast<uint32_t>(static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 12) |
                                (static_cast<uint32_t>(static_cast<unsigned char>(s[i + 2]) & 0x3Fu) << 6) |
                                static_cast<uint32_t>(static_cast<unsigned char>(s[i + 3]) & 0x3Fu);
            cps.push_back(cp);
            i += 4;
        } else {
            ++i;
        }
    }
    return cps;
}

void append_utf8_cp(std::string& out, uint32_t cp) {
    if (cp < 0x80u) {
        out.push_back(static_cast<char>(cp));
    } else if (cp < 0x800u) {
        out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
        out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
    } else if (cp < 0x10000u) {
        out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
        out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
        out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
    } else if (cp <= 0x10FFFFu) {
        out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
        out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
        out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
        out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
    }
}

// ============================================================================
// Official Kokoro-82M v1.0 114-Token IPA Vocabulary (hexgrad/Kokoro-82M)
// ============================================================================

const std::unordered_map<uint32_t, int64_t>& kokoro_ipa_vocab() {
    static const std::unordered_map<uint32_t, int64_t> kVocab = {
        // Punctuation & spaces (14)
        {0x003Bu, 1},   // ;
        {0x003Au, 2},   // :
        {0x002Cu, 3},   // ,
        {0x002Eu, 4},   // .
        {0x0021u, 5},   // !
        {0x003Fu, 6},   // ?
        {0x2014u, 9},   // —
        {0x2026u, 10},  // …
        {0x0022u, 11},  // "
        {0x0028u, 12},  // (
        {0x0029u, 13},  // )
        {0x201Cu, 14},  // “
        {0x201Du, 15},  // ”
        {0x0020u, 16},  // space
        // Combining / affricates (7)
        {0x0303u, 17},  // combining tilde
        {0x02A3u, 18},  // ʣ
        {0x02A5u, 19},  // ʥ
        {0x02A6u, 20},  // ʦ
        {0x02A8u, 21},  // ʨ
        {0x1D5Du, 22},  // ᵝ
        {0xAB67u, 23},  // ꭧ
        // Kokoro uppercase diphthong/special markers (9)
        {0x0041u, 24},  // A
        {0x0049u, 25},  // I
        {0x004Fu, 31},  // O
        {0x0051u, 33},  // Q
        {0x0053u, 35},  // S
        {0x0054u, 36},  // T
        {0x0057u, 39},  // W
        {0x0059u, 41},  // Y
        {0x1D4Au, 42},  // ᵊ
        // Basic Latin lowercase (25; 'g' maps via IPA 'ɡ' U+0261 -> 92)
        {0x0061u, 43},  // a
        {0x0062u, 44},  // b
        {0x0063u, 45},  // c
        {0x0064u, 46},  // d
        {0x0065u, 47},  // e
        {0x0066u, 48},  // f
        {0x0068u, 50},  // h
        {0x0069u, 51},  // i
        {0x006Au, 52},  // j
        {0x006Bu, 53},  // k
        {0x006Cu, 54},  // l
        {0x006Du, 55},  // m
        {0x006Eu, 56},  // n
        {0x006Fu, 57},  // o
        {0x0070u, 58},  // p
        {0x0071u, 59},  // q
        {0x0072u, 60},  // r
        {0x0073u, 61},  // s
        {0x0074u, 62},  // t
        {0x0075u, 63},  // u
        {0x0076u, 64},  // v
        {0x0077u, 65},  // w
        {0x0078u, 66},  // x
        {0x0079u, 67},  // y
        {0x007Au, 68},  // z
        // Extended IPA phonemes (49)
        {0x0251u, 69},  // ɑ
        {0x0250u, 70},  // ɐ
        {0x0252u, 71},  // ɒ
        {0x00E6u, 72},  // æ
        {0x03B2u, 75},  // β
        {0x0254u, 76},  // ɔ
        {0x0255u, 77},  // ɕ
        {0x00E7u, 78},  // ç
        {0x0256u, 80},  // ɖ
        {0x00F0u, 81},  // ð
        {0x02A4u, 82},  // ʤ
        {0x0259u, 83},  // ə
        {0x025Au, 85},  // ɚ
        {0x025Bu, 86},  // ɛ
        {0x025Cu, 87},  // ɜ
        {0x025Fu, 90},  // ɟ
        {0x0261u, 92},  // ɡ
        {0x0265u, 99},  // ɥ
        {0x0268u, 101}, // ɨ
        {0x026Au, 102}, // ɪ
        {0x029Du, 103}, // ʝ
        {0x026Fu, 110}, // ɯ
        {0x0270u, 111}, // ɰ
        {0x014Bu, 112}, // ŋ
        {0x0273u, 113}, // ɳ
        {0x0272u, 114}, // ɲ
        {0x0274u, 115}, // ɴ
        {0x00F8u, 116}, // ø
        {0x0278u, 118}, // ɸ
        {0x03B8u, 119}, // θ
        {0x0153u, 120}, // œ
        {0x0279u, 123}, // ɹ
        {0x027Eu, 125}, // ɾ
        {0x027Bu, 126}, // ɻ
        {0x0281u, 128}, // ʁ
        {0x027Du, 129}, // ɽ
        {0x0282u, 130}, // ʂ
        {0x0283u, 131}, // ʃ
        {0x0288u, 132}, // ʈ
        {0x02A7u, 133}, // ʧ
        {0x028Au, 135}, // ʊ
        {0x028Bu, 136}, // ʋ
        {0x028Cu, 138}, // ʌ
        {0x0263u, 139}, // ɣ
        {0x0264u, 140}, // ɤ
        {0x03C7u, 142}, // χ
        {0x028Eu, 143}, // ʎ
        {0x0292u, 147}, // ʒ
        {0x0294u, 148}, // ʔ
        // Prosody, stress, length, aspiration & tone arrows (10)
        {0x02C8u, 156}, // ˈ
        {0x02CCu, 157}, // ˌ
        {0x02D0u, 158}, // ː
        {0x02B0u, 162}, // ʰ
        {0x02B2u, 164}, // ʲ
        {0x2193u, 169}, // ↓
        {0x2192u, 171}, // →
        {0x2197u, 172}, // ↗
        {0x2198u, 173}, // ↘
        {0x1D7Bu, 177}  // ᵻ
    };
    return kVocab;
}

// ============================================================================
// Complete 54-Voice Kokoro v1.0 Metadata Catalog
// ============================================================================

const std::vector<TtsVoiceInfo>& kokoro_voice_catalog_static() {
    static const std::vector<TtsVoiceInfo> kVoices = {
        // American English (en-US, 20 voices: 11 female, 9 male)
        {"af_heart",   "Kokoro Heart (US Female)",     "en-US", "female", "kokoro_onnx"},
        {"af_alloy",   "Kokoro Alloy (US Female)",     "en-US", "female", "kokoro_onnx"},
        {"af_aoede",   "Kokoro Aoede (US Female)",     "en-US", "female", "kokoro_onnx"},
        {"af_bella",   "Kokoro Bella (US Female)",     "en-US", "female", "kokoro_onnx"},
        {"af_jessica", "Kokoro Jessica (US Female)",   "en-US", "female", "kokoro_onnx"},
        {"af_kore",    "Kokoro Kore (US Female)",      "en-US", "female", "kokoro_onnx"},
        {"af_nicole",  "Kokoro Nicole (US Female)",    "en-US", "female", "kokoro_onnx"},
        {"af_nova",    "Kokoro Nova (US Female)",      "en-US", "female", "kokoro_onnx"},
        {"af_river",   "Kokoro River (US Female)",     "en-US", "female", "kokoro_onnx"},
        {"af_sarah",   "Kokoro Sarah (US Female)",     "en-US", "female", "kokoro_onnx"},
        {"af_sky",     "Kokoro Sky (US Female)",       "en-US", "female", "kokoro_onnx"},
        {"am_adam",    "Kokoro Adam (US Male)",        "en-US", "male",   "kokoro_onnx"},
        {"am_echo",    "Kokoro Echo (US Male)",        "en-US", "male",   "kokoro_onnx"},
        {"am_eric",    "Kokoro Eric (US Male)",        "en-US", "male",   "kokoro_onnx"},
        {"am_fenrir",  "Kokoro Fenrir (US Male)",      "en-US", "male",   "kokoro_onnx"},
        {"am_liam",    "Kokoro Liam (US Male)",        "en-US", "male",   "kokoro_onnx"},
        {"am_michael", "Kokoro Michael (US Male)",     "en-US", "male",   "kokoro_onnx"},
        {"am_onyx",    "Kokoro Onyx (US Male)",        "en-US", "male",   "kokoro_onnx"},
        {"am_puck",    "Kokoro Puck (US Male)",        "en-US", "male",   "kokoro_onnx"},
        {"am_santa",   "Kokoro Santa (US Male)",       "en-US", "male",   "kokoro_onnx"},
        // British English (en-GB, 8 voices: 4 female, 4 male)
        {"bf_alice",    "Kokoro Alice (UK Female)",    "en-GB", "female", "kokoro_onnx"},
        {"bf_emma",     "Kokoro Emma (UK Female)",     "en-GB", "female", "kokoro_onnx"},
        {"bf_isabella", "Kokoro Isabella (UK Female)", "en-GB", "female", "kokoro_onnx"},
        {"bf_lily",     "Kokoro Lily (UK Female)",     "en-GB", "female", "kokoro_onnx"},
        {"bm_daniel",   "Kokoro Daniel (UK Male)",     "en-GB", "male",   "kokoro_onnx"},
        {"bm_fable",    "Kokoro Fable (UK Male)",      "en-GB", "male",   "kokoro_onnx"},
        {"bm_george",   "Kokoro George (UK Male)",     "en-GB", "male",   "kokoro_onnx"},
        {"bm_lewis",    "Kokoro Lewis (UK Male)",      "en-GB", "male",   "kokoro_onnx"},
        // Mandarin Chinese (zh-CN, 8 voices: 4 female, 4 male)
        {"zf_xiaobei",  "Kokoro Xiaobei (ZH Female)",  "zh-CN", "female", "kokoro_onnx"},
        {"zf_xiaoni",   "Kokoro Xiaoni (ZH Female)",   "zh-CN", "female", "kokoro_onnx"},
        {"zf_xiaoxiao", "Kokoro Xiaoxiao (ZH Female)", "zh-CN", "female", "kokoro_onnx"},
        {"zf_xiaoyi",   "Kokoro Xiaoyi (ZH Female)",   "zh-CN", "female", "kokoro_onnx"},
        {"zm_yunjian",  "Kokoro Yunjian (ZH Male)",    "zh-CN", "male",   "kokoro_onnx"},
        {"zm_yunxi",    "Kokoro Yunxi (ZH Male)",      "zh-CN", "male",   "kokoro_onnx"},
        {"zm_yunxia",   "Kokoro Yunxia (ZH Male)",     "zh-CN", "male",   "kokoro_onnx"},
        {"zm_yunyang",  "Kokoro Yunyang (ZH Male)",    "zh-CN", "male",   "kokoro_onnx"},
        // Japanese (ja-JP, 5 voices: 4 female, 1 male)
        {"jf_alpha",      "Kokoro Alpha (JA Female)",      "ja-JP", "female", "kokoro_onnx"},
        {"jf_gongitsune", "Kokoro Gongitsune (JA Female)", "ja-JP", "female", "kokoro_onnx"},
        {"jf_nezumi",     "Kokoro Nezumi (JA Female)",     "ja-JP", "female", "kokoro_onnx"},
        {"jf_tebukuro",   "Kokoro Tebukuro (JA Female)",   "ja-JP", "female", "kokoro_onnx"},
        {"jm_kumo",       "Kokoro Kumo (JA Male)",         "ja-JP", "male",   "kokoro_onnx"},
        // Spanish (es-ES, 3 voices: 1 female, 2 male)
        {"ef_dora",  "Kokoro Dora (ES Female)",  "es-ES", "female", "kokoro_onnx"},
        {"em_alex",  "Kokoro Alex (ES Male)",    "es-ES", "male",   "kokoro_onnx"},
        {"em_santa", "Kokoro Santa (ES Male)",   "es-ES", "male",   "kokoro_onnx"},
        // French (fr-FR, 1 voice: 1 female)
        {"ff_siwis", "Kokoro Siwis (FR Female)", "fr-FR", "female", "kokoro_onnx"},
        // Hindi (hi-IN, 4 voices: 2 female, 2 male)
        {"hf_alpha", "Kokoro Alpha (HI Female)", "hi-IN", "female", "kokoro_onnx"},
        {"hf_beta",  "Kokoro Beta (HI Female)",  "hi-IN", "female", "kokoro_onnx"},
        {"hm_omega", "Kokoro Omega (HI Male)",   "hi-IN", "male",   "kokoro_onnx"},
        {"hm_psi",   "Kokoro Psi (HI Male)",     "hi-IN", "male",   "kokoro_onnx"},
        // Italian (it-IT, 2 voices: 1 female, 1 male)
        {"if_sara",   "Kokoro Sara (IT Female)",  "it-IT", "female", "kokoro_onnx"},
        {"im_nicola", "Kokoro Nicola (IT Male)",  "it-IT", "male",   "kokoro_onnx"},
        // Brazilian Portuguese (pt-BR, 3 voices: 1 female, 2 male)
        {"pf_dora",  "Kokoro Dora (PT Female)",  "pt-BR", "female", "kokoro_onnx"},
        {"pm_alex",  "Kokoro Alex (PT Male)",    "pt-BR", "male",   "kokoro_onnx"},
        {"pm_santa", "Kokoro Santa (PT Male)",   "pt-BR", "male",   "kokoro_onnx"}
    };
    return kVoices;
}

// ============================================================================
// Multilingual Text Normalization & G2P (EN / ZH / JA / EU / HI)
// ============================================================================

std::string english_number_to_words(int64_t val) {
    if (val == 0) return "zero";
    std::string out;
    if (val < 0) {
        out = "minus ";
        val = -val;
    }
    static constexpr const char* kOnes[20] = {
        "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
        "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
        "seventeen", "eighteen", "nineteen"
    };
    static constexpr const char* kTens[10] = {
        "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"
    };
    auto under_1000 = [&](int64_t n) -> std::string {
        std::string s;
        if (n >= 100) {
            s += kOnes[n / 100];
            s += " hundred";
            n %= 100;
            if (n > 0) s += " ";
        }
        if (n >= 20) {
            s += kTens[n / 10];
            if (n % 10 > 0) {
                s += " ";
                s += kOnes[n % 10];
            }
        } else if (n > 0) {
            s += kOnes[n];
        }
        return s;
    };
    if (val >= 1000000) {
        out += under_1000((val / 1000000) % 1000) + " million";
        val %= 1000000;
        if (val > 0) out += " ";
    }
    if (val >= 1000) {
        out += under_1000(val / 1000) + " thousand";
        val %= 1000;
        if (val > 0) out += " ";
    }
    if (val > 0) out += under_1000(val);
    return out;
}

std::string chinese_digit_to_pinyin(char d) {
    switch (d) {
        case '0': return "ling2";
        case '1': return "yi1";
        case '2': return "er4";
        case '3': return "san1";
        case '4': return "si4";
        case '5': return "wu3";
        case '6': return "liu4";
        case '7': return "qi1";
        case '8': return "ba1";
        case '9': return "jiu3";
        default: return {};
    }
}

std::string pinyin_syllable_to_ipa(const std::string& raw_syl) {
    if (raw_syl.empty()) return {};
    std::string s = to_lower_ascii(raw_syl);
    int tone = 0;
    if (!s.empty() && s.back() >= '1' && s.back() <= '5') {
        tone = s.back() - '0';
        s.pop_back();
    }
    if (s.empty()) return {};

    // Split Mandarin initial & final.
    std::string init_ipa;
    size_t pos = 0;
    bool palatal_u_to_y = false;
    bool apical_i = false;
    if (s.rfind("zh", 0) == 0) { init_ipa = "\xCA\x88\xCA\x82"; pos = 2; apical_i = true; }      // ʈʂ
    else if (s.rfind("ch", 0) == 0) { init_ipa = "\xCA\x88\xCA\x82\xCA\xB0"; pos = 2; apical_i = true; } // ʈʂʰ
    else if (s.rfind("sh", 0) == 0) { init_ipa = "\xCA\x82"; pos = 2; apical_i = true; }         // ʂ
    else if (s[0] == 'b') { init_ipa = "p"; pos = 1; }
    else if (s[0] == 'p') { init_ipa = "p\xCA\xB0"; pos = 1; }
    else if (s[0] == 'm') { init_ipa = "m"; pos = 1; }
    else if (s[0] == 'f') { init_ipa = "f"; pos = 1; }
    else if (s[0] == 'd') { init_ipa = "t"; pos = 1; }
    else if (s[0] == 't') { init_ipa = "t\xCA\xB0"; pos = 1; }
    else if (s[0] == 'n') { init_ipa = "n"; pos = 1; }
    else if (s[0] == 'l') { init_ipa = "l"; pos = 1; }
    else if (s[0] == 'g') { init_ipa = "k"; pos = 1; }
    else if (s[0] == 'k') { init_ipa = "k\xCA\xB0"; pos = 1; }
    else if (s[0] == 'h') { init_ipa = "x"; pos = 1; }
    else if (s[0] == 'j') { init_ipa = "\xCA\xA8"; pos = 1; palatal_u_to_y = true; }             // ʨ
    else if (s[0] == 'q') { init_ipa = "\xCA\xA8\xCA\xB0"; pos = 1; palatal_u_to_y = true; }     // ʨʰ
    else if (s[0] == 'x') { init_ipa = "\xC9\x95"; pos = 1; palatal_u_to_y = true; }             // ɕ
    else if (s[0] == 'z') { init_ipa = "\xCA\xA6"; pos = 1; apical_i = true; }                   // ʦ
    else if (s[0] == 'c') { init_ipa = "\xCA\xA6\xCA\xB0"; pos = 1; apical_i = true; }           // ʦʰ
    else if (s[0] == 's') { init_ipa = "s"; pos = 1; apical_i = true; }
    else if (s[0] == 'r') { init_ipa = "\xC9\xBB"; pos = 1; apical_i = true; }                   // ɻ
    else if (s[0] == 'y') { init_ipa = "j"; pos = 1; palatal_u_to_y = true; }
    else if (s[0] == 'w') { init_ipa = "w"; pos = 1; }

    std::string fin = s.substr(pos);
    // Standard Mandarin phonology: after j/q/x/y, orthographic u represents ü (y); y + u/i drops redundant glide.
    if (palatal_u_to_y) {
        if (s[0] == 'y' && (fin == "u" || fin == "ue" || fin == "uan" || fin == "un")) {
            init_ipa.clear();
        } else if (s[0] == 'y' && (fin == "i" || fin == "in" || fin == "ing")) {
            init_ipa.clear();
        }
        if (fin == "u") fin = "v";
        else if (fin == "ue") fin = "ve";
        else if (fin == "uan") fin = "van";
        else if (fin == "un") fin = "vn";
    } else if (s[0] == 'w' && fin == "u") {
        init_ipa.clear();
    }

    static const std::unordered_map<std::string, std::string> kFinalMap = {
        {"a", "a"}, {"o", "o"}, {"e", "\xC9\xA4"}, {"i", "i"}, {"u", "u"}, {"v", "y"},
        {"ai", "a\xC9\xAA"}, {"ei", "e\xC9\xAA"}, {"ao", "\xC9\x91\xCA\x8A"}, {"ou", "o\xCA\x8A"},
        {"an", "an"}, {"en", "\xC9\x99n"}, {"ang", "\xC9\x91\xC5\x8B"}, {"eng", "\xC9\x99\xC5\x8B"},
        {"ong", "u\xC5\x8B"}, {"er", "\xC9\x9A"},
        {"ia", "ja"}, {"ie", "j\xC9\x9B"}, {"iao", "ja\xCA\x8A"}, {"iu", "jo\xCA\x8A"},
        {"iou", "jo\xCA\x8A"}, {"ian", "j\xC9\x9Bn"}, {"in", "in"}, {"iang", "j\xC9\x91\xC5\x8B"},
        {"ing", "i\xC5\x8B"}, {"iong", "ju\xC5\x8B"},
        {"ua", "wa"}, {"uo", "wo"}, {"uai", "wa\xC9\xAA"}, {"ui", "we\xC9\xAA"}, {"uei", "we\xC9\xAA"},
        {"uan", "wan"}, {"un", "w\xC9\x99n"}, {"uen", "w\xC9\x99n"}, {"uang", "w\xC9\x91\xC5\x8B"},
        {"ve", "y\xC9\x9B"}, {"van", "y\xC9\x9Bn"}, {"vn", "yn"}, {"ue", "y\xC9\x9B"}
    };

    std::string fin_ipa;
    if (apical_i && fin == "i") {
        fin_ipa = "\xC9\xA8"; // ɨ apical vowel for zhi/chi/shi/ri/zi/ci/si
    } else if (auto it = kFinalMap.find(fin); it != kFinalMap.end()) {
        fin_ipa = it->second;
    } else if (!fin.empty()) {
        for (char c : fin) {
            if (c == 'a' || c == 'e' || c == 'i' || c == 'o' || c == 'u' || c == 'n') {
                fin_ipa.push_back(c);
            }
        }
        if (fin_ipa.empty()) fin_ipa = "\xC9\x99";
    }

    std::string tone_ipa;
    if (tone == 1) tone_ipa = "\xE2\x86\x92";       // →
    else if (tone == 2) tone_ipa = "\xE2\x86\x97";  // ↗
    else if (tone == 3) tone_ipa = "\xE2\x86\x93";  // ↓
    else if (tone == 4) tone_ipa = "\xE2\x86\x98";  // ↘
    return init_ipa + fin_ipa + tone_ipa;
}

std::string lookup_cjk_char_pinyin(uint32_t cp) {
    if (const char* py = kokoro_lexicon::lookup_zh_hanzi_pinyin(cp)) {
        return py;
    }
    // Deterministic fallback syllable table for rare unmapped CJK ideographs (keeps valid Mandarin phonotactics).
    static constexpr const char* kFallbackSyls[32] = {
        "shi4", "yi1", "de5", "zhong1", "guo2", "ren2", "da4", "xiao3",
        "sheng1", "yin1", "hua4", "mian4", "guang1", "ying3", "liu2", "dong4",
        "qing1", "xi1", "zi4", "ran2", "he2", "xie2", "wen3", "ding4",
        "kuai4", "su4", "jing1", "zhun3", "gao1", "xiao4", "mei3", "li4"
    };
    return kFallbackSyls[(cp * 2654435761u >> 27) & 31u];
}

std::string lookup_kana_ipa(uint32_t cp, uint32_t next_cp, bool& consumed_next) {
    consumed_next = false;
    // Normalize Katakana (U+30A1..U+30F6) to Hiragana (U+3041..U+3096).
    auto to_hira = [](uint32_t c) -> uint32_t {
        return (c >= 0x30A1u && c <= 0x30F6u) ? (c - 0x60u) : c;
    };
    if (cp == 0x30FCu) return "\xCB\x90"; // ー long vowel ː
    const uint32_t h = to_hira(cp);
    const uint32_t nh = to_hira(next_cp);

    // Palatalized digraphs (拗音: きゃ/しゃ/ちゃ/にゃ/ひゃ/みゃ/りゃ/ぎゃ/じゃ/びゃ/ぴゃ)
    if (nh == 0x3083u || nh == 0x3085u || nh == 0x3087u) {
        const char* v = (nh == 0x3083u) ? "a" : ((nh == 0x3085u) ? "\xC9\xAF" : "o");
        const char* c_prefix = nullptr;
        switch (h) {
            case 0x304Du: c_prefix = "k\xCA\xB2"; break;           // き
            case 0x3057u: c_prefix = "\xC9\x95"; break;            // し
            case 0x3061u: c_prefix = "\xCA\xA8"; break;            // ち
            case 0x306Bu: c_prefix = "\xC9\xB2"; break;            // に
            case 0x3072u: c_prefix = "\xC3\xA7"; break;            // ひ
            case 0x307Fu: c_prefix = "m\xCA\xB2"; break;           // み
            case 0x308Au: c_prefix = "\xC9\xBE\xCA\xB2"; break;    // り
            case 0x304Eu: c_prefix = "\xC9\xA1\xCA\xB2"; break;    // ぎ
            case 0x3058u: c_prefix = "\xCA\xA5"; break;            // じ
            case 0x3073u: c_prefix = "b\xCA\xB2"; break;           // び
            case 0x3074u: c_prefix = "p\xCA\xB2"; break;           // ぴ
            default: break;
        }
        if (c_prefix) {
            consumed_next = true;
            return std::string(c_prefix) + v;
        }
    }

    static const std::unordered_map<uint32_t, const char*> kHiraMap = {
        {0x3042u, "a"},  {0x3044u, "i"},  {0x3046u, "\xC9\xAF"}, {0x3048u, "e"},  {0x304Au, "o"},
        {0x3041u, "a"},  {0x3043u, "i"},  {0x3045u, "\xC9\xAF"}, {0x3047u, "e"},  {0x3049u, "o"},
        {0x304Bu, "ka"}, {0x304Du, "ki"}, {0x304Fu, "k\xC9\xAF"}, {0x3051u, "ke"}, {0x3053u, "ko"},
        {0x304Cu, "\xC9\xA1" "a"}, {0x304Eu, "\xC9\xA1i"}, {0x3050u, "\xC9\xA1\xC9\xAF"}, {0x3052u, "\xC9\xA1" "e"}, {0x3054u, "\xC9\xA1o"},
        {0x3055u, "sa"}, {0x3057u, "\xC9\x95i"}, {0x3059u, "s\xC9\xAF"}, {0x305Bu, "se"}, {0x305Du, "so"},
        {0x3056u, "za"}, {0x3058u, "\xCA\xA5i"}, {0x305Au, "z\xC9\xAF"}, {0x305Cu, "ze"}, {0x305Eu, "zo"},
        {0x305Fu, "ta"}, {0x3061u, "\xCA\xA8i"}, {0x3064u, "\xCA\xA6\xC9\xAF"}, {0x3066u, "te"}, {0x3068u, "to"},
        {0x3060u, "da"}, {0x3062u, "\xCA\xA5i"}, {0x3065u, "z\xC9\xAF"}, {0x3067u, "de"}, {0x3069u, "do"},
        {0x3063u, "\xCA\x94"}, // っ glottal stop / geminate
        {0x306Au, "na"}, {0x306Bu, "\xC9\xB2i"}, {0x306Cu, "n\xC9\xAF"}, {0x306Du, "ne"}, {0x306Eu, "no"},
        {0x306Fu, "ha"}, {0x3072u, "\xC3\xA7i"}, {0x3075u, "\xC9\xB8\xC9\xAF"}, {0x3078u, "he"}, {0x307Bu, "ho"},
        {0x3070u, "ba"}, {0x3073u, "bi"}, {0x3076u, "b\xC9\xAF"}, {0x3079u, "be"}, {0x307Cu, "bo"},
        {0x3071u, "pa"}, {0x3074u, "pi"}, {0x3077u, "p\xC9\xAF"}, {0x307Au, "pe"}, {0x307Du, "po"},
        {0x307Eu, "ma"}, {0x307Fu, "mi"}, {0x3080u, "m\xC9\xAF"}, {0x3081u, "me"}, {0x3082u, "mo"},
        {0x3084u, "ja"}, {0x3086u, "j\xC9\xAF"}, {0x3088u, "jo"},
        {0x3083u, "ja"}, {0x3085u, "j\xC9\xAF"}, {0x3087u, "jo"},
        {0x3089u, "\xC9\xBE" "a"}, {0x308Au, "\xC9\xBEi"}, {0x308Bu, "\xC9\xBE\xC9\xAF"}, {0x308Cu, "\xC9\xBE" "e"}, {0x308Du, "\xC9\xBEo"},
        {0x308Fu, "wa"}, {0x3092u, "o"}, {0x3093u, "\xC9\xB4"} // ん -> ɴ
    };
    if (auto it = kHiraMap.find(h); it != kHiraMap.end()) {
        return it->second;
    }
    return {};
}

std::string english_word_to_ipa(const std::string& word_raw) {
    const std::string w = to_lower_ascii(word_raw);
    if (w.empty()) return {};
    if (const auto& ext = kokoro_en::extended_en_ipa_lexicon(); ext.count(w)) return ext.at(w);
    if (const char* hit = kokoro_lexicon::lookup_english_ipa(w)) { return hit; }

    // 2. Simple productive English inflection stripping (plural -s/-es, past -ed, -ing, -ly) backed by the lexicon.
    auto try_stem = [&](size_t strip_n, const char* suffix_ipa) -> std::string {
        if (w.size() <= strip_n + 2u) return {};
        const std::string base = w.substr(0, w.size() - strip_n);
        if (const char* base_ipa = kokoro_lexicon::lookup_english_ipa(base)) {
            return std::string(base_ipa) + suffix_ipa;
        }
        if (strip_n >= 2u) {
            if (const char* base_e = kokoro_lexicon::lookup_english_ipa(base + "e")) {
                return std::string(base_e) + suffix_ipa;
            }
        }
        return {};
    };
    if (w.size() > 4u && w.compare(w.size() - 3u, 3u, "ing") == 0) {
        if (auto s = try_stem(3u, "\xC9\xAA\xC5\x8B"); !s.empty()) return s;
    } else if (w.size() > 4u && w.compare(w.size() - 2u, 2u, "ed") == 0) {
        const char prev = w[w.size() - 3u];
        const char* ed_ipa = (prev == 't' || prev == 'd')
            ? "\xC9\xAA" "d"
            : ((prev == 'p' || prev == 'k' || prev == 'f' || prev == 's' || prev == 'x') ? "t" : "d");
        if (auto s = try_stem(2u, ed_ipa); !s.empty()) return s;
    } else if (w.size() > 4u && w.compare(w.size() - 2u, 2u, "ly") == 0) {
        if (auto s = try_stem(2u, "li"); !s.empty()) return s;
    } else if (w.size() > 3u && w.back() == 's' && w[w.size() - 2u] != 's') {
        const char prev = w[w.size() - 2u];
        const char* s_ipa = (prev == 'p' || prev == 't' || prev == 'k' || prev == 'f') ? "s" : "z";
        if (auto s = try_stem(1u, s_ipa); !s.empty()) return s;
    }

    // 3. Enhanced rule-based English letter-to-IPA converter with silent letters, suffix phonology & syllable stress.
    auto is_vowel = [](char ch) -> bool {
        return ch == 'a' || ch == 'e' || ch == 'i' || ch == 'o' || ch == 'u' || ch == 'y';
    };

    std::string ipa;
    ipa.reserve(w.size() * 2u + 4u);
    const size_t n = w.size();
    size_t i = 0;

    // Silent initial clusters: kn-, wr-, gn-, ps-, pt-.
    if (n >= 3u) {
        if (w.compare(0, 2, "kn") == 0 || w.compare(0, 2, "gn") == 0) { ipa += "n"; i = 2; }
        else if (w.compare(0, 2, "wr") == 0) { ipa += "\xC9\xB9"; i = 2; }
        else if (w.compare(0, 2, "ps") == 0) { ipa += "s"; i = 2; }
        else if (w.compare(0, 2, "pt") == 0) { ipa += "t"; i = 2; }
    }

    int vowel_groups = 0;
    while (i < n) {
        const size_t rem = n - i;
        // High-precision multi-letter suffixes & clusters.
        if (rem == 4 && w.compare(i, 4, "tion") == 0) { ipa += "\xCA\x83\xC9\x99n"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "sion") == 0) { ipa += "\xCA\x92\xC9\x99n"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "cian") == 0) { ipa += "\xCA\x83\xC9\x99n"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "ture") == 0) { ipa += "\xCA\xA7\xC9\x9A"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "sure") == 0) { ipa += "\xCA\x92\xC9\x9A"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && (w.compare(i, 4, "able") == 0 || w.compare(i, 4, "ible") == 0)) {
            ipa += "\xC9\x99" "b\xC9\x99l"; ++vowel_groups; i += 4; continue;
        }
        if (rem == 4 && w.compare(i, 4, "ment") == 0) { ipa += "m\xC9\x99nt"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "ness") == 0) { ipa += "n\xC9\x99s"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "less") == 0) { ipa += "l\xC9\x99s"; ++vowel_groups; i += 4; continue; }
        if (rem == 4 && w.compare(i, 4, "ious") == 0) { ipa += "i\xC9\x99s"; ++vowel_groups; i += 4; continue; }
        if (rem >= 4 && w.compare(i, 4, "ough") == 0) { ipa += "O"; ++vowel_groups; i += 4; continue; }
        if (rem >= 4 && w.compare(i, 4, "ould") == 0) { ipa += "\xCA\x8A" "d"; ++vowel_groups; i += 4; continue; }
        if (rem == 3 && w.compare(i, 3, "ful") == 0)  { ipa += "f\xCA\x8Al"; ++vowel_groups; i += 3; continue; }
        if (rem == 3 && w.compare(i, 3, "ous") == 0)  { ipa += "\xC9\x99s"; ++vowel_groups; i += 3; continue; }
        if (rem >= 3 && w.compare(i, 3, "igh") == 0)  { ipa += "I"; ++vowel_groups; i += 3; continue; }
        if (rem >= 3 && w.compare(i, 3, "dge") == 0)  { ipa += "\xCA\xA4"; i += 3; continue; }
        if (rem >= 3 && w.compare(i, 3, "tch") == 0)  { ipa += "\xCA\xA7"; i += 3; continue; }
        if (rem >= 3 && w.compare(i, 3, "alk") == 0)  { ipa += "\xC9\x94k"; ++vowel_groups; i += 3; continue; }
        if (rem == 3 && w.compare(i, 3, "ing") == 0)  { ipa += "\xC9\xAA\xC5\x8B"; ++vowel_groups; i += 3; continue; }

        // Silent trailing clusters: -mb, -mn, -bt.
        if (rem == 2 && (w.compare(i, 2, "mb") == 0 || w.compare(i, 2, "mn") == 0)) { ipa += "m"; i += 2; continue; }
        if (rem == 2 && w.compare(i, 2, "bt") == 0) { ipa += "t"; i += 2; continue; }

        // Word-final -ed voicing.
        if (rem == 2 && w.compare(i, 2, "ed") == 0 && i >= 2u) {
            const char prev = w[i - 1u];
            if (prev == 't' || prev == 'd') { ipa += "\xC9\xAA" "d"; ++vowel_groups; }
            else if (prev == 'p' || prev == 'k' || prev == 'f' || prev == 's' || prev == 'x') ipa += "t";
            else ipa += "d";
            i += 2;
            continue;
        }

        if (rem >= 2) {
            const char a = w[i];
            const char b = w[i + 1];
            if (a == 'c' && b == 'h') { ipa += "\xCA\xA7"; i += 2; continue; }
            if (a == 's' && b == 'h') { ipa += "\xCA\x83"; i += 2; continue; }
            if (a == 't' && b == 'h') { ipa += (i == 0 && rem > 3) ? "\xCE\xB8" : "\xC3\xB0"; i += 2; continue; }
            if (a == 'p' && b == 'h') { ipa += "f"; i += 2; continue; }
            if (a == 'w' && b == 'h') { ipa += "w"; i += 2; continue; }
            if (a == 'n' && b == 'g') { ipa += "\xC5\x8B"; i += 2; continue; }
            if (a == 'c' && b == 'k') { ipa += "k"; i += 2; continue; }
            if (a == 'q' && b == 'u') { ipa += "kw"; i += 2; continue; }
            if (a == 'g' && b == 'h') { i += 2; continue; } // Silent medial/final gh
            if (a == 'e' && b == 'e') { ipa += "i"; ++vowel_groups; i += 2; continue; }
            if (a == 'e' && b == 'a') { ipa += "i"; ++vowel_groups; i += 2; continue; }
            if (a == 'o' && b == 'o') { ipa += "u"; ++vowel_groups; i += 2; continue; }
            if (a == 'o' && (b == 'u' || b == 'w')) { ipa += "W"; ++vowel_groups; i += 2; continue; }
            if (a == 'a' && (b == 'i' || b == 'y')) { ipa += "A"; ++vowel_groups; i += 2; continue; }
            if (a == 'o' && (b == 'i' || b == 'y')) { ipa += "Y"; ++vowel_groups; i += 2; continue; }
            if (a == 'a' && (b == 'u' || b == 'w')) { ipa += "\xC9\x94"; ++vowel_groups; i += 2; continue; }
            if (a == 'e' && (b == 'w' || b == 'u')) { ipa += "u"; ++vowel_groups; i += 2; continue; }
            if ((a == 'e' || a == 'i' || a == 'u') && b == 'r') { ipa += "\xC9\x9A"; ++vowel_groups; i += 2; continue; }
            if (a == 'a' && b == 'r') { ipa += "\xC9\x91\xC9\xB9"; ++vowel_groups; i += 2; continue; }
            if (a == 'o' && b == 'r') { ipa += "\xC9\x94\xC9\xB9"; ++vowel_groups; i += 2; continue; }
            if (a == b && (a == 'l' || a == 's' || a == 't' || a == 'p' || a == 'n' || a == 'm' || a == 'f' || a == 'd' || a == 'b' || a == 'r')) {
                i += 1; // Collapse double consonant
                continue;
            }
        }

        const char c = w[i];
        const char next_c = (i + 1 < n) ? w[i + 1] : '\0';
        const bool silent_final_e = (c == 'e' && i + 1 == n && n > 2 && vowel_groups >= 1);
        if (silent_final_e) {
            ++i;
            continue;
        }

        // Magic-e long vowel check: V + single consonant + final 'e'.
        const bool magic_e = (i + 2 < n && i + 3 == n && w[n - 1u] == 'e' && !is_vowel(next_c) && next_c != 'r');
        switch (c) {
            case 'a': ipa += magic_e ? "A" : "\xC3\xA6"; ++vowel_groups; break;
            case 'b': ipa += "b"; break;
            case 'c': ipa += (next_c == 'e' || next_c == 'i' || next_c == 'y') ? "s" : "k"; break;
            case 'd': ipa += "d"; break;
            case 'e': ipa += magic_e ? "i" : "\xC9\x9B"; ++vowel_groups; break;
            case 'f': ipa += "f"; break;
            case 'g': ipa += (next_c == 'e' || next_c == 'i' || next_c == 'y') ? "\xCA\xA4" : "\xC9\xA1"; break;
            case 'h': ipa += "h"; break;
            case 'i': ipa += magic_e ? "I" : "\xC9\xAA"; ++vowel_groups; break;
            case 'j': ipa += "\xCA\xA4"; break; // ʤ
            case 'k': ipa += "k"; break;
            case 'l': ipa += "l"; break;
            case 'm': ipa += "m"; break;
            case 'n': ipa += "n"; break;
            case 'o': ipa += magic_e ? "O" : "\xC9\x91"; ++vowel_groups; break;
            case 'p': ipa += "p"; break;
            case 'q': ipa += "k"; break;
            case 'r': ipa += "\xC9\xB9"; break; // ɹ
            case 's': ipa += "s"; break;
            case 't': ipa += "t"; break;
            case 'u': ipa += magic_e ? "ju" : "\xCA\x8C"; ++vowel_groups; break;
            case 'v': ipa += "v"; break;
            case 'w': ipa += "w"; break;
            case 'x': ipa += "ks"; break;
            case 'y': ipa += (i == 0) ? "j" : "i"; if (i > 0) ++vowel_groups; break;
            case 'z': ipa += "z"; break;
            default: break;
        }
        ++i;
    }

    // Prepend primary stress marker ˈ on multi-syllable rule-synthesized words for natural Kokoro prosody.
    if (vowel_groups >= 2 && !ipa.empty()) {
        ipa.insert(0, "\xCB\x88");
    }
    return ipa;
}

std::string text_to_ipa_string(const std::string& text, const std::string& language) {
    const std::string low_lang = to_lower_ascii(trim_ascii(language));
    const bool is_zh = (low_lang.rfind("zh", 0) == 0 || low_lang.rfind("cmn", 0) == 0);
    const auto cps = decode_utf8_codepoints(text);

    std::string ipa;
    ipa.reserve(cps.size() * 3u);

    auto ensure_space = [&]() {
        if (!ipa.empty() && ipa.back() != ' ') ipa.push_back(' ');
    };

    const size_t n = cps.size();
    size_t i = 0;
    while (i < n) {
        const uint32_t cp = cps[i];

        // Normalize full-width & ASCII punctuation.
        if (cp == ' ' || cp == '\t' || cp == '\r' || cp == '\n' || cp == 0x3000u) {
            ensure_space();
            ++i;
            continue;
        }
        if (cp == ',' || cp == 0xFF0Cu || cp == 0x3001u) { ipa += ", "; ++i; continue; }
        if (cp == '.' || cp == 0x3002u || cp == 0xFF0Eu) { ipa += ". "; ++i; continue; }
        if (cp == '!' || cp == 0xFF01u) { ipa += "! "; ++i; continue; }
        if (cp == '?' || cp == 0xFF1Fu) { ipa += "? "; ++i; continue; }
        if (cp == ';' || cp == 0xFF1Bu) { ipa += "; "; ++i; continue; }
        if (cp == ':' || cp == 0xFF1Au) { ipa += ": "; ++i; continue; }
        if (cp == 0x2014u || cp == '-') { ipa += "\xE2\x80\x94 "; ++i; continue; }
        if (cp == 0x2026u) { ipa += "\xE2\x80\xA6 "; ++i; continue; }
        if (cp == '"' || cp == '(' || cp == ')' || cp == 0x201Cu || cp == 0x201Du) {
            append_utf8_cp(ipa, cp);
            ++i;
            continue;
        }

        // Digits normalization.
        if (cp >= '0' && cp <= '9') {
            std::string num_str;
            while (i < n && cps[i] >= '0' && cps[i] <= '9') {
                num_str.push_back(static_cast<char>(cps[i]));
                ++i;
            }
            if (is_zh) {
                for (char d : num_str) {
                    ensure_space();
                    ipa += pinyin_syllable_to_ipa(chinese_digit_to_pinyin(d));
                }
            } else {
                int64_t val = 0;
                if (num_str.size() <= 9) {
                    for (char d : num_str) val = val * 10 + (d - '0');
                    const std::string words = english_number_to_words(val);
                    std::istringstream iss(words);
                    std::string tok;
                    while (iss >> tok) {
                        ensure_space();
                        ipa += english_word_to_ipa(tok);
                    }
                } else {
                    for (char d : num_str) {
                        ensure_space();
                        ipa += english_word_to_ipa(english_number_to_words(d - '0'));
                    }
                }
            }
            continue;
        }

        // Japanese Hiragana / Katakana / prolonged sound mark.
        if ((cp >= 0x3041u && cp <= 0x3096u) || (cp >= 0x30A1u && cp <= 0x30F6u) || cp == 0x30FCu) {
            const uint32_t next_cp = (i + 1 < n) ? cps[i + 1] : 0u;
            bool consumed = false;
            const std::string k_ipa = lookup_kana_ipa(cp, next_cp, consumed);
            if (!k_ipa.empty()) ipa += k_ipa;
            i += consumed ? 2u : 1u;
            continue;
        }

        // CJK Unified Ideographs (Chinese / Japanese Kanji) with polyphone bigram precedence.
        if ((cp >= 0x4E00u && cp <= 0x9FFFu) || (cp >= 0x3400u && cp <= 0x4DBFu)) {
            if (i + 1 < n) {
                const uint32_t next_cp = cps[i + 1];
                const char* py0 = nullptr;
                const char* py1 = nullptr;
                if (kokoro_lexicon::lookup_zh_polyphone_bigram(cp, next_cp, py0, py1)) {
                    ensure_space();
                    ipa += pinyin_syllable_to_ipa(py0);
                    ensure_space();
                    ipa += pinyin_syllable_to_ipa(py1);
                    i += 2u;
                    continue;
                }
            }
            ensure_space();
            const std::string py = lookup_cjk_char_pinyin(cp);
            ipa += pinyin_syllable_to_ipa(py);
            ++i;
            continue;
        }

        // Devanagari (Hindi) basic phoneme mapping.
        if (cp >= 0x0900u && cp <= 0x097Fu) {
            static constexpr const char* kDevaVowels[10] = {
                "\xC9\x99", "a\xCB\x90", "\xC9\xAA", "i\xCB\x90", "\xCA\x8A",
                "u\xCB\x90", "e\xCB\x90", "\xC9\x9B", "o\xCB\x90", "\xC9\x94"
            };
            static constexpr const char* kDevaCons[12] = {
                "k", "\xC9\xA1", "\xCA\xA7", "\xCA\xA4", "\xCA\x88", "\xC9\x96",
                "t", "d", "n", "p", "b", "m"
            };
            if (cp >= 0x0905u && cp <= 0x0914u) {
                ipa += kDevaVowels[(cp - 0x0905u) % 10u];
            } else if (cp >= 0x0915u && cp <= 0x0939u) {
                ipa += kDevaCons[(cp - 0x0915u) % 12u];
                ipa += "\xC9\x99";
            } else if (cp >= 0x093Eu && cp <= 0x094Cu) {
                ipa += kDevaVowels[(cp - 0x093Eu) % 10u];
            }
            ++i;
            continue;
        }

        // Latin word (English / Pinyin with tone digits / European languages).
        if ((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') || (cp >= 0x00C0u && cp <= 0x017Fu)) {
            std::string word;
            bool has_tone_digit = false;
            while (i < n) {
                const uint32_t c = cps[i];
                if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '\'') {
                    if (c != '\'') word.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
                    ++i;
                } else if (c >= 0x00C0u && c <= 0x017Fu) {
                    // Fold accented European letters to closest ASCII/IPA base.
                    if (c == 0x00E7u || c == 0x00C7u) word.push_back('s');
                    else if (c == 0x00F1u || c == 0x00D1u) word += "ny";
                    else if (c <= 0x00C5u || (c >= 0x00E0u && c <= 0x00E5u)) word.push_back('a');
                    else if ((c >= 0x00C8u && c <= 0x00CBu) || (c >= 0x00E8u && c <= 0x00EBu)) word.push_back('e');
                    else if ((c >= 0x00CCu && c <= 0x00CFu) || (c >= 0x00ECu && c <= 0x00EFu)) word.push_back('i');
                    else if ((c >= 0x00D2u && c <= 0x00D6u) || (c >= 0x00F2u && c <= 0x00F6u)) word.push_back('o');
                    else if ((c >= 0x00D9u && c <= 0x00DCu) || (c >= 0x00F9u && c <= 0x00FCu)) word.push_back('u');
                    else word.push_back('e');
                    ++i;
                } else if (is_zh && !word.empty() && c >= '1' && c <= '5') {
                    word.push_back(static_cast<char>(c));
                    has_tone_digit = true;
                    ++i;
                    break;
                } else {
                    break;
                }
            }
            if (!word.empty()) {
                ensure_space();
                if (is_zh && has_tone_digit) {
                    ipa += pinyin_syllable_to_ipa(word);
                } else {
                    ipa += english_word_to_ipa(word);
                }
            }
            continue;
        }

        // Pass through already-valid IPA codepoints directly.
        if (kokoro_ipa_vocab().count(cp) > 0) {
            append_utf8_cp(ipa, cp);
        }
        ++i;
    }

    return trim_ascii(ipa);
}

std::vector<std::string> split_text_sentences(const std::string& text) {
    std::vector<std::string> segments;
    const auto cps = decode_utf8_codepoints(text);
    std::string cur;
    size_t cur_units = 0;

    auto flush = [&]() {
        const std::string trimmed = trim_ascii(cur);
        if (!trimmed.empty()) segments.push_back(trimmed);
        cur.clear();
        cur_units = 0;
    };

    for (uint32_t cp : cps) {
        append_utf8_cp(cur, cp);
        ++cur_units;
        const bool is_sentence_end = (cp == '.' || cp == '!' || cp == '?' || cp == ';' || cp == '\n' ||
                                      cp == 0x3002u || cp == 0xFF01u || cp == 0xFF1Fu || cp == 0xFF1Bu);
        const bool is_soft_break = (cp == ',' || cp == 0xFF0Cu || cp == 0x3001u || cp == ' ');
        if (is_sentence_end && cur_units >= 4) {
            flush();
        } else if (cur_units >= 140 && is_soft_break) {
            flush();
        } else if (cur_units >= 220) {
            flush();
        }
    }
    flush();
    return segments;
}

// ============================================================================
// Voices.bin / .npy / Uncompressed .npz Style Embedding Loader
// ============================================================================

bool parse_npy_float32_buffer(const uint8_t* data, size_t len, std::vector<float>& out_floats) {
    out_floats.clear();
    if (!data || len < 16) return false;
    if (data[0] != 0x93u || data[1] != 'N' || data[2] != 'U' || data[3] != 'M' || data[4] != 'P' || data[5] != 'Y') {
        return false;
    }
    const uint8_t major = data[6];
    size_t hdr_len = 0;
    size_t offset = 0;
    if (major == 1) {
        hdr_len = static_cast<size_t>(data[8]) | (static_cast<size_t>(data[9]) << 8);
        offset = 10u + hdr_len;
    } else if (major == 2 || major == 3) {
        hdr_len = static_cast<size_t>(data[8]) | (static_cast<size_t>(data[9]) << 8) |
                  (static_cast<size_t>(data[10]) << 16) | (static_cast<size_t>(data[11]) << 24);
        offset = 12u + hdr_len;
    } else {
        return false;
    }
    if (offset >= len) return false;
    const size_t payload_bytes = len - offset;
    const size_t count = payload_bytes / sizeof(float);
    if (count < kKokoroStyleDim) return false;
    out_floats.resize(count);
    std::memcpy(out_floats.data(), data + offset, count * sizeof(float));
    return true;
}

inline uint16_t read_u16_le(const uint8_t* p) {
    return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8);
}

inline uint32_t read_u32_le(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) |
           (static_cast<uint32_t>(p[3]) << 24);
}

inline uint64_t read_u64_le(const uint8_t* p) {
    return static_cast<uint64_t>(read_u32_le(p)) |
           (static_cast<uint64_t>(read_u32_le(p + 4)) << 32);
}

bool extract_voice_from_store_npz(
    const std::vector<uint8_t>& bytes,
    const std::string& voice_id,
    std::vector<float>& out_voice_table
) {
    if (bytes.size() < 30 || bytes[0] != 'P' || bytes[1] != 'K' || bytes[2] != 0x03u || bytes[3] != 0x04u) {
        return false;
    }
    const std::string want_name = to_lower_ascii(voice_id) + ".npy";
    std::vector<float> first_valid;

    const uint64_t total_len = static_cast<uint64_t>(bytes.size());
    uint64_t pos = 0;
    while (pos + 30ULL <= total_len) {
        if (bytes[static_cast<size_t>(pos)] != 'P' ||
            bytes[static_cast<size_t>(pos + 1ULL)] != 'K' ||
            bytes[static_cast<size_t>(pos + 2ULL)] != 0x03u ||
            bytes[static_cast<size_t>(pos + 3ULL)] != 0x04u) {
            break;
        }
        const uint8_t* hdr = bytes.data() + static_cast<size_t>(pos);
        const uint16_t method = read_u16_le(hdr + 8);
        const uint32_t comp_size32 = read_u32_le(hdr + 18);
        const uint32_t uncomp_size32 = read_u32_le(hdr + 22);
        const uint16_t name_len = read_u16_le(hdr + 26);
        const uint16_t extra_len = read_u16_le(hdr + 28);

        const uint64_t extra_off = pos + 30ULL + static_cast<uint64_t>(name_len);
        const uint64_t data_off = extra_off + static_cast<uint64_t>(extra_len);
        if (data_off > total_len) break;

        uint64_t comp_size = static_cast<uint64_t>(comp_size32);
        uint64_t uncomp_size = static_cast<uint64_t>(uncomp_size32);

        // Parse ZIP64 Extended Information Extra Field (header_id == 0x0001) used by official `voices-v1.0.bin`.
        if (comp_size32 == 0xFFFFFFFFu || uncomp_size32 == 0xFFFFFFFFu) {
            const uint8_t* extra = bytes.data() + static_cast<size_t>(extra_off);
            size_t ep = 0;
            while (ep + 4u <= static_cast<size_t>(extra_len)) {
                const uint16_t block_id = read_u16_le(extra + ep);
                const uint16_t block_sz = read_u16_le(extra + ep + 2u);
                if (ep + 4u + static_cast<size_t>(block_sz) > static_cast<size_t>(extra_len)) break;
                if (block_id == 0x0001u) {
                    size_t fp = ep + 4u;
                    const size_t fend = ep + 4u + static_cast<size_t>(block_sz);
                    if (uncomp_size32 == 0xFFFFFFFFu && fp + 8u <= fend) {
                        uncomp_size = read_u64_le(extra + fp);
                        fp += 8u;
                    }
                    if (comp_size32 == 0xFFFFFFFFu && fp + 8u <= fend) {
                        comp_size = read_u64_le(extra + fp);
                        fp += 8u;
                    }
                    break;
                }
                ep += 4u + static_cast<size_t>(block_sz);
            }
        }
        (void)uncomp_size;

        if (comp_size > total_len - data_off) break;

        const std::string entry_name(reinterpret_cast<const char*>(hdr + 30u), name_len);
        const std::string low_entry = to_lower_ascii(entry_name);
        if (method == 0 && comp_size >= 16ULL && comp_size <= static_cast<uint64_t>(std::numeric_limits<size_t>::max())) {
            const uint8_t* payload = bytes.data() + static_cast<size_t>(data_off);
            const size_t payload_sz = static_cast<size_t>(comp_size);
            if (low_entry == want_name ||
                (low_entry.size() > want_name.size() &&
                 low_entry.compare(low_entry.size() - want_name.size() - 1u, want_name.size() + 1u, "/" + want_name) == 0)) {
                return parse_npy_float32_buffer(payload, payload_sz, out_voice_table);
            }
            if (first_valid.empty() && low_entry.size() > 4u && low_entry.substr(low_entry.size() - 4u) == ".npy") {
                parse_npy_float32_buffer(payload, payload_sz, first_valid);
            }
        }
        pos = data_off + comp_size;
    }
    if (!first_valid.empty()) {
        out_voice_table = std::move(first_valid);
        return true;
    }
    return false;
}

bool load_kokoro_style_vector(
    const std::string& voices_path,
    const std::string& voice_id,
    size_t token_body_len,
    std::vector<float>& out_style_256
) {
    out_style_256.clear();
    std::ifstream ifs(utf8_to_path(voices_path), std::ios::binary | std::ios::ate);
    if (!ifs) return false;
    const std::streamoff sz = ifs.tellg();
    if (sz < static_cast<std::streamoff>(kKokoroStyleDim * sizeof(float))) return false;
    ifs.seekg(0, std::ios::beg);

    std::vector<uint8_t> bytes(static_cast<size_t>(sz));
    if (!ifs.read(reinterpret_cast<char*>(bytes.data()), sz)) return false;

    std::vector<float> table;
    if (bytes.size() >= 6 && bytes[0] == 0x93u && bytes[1] == 'N' && bytes[2] == 'U') {
        if (!parse_npy_float32_buffer(bytes.data(), bytes.size(), table)) return false;
    } else if (bytes.size() >= 4 && bytes[0] == 'P' && bytes[1] == 'K') {
        if (!extract_voice_from_store_npz(bytes, voice_id, table)) return false;
    } else {
        // Raw flat float32 binary table (either single voice [510 x 256] or packed N voices x [510 x 256]).
        const size_t total_floats = bytes.size() / sizeof(float);
        const size_t total_rows = total_floats / kKokoroStyleDim;
        if (total_rows == 0) return false;

        const auto& catalog = kokoro_voice_catalog_static();
        size_t voice_index = 0;
        for (size_t idx = 0; idx < catalog.size(); ++idx) {
            if (catalog[idx].id == voice_id) {
                voice_index = idx;
                break;
            }
        }

        size_t rows_per_voice = total_rows;
        size_t voice_offset_rows = 0;
        if (total_rows >= 510u * 2u) {
            rows_per_voice = 510u;
            const size_t num_voices = total_rows / rows_per_voice;
            if (num_voices > 0) {
                voice_offset_rows = (voice_index % num_voices) * rows_per_voice;
            }
        }
        const size_t row = std::min(token_body_len, rows_per_voice - 1u);
        const size_t float_offset = (voice_offset_rows + row) * kKokoroStyleDim;
        if (float_offset + kKokoroStyleDim > total_floats) return false;
        out_style_256.resize(kKokoroStyleDim);
        std::memcpy(out_style_256.data(), bytes.data() + float_offset * sizeof(float), kKokoroStyleDim * sizeof(float));
        return true;
    }

    const size_t num_rows = table.size() / kKokoroStyleDim;
    if (num_rows == 0) return false;
    const size_t row = std::min(token_body_len, num_rows - 1u);
    out_style_256.assign(
        table.begin() + static_cast<ptrdiff_t>(row * kKokoroStyleDim),
        table.begin() + static_cast<ptrdiff_t>((row + 1u) * kKokoroStyleDim)
    );
    return out_style_256.size() == kKokoroStyleDim;
}

// ============================================================================
// High-Quality 24kHz <-> 48kHz Band-Limited Sinc Resampling
// ============================================================================

inline double sinc_tts(double x) {
    if (std::abs(x) < 1e-12) return 1.0;
    const double px = kPi * x;
    return std::sin(px) / px;
}

std::vector<float> upsample_24k_mono_to_48k_stereo(const std::vector<float>& mono_24k) {
    if (mono_24k.empty()) return {};
    const size_t n_in = mono_24k.size();
    const size_t n_out = n_in * 2u;
    std::vector<float> stereo_48k(n_out * 2u, 0.0f);

    // Precompute exact half-band windowed-Sinc 16-tap kernel for odd 2x samples (phase = 0.5).
    static const std::array<double, 16> kHalfBand = []() {
        std::array<double, 16> taps{};
        double sum = 0.0;
        for (int k = 0; k < 16; ++k) {
            const double off = static_cast<double>(k - 7) - 0.5;
            const double win = 0.54 - 0.46 * std::cos(2.0 * kPi * (static_cast<double>(k) + 0.5) / 16.0);
            taps[static_cast<size_t>(k)] = sinc_tts(off) * win;
            sum += taps[static_cast<size_t>(k)];
        }
        const double inv = (std::abs(sum) > 1e-12) ? (1.0 / sum) : 1.0;
        for (double& v : taps) v *= inv;
        return taps;
    }();

    const int64_t max_in = static_cast<int64_t>(n_in) - 1;
    for (size_t i = 0; i < n_in; ++i) {
        const float even_s = std::clamp(mono_24k[i], -1.0f, 1.0f);
        stereo_48k[(i * 2u) * 2u + 0] = even_s;
        stereo_48k[(i * 2u) * 2u + 1] = even_s;

        double acc = 0.0;
        for (int k = 0; k < 16; ++k) {
            const int64_t idx = std::clamp<int64_t>(static_cast<int64_t>(i) + (k - 7), 0, max_in);
            acc += static_cast<double>(mono_24k[static_cast<size_t>(idx)]) * kHalfBand[static_cast<size_t>(k)];
        }
        const float odd_s = static_cast<float>(std::clamp(acc, -1.0, 1.0));
        stereo_48k[(i * 2u + 1u) * 2u + 0] = odd_s;
        stereo_48k[(i * 2u + 1u) * 2u + 1] = odd_s;
    }
    return stereo_48k;
}

std::vector<float> downsample_48k_stereo_to_24k_mono(const std::vector<float>& stereo_48k, double max_seconds) {
    const size_t total_48k = stereo_48k.size() / 2u;
    const size_t cap_48k = std::min(total_48k, static_cast<size_t>(std::max(1.0, max_seconds) * kOutputTtsRate));
    if (cap_48k < 4) return {};

    // Anti-aliasing 7-tap symmetric low-pass filter before 2x decimation.
    static constexpr double kLp[7] = {0.03125, 0.109375, 0.21875, 0.28125, 0.21875, 0.109375, 0.03125};
    const size_t out_n = cap_48k / 2u;
    std::vector<float> mono_24k(out_n, 0.0f);
    const int64_t max_i = static_cast<int64_t>(cap_48k) - 1;
    for (size_t i = 0; i < out_n; ++i) {
        const int64_t center = static_cast<int64_t>(i * 2u);
        double acc = 0.0;
        for (int k = -3; k <= 3; ++k) {
            const size_t idx = static_cast<size_t>(std::clamp<int64_t>(center + k, 0, max_i));
            const double m = 0.5 * (static_cast<double>(stereo_48k[idx * 2u]) + static_cast<double>(stereo_48k[idx * 2u + 1u]));
            acc += m * kLp[k + 3];
        }
        mono_24k[i] = static_cast<float>(acc);
    }
    return mono_24k;
}

bool finalize_and_write_neural_wav(
    const SpeechSynthesisRequest& req,
    const std::vector<float>& mono_24k,
    const std::string& engine_used,
    const std::string& voice_used,
    const std::string& backend_note,
    bool voice_cloned,
    SpeechSynthesisResult& out_result
) {
    if (mono_24k.size() < 240) {
        out_result.error = "Neural TTS engine produced empty audio.";
        return false;
    }
    std::vector<float> pcm_48k = upsample_24k_mono_to_48k_stereo(mono_24k);
    const double pitch = std::clamp(req.pitch_semitones, -12.0, 12.0);
    if (std::abs(pitch) > 1e-3) {
        pcm_48k = pitch_shift_preserve_duration(pcm_48k, pitch, kOutputTtsRate);
    }
    const auto lu = normalize_loudness_lufs(pcm_48k, -14.0, -1.0);
    if (!lu.valid) {
        apply_true_peak_limiter_inplace(pcm_48k, -1.0);
    }
    if (!write_wav_pcm16_atomic(req.out_wav_path, pcm_48k)) {
        out_result.error = "Failed to write neural TTS WAV file: " + req.out_wav_path;
        return false;
    }

    out_result.ok = true;
    out_result.out_wav_path = req.out_wav_path;
    out_result.voice_used = voice_used;
    out_result.engine_used = engine_used;
    out_result.voice_cloned = voice_cloned;
    out_result.duration_sec = static_cast<double>(pcm_48k.size() / 2u) / static_cast<double>(kOutputTtsRate);
    out_result.sample_rate = kOutputTtsRate;
    out_result.channels = 2;
    out_result.backend_note = backend_note;
    out_result.error.clear();
    return true;
}

std::string choose_kokoro_voice_id(const std::string& requested_voice, const std::string& language) {
    const auto& catalog = kokoro_voice_catalog_static();
    const std::string low_req = to_lower_ascii(trim_ascii(requested_voice));
    if (!low_req.empty()) {
        for (const auto& v : catalog) {
            if (to_lower_ascii(v.id) == low_req || to_lower_ascii(v.name) == low_req) {
                return v.id;
            }
        }
        for (const auto& v : catalog) {
            if (to_lower_ascii(v.id).find(low_req) != std::string::npos) {
                return v.id;
            }
        }
    }

    const std::string low_lang = to_lower_ascii(trim_ascii(language));
    if (low_lang.rfind("zh", 0) == 0) return "zf_xiaoxiao";
    if (low_lang.rfind("ja", 0) == 0) return "jf_alpha";
    if (low_lang == "en-gb" || low_lang == "en_gb") return "bf_emma";
    if (low_lang.rfind("fr", 0) == 0) return "ff_siwis";
    if (low_lang.rfind("es", 0) == 0) return "ef_dora";
    if (low_lang.rfind("hi", 0) == 0) return "hf_alpha";
    if (low_lang.rfind("it", 0) == 0) return "if_sara";
    if (low_lang.rfind("pt", 0) == 0) return "pf_dora";
    return "af_heart";
}

bool resolve_kokoro_files(
    const SpeechSynthesisRequest& req,
    const std::string& voice_id,
    std::string& out_model_path,
    std::string& out_voices_path,
    std::string& out_missing_reason
) {
    out_model_path.clear();
    out_voices_path.clear();
    std::error_code ec;

    auto exists_reg = [&](const std::string& p) -> bool {
        return !p.empty() && fs::exists(utf8_to_path(p), ec) && fs::is_regular_file(utf8_to_path(p), ec);
    };

    if (exists_reg(req.kokoro_model_path)) {
        out_model_path = req.kokoro_model_path;
    } else if (const std::string env_m = get_env_directcut("KOKORO_MODEL"); exists_reg(env_m)) {
        out_model_path = env_m;
    } else if (!resolve_installed_model_path("kokoro-82m-v1.0", out_model_path) &&
               !resolve_installed_model_path("kokoro-v1.0.onnx", out_model_path) &&
               !resolve_installed_model_path("kokoro-82m.onnx", out_model_path)) {
        out_missing_reason = "kokoro-82m-v1.0 not installed";
        return false;
    }

    if (const std::string env_v = get_env_directcut("KOKORO_VOICES"); exists_reg(env_v)) {
        out_voices_path = env_v;
    } else {
        // First check model sibling directory (`voices-v1.0.bin`, `voices/<voice_id>.bin`, `voices.bin`)
        // so custom or bundled Kokoro installations resolve their exact matching voices pack.
        const fs::path mdir = utf8_to_path(out_model_path).parent_path();
        const std::vector<fs::path> sibs = {
            mdir / "voices" / utf8_to_path(voice_id + ".bin"),
            mdir / "voices" / utf8_to_path(voice_id + ".npy"),
            mdir / "voices-v1.0.bin",
            mdir / "voices.bin",
            mdir / "voices" / "voices-v1.0.bin",
            mdir / "voices" / "voices.bin",
            mdir / utf8_to_path(voice_id + ".bin")
        };
        for (const auto& cand : sibs) {
            if (fs::exists(cand, ec) && fs::is_regular_file(cand, ec)) {
                out_voices_path = path_to_generic_utf8(cand);
                break;
            }
        }
        if (out_voices_path.empty()) {
            if (!resolve_installed_model_path("kokoro-82m-voices", out_voices_path) &&
                !resolve_installed_model_path("voices-v1.0.bin", out_voices_path) &&
                !resolve_installed_model_path("voices.bin", out_voices_path)) {
                out_voices_path.clear();
            }
        }
    }
    if (out_voices_path.empty()) {
        out_missing_reason = "kokoro-82m-voices (voices-v1.0.bin) not installed";
        return false;
    }
    return true;
}

bool try_run_kokoro_onnx(
    const SpeechSynthesisRequest& req,
    SpeechSynthesisResult& out_result,
    bool& out_missing,
    std::string& out_reason
) {
    out_missing = false;
    const std::string voice_id = choose_kokoro_voice_id(req.voice_id, req.language);
    std::string model_path;
    std::string voices_path;
    if (!resolve_kokoro_files(req, voice_id, model_path, voices_path, out_reason)) {
        out_missing = true;
        return false;
    }
    if (!onnx_runtime_available()) {
        out_missing = true;
        out_reason = "onnxruntime library not available";
        return false;
    }

    const OnnxModelIoSpec io = inspect_onnx_model_io(model_path);
    if (!io.valid || io.input_names.size() < 2 || io.output_names.empty()) {
        out_reason = io.error.empty() ? "invalid kokoro ONNX model I/O" : io.error;
        return false;
    }

    std::string tok_name = io.input_names[0];
    std::string style_name = io.input_names[1];
    std::string speed_name = (io.input_names.size() >= 3) ? io.input_names[2] : "";
    for (const auto& name : io.input_names) {
        const std::string low = to_lower_ascii(name);
        if (low == "tokens" || low == "input_ids") tok_name = name;
        else if (low == "style" || low.find("style") != std::string::npos) style_name = name;
        else if (low == "speed" || low.find("speed") != std::string::npos) speed_name = name;
    }

    const auto sentences = split_text_sentences(req.text);
    if (sentences.empty()) {
        out_reason = "empty input text";
        return false;
    }

    std::vector<float> full_24k;
    const float speed_f = kokoro_en::calibrate_kokoro_speed(req.speed, req.language);
    constexpr size_t kPauseSamples = static_cast<size_t>(kNeuralTtsRate * 0.12); // 120ms inter-sentence breath

    for (size_t si = 0; si < sentences.size(); ++si) {
        const auto tokens = kokoro_text_to_tokens(sentences[si], req.language);
        if (tokens.size() < 3) continue;

        const size_t body_len = tokens.size() - 2u;
        std::vector<float> style_256;
        if (!load_kokoro_style_vector(voices_path, voice_id, body_len, style_256)) {
            out_reason = "failed to load Kokoro style embedding from " + voices_path;
            return false;
        }

        std::vector<OnnxTensorData> inputs;
        OnnxTensorData t_tok;
        t_tok.name = tok_name;
        t_tok.dtype = OnnxDType::Int64;
        t_tok.shape = {1, static_cast<int64_t>(tokens.size())};
        t_tok.i64 = tokens;
        inputs.push_back(std::move(t_tok));

        OnnxTensorData t_style;
        t_style.name = style_name;
        t_style.dtype = OnnxDType::Float32;
        t_style.shape = {1, static_cast<int64_t>(kKokoroStyleDim)};
        t_style.f32 = std::move(style_256);
        inputs.push_back(std::move(t_style));

        if (!speed_name.empty()) {
            OnnxTensorData t_speed;
            t_speed.name = speed_name;
            t_speed.dtype = OnnxDType::Float32;
            t_speed.shape = {1};
            t_speed.f32 = {speed_f};
            inputs.push_back(std::move(t_speed));
        }

        std::vector<OnnxTensorData> outputs;
        std::string run_err;
        if (!run_onnx_session_multi(model_path, inputs, {io.output_names[0]}, outputs, &run_err) || outputs.empty()) {
            out_reason = "kokoro ONNX inference failed: " + run_err;
            return false;
        }

        std::vector<float> seg_audio;
        if (outputs[0].dtype == OnnxDType::Float32) {
            seg_audio = outputs[0].f32;
        } else if (outputs[0].dtype == OnnxDType::Float16) {
            seg_audio.resize(outputs[0].f16.size());
            for (size_t k = 0; k < outputs[0].f16.size(); ++k) {
                seg_audio[k] = fp16_to_float32(outputs[0].f16[k]);
            }
        }
        if (seg_audio.empty()) continue;

        // 5ms edge fade to prevent sentence concatenation clicks.
        const size_t fade_n = std::min<size_t>(120u, seg_audio.size() / 4u);
        for (size_t k = 0; k < fade_n; ++k) {
            const float g = static_cast<float>(k) / static_cast<float>(std::max<size_t>(1u, fade_n));
            seg_audio[k] *= g;
            seg_audio[seg_audio.size() - 1u - k] *= g;
        }

        if (!full_24k.empty()) {
            full_24k.insert(full_24k.end(), kPauseSamples, 0.0f);
        }
        full_24k.insert(full_24k.end(), seg_audio.begin(), seg_audio.end());
    }

    if (full_24k.empty()) {
        out_reason = "kokoro ONNX produced zero samples";
        return false;
    }

    return finalize_and_write_neural_wav(
        req, full_24k, "kokoro_onnx", voice_id, "kokoro-82m-v1.0 ONNX", false, out_result
    );
}

// ============================================================================
// Chatterbox Turbo Zero-Shot Reference Cloning ONNX Pipeline (Real KV-Cache AR)
// ============================================================================

bool resolve_sibling_or_installed(const fs::path& base_dir, const std::vector<std::string>& names, std::string& out_path) {
    std::error_code ec;
    for (const auto& n : names) {
        if (!base_dir.empty()) {
            const fs::path cand = base_dir / utf8_to_path(n);
            if (fs::exists(cand, ec) && fs::is_regular_file(cand, ec)) {
                out_path = path_to_generic_utf8(cand);
                return true;
            }
        }
        if (resolve_installed_model_path(n, out_path)) return true;
    }
    return false;
}

std::vector<float> extract_tensor_floats(const OnnxTensorData& t) {
    if (t.dtype == OnnxDType::Float32) return t.f32;
    if (t.dtype == OnnxDType::Float16) {
        std::vector<float> out(t.f16.size());
        for (size_t i = 0; i < t.f16.size(); ++i) {
            out[i] = fp16_to_float32(t.f16[i]);
        }
        return out;
    }
    return {};
}

uint64_t splitmix64_next(uint64_t& state) {
    state += 0x9E3779B97F4A7C15ULL;
    uint64_t z = state;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

double splitmix64_unit_double(uint64_t& state) {
    return static_cast<double>(splitmix64_next(state) >> 11) * (1.0 / 9007199254740992.0);
}

bool is_kv_past_input_name(const std::string& low_name) {
    return low_name.find("past_key_values") != std::string::npos ||
           low_name.find("past_key") != std::string::npos ||
           low_name.find("past_value") != std::string::npos ||
           low_name.rfind("past.", 0) == 0 ||
           low_name.rfind("past_", 0) == 0 ||
           low_name.find("kv_cache_in") != std::string::npos ||
           low_name.find("cache_in") != std::string::npos;
}

bool is_kv_present_output_name(const std::string& low_name) {
    return low_name.find("present") != std::string::npos ||
           low_name.find("kv_cache_out") != std::string::npos ||
           low_name.find("cache_out") != std::string::npos;
}

bool is_state_input_name(const std::string& low_name) {
    return is_kv_past_input_name(low_name) ||
           low_name.rfind("state", 0) == 0 ||
           low_name.find("_state") != std::string::npos ||
           low_name.find("cache") != std::string::npos;
}

int find_matching_present_output_idx(
    const std::string& past_in_name,
    const std::vector<std::string>& out_names,
    const std::vector<bool>& out_used
) {
    const std::string low_in = to_lower_ascii(past_in_name);
    std::vector<std::string> candidates;

    auto add_replace = [&](const std::string& from, const std::string& to) {
        const size_t p = low_in.find(from);
        if (p != std::string::npos) {
            std::string c = low_in;
            c.replace(p, from.size(), to);
            candidates.push_back(std::move(c));
        }
    };
    add_replace("past_key_values", "present");
    add_replace("past_key_values", "present_key_values");
    add_replace("past_key", "present_key");
    add_replace("past_value", "present_value");
    add_replace("past.", "present.");
    add_replace("past_", "present_");
    add_replace("cache_in", "cache_out");
    add_replace("state_in", "state_out");
    add_replace("_in", "_out");
    candidates.push_back("new_" + low_in);
    candidates.push_back(low_in + "_out");
    candidates.push_back(low_in);

    for (const auto& cand : candidates) {
        for (size_t oi = 0; oi < out_names.size(); ++oi) {
            if (!out_used[oi] && to_lower_ascii(out_names[oi]) == cand) {
                return static_cast<int>(oi);
            }
        }
    }

    // Suffix match (e.g. `past_key_values.0.key` <-> `present.0.key` or `out_0_key`).
    const size_t dot = low_in.find('.');
    if (dot != std::string::npos) {
        const std::string suf = low_in.substr(dot);
        for (size_t oi = 0; oi < out_names.size(); ++oi) {
            if (out_used[oi]) continue;
            const std::string low_out = to_lower_ascii(out_names[oi]);
            if (low_out.size() >= suf.size() &&
                low_out.compare(low_out.size() - suf.size(), suf.size(), suf) == 0) {
                return static_cast<int>(oi);
            }
        }
    }
    return -1;
}

OnnxTensorData make_zero_initial_cache_tensor(
    const std::string& name,
    const std::vector<int64_t>& shape_hint,
    bool prefer_zero_seq
) {
    OnnxTensorData t;
    t.name = name;
    t.dtype = OnnxDType::Float32;
    if (shape_hint.empty()) {
        t.shape = {1, 1, prefer_zero_seq ? 0 : 1, 64};
    } else {
        t.shape = shape_hint;
        for (size_t d = 0; d < t.shape.size(); ++d) {
            if (t.shape[d] <= 0) {
                if (d == 0) {
                    t.shape[d] = 1;
                } else if (prefer_zero_seq &&
                           ((t.shape.size() == 4u && d == 2u) ||
                            (t.shape.size() == 3u && d == 1u) ||
                            (t.shape.size() == 2u && d == 1u))) {
                    t.shape[d] = 0;
                } else if (d + 1u == t.shape.size() && t.shape.size() >= 3u) {
                    t.shape[d] = 64;
                } else {
                    t.shape[d] = 1;
                }
            }
        }
    }

    size_t elems = 1u;
    for (int64_t dim : t.shape) {
        if (dim <= 0) {
            elems = 0u;
            break;
        }
        elems *= static_cast<size_t>(dim);
    }
    t.f32.assign(elems, 0.0f);
    return t;
}

bool concat_3d_embeds_axis1(
    const OnnxTensorData& a,
    const OnnxTensorData& b,
    OnnxTensorData& out
) {
    if (a.shape.size() != 3u || b.shape.size() != 3u) return false;
    if (a.shape[0] != 1 || b.shape[0] != 1 || a.shape[2] != b.shape[2] || a.shape[2] <= 0) return false;
    const std::vector<float> fa = extract_tensor_floats(a);
    const std::vector<float> fb = extract_tensor_floats(b);
    if (fa.empty() || fb.empty()) return false;
    out = {};
    out.dtype = OnnxDType::Float32;
    out.shape = {1, a.shape[1] + b.shape[1], a.shape[2]};
    out.f32.reserve(fa.size() + fb.size());
    out.f32.insert(out.f32.end(), fa.begin(), fa.end());
    out.f32.insert(out.f32.end(), fb.begin(), fb.end());
    return true;
}

bool try_run_chatterbox_onnx(
    const SpeechSynthesisRequest& req,
    SpeechSynthesisResult& out_result,
    bool& out_missing,
    std::string& out_reason
) {
    out_missing = false;
    if (req.clone_ref_audio_path.empty()) {
        out_reason = "chatterbox-turbo requires clone_ref_audio_path";
        return false;
    }
    if (!onnx_runtime_available()) {
        out_missing = true;
        out_reason = "onnxruntime library not available";
        return false;
    }

    std::string enc_path, embed_path, lm_path, dec_path, tok_json_path;
    if (!resolve_sibling_or_installed(
            {},
            {"chatterbox-turbo-bundle", "chatterbox-turbo-onnx", "chatterbox-turbo-speech-encoder.onnx", "speech_encoder.onnx"},
            enc_path)) {
        out_missing = true;
        out_reason = "chatterbox-turbo-onnx not installed";
        return false;
    }
    const fs::path base_dir = utf8_to_path(enc_path).parent_path();
    const bool has_embed = resolve_sibling_or_installed(base_dir, {"embed_tokens.onnx", "chatterbox-turbo-embed-tokens.onnx"}, embed_path);
    const bool has_lm = resolve_sibling_or_installed(base_dir, {"language_model.onnx", "chatterbox-turbo-lm.onnx", "lm.onnx"}, lm_path);
    const bool has_dec = resolve_sibling_or_installed(base_dir, {"conditional_decoder.onnx", "chatterbox-turbo-cond-decoder.onnx", "cond_decoder.onnx"}, dec_path);
    resolve_sibling_or_installed(base_dir, {"tokenizer.json", "chatterbox-tokenizer.json"}, tok_json_path);
    if (!has_embed || !has_lm || !has_dec) {
        out_missing = true;
        out_reason = "incomplete chatterbox-turbo ONNX bundle (requires speech_encoder, embed_tokens, language_model, conditional_decoder)";
        return false;
    }

    // 1. Encode text using sibling `tokenizer.json` BPE/Unigram tokenizer (with safe UTF-8 byte fallback).
    std::vector<int64_t> text_tokens;
    if (!tok_json_path.empty()) {
        text_tokens = tokenize_bpe_json_text(req.text, tok_json_path, 512);
    }
    if (text_tokens.empty()) {
        const auto cps = decode_utf8_codepoints(req.text);
        text_tokens.reserve(std::min<size_t>(512u, cps.size() + 2u));
        for (uint32_t cp : cps) {
            if (text_tokens.size() >= 510u) break;
            text_tokens.push_back(static_cast<int64_t>(cp % 256u) + 3);
        }
        if (text_tokens.empty()) text_tokens = {3};
    }

    // 2. Decode reference audio clip to 24kHz mono (up to 15s) and run speech_encoder.
    const auto ref_48k = decode_audio_file_48k_stereo(req.clone_ref_audio_path, 20.0);
    const auto ref_24k = downsample_48k_stereo_to_24k_mono(ref_48k, 15.0);
    if (ref_24k.size() < 2400u) {
        out_reason = "reference audio too short for Chatterbox Turbo encoder";
        return false;
    }

    const OnnxModelIoSpec enc_io = inspect_onnx_model_io(enc_path);
    if (!enc_io.valid || enc_io.input_names.empty()) {
        out_reason = "invalid chatterbox speech_encoder ONNX";
        return false;
    }
    OnnxTensorData enc_in;
    enc_in.name = enc_io.input_names[0];
    enc_in.dtype = OnnxDType::Float32;
    enc_in.shape = (!enc_io.input_shapes.empty() && enc_io.input_shapes[0].size() == 3u)
        ? std::vector<int64_t>{1, 1, static_cast<int64_t>(ref_24k.size())}
        : std::vector<int64_t>{1, static_cast<int64_t>(ref_24k.size())};
    enc_in.f32 = ref_24k;

    std::vector<OnnxTensorData> enc_outs;
    std::string run_err;
    if (!run_onnx_session_multi(enc_path, {enc_in}, {}, enc_outs, &run_err) || enc_outs.empty()) {
        out_reason = "chatterbox speech_encoder run failed: " + run_err;
        return false;
    }

    // Partition speech_encoder outputs into conditioning embeddings, prompt speech tokens, and speaker features.
    const OnnxTensorData* cond_emb_3d = nullptr;
    const OnnxTensorData* prompt_tokens_t = nullptr;
    for (const auto& eo : enc_outs) {
        const std::string low = to_lower_ascii(eo.name);
        if ((eo.dtype == OnnxDType::Int64 || eo.dtype == OnnxDType::Int32) &&
            (low.find("token") != std::string::npos || low.find("prompt") != std::string::npos)) {
            prompt_tokens_t = &eo;
        } else if (eo.shape.size() == 3u &&
                   (low.find("cond") != std::string::npos || low.find("embed") != std::string::npos)) {
            cond_emb_3d = &eo;
        }
    }

    // 3. Run embed_tokens on input text tokens to build prefill embeddings.
    const OnnxModelIoSpec emb_io = inspect_onnx_model_io(embed_path);
    if (!emb_io.valid || emb_io.input_names.empty()) {
        out_reason = "invalid chatterbox embed_tokens ONNX";
        return false;
    }
    OnnxTensorData emb_in;
    emb_in.name = emb_io.input_names[0];
    emb_in.dtype = OnnxDType::Int64;
    emb_in.shape = {1, static_cast<int64_t>(text_tokens.size())};
    emb_in.i64 = text_tokens;

    std::vector<OnnxTensorData> emb_outs;
    if (!run_onnx_session_multi(embed_path, {emb_in}, {}, emb_outs, &run_err) || emb_outs.empty()) {
        out_reason = "chatterbox embed_tokens run failed: " + run_err;
        return false;
    }

    OnnxTensorData prefill_embeds = emb_outs[0];
    if (cond_emb_3d && prefill_embeds.shape.size() == 3u &&
        cond_emb_3d->shape.size() == 3u && cond_emb_3d->shape[2] == prefill_embeds.shape[2]) {
        OnnxTensorData joined;
        if (concat_3d_embeds_axis1(*cond_emb_3d, prefill_embeds, joined)) {
            prefill_embeds = std::move(joined);
        }
    }

    // 4. Prefill + autoregressive KV-cache decoding via `run_autoregressive_kv_decode_loop`.
    const OnnxModelIoSpec lm_io = inspect_onnx_model_io(lm_path);
    if (!lm_io.valid || lm_io.input_names.empty()) {
        out_reason = "invalid chatterbox language_model ONNX";
        return false;
    }

    const int64_t prefill_seq_len = (prefill_embeds.shape.size() >= 2u && prefill_embeds.shape[1] > 0)
        ? prefill_embeds.shape[1]
        : static_cast<int64_t>(text_tokens.size());

    std::string main_lm_input;
    bool lm_takes_embeds = false;
    std::vector<OnnxTensorData> initial_lm_inputs;
    size_t extra_enc_cursor = 0;

    for (size_t i = 0; i < lm_io.input_names.size(); ++i) {
        const std::string& in_name = lm_io.input_names[i];
        const std::string low = to_lower_ascii(in_name);
        if (is_kv_past_input_name(low)) {
            // Left to `run_autoregressive_kv_decode_loop` to auto-initialize empty KV-cache tensors.
            continue;
        }
        if (low.find("embed") != std::string::npos) {
            OnnxTensorData t = prefill_embeds;
            t.name = in_name;
            main_lm_input = in_name;
            lm_takes_embeds = true;
            initial_lm_inputs.push_back(std::move(t));
        } else if (low.find("input_ids") != std::string::npos || low.find("token") != std::string::npos) {
            OnnxTensorData t;
            t.name = in_name;
            t.dtype = OnnxDType::Int64;
            t.shape = {1, static_cast<int64_t>(text_tokens.size())};
            t.i64 = text_tokens;
            main_lm_input = in_name;
            lm_takes_embeds = false;
            initial_lm_inputs.push_back(std::move(t));
        } else if (low.find("attention_mask") != std::string::npos || low.find("attn_mask") != std::string::npos || low.find("mask") != std::string::npos) {
            OnnxTensorData m;
            m.name = in_name;
            m.dtype = OnnxDType::Int64;
            m.shape = {1, prefill_seq_len};
            m.i64.assign(static_cast<size_t>(prefill_seq_len), 1);
            initial_lm_inputs.push_back(std::move(m));
        } else if (low.find("position_ids") != std::string::npos || low.find("pos_ids") != std::string::npos || low.find("cache_position") != std::string::npos) {
            OnnxTensorData p;
            p.name = in_name;
            p.dtype = OnnxDType::Int64;
            const size_t rank = (i < lm_io.input_shapes.size()) ? lm_io.input_shapes[i].size() : 2u;
            p.shape = (rank == 1u)
                ? std::vector<int64_t>{prefill_seq_len}
                : std::vector<int64_t>{1, prefill_seq_len};
            p.i64.resize(static_cast<size_t>(prefill_seq_len));
            for (int64_t k = 0; k < prefill_seq_len; ++k) p.i64[static_cast<size_t>(k)] = k;
            initial_lm_inputs.push_back(std::move(p));
        } else if (i == 0 && main_lm_input.empty()) {
            OnnxTensorData t = prefill_embeds;
            t.name = in_name;
            main_lm_input = in_name;
            lm_takes_embeds = true;
            initial_lm_inputs.push_back(std::move(t));
        } else if (extra_enc_cursor < enc_outs.size()) {
            OnnxTensorData t = enc_outs[extra_enc_cursor++];
            t.name = in_name;
            initial_lm_inputs.push_back(std::move(t));
        }
    }

    AutoregressiveSampleConfig ar_cfg;
    ar_cfg.max_new_tokens = std::clamp(static_cast<int>(text_tokens.size() * 6u + 32u), 32, 512);
    ar_cfg.eos_token_id = 6562; // Chatterbox speech STOP token (falls back cleanly to max_new_tokens if different vocab)
    ar_cfg.temperature = 0.8f;
    ar_cfg.top_p = 0.9f;
    ar_cfg.repetition_penalty = 1.15f;
    ar_cfg.seed = 42u;

    const AutoregressiveLoopResult ar_res = run_autoregressive_kv_decode_loop(
        lm_path,
        initial_lm_inputs,
        main_lm_input,
        lm_takes_embeds ? embed_path : std::string{},
        ar_cfg
    );
    if (!ar_res.ok || ar_res.generated_tokens.empty()) {
        out_reason = "chatterbox autoregressive KV decode failed: " + ar_res.error;
        return false;
    }

    // 5. Concatenate optional prompt speech tokens + generated speech tokens and run conditional_decoder.
    std::vector<int64_t> speech_tokens;
    if (prompt_tokens_t) {
        if (prompt_tokens_t->dtype == OnnxDType::Int64) {
            speech_tokens.insert(speech_tokens.end(), prompt_tokens_t->i64.begin(), prompt_tokens_t->i64.end());
        } else if (prompt_tokens_t->dtype == OnnxDType::Int32) {
            for (int32_t v : prompt_tokens_t->i32) speech_tokens.push_back(static_cast<int64_t>(v));
        }
    }
    speech_tokens.insert(speech_tokens.end(), ar_res.generated_tokens.begin(), ar_res.generated_tokens.end());

    const OnnxModelIoSpec dec_io = inspect_onnx_model_io(dec_path);
    if (!dec_io.valid || dec_io.input_names.empty()) {
        out_reason = "invalid chatterbox conditional_decoder ONNX";
        return false;
    }
    std::vector<OnnxTensorData> dec_inputs;
    size_t dec_enc_cursor = 0;
    for (size_t i = 0; i < dec_io.input_names.size(); ++i) {
        const std::string& in_name = dec_io.input_names[i];
        const std::string low = to_lower_ascii(in_name);
        if (low.find("token") != std::string::npos || i == 0) {
            OnnxTensorData t;
            t.name = in_name;
            t.dtype = OnnxDType::Int64;
            t.shape = {1, static_cast<int64_t>(speech_tokens.size())};
            t.i64 = speech_tokens;
            dec_inputs.push_back(std::move(t));
        } else {
            // Prefer exact or keyword match against speech_encoder outputs (speaker_embeddings, speaker_features, etc.).
            const OnnxTensorData* matched = nullptr;
            for (const auto& eo : enc_outs) {
                const std::string elow = to_lower_ascii(eo.name);
                if (elow == low ||
                    (low.find("speaker") != std::string::npos && elow.find("speaker") != std::string::npos) ||
                    (low.find("feat") != std::string::npos && elow.find("feat") != std::string::npos) ||
                    (low.find("embed") != std::string::npos && elow.find("embed") != std::string::npos)) {
                    matched = &eo;
                    break;
                }
            }
            if (!matched) {
                matched = &enc_outs[std::min(enc_outs.size() - 1u, dec_enc_cursor)];
            }
            ++dec_enc_cursor;
            OnnxTensorData t = *matched;
            t.name = in_name;
            dec_inputs.push_back(std::move(t));
        }
    }

    std::vector<OnnxTensorData> dec_outs;
    if (!run_onnx_session_multi(dec_path, dec_inputs, {}, dec_outs, &run_err) || dec_outs.empty()) {
        out_reason = "chatterbox conditional_decoder run failed: " + run_err;
        return false;
    }

    const std::vector<float> wav_24k = extract_tensor_floats(dec_outs[0]);
    if (wav_24k.empty()) {
        out_reason = "chatterbox conditional_decoder produced empty waveform";
        return false;
    }

    return finalize_and_write_neural_wav(
        req, wav_24k, "chatterbox_onnx", "chatterbox_clone",
        "chatterbox-turbo ONNX zero-shot clone (KV-cache AR)", true, out_result
    );
}

// ============================================================================
// Pocket TTS ONNX Pipeline (Multi-Step Flow-Matching Euler ODE)
// ============================================================================

bool try_run_pocket_tts_onnx(
    const SpeechSynthesisRequest& req,
    SpeechSynthesisResult& out_result,
    bool& out_missing,
    std::string& out_reason
) {
    out_missing = false;
    if (!onnx_runtime_available()) {
        out_missing = true;
        out_reason = "onnxruntime library not available";
        return false;
    }

    std::string flow_path, mimi_enc_path, mimi_dec_path, tok_json_path;
    if (!resolve_sibling_or_installed(
            {},
            {"pocket-tts-bundle", "pocket-tts-onnx", "flow_lm_main.onnx", "pocket-tts-flow-lm-main.onnx"},
            flow_path)) {
        out_missing = true;
        out_reason = "pocket-tts-onnx not installed";
        return false;
    }
    const fs::path base_dir = utf8_to_path(flow_path).parent_path();
    const bool has_dec = resolve_sibling_or_installed(base_dir, {"mimi_decoder.onnx", "pocket-tts-mimi-decoder.onnx"}, mimi_dec_path);
    const bool has_enc = resolve_sibling_or_installed(base_dir, {"mimi_encoder.onnx", "pocket-tts-mimi-encoder.onnx"}, mimi_enc_path);
    resolve_sibling_or_installed(base_dir, {"tokenizer.json", "pocket-tokenizer.json"}, tok_json_path);
    if (!has_dec) {
        out_missing = true;
        out_reason = "incomplete pocket-tts ONNX bundle (missing mimi_decoder)";
        return false;
    }

    // 1. Optional Mimi encoder to extract reference speaker voice latents.
    std::vector<OnnxTensorData> ref_latents;
    bool used_clone = false;
    std::string run_err;
    if (!req.clone_ref_audio_path.empty() && has_enc) {
        const auto ref_48k = decode_audio_file_48k_stereo(req.clone_ref_audio_path, 15.0);
        const auto ref_24k = downsample_48k_stereo_to_24k_mono(ref_48k, 12.0);
        if (ref_24k.size() >= 2400u) {
            const OnnxModelIoSpec enc_io = inspect_onnx_model_io(mimi_enc_path);
            if (enc_io.valid && !enc_io.input_names.empty()) {
                OnnxTensorData ein;
                ein.name = enc_io.input_names[0];
                ein.dtype = OnnxDType::Float32;
                ein.shape = (!enc_io.input_shapes.empty() && enc_io.input_shapes[0].size() == 2u)
                    ? std::vector<int64_t>{1, static_cast<int64_t>(ref_24k.size())}
                    : std::vector<int64_t>{1, 1, static_cast<int64_t>(ref_24k.size())};
                ein.f32 = ref_24k;
                if (run_onnx_session_multi(mimi_enc_path, {ein}, {}, ref_latents, &run_err) && !ref_latents.empty()) {
                    used_clone = true;
                }
            }
        }
    }

    const OnnxModelIoSpec flow_io = inspect_onnx_model_io(flow_path);
    if (!flow_io.valid || flow_io.input_names.empty()) {
        out_reason = "invalid pocket-tts flow_lm_main ONNX";
        return false;
    }

    std::vector<int64_t> tokens;
    if (!tok_json_path.empty()) {
        tokens = tokenize_bpe_json_text(req.text, tok_json_path, 512);
    }
    if (tokens.empty()) {
        tokens = kokoro_text_to_tokens(req.text, req.language);
    }

    // 2. Inspect flow_lm_main inputs to detect Flow-Matching Euler ODE state (`x`/`latent`, `t`/`time`, `past`/`state`).
    int tok_idx = -1;
    int latent_idx = -1;
    int time_idx = -1;
    int dt_idx = -1;
    int cond_idx = -1;
    std::vector<int> state_input_indices;

    for (size_t i = 0; i < flow_io.input_names.size(); ++i) {
        const std::string low = to_lower_ascii(flow_io.input_names[i]);
        if (is_state_input_name(low)) {
            state_input_indices.push_back(static_cast<int>(i));
        } else if (low == "t" || low == "s" || low.find("time") != std::string::npos || low == "step") {
            if (time_idx < 0) time_idx = static_cast<int>(i);
            else if (dt_idx < 0) dt_idx = static_cast<int>(i);
        } else if (low == "dt" || low.find("delta") != std::string::npos) {
            dt_idx = static_cast<int>(i);
        } else if (low == "x" || low.find("latent") != std::string::npos ||
                   low.find("noise") != std::string::npos || low.find("sequence") != std::string::npos) {
            if (latent_idx < 0) latent_idx = static_cast<int>(i);
        } else if (low.find("token") != std::string::npos || low.find("text") != std::string::npos || low.find("input_ids") != std::string::npos) {
            if (tok_idx < 0) tok_idx = static_cast<int>(i);
        } else if (low.find("cond") != std::string::npos || low.find("prompt") != std::string::npos ||
                   low.find("voice") != std::string::npos || low.find("speaker") != std::string::npos ||
                   low.find("embed") != std::string::npos) {
            if (cond_idx < 0) cond_idx = static_cast<int>(i);
        }
    }
    if (tok_idx < 0 && latent_idx != 0) tok_idx = 0;
    if (cond_idx < 0 && !ref_latents.empty()) {
        for (size_t i = 0; i < flow_io.input_names.size(); ++i) {
            const int ii = static_cast<int>(i);
            if (ii != tok_idx && ii != latent_idx && ii != time_idx && ii != dt_idx &&
                std::find(state_input_indices.begin(), state_input_indices.end(), ii) == state_input_indices.end()) {
                cond_idx = ii;
                break;
            }
        }
    }

    // Build initial flow-matching latent tensor `x` from deterministic Box-Muller Gaussian noise when needed.
    OnnxTensorData latent_x;
    if (latent_idx >= 0) {
        latent_x.name = flow_io.input_names[static_cast<size_t>(latent_idx)];
        latent_x.dtype = OnnxDType::Float32;
        const std::vector<int64_t> hint = (static_cast<size_t>(latent_idx) < flow_io.input_shapes.size())
            ? flow_io.input_shapes[static_cast<size_t>(latent_idx)]
            : std::vector<int64_t>{};
        const int64_t default_frames = std::clamp<int64_t>(static_cast<int64_t>(tokens.size() * 2u), 16, 256);
        if (!hint.empty()) {
            latent_x.shape = hint;
            for (size_t d = 0; d < latent_x.shape.size(); ++d) {
                if (latent_x.shape[d] <= 0) {
                    if (d == 0) latent_x.shape[d] = 1;
                    else if (d + 1u == latent_x.shape.size()) latent_x.shape[d] = 32;
                    else latent_x.shape[d] = default_frames;
                }
            }
        } else if (!ref_latents.empty() && !ref_latents[0].shape.empty()) {
            latent_x.shape = ref_latents[0].shape;
        } else {
            latent_x.shape = {1, default_frames, 32};
        }
        size_t n_lat = 1u;
        for (int64_t dim : latent_x.shape) n_lat *= static_cast<size_t>(std::max<int64_t>(1, dim));
        latent_x.f32.resize(n_lat, 0.0f);
        uint64_t rng = 0x506F636B65745454ULL; // Deterministic seed for reproducible flow ODE
        for (size_t k = 0; k < n_lat; k += 2u) {
            const double u1 = std::max(1e-12, splitmix64_unit_double(rng));
            const double u2 = splitmix64_unit_double(rng);
            const double rad = std::sqrt(-2.0 * std::log(u1));
            const double ang = 2.0 * kPi * u2;
            latent_x.f32[k] = static_cast<float>(rad * std::cos(ang));
            if (k + 1u < n_lat) {
                latent_x.f32[k + 1u] = static_cast<float>(rad * std::sin(ang));
            }
        }
    }

    // Initialize recurrent / KV-cache state tensors if declared by flow_lm_main.
    std::unordered_map<int, OnnxTensorData> state_tensors;
    for (int sidx : state_input_indices) {
        const std::vector<int64_t> sh = (static_cast<size_t>(sidx) < flow_io.input_shapes.size())
            ? flow_io.input_shapes[static_cast<size_t>(sidx)]
            : std::vector<int64_t>{};
        const bool is_kv = is_kv_past_input_name(to_lower_ascii(flow_io.input_names[static_cast<size_t>(sidx)]));
        state_tensors[sidx] = make_zero_initial_cache_tensor(flow_io.input_names[static_cast<size_t>(sidx)], sh, is_kv);
    }

    // Pair flow_lm_main state inputs to corresponding output slots for cross-step forwarding.
    std::vector<std::pair<int, int>> state_io_pairs;
    if (!state_input_indices.empty() && !flow_io.output_names.empty()) {
        std::vector<bool> out_used(flow_io.output_names.size(), false);
        for (int sidx : state_input_indices) {
            const int oidx = find_matching_present_output_idx(
                flow_io.input_names[static_cast<size_t>(sidx)], flow_io.output_names, out_used
            );
            if (oidx >= 0) {
                out_used[static_cast<size_t>(oidx)] = true;
                state_io_pairs.emplace_back(sidx, oidx);
            }
        }
    }

    // 3. Multi-step Flow-Matching Euler ODE integration (`kOdeSteps = 8`, `dt = 1/8`, `x += dt * v_t`).
    const bool run_ode_loop = (latent_idx >= 0 || time_idx >= 0);
    constexpr int kOdeSteps = 8;
    const int total_steps = run_ode_loop ? kOdeSteps : 1;
    const float dt = 1.0f / static_cast<float>(kOdeSteps);

    OnnxTensorData final_latent;
    for (int step = 0; step < total_steps; ++step) {
        const float t_val = static_cast<float>(step) * dt;
        std::vector<OnnxTensorData> flow_inputs;
        flow_inputs.reserve(flow_io.input_names.size());

        for (size_t i = 0; i < flow_io.input_names.size(); ++i) {
            const int ii = static_cast<int>(i);
            const std::string& in_name = flow_io.input_names[i];
            if (ii == tok_idx) {
                OnnxTensorData tok_t;
                tok_t.name = in_name;
                tok_t.dtype = OnnxDType::Int64;
                tok_t.shape = {1, static_cast<int64_t>(tokens.size())};
                tok_t.i64 = tokens;
                flow_inputs.push_back(std::move(tok_t));
            } else if (ii == latent_idx) {
                flow_inputs.push_back(latent_x);
            } else if (ii == time_idx) {
                OnnxTensorData tt;
                tt.name = in_name;
                tt.dtype = OnnxDType::Float32;
                const std::vector<int64_t> sh = (i < flow_io.input_shapes.size()) ? flow_io.input_shapes[i] : std::vector<int64_t>{};
                tt.shape = (sh.size() == 2u) ? std::vector<int64_t>{1, 1} : std::vector<int64_t>{1};
                tt.f32 = {t_val};
                flow_inputs.push_back(std::move(tt));
            } else if (ii == dt_idx) {
                OnnxTensorData dtt;
                dtt.name = in_name;
                dtt.dtype = OnnxDType::Float32;
                const std::vector<int64_t> sh = (i < flow_io.input_shapes.size()) ? flow_io.input_shapes[i] : std::vector<int64_t>{};
                dtt.shape = (sh.size() == 2u) ? std::vector<int64_t>{1, 1} : std::vector<int64_t>{1};
                dtt.f32 = {dt};
                flow_inputs.push_back(std::move(dtt));
            } else if (ii == cond_idx && !ref_latents.empty()) {
                OnnxTensorData cond = ref_latents[0];
                cond.name = in_name;
                flow_inputs.push_back(std::move(cond));
            } else if (auto sit = state_tensors.find(ii); sit != state_tensors.end()) {
                flow_inputs.push_back(sit->second);
            }
        }

        std::vector<OnnxTensorData> flow_outs;
        if (!run_onnx_session_multi(flow_path, flow_inputs, {}, flow_outs, &run_err) || flow_outs.empty()) {
            out_reason = "pocket-tts flow_lm_main ODE step " + std::to_string(step) + " failed: " + run_err;
            return false;
        }

        // Forward updated state / KV-cache outputs to next ODE step.
        for (const auto& [sidx, oidx] : state_io_pairs) {
            if (oidx >= 0 && static_cast<size_t>(oidx) < flow_outs.size()) {
                OnnxTensorData next_st = flow_outs[static_cast<size_t>(oidx)];
                next_st.name = flow_io.input_names[static_cast<size_t>(sidx)];
                state_tensors[sidx] = std::move(next_st);
            }
        }

        if (run_ode_loop && latent_idx >= 0) {
            const std::vector<float> v_t = extract_tensor_floats(flow_outs[0]);
            if (v_t.size() == latent_x.f32.size()) {
                for (size_t k = 0; k < latent_x.f32.size(); ++k) {
                    if (std::isfinite(v_t[k])) {
                        latent_x.f32[k] += dt * v_t[k];
                    }
                }
                final_latent = latent_x;
            } else {
                final_latent = flow_outs[0];
            }
        } else {
            final_latent = flow_outs[0];
        }
    }

    // 4. Decode final latent via mimi_decoder -> 24kHz PCM -> 48kHz stereo WAV.
    const OnnxModelIoSpec dec_io = inspect_onnx_model_io(mimi_dec_path);
    if (!dec_io.valid || dec_io.input_names.empty()) {
        out_reason = "invalid pocket-tts mimi_decoder ONNX";
        return false;
    }
    OnnxTensorData din = std::move(final_latent);
    din.name = dec_io.input_names[0];
    std::vector<OnnxTensorData> dec_outs;
    if (!run_onnx_session_multi(mimi_dec_path, {din}, {}, dec_outs, &run_err) || dec_outs.empty()) {
        out_reason = "pocket-tts mimi_decoder run failed: " + run_err;
        return false;
    }

    const std::vector<float> wav_24k = extract_tensor_floats(dec_outs[0]);
    if (wav_24k.empty()) {
        out_reason = "pocket-tts mimi_decoder produced empty waveform";
        return false;
    }

    return finalize_and_write_neural_wav(
        req, wav_24k, "pocket_onnx", used_clone ? "pocket_clone" : "pocket_default",
        "pocket-tts ONNX (8-step Flow-Matching ODE)", used_clone, out_result
    );
}

// ============================================================================
// GPT-2 ByteLevel Unicode Mapping Helper for HF `tokenizer.json`
// ============================================================================

const std::array<std::string, 256>& gpt2_byte_to_utf8_table() {
    static const std::array<std::string, 256> kTable = []() {
        std::array<std::string, 256> tbl{};
        std::array<bool, 256> direct{};
        for (int b = 0x21; b <= 0x7E; ++b) direct[static_cast<size_t>(b)] = true;
        for (int b = 0xA1; b <= 0xAC; ++b) direct[static_cast<size_t>(b)] = true;
        for (int b = 0xAE; b <= 0xFF; ++b) direct[static_cast<size_t>(b)] = true;

        uint32_t extra = 0;
        for (int b = 0; b < 256; ++b) {
            const uint32_t cp = direct[static_cast<size_t>(b)]
                ? static_cast<uint32_t>(b)
                : (256u + extra++);
            append_utf8_cp(tbl[static_cast<size_t>(b)], cp);
        }
        return tbl;
    }();
    return kTable;
}

} // namespace

// ============================================================================
// Public Autoregressive BPE Tokenizer, Nucleus Sampler & KV-Cache Decode Loop
// ============================================================================

std::vector<int64_t> tokenize_bpe_json_text(
    const std::string& text,
    const std::string& tokenizer_json_path,
    int max_tokens
) {
    std::vector<int64_t> result;
    if (text.empty() || tokenizer_json_path.empty() || max_tokens <= 0) {
        return result;
    }

    nlohmann::json root;
    try {
        std::ifstream ifs(utf8_to_path(tokenizer_json_path), std::ios::binary);
        if (!ifs) return result;
        root = nlohmann::json::parse(ifs);
    } catch (...) {
        return result;
    }
    if (!root.is_object() || !root.contains("model") || !root["model"].is_object()) {
        return result;
    }

    const auto& model = root["model"];
    std::unordered_map<std::string, int64_t> vocab;
    if (model.contains("vocab")) {
        const auto& v = model["vocab"];
        if (v.is_object()) {
            vocab.reserve(v.size() + 32u);
            for (auto it = v.begin(); it != v.end(); ++it) {
                if (it.value().is_number_integer()) {
                    vocab[it.key()] = it.value().get<int64_t>();
                }
            }
        } else if (v.is_array()) {
            vocab.reserve(v.size() + 32u);
            for (size_t idx = 0; idx < v.size(); ++idx) {
                if (v[idx].is_array() && !v[idx].empty() && v[idx][0].is_string()) {
                    vocab[v[idx][0].get<std::string>()] = static_cast<int64_t>(idx);
                } else if (v[idx].is_string()) {
                    vocab[v[idx].get<std::string>()] = static_cast<int64_t>(idx);
                }
            }
        }
    }

    std::vector<std::pair<std::string, int64_t>> special_tokens;
    if (root.contains("added_tokens") && root["added_tokens"].is_array()) {
        for (const auto& at : root["added_tokens"]) {
            if (!at.is_object()) continue;
            if (at.contains("content") && at["content"].is_string() &&
                at.contains("id") && at["id"].is_number_integer()) {
                const std::string content = at["content"].get<std::string>();
                const int64_t tid = at["id"].get<int64_t>();
                if (!content.empty()) {
                    vocab[content] = tid;
                    special_tokens.emplace_back(content, tid);
                }
            }
        }
    }
    if (vocab.empty()) return result;

    // Sort explicit added/special tokens longest-first so multi-char markers (e.g. `[laugh]`) match cleanly.
    std::sort(special_tokens.begin(), special_tokens.end(), [](const auto& a, const auto& b) {
        return a.first.size() > b.first.size();
    });

    std::unordered_map<std::string, int> merge_ranks;
    if (model.contains("merges") && model["merges"].is_array()) {
        const auto& merges = model["merges"];
        merge_ranks.reserve(merges.size());
        int rank = 0;
        for (const auto& m : merges) {
            std::string left, right;
            if (m.is_string()) {
                const std::string s = m.get<std::string>();
                const size_t sp = s.find(' ');
                if (sp != std::string::npos && sp > 0 && sp + 1u < s.size()) {
                    left = s.substr(0, sp);
                    right = s.substr(sp + 1u);
                }
            } else if (m.is_array() && m.size() >= 2u && m[0].is_string() && m[1].is_string()) {
                left = m[0].get<std::string>();
                right = m[1].get<std::string>();
            }
            if (!left.empty() && !right.empty()) {
                merge_ranks.emplace(left + "\x1F" + right, rank++);
            }
        }
    }

    // Detect pre-tokenizer convention (ByteLevel `Ġ` vs SentencePiece Metaspace `▁` vs direct).
    bool uses_byte_level = false;
    bool uses_metaspace = false;
    auto inspect_pretok = [&](const nlohmann::json& pt, auto&& self) -> void {
        if (!pt.is_object()) return;
        const std::string tp = pt.value("type", "");
        if (tp == "ByteLevel") uses_byte_level = true;
        else if (tp == "Metaspace") uses_metaspace = true;
        if (pt.contains("pretokenizers") && pt["pretokenizers"].is_array()) {
            for (const auto& sub : pt["pretokenizers"]) self(sub, self);
        }
    };
    if (root.contains("pre_tokenizer")) {
        inspect_pretok(root["pre_tokenizer"], inspect_pretok);
    }
    if (!uses_byte_level && !uses_metaspace) {
        if (vocab.count("\xC4\xA0") > 0) uses_byte_level = true;
        else if (vocab.count("\xE2\x96\x81") > 0) uses_metaspace = true;
    }

    int64_t unk_id = -1;
    if (model.contains("unk_token") && model["unk_token"].is_string()) {
        if (auto it = vocab.find(model["unk_token"].get<std::string>()); it != vocab.end()) {
            unk_id = it->second;
        }
    }
    if (unk_id < 0) {
        for (const char* u : {"<unk>", "[UNK]", "<|unk|>"}) {
            if (auto it = vocab.find(u); it != vocab.end()) {
                unk_id = it->second;
                break;
            }
        }
    }

    const size_t cap = static_cast<size_t>(max_tokens);
    auto push_tok = [&](int64_t tid) {
        if (result.size() < cap) result.push_back(tid);
    };

    auto lookup_byte_fallback = [&](unsigned char b, int64_t& out_id) -> bool {
        static constexpr char kHex[] = "0123456789ABCDEF";
        std::string key = "<0x00>";
        key[3] = kHex[(b >> 4) & 0x0Fu];
        key[4] = kHex[b & 0x0Fu];
        if (auto it = vocab.find(key); it != vocab.end()) {
            out_id = it->second;
            return true;
        }
        return false;
    };

    auto encode_plain_segment = [&](const std::string& seg) {
        if (seg.empty() || result.size() >= cap) return;

        if (!merge_ranks.empty()) {
            // Pre-split into word pieces preserving leading whitespace attachment for ByteLevel / Metaspace BPE.
            std::vector<std::string> pieces;
            size_t i = 0;
            while (i < seg.size()) {
                std::string piece;
                if (seg[i] == ' ' || seg[i] == '\t' || seg[i] == '\n' || seg[i] == '\r') {
                    piece.push_back(seg[i++]);
                    while (i < seg.size() && std::isalnum(static_cast<unsigned char>(seg[i]))) {
                        piece.push_back(seg[i++]);
                    }
                } else if (std::isalnum(static_cast<unsigned char>(seg[i]))) {
                    while (i < seg.size() && std::isalnum(static_cast<unsigned char>(seg[i]))) {
                        piece.push_back(seg[i++]);
                    }
                } else {
                    const unsigned char b0 = static_cast<unsigned char>(seg[i]);
                    size_t clen = 1u;
                    if ((b0 & 0xE0u) == 0xC0u) clen = 2u;
                    else if ((b0 & 0xF0u) == 0xE0u) clen = 3u;
                    else if ((b0 & 0xF8u) == 0xF0u) clen = 4u;
                    clen = std::min(clen, seg.size() - i);
                    piece.assign(seg.data() + i, clen);
                    i += clen;
                }
                if (!piece.empty()) pieces.push_back(std::move(piece));
            }

            const auto& byte_tbl = gpt2_byte_to_utf8_table();
            for (const auto& piece : pieces) {
                if (result.size() >= cap) break;
                std::vector<std::string> syms;
                if (uses_byte_level) {
                    syms.reserve(piece.size());
                    for (unsigned char b : piece) {
                        syms.push_back(byte_tbl[b]);
                    }
                } else {
                    const auto cps = decode_utf8_codepoints(piece);
                    syms.reserve(cps.size());
                    for (uint32_t cp : cps) {
                        if (uses_metaspace && cp == ' ') {
                            syms.emplace_back("\xE2\x96\x81");
                        } else {
                            std::string ch;
                            append_utf8_cp(ch, cp);
                            syms.push_back(std::move(ch));
                        }
                    }
                }

                // Iterative greedy lowest-rank BPE merge loop.
                while (syms.size() >= 2u) {
                    int best_rank = std::numeric_limits<int>::max();
                    size_t best_idx = syms.size();
                    for (size_t k = 0; k + 1u < syms.size(); ++k) {
                        const auto it = merge_ranks.find(syms[k] + "\x1F" + syms[k + 1u]);
                        if (it != merge_ranks.end() && it->second < best_rank) {
                            best_rank = it->second;
                            best_idx = k;
                        }
                    }
                    if (best_idx >= syms.size()) break;

                    const std::string target_l = syms[best_idx];
                    const std::string target_r = syms[best_idx + 1u];
                    const std::string merged = target_l + target_r;
                    std::vector<std::string> next_syms;
                    next_syms.reserve(syms.size());
                    size_t k = 0;
                    while (k < syms.size()) {
                        if (k + 1u < syms.size() && syms[k] == target_l && syms[k + 1u] == target_r) {
                            next_syms.push_back(merged);
                            k += 2u;
                        } else {
                            next_syms.push_back(std::move(syms[k]));
                            ++k;
                        }
                    }
                    syms.swap(next_syms);
                }

                for (const auto& sym : syms) {
                    if (result.size() >= cap) break;
                    if (auto it = vocab.find(sym); it != vocab.end()) {
                        push_tok(it->second);
                    } else {
                        bool emitted = false;
                        for (unsigned char b : sym) {
                            int64_t bid = -1;
                            if (lookup_byte_fallback(b, bid)) {
                                push_tok(bid);
                                emitted = true;
                            }
                        }
                        if (!emitted && unk_id >= 0) {
                            push_tok(unk_id);
                        }
                    }
                }
            }
            return;
        }

        // Unigram / WordPiece / Char-level greedy longest-prefix match when `merges` is empty.
        std::string norm;
        if (uses_metaspace) {
            norm.reserve(seg.size() + 8u);
            norm += "\xE2\x96\x81";
            for (char c : seg) {
                if (c == ' ') norm += "\xE2\x96\x81";
                else norm.push_back(c);
            }
        } else {
            norm = seg;
        }

        size_t pos = 0;
        while (pos < norm.size() && result.size() < cap) {
            const size_t max_len = std::min<size_t>(32u, norm.size() - pos);
            size_t matched_len = 0;
            int64_t matched_id = -1;
            for (size_t len = max_len; len >= 1u; --len) {
                auto it = vocab.find(norm.substr(pos, len));
                if (it != vocab.end()) {
                    matched_len = len;
                    matched_id = it->second;
                    break;
                }
            }
            if (matched_len > 0) {
                push_tok(matched_id);
                pos += matched_len;
            } else {
                const unsigned char b0 = static_cast<unsigned char>(norm[pos]);
                int64_t bid = -1;
                if (lookup_byte_fallback(b0, bid)) {
                    push_tok(bid);
                } else if (unk_id >= 0) {
                    push_tok(unk_id);
                }
                size_t step = 1u;
                if ((b0 & 0xE0u) == 0xC0u) step = 2u;
                else if ((b0 & 0xF0u) == 0xE0u) step = 3u;
                else if ((b0 & 0xF8u) == 0xF0u) step = 4u;
                pos += std::min(step, norm.size() - pos);
            }
        }
    };

    // Split around explicit special tokens first, then BPE/Unigram encode each plain span.
    size_t cursor = 0;
    size_t plain_start = 0;
    while (cursor < text.size() && result.size() < cap) {
        bool matched_special = false;
        for (const auto& [st_str, st_id] : special_tokens) {
            if (cursor + st_str.size() <= text.size() &&
                text.compare(cursor, st_str.size(), st_str) == 0) {
                if (cursor > plain_start) {
                    encode_plain_segment(text.substr(plain_start, cursor - plain_start));
                }
                push_tok(st_id);
                cursor += st_str.size();
                plain_start = cursor;
                matched_special = true;
                break;
            }
        }
        if (!matched_special) {
            ++cursor;
        }
    }
    if (plain_start < text.size() && result.size() < cap) {
        encode_plain_segment(text.substr(plain_start));
    }

    return result;
}

int64_t sample_next_token_logits(
    const std::vector<float>& logits,
    const std::vector<int64_t>& history_tokens,
    const AutoregressiveSampleConfig& cfg,
    uint64_t& rng_state
) {
    if (logits.empty()) return cfg.eos_token_id;
    const size_t vocab_size = logits.size();

    std::vector<float> scores(vocab_size, -1e30f);
    for (size_t i = 0; i < vocab_size; ++i) {
        scores[i] = std::isfinite(logits[i]) ? logits[i] : -1e30f;
    }

    // 1. Standard HuggingFace RepetitionPenalty applied once per unique history token.
    if (std::isfinite(cfg.repetition_penalty) && cfg.repetition_penalty > 1.0f + 1e-6f && !history_tokens.empty()) {
        std::unordered_set<int64_t> seen;
        seen.reserve(history_tokens.size());
        const float rp = cfg.repetition_penalty;
        for (int64_t tid : history_tokens) {
            if (tid >= 0 && static_cast<size_t>(tid) < vocab_size && seen.insert(tid).second) {
                float& sc = scores[static_cast<size_t>(tid)];
                sc = (sc > 0.0f) ? (sc / rp) : (sc * rp);
            }
        }
    }

    // 2. Deterministic greedy argmax when temperature <= 0.
    if (!std::isfinite(cfg.temperature) || cfg.temperature <= 1e-5f) {
        size_t best_i = 0;
        float best_v = scores[0];
        for (size_t i = 1u; i < vocab_size; ++i) {
            if (scores[i] > best_v) {
                best_v = scores[i];
                best_i = i;
            }
        }
        return static_cast<int64_t>(best_i);
    }

    // 3. Temperature scaling & numerically stable softmax.
    const double inv_temp = 1.0 / static_cast<double>(cfg.temperature);
    double max_s = -1e300;
    for (size_t i = 0; i < vocab_size; ++i) {
        const double scaled = static_cast<double>(scores[i]) * inv_temp;
        if (scaled > max_s) max_s = scaled;
    }

    std::vector<std::pair<double, int64_t>> candidates;
    candidates.reserve(std::min<size_t>(vocab_size, 4096u));
    double sum_exp = 0.0;
    for (size_t i = 0; i < vocab_size; ++i) {
        const double d = static_cast<double>(scores[i]) * inv_temp - max_s;
        if (d < -40.0) continue; // exp(-40) < 4.3e-18, negligible for sampling
        const double e = std::exp(d);
        sum_exp += e;
        candidates.emplace_back(e, static_cast<int64_t>(i));
    }
    if (candidates.empty() || sum_exp <= 0.0) {
        return 0;
    }

    const double inv_sum = 1.0 / sum_exp;
    for (auto& kv : candidates) kv.first *= inv_sum;

    // 4. Top-p (nucleus) truncation & renormalization.
    std::sort(candidates.begin(), candidates.end(), [](const auto& a, const auto& b) {
        if (a.first != b.first) return a.first > b.first;
        return a.second < b.second;
    });

    const double p_thresh = std::isfinite(cfg.top_p) ? std::clamp(static_cast<double>(cfg.top_p), 1e-4, 1.0) : 1.0;
    double kept_sum = 0.0;
    size_t keep_count = 0;
    for (size_t i = 0; i < candidates.size(); ++i) {
        kept_sum += candidates[i].first;
        ++keep_count;
        if (kept_sum >= p_thresh) break;
    }
    if (keep_count == 0) keep_count = 1u;

    if (rng_state == 0ULL) {
        rng_state = (cfg.seed != 0u) ? static_cast<uint64_t>(cfg.seed) : 0x9E3779B97F4A7C15ULL;
    }
    const double u = splitmix64_unit_double(rng_state) * kept_sum;

    double cdf = 0.0;
    for (size_t i = 0; i < keep_count; ++i) {
        cdf += candidates[i].first;
        if (u <= cdf || i + 1u == keep_count) {
            return candidates[i].second;
        }
    }
    return candidates[0].second;
}

AutoregressiveLoopResult run_autoregressive_kv_decode_loop(
    const std::string& lm_onnx_path,
    const std::vector<OnnxTensorData>& initial_step_inputs,
    const std::string& token_input_name,
    const std::string& embed_onnx_path,
    const AutoregressiveSampleConfig& cfg
) {
    AutoregressiveLoopResult res;
    if (lm_onnx_path.empty()) {
        res.error = "Empty language_model ONNX path.";
        return res;
    }
    if (!onnx_runtime_available()) {
        res.error = "ONNX Runtime is unavailable.";
        return res;
    }

    const OnnxModelIoSpec lm_io = inspect_onnx_model_io(lm_onnx_path);
    if (!lm_io.valid || lm_io.input_names.empty() || lm_io.output_names.empty()) {
        res.error = lm_io.error.empty() ? ("Failed to inspect LM ONNX model: " + lm_onnx_path) : lm_io.error;
        return res;
    }

    // Optional embed_tokens ONNX for converting sampled token ID -> next-step `inputs_embeds`.
    OnnxModelIoSpec emb_io;
    const bool use_embed_model = !embed_onnx_path.empty();
    if (use_embed_model) {
        emb_io = inspect_onnx_model_io(embed_onnx_path);
        if (!emb_io.valid || emb_io.input_names.empty() || emb_io.output_names.empty()) {
            res.error = emb_io.error.empty() ? ("Failed to inspect embed_tokens ONNX: " + embed_onnx_path) : emb_io.error;
            return res;
        }
    }

    // Index caller-provided initial tensors by name.
    std::unordered_map<std::string, OnnxTensorData> init_by_name;
    for (const auto& t : initial_step_inputs) {
        if (!t.name.empty()) init_by_name[t.name] = t;
    }

    // Identify primary token/embed input, attention_mask, position_ids, and all past_key_values.* inputs.
    int main_in_idx = -1;
    int attn_mask_idx = -1;
    int pos_ids_idx = -1;
    std::vector<int> past_in_indices;

    for (size_t i = 0; i < lm_io.input_names.size(); ++i) {
        const std::string& name = lm_io.input_names[i];
        const std::string low = to_lower_ascii(name);
        if (!token_input_name.empty() && name == token_input_name) {
            main_in_idx = static_cast<int>(i);
        } else if (is_kv_past_input_name(low)) {
            past_in_indices.push_back(static_cast<int>(i));
        } else if (low.find("attention_mask") != std::string::npos || low.find("attn_mask") != std::string::npos) {
            attn_mask_idx = static_cast<int>(i);
        } else if (low.find("position_ids") != std::string::npos || low.find("pos_ids") != std::string::npos ||
                   low.find("cache_position") != std::string::npos) {
            pos_ids_idx = static_cast<int>(i);
        }
    }
    if (main_in_idx < 0) {
        for (size_t i = 0; i < lm_io.input_names.size(); ++i) {
            const std::string low = to_lower_ascii(lm_io.input_names[i]);
            if (low.find("inputs_embeds") != std::string::npos || low.find("input_ids") != std::string::npos ||
                low.find("tokens") != std::string::npos || low.find("embed") != std::string::npos) {
                main_in_idx = static_cast<int>(i);
                break;
            }
        }
    }
    if (main_in_idx < 0) {
        for (size_t i = 0; i < lm_io.input_names.size(); ++i) {
            const int ii = static_cast<int>(i);
            if (ii != attn_mask_idx && ii != pos_ids_idx &&
                std::find(past_in_indices.begin(), past_in_indices.end(), ii) == past_in_indices.end()) {
                main_in_idx = ii;
                break;
            }
        }
    }

    // Identify logits output and pair each `past_key_values.*` input to its `present.*` output.
    int logits_out_idx = -1;
    for (size_t oi = 0; oi < lm_io.output_names.size(); ++oi) {
        const std::string low = to_lower_ascii(lm_io.output_names[oi]);
        if (low.find("logits") != std::string::npos) {
            logits_out_idx = static_cast<int>(oi);
            break;
        }
    }
    if (logits_out_idx < 0) {
        for (size_t oi = 0; oi < lm_io.output_names.size(); ++oi) {
            if (!is_kv_present_output_name(to_lower_ascii(lm_io.output_names[oi]))) {
                logits_out_idx = static_cast<int>(oi);
                break;
            }
        }
    }
    if (logits_out_idx < 0) logits_out_idx = 0;

    std::vector<bool> out_used(lm_io.output_names.size(), false);
    out_used[static_cast<size_t>(logits_out_idx)] = true;
    std::vector<std::pair<int, int>> kv_pairs;
    kv_pairs.reserve(past_in_indices.size());
    std::vector<int> unmatched_past;

    for (int pidx : past_in_indices) {
        const int oidx = find_matching_present_output_idx(
            lm_io.input_names[static_cast<size_t>(pidx)], lm_io.output_names, out_used
        );
        if (oidx >= 0) {
            out_used[static_cast<size_t>(oidx)] = true;
            kv_pairs.emplace_back(pidx, oidx);
        } else {
            unmatched_past.push_back(pidx);
        }
    }
    // Positional fallback pairing for any remaining `past` <-> `present` outputs.
    for (int pidx : unmatched_past) {
        for (size_t oi = 0; oi < lm_io.output_names.size(); ++oi) {
            if (!out_used[oi] && is_kv_present_output_name(to_lower_ascii(lm_io.output_names[oi]))) {
                out_used[oi] = true;
                kv_pairs.emplace_back(pidx, static_cast<int>(oi));
                break;
            }
        }
    }

    // Build initial input list ordered by model input signature.
    std::vector<OnnxTensorData> cur_inputs;
    cur_inputs.reserve(lm_io.input_names.size());
    std::vector<int> model_in_to_cur_slot(lm_io.input_names.size(), -1);

    for (size_t i = 0; i < lm_io.input_names.size(); ++i) {
        const std::string& name = lm_io.input_names[i];
        if (auto it = init_by_name.find(name); it != init_by_name.end()) {
            model_in_to_cur_slot[i] = static_cast<int>(cur_inputs.size());
            cur_inputs.push_back(it->second);
        } else if (std::find(past_in_indices.begin(), past_in_indices.end(), static_cast<int>(i)) != past_in_indices.end()) {
            const std::vector<int64_t> sh = (i < lm_io.input_shapes.size()) ? lm_io.input_shapes[i] : std::vector<int64_t>{};
            model_in_to_cur_slot[i] = static_cast<int>(cur_inputs.size());
            cur_inputs.push_back(make_zero_initial_cache_tensor(name, sh, true));
        }
    }

    // Determine initial sequence length & next position_id for autoregressive step updates.
    int64_t total_seq_len = 1;
    if (attn_mask_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(attn_mask_idx)] >= 0) {
        const auto& am = cur_inputs[static_cast<size_t>(model_in_to_cur_slot[static_cast<size_t>(attn_mask_idx)])];
        if (!am.shape.empty() && am.shape.back() > 0) total_seq_len = am.shape.back();
    } else if (main_in_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(main_in_idx)] >= 0) {
        const auto& mt = cur_inputs[static_cast<size_t>(model_in_to_cur_slot[static_cast<size_t>(main_in_idx)])];
        if (mt.shape.size() >= 2u && mt.shape[1] > 0) total_seq_len = mt.shape[1];
        else if (mt.shape.size() == 1u && mt.shape[0] > 0) total_seq_len = mt.shape[0];
    }

    int64_t next_pos = total_seq_len;
    size_t pos_rank = 2u;
    OnnxDType pos_dtype = OnnxDType::Int64;
    if (pos_ids_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(pos_ids_idx)] >= 0) {
        const auto& pt = cur_inputs[static_cast<size_t>(model_in_to_cur_slot[static_cast<size_t>(pos_ids_idx)])];
        pos_rank = pt.shape.empty() ? 1u : pt.shape.size();
        pos_dtype = pt.dtype;
        if (pt.dtype == OnnxDType::Int64 && !pt.i64.empty()) {
            next_pos = pt.i64.back() + 1;
        } else if (pt.dtype == OnnxDType::Int32 && !pt.i32.empty()) {
            next_pos = static_cast<int64_t>(pt.i32.back()) + 1;
        }
    }

    size_t main_rank = 2u;
    OnnxDType main_dtype = OnnxDType::Int64;
    if (main_in_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(main_in_idx)] >= 0) {
        const auto& mt = cur_inputs[static_cast<size_t>(model_in_to_cur_slot[static_cast<size_t>(main_in_idx)])];
        main_rank = mt.shape.empty() ? 2u : mt.shape.size();
        main_dtype = mt.dtype;
    }

    const int max_steps = std::clamp(cfg.max_new_tokens, 1, 4096);
    uint64_t rng_state = (cfg.seed != 0u) ? static_cast<uint64_t>(cfg.seed) : 0x9E3779B97F4A7C15ULL;
    res.generated_tokens.reserve(static_cast<size_t>(std::min(max_steps, 512)));

    for (int step = 0; step < max_steps; ++step) {
        std::vector<OnnxTensorData> step_outputs;
        std::string run_err;
        if (!run_onnx_session_multi(lm_onnx_path, cur_inputs, {}, step_outputs, &run_err) ||
            static_cast<size_t>(logits_out_idx) >= step_outputs.size()) {
            res.error = run_err.empty() ? "Autoregressive LM step returned no logits output." : run_err;
            return res;
        }
        res.steps_executed = step + 1;

        // Extract last-step logits vector (supports [B, S, V], [B, V], and [V] in FP32 or FP16).
        const OnnxTensorData& logits_t = step_outputs[static_cast<size_t>(logits_out_idx)];
        const std::vector<float> flat_logits = extract_tensor_floats(logits_t);
        if (flat_logits.empty()) {
            res.error = "LM logits tensor has unsupported dtype or zero elements.";
            return res;
        }
        size_t vocab_dim = flat_logits.size();
        if (!logits_t.shape.empty() && logits_t.shape.back() > 0) {
            vocab_dim = static_cast<size_t>(logits_t.shape.back());
        }
        if (vocab_dim == 0 || vocab_dim > flat_logits.size()) {
            res.error = "LM logits last dimension is invalid.";
            return res;
        }
        const size_t last_off = flat_logits.size() - vocab_dim;
        std::vector<float> last_logits(flat_logits.begin() + static_cast<ptrdiff_t>(last_off), flat_logits.end());

        const int64_t next_tok = sample_next_token_logits(last_logits, res.generated_tokens, cfg, rng_state);
        if (cfg.eos_token_id >= 0 && next_tok == cfg.eos_token_id) {
            res.stopped_by_eos = true;
            res.ok = true;
            return res;
        }
        res.generated_tokens.push_back(next_tok);

        if (step + 1 >= max_steps) {
            res.ok = true;
            return res;
        }

        // Update all `past_key_values.*` slots from `present.*` outputs.
        for (const auto& [pidx, oidx] : kv_pairs) {
            const int cslot = model_in_to_cur_slot[static_cast<size_t>(pidx)];
            if (cslot >= 0 && static_cast<size_t>(oidx) < step_outputs.size()) {
                OnnxTensorData next_kv = std::move(step_outputs[static_cast<size_t>(oidx)]);
                next_kv.name = lm_io.input_names[static_cast<size_t>(pidx)];
                cur_inputs[static_cast<size_t>(cslot)] = std::move(next_kv);
            }
        }

        // Update primary token / embed input to the newly sampled single-step token.
        if (main_in_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(main_in_idx)] >= 0) {
            const int mslot = model_in_to_cur_slot[static_cast<size_t>(main_in_idx)];
            if (use_embed_model && (main_dtype == OnnxDType::Float32 || main_dtype == OnnxDType::Float16)) {
                OnnxTensorData ein;
                ein.name = emb_io.input_names[0];
                ein.dtype = OnnxDType::Int64;
                ein.shape = {1, 1};
                ein.i64 = {next_tok};
                std::vector<OnnxTensorData> eouts;
                std::string emb_err;
                if (!run_onnx_session_multi(embed_onnx_path, {ein}, {}, eouts, &emb_err) || eouts.empty()) {
                    res.error = "Autoregressive embed_tokens step failed: " + emb_err;
                    return res;
                }
                OnnxTensorData next_emb = std::move(eouts[0]);
                next_emb.name = lm_io.input_names[static_cast<size_t>(main_in_idx)];
                cur_inputs[static_cast<size_t>(mslot)] = std::move(next_emb);
            } else {
                OnnxTensorData next_tok_t;
                next_tok_t.name = lm_io.input_names[static_cast<size_t>(main_in_idx)];
                next_tok_t.shape = (main_rank == 1u) ? std::vector<int64_t>{1} : std::vector<int64_t>{1, 1};
                if (main_dtype == OnnxDType::Int32) {
                    next_tok_t.dtype = OnnxDType::Int32;
                    next_tok_t.i32 = {static_cast<int32_t>(next_tok)};
                } else {
                    next_tok_t.dtype = OnnxDType::Int64;
                    next_tok_t.i64 = {next_tok};
                }
                cur_inputs[static_cast<size_t>(mslot)] = std::move(next_tok_t);
            }
        }

        // Grow `attention_mask` by 1 token along the sequence dimension.
        ++total_seq_len;
        if (attn_mask_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(attn_mask_idx)] >= 0) {
            auto& am = cur_inputs[static_cast<size_t>(model_in_to_cur_slot[static_cast<size_t>(attn_mask_idx)])];
            if (am.shape.size() == 1u) {
                am.shape = {total_seq_len};
            } else {
                am.shape = {1, total_seq_len};
            }
            if (am.dtype == OnnxDType::Int32) {
                am.i32.assign(static_cast<size_t>(total_seq_len), 1);
            } else if (am.dtype == OnnxDType::Float32) {
                am.f32.assign(static_cast<size_t>(total_seq_len), 1.0f);
            } else {
                am.dtype = OnnxDType::Int64;
                am.i64.assign(static_cast<size_t>(total_seq_len), 1);
            }
        }

        // Advance `position_ids` / `cache_position` to single-step `{next_pos}`.
        if (pos_ids_idx >= 0 && model_in_to_cur_slot[static_cast<size_t>(pos_ids_idx)] >= 0) {
            auto& pt = cur_inputs[static_cast<size_t>(model_in_to_cur_slot[static_cast<size_t>(pos_ids_idx)])];
            pt.shape = (pos_rank == 1u) ? std::vector<int64_t>{1} : std::vector<int64_t>{1, 1};
            if (pos_dtype == OnnxDType::Int32) {
                pt.dtype = OnnxDType::Int32;
                pt.i32 = {static_cast<int32_t>(next_pos)};
            } else {
                pt.dtype = OnnxDType::Int64;
                pt.i64 = {next_pos};
            }
            ++next_pos;
        }
    }

    res.ok = true;
    return res;
}

std::vector<int64_t> kokoro_text_to_tokens(const std::string& text, const std::string& language) {
    std::vector<int64_t> tokens;
    tokens.push_back(0); // Leading PAD token

    const std::string ipa = text_to_ipa_string(text, language);
    const auto cps = decode_utf8_codepoints(ipa);
    const auto& vocab = kokoro_ipa_vocab();

    for (uint32_t cp : cps) {
        if (tokens.size() >= 1u + kKokoroMaxBodyTokens) break;
        if (auto it = vocab.find(cp); it != vocab.end()) {
            tokens.push_back(it->second);
        }
    }
    tokens.push_back(0); // Trailing PAD token (total size strictly <= 510)
    return tokens;
}

std::vector<TtsVoiceInfo> list_kokoro_voices() {
    return kokoro_voice_catalog_static();
}

bool run_neural_tts_synthesize(
    const SpeechSynthesisRequest& req,
    SpeechSynthesisResult& out_result,
    bool* out_model_missing
) {
    out_result = {};
    out_result.out_wav_path = req.out_wav_path;
    if (out_model_missing) *out_model_missing = false;

    if (req.text.empty() || req.out_wav_path.empty()) {
        out_result.error = "Neural TTS requires non-empty text and out_wav_path.";
        return false;
    }

    const std::string eng = to_lower_ascii(trim_ascii(req.engine));
    if (eng == "sapi5" || eng == "formant" || eng == "formant_fallback") {
        return false;
    }

    bool missing = false;
    std::string reason;

    // 1. Zero-shot neural cloning path when explicit `chatterbox` or `auto` with `clone_ref_audio_path`.
    //    Never fall through to non-cloning Kokoro when a clone reference clip was supplied: instead return
    //    false so `speech_synthesizer.cpp` executes its Few-shot YIN F0/LPC voice cloning fallback cleanly.
    if (eng == "chatterbox" || ((eng.empty() || eng == "auto") && !req.clone_ref_audio_path.empty())) {
        if (try_run_chatterbox_onnx(req, out_result, missing, reason)) {
            return true;
        }
        if (eng == "chatterbox") {
            if (out_model_missing) *out_model_missing = missing;
            out_result.backend_note = "fallback_sapi5: " + (reason.empty() ? std::string("chatterbox-turbo-onnx not installed") : reason);
            return false;
        }
        bool pocket_missing = false;
        std::string pocket_reason;
        if (try_run_pocket_tts_onnx(req, out_result, pocket_missing, pocket_reason) && out_result.voice_cloned) {
            return true;
        }
        out_result = {};
        out_result.out_wav_path = req.out_wav_path;
        if (out_model_missing) *out_model_missing = (missing || pocket_missing);
        out_result.backend_note = "fallback_sapi5_clone: chatterbox/pocket clone models not installed";
        return false;
    }

    // 2. Explicit Pocket TTS routing.
    if (eng == "pocket") {
        if (try_run_pocket_tts_onnx(req, out_result, missing, reason)) {
            return true;
        }
        if (out_model_missing) *out_model_missing = missing;
        out_result.backend_note = "fallback_sapi5: " + (reason.empty() ? std::string("pocket-tts-onnx not installed") : reason);
        return false;
    }

    // 3. Kokoro 82M ONNX primary neural TTS path.
    if (eng.empty() || eng == "auto" || eng == "kokoro" || eng == "kokoro_onnx") {
        if (try_run_kokoro_onnx(req, out_result, missing, reason)) {
            return true;
        }
        if (eng == "kokoro" || eng == "kokoro_onnx") {
            if (out_model_missing) *out_model_missing = missing;
            out_result.backend_note = "fallback_sapi5: " + (reason.empty() ? std::string("kokoro-82m-v1.0 not installed") : reason);
            return false;
        }
    }

    // 4. In auto mode, fall through to Pocket TTS if Kokoro is absent.
    if (eng.empty() || eng == "auto") {
        bool pocket_missing = false;
        std::string pocket_reason;
        if (try_run_pocket_tts_onnx(req, out_result, pocket_missing, pocket_reason)) {
            return true;
        }
        if (out_model_missing) *out_model_missing = (missing || pocket_missing);
        out_result.backend_note = "fallback_sapi5: " + (reason.empty() ? std::string("kokoro-82m-v1.0 not installed") : reason);
    }

    return false;
}

} // namespace directcut
