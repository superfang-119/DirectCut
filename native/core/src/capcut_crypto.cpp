// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_crypto.hpp"

#include "directcut/room_io.hpp"
#include "directcut/str_util.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <map>
#include <mutex>
#include <random>
#include <sstream>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace fs = std::filesystem;

namespace directcut::capcut {
namespace {

std::string get_env_utf8_value(const wchar_t* wide_name, const char* narrow_name) {
#ifdef _WIN32
    (void)narrow_name;
    if (const wchar_t* value = _wgetenv(wide_name)) {
        const int need = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
        if (need > 1) {
            std::string out(static_cast<size_t>(need - 1), '\0');
            WideCharToMultiByte(CP_UTF8, 0, value, -1, out.data(), need, nullptr, nullptr);
            return out;
        }
        return {};
    }
    return {};
#else
    (void)wide_name;
    if (const char* value = std::getenv(narrow_name)) return value;
    return {};
#endif
}

std::string trim_copy(const std::string& s) {
    return trim_ascii(s);
}

std::vector<int> version_segments(const std::string& name) {
    std::vector<int> parts;
    size_t i = 0;
    while (i < name.size()) {
        size_t j = i;
        while (j < name.size() && name[j] >= '0' && name[j] <= '9') ++j;
        if (j == i) {
            parts.push_back(-1);
            ++i;
            continue;
        }
        try {
            parts.push_back(std::stoi(name.substr(i, j - i)));
        } catch (...) {
            parts.push_back(-2);
        }
        i = j;
        if (i < name.size() && name[i] == '.') ++i;
        else break;
    }
    return parts;
}

bool version_dir_less(const fs::path& a, const fs::path& b) {
    const auto va = version_segments(path_to_utf8(a.filename()));
    const auto vb = version_segments(path_to_utf8(b.filename()));
    if (va != vb) return va < vb;
    return path_to_utf8(a.filename()) < path_to_utf8(b.filename());
}

class Sha256 {
public:
    Sha256() { reset(); }

    void reset() {
        state_[0] = 0x6a09e667u; state_[1] = 0xbb67ae85u;
        state_[2] = 0x3c6ef372u; state_[3] = 0xa54ff53au;
        state_[4] = 0x510e527fu; state_[5] = 0x9b05688cu;
        state_[6] = 0x1f83d9abu; state_[7] = 0x5be0cd19u;
        total_bytes_ = 0;
        buffer_len_ = 0;
    }

    void update(const std::uint8_t* data, size_t len) {
        total_bytes_ += static_cast<std::uint64_t>(len);
        while (len > 0) {
            const size_t take = std::min(len, sizeof(buffer_) - buffer_len_);
            std::memcpy(buffer_ + buffer_len_, data, take);
            buffer_len_ += take;
            data += take;
            len -= take;
            if (buffer_len_ == sizeof(buffer_)) {
                transform(buffer_);
                buffer_len_ = 0;
            }
        }
    }

    std::string final_hex() {
        const std::uint64_t bit_len = total_bytes_ * 8u;
        std::uint8_t pad[64]{};
        pad[0] = 0x80u;
        const size_t pad_len = buffer_len_ < 56 ? (56 - buffer_len_) : (120 - buffer_len_);
        std::uint8_t tail[128]{};
        std::memcpy(tail, pad, pad_len);
        for (int i = 0; i < 8; ++i) tail[pad_len + i] = static_cast<std::uint8_t>((bit_len >> (56 - 8 * i)) & 0xFFu);
        update(tail, pad_len + 8);

        std::ostringstream oss;
        oss.fill('0');
        oss << std::hex;
        for (std::uint32_t word : state_) {
            for (int shift = 28; shift >= 0; shift -= 4) {
                oss << ((word >> shift) & 0xFu);
            }
        }
        return oss.str();
    }

private:
    static std::uint32_t rotr(std::uint32_t x, unsigned n) { return (x >> n) | (x << (32 - n)); }

    void transform(const std::uint8_t* block) {
        static constexpr std::uint32_t kK[64] = {
            0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
            0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
            0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
            0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
            0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
            0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
            0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
            0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
        };
        std::uint32_t w[64]{};
        for (int i = 0; i < 16; ++i) {
            w[i] = (static_cast<std::uint32_t>(block[i * 4]) << 24) |
                (static_cast<std::uint32_t>(block[i * 4 + 1]) << 16) |
                (static_cast<std::uint32_t>(block[i * 4 + 2]) << 8) |
                static_cast<std::uint32_t>(block[i * 4 + 3]);
        }
        for (int i = 16; i < 64; ++i) {
            const std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        std::uint32_t a = state_[0], b = state_[1], c = state_[2], d = state_[3];
        std::uint32_t e = state_[4], f = state_[5], g = state_[6], h = state_[7];
        for (int i = 0; i < 64; ++i) {
            const std::uint32_t s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const std::uint32_t ch = (e & f) ^ ((~e) & g);
            const std::uint32_t temp1 = h + s1 + ch + kK[i] + w[i];
            const std::uint32_t s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const std::uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            const std::uint32_t temp2 = s0 + maj;
            h = g; g = f; f = e; e = d + temp1;
            d = c; c = b; b = a; a = temp1 + temp2;
        }
        state_[0] += a; state_[1] += b; state_[2] += c; state_[3] += d;
        state_[4] += e; state_[5] += f; state_[6] += g; state_[7] += h;
    }

    std::uint32_t state_[8]{};
    std::uint8_t buffer_[64]{};
    size_t buffer_len_ = 0;
    std::uint64_t total_bytes_ = 0;
};

std::string sha256_of_file_uncached(const fs::path& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) return {};
    Sha256 hasher;
    std::array<std::uint8_t, 65536> buf{};
    while (in) {
        in.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
        const std::streamsize got = in.gcount();
        if (got > 0) hasher.update(buf.data(), static_cast<size_t>(got));
    }
    return hasher.final_hex();
}

fs::path absolute_clean(const fs::path& p) {
    std::error_code ec;
    fs::path abs = fs::absolute(p, ec);
    if (ec) return p.lexically_normal();
    return abs.lexically_normal();
}

std::vector<fs::path> candidate_ancestor_dirs() {
    std::vector<fs::path> roots;
    std::error_code ec;
    const fs::path cwd = fs::current_path(ec);
    if (!ec && !cwd.empty()) roots.push_back(absolute_clean(cwd));
    roots.push_back(absolute_clean(utf8_to_path(__FILE__).parent_path()));
#ifdef _WIN32
    wchar_t exe_buf[4096]{};
    const DWORD len = GetModuleFileNameW(nullptr, exe_buf, static_cast<DWORD>(std::size(exe_buf)));
    if (len > 0) roots.push_back(absolute_clean(fs::path(std::wstring(exe_buf, len)).parent_path()));
#endif
    return roots;
}

fs::path find_upward_relative(const fs::path& rel_file) {
    std::error_code ec;
    for (const auto& start : candidate_ancestor_dirs()) {
        fs::path dir = start;
        for (int depth = 0; depth < 10 && !dir.empty(); ++depth) {
            const fs::path candidate = dir / rel_file;
            if (fs::is_regular_file(candidate, ec)) {
                ec.clear();
                return absolute_clean(candidate);
            }
            ec.clear();
            const fs::path parent = dir.parent_path();
            if (parent == dir) break;
            dir = parent;
        }
    }
    return {};
}

struct TempDirGuard {
    fs::path dir;
    ~TempDirGuard() {
        if (dir.empty()) return;
        std::error_code ec;
        fs::remove_all(dir, ec);
    }
};

std::string read_file_prefix(const fs::path& path, size_t max_bytes) {
    std::error_code ec;
    const auto size = fs::file_size(path, ec);
    if (ec || size == 0) return {};
    std::ifstream in(path, std::ios::binary);
    if (!in) return {};
    std::string text(static_cast<size_t>(std::min<std::uintmax_t>(size, max_bytes)), '\0');
    in.read(text.data(), static_cast<std::streamsize>(text.size()));
    text.resize(static_cast<size_t>(in.gcount()));
    return text;
}

constexpr char kUtf8Replacement[] = "\xEF\xBF\xBD";

std::string sanitize_utf8_strict_bytes(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 16);
    size_t i = 0;
    const size_t n = input.size();
    while (i < n) {
        const unsigned char b0 = static_cast<unsigned char>(input[i]);
        if (b0 <= 0x7F) {
            out.push_back(static_cast<char>(b0));
            ++i;
            continue;
        }
        size_t need = 0;
        unsigned char min_b1 = 0x80;
        unsigned char max_b1 = 0xBF;
        if (b0 >= 0xC2 && b0 <= 0xDF) {
            need = 2;
        } else if (b0 >= 0xE0 && b0 <= 0xEF) {
            need = 3;
            if (b0 == 0xE0) min_b1 = 0xA0;
            if (b0 == 0xED) max_b1 = 0x9F;
        } else if (b0 >= 0xF0 && b0 <= 0xF4) {
            need = 4;
            if (b0 == 0xF0) min_b1 = 0x90;
            if (b0 == 0xF4) max_b1 = 0x8F;
        } else {
            out.append(kUtf8Replacement, 3);
            ++i;
            continue;
        }
        if (i + need > n) {
            out.append(kUtf8Replacement, 3);
            ++i;
            continue;
        }
        const unsigned char b1 = static_cast<unsigned char>(input[i + 1]);
        bool ok = b1 >= min_b1 && b1 <= max_b1;
        for (size_t k = 2; ok && k < need; ++k) {
            const unsigned char bk = static_cast<unsigned char>(input[i + k]);
            if (bk < 0x80 || bk > 0xBF) ok = false;
        }
        if (!ok) {
            out.append(kUtf8Replacement, 3);
            ++i;
            continue;
        }
        out.append(input, i, need);
        i += need;
    }
    return out;
}

size_t utf8_codepoint_width(unsigned char lead) {
    if (lead < 0x80) return 1;
    if (lead >= 0xC2 && lead <= 0xDF) return 2;
    if (lead >= 0xE0 && lead <= 0xEF) return 3;
    if (lead >= 0xF0 && lead <= 0xF4) return 4;
    return 1;
}

std::string sanitize_log_excerpt(const std::string& raw, size_t max_codepoints = 480) {
    const std::string clean = sanitize_utf8_strict_bytes(raw);
    std::vector<std::string> units;
    units.reserve(clean.size());
    bool prev_space = true;
    for (size_t i = 0; i < clean.size();) {
        const unsigned char ch = static_cast<unsigned char>(clean[i]);
        if (ch < 0x80) {
            const bool is_space = ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n';
            if ((ch >= 0x20 && ch != 0x7F) || is_space) {
                if (is_space) {
                    if (!prev_space) units.emplace_back(" ");
                    prev_space = true;
                } else {
                    units.push_back(std::string(1, static_cast<char>(ch)));
                    prev_space = false;
                }
            }
            ++i;
        } else {
            const size_t w = utf8_codepoint_width(ch);
            units.push_back(clean.substr(i, w));
            i += w;
            prev_space = false;
        }
    }
    while (!units.empty() && units.back() == " ") units.pop_back();
    size_t begin = units.size() > max_codepoints ? units.size() - max_codepoints : 0;
    if (begin > 0 && begin < units.size() && units[begin] == " ") ++begin;
    std::string out;
    for (size_t i = begin; i < units.size(); ++i) out += units[i];
    return trim_ascii(out);
}

#ifdef _WIN32
std::wstring quote_windows_arg(const std::wstring& arg) {
    std::wstring out;
    out.push_back(L'"');
    size_t backslashes = 0;
    for (wchar_t ch : arg) {
        if (ch == L'\\') {
            ++backslashes;
            continue;
        }
        if (ch == L'"') {
            out.append(backslashes * 2 + 1, L'\\');
            out.push_back(L'"');
        } else {
            out.append(backslashes, L'\\');
            out.push_back(ch);
        }
        backslashes = 0;
    }
    out.append(backslashes * 2, L'\\');
    out.push_back(L'"');
    return out;
}

std::string handle_error_message(const std::string& prefix, DWORD err) {
    std::wstring wmsg;
    LPWSTR buf = nullptr;
    const DWORD n = FormatMessageW(
        FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
        nullptr, err, MAKELANGID(LANG_NEUTRAL, SUBLANG_DEFAULT),
        reinterpret_cast<LPWSTR>(&buf), 0, nullptr);
    if (n > 0 && buf) wmsg.assign(buf, n);
    if (buf) LocalFree(buf);
    std::string u8;
    if (!wmsg.empty()) {
        const int need = WideCharToMultiByte(CP_UTF8, 0, wmsg.c_str(), -1, nullptr, 0, nullptr, nullptr);
        if (need > 1) {
            u8.assign(static_cast<size_t>(need - 1), '\0');
            WideCharToMultiByte(CP_UTF8, 0, wmsg.c_str(), -1, u8.data(), need, nullptr, nullptr);
        }
    }
    std::string clean = trim_ascii(sanitize_log_excerpt(u8));
    return prefix + " (Win32 error " + std::to_string(err) + (clean.empty() ? "" : ": " + clean) + ")";
}
#endif

nlohmann::json build_adapter_info(const fs::path& adapter) {
    nlohmann::json info = {
        {"path", path_to_generic_utf8(adapter)},
        {"sha256", capcut_file_sha256_hex(adapter)}
    };
    std::error_code ec;
    info["bytes"] = fs::file_size(adapter, ec);
    if (ec) { info["bytes"] = nullptr; }
    return info;
}

nlohmann::json build_engine_info(const fs::path& engine_dir) {
    std::error_code ec0;
    nlohmann::json info = {
        {"dir", path_to_generic_utf8(engine_dir)},
        {"dirExists", !engine_dir.empty() && fs::is_directory(engine_dir, ec0)}
    };
    const fs::path dll = engine_dir / "videoeditor.dll";
    info["dllPresent"] = !dll.empty() && fs::is_regular_file(dll);
    if (info["dllPresent"].get<bool>()) {
        info["dllPath"] = path_to_generic_utf8(dll);
        info["dllSha256"] = capcut_file_sha256_hex(dll);
        std::error_code ec;
        info["dllBytes"] = fs::file_size(dll, ec);
        if (ec) info["dllBytes"] = nullptr;
    }
    return info;
}

} // namespace

std::string normalize_encrypted_draft_mode(const std::string& raw, bool* valid) {
    const std::string m = to_lower_ascii(trim_copy(raw));
    const bool ok = m.empty() || m == "plaintext_only" || m == "auto" || m == "require";
    if (valid) *valid = ok;
    return m.empty() ? "plaintext_only" : m;
}

std::filesystem::path resolve_jy_draftc_adapter_path(const std::string& explicit_path) {
    const std::string explicit_trimmed = trim_copy(explicit_path);
    if (!explicit_trimmed.empty()) return absolute_clean(utf8_to_path(explicit_trimmed));
    const std::string env_path = trim_copy(get_env_utf8_value(L"DIRECTCUT_JY_DRAFTC", "DIRECTCUT_JY_DRAFTC"));
    if (!env_path.empty()) return absolute_clean(utf8_to_path(env_path));
    const fs::path found = find_upward_relative(fs::path("resources") / "engines" / "jy-draftc" / "jy-draftc.exe");
    return found;
}

std::filesystem::path resolve_jy_engine_dir_path(const std::string& explicit_dir) {
    const std::string explicit_trimmed = trim_copy(explicit_dir);
    if (!explicit_trimmed.empty()) return absolute_clean(utf8_to_path(explicit_trimmed));
    const std::string env_dir = trim_copy(get_env_utf8_value(L"DIRECTCUT_JY_ENGINE_DIR", "DIRECTCUT_JY_ENGINE_DIR"));
    if (!env_dir.empty()) return absolute_clean(utf8_to_path(env_dir));

    const std::string local_app_data = trim_copy(get_env_utf8_value(L"LOCALAPPDATA", "LOCALAPPDATA"));
    if (local_app_data.empty()) return {};
    const fs::path base = utf8_to_path(local_app_data);
    const std::array<fs::path, 2> roots = {
        base / "JianyingPro" / "Apps",
        base / "CapCut" / "Apps"
    };
    std::vector<fs::path> candidates;
    std::error_code ec;
    for (const auto& root : roots) {
        if (!fs::is_directory(root, ec)) { ec.clear(); continue; }
        for (fs::directory_iterator it(root, fs::directory_options::skip_permission_denied, ec), end;
             it != end && !ec; it.increment(ec)) {
            std::error_code sub_ec;
            if (!it->is_directory(sub_ec)) continue;
            if (fs::is_regular_file(it->path() / "videoeditor.dll", sub_ec)) {
                candidates.push_back(absolute_clean(it->path()));
            }
        }
        ec.clear();
    }
    if (candidates.empty()) return {};
    std::sort(candidates.begin(), candidates.end(), [](const fs::path& a, const fs::path& b) { return version_dir_less(b, a); });
    return candidates.front();
}

std::string capcut_file_sha256_hex_uncached(const std::filesystem::path& path) {
    std::error_code ec;
    if (!fs::is_regular_file(path, ec)) return {};
    return sha256_of_file_uncached(path);
}

std::string capcut_file_sha256_hex(const std::filesystem::path& path) {
    std::error_code ec;
    if (!fs::is_regular_file(path, ec)) return {};
    const auto size = fs::file_size(path, ec);
    const auto mtime = fs::last_write_time(path, ec);
    static std::mutex mu;
    static std::map<std::string, std::string> cache;
    std::ostringstream key;
    key << path_to_generic_utf8(absolute_clean(path)) << "|" << size << "|" << static_cast<long long>(mtime.time_since_epoch().count());
    {
        std::lock_guard<std::mutex> lock(mu);
        auto it = cache.find(key.str());
        if (it != cache.end()) return it->second;
    }
    std::string hash = sha256_of_file_uncached(path);
    if (!hash.empty()) {
        std::lock_guard<std::mutex> lock(mu);
        if (cache.size() > 128) cache.clear();
        cache.emplace(key.str(), hash);
    }
    return hash;
}

std::string sanitize_capcut_utf8(const std::string& text) {
    return sanitize_utf8_strict_bytes(text);
}

nlohmann::json capcut_crypto_exit_classification(int exit_code, const std::string& log_excerpt) {
    std::string status;
    std::string code;
    switch (exit_code) {
        case 8: status = "engine_dll_load_failed"; code = "CAPCUT_CRYPTO_ENGINE_DLL_LOAD_FAILED"; break;
        case 9: status = "engine_entry_missing"; code = "CAPCUT_CRYPTO_ENGINE_ENTRY_MISSING"; break;
        case 10: status = "draft_parse_failed"; code = "CAPCUT_CRYPTO_DRAFT_PARSE_FAILED"; break;
        case 11:
            if (log_excerpt.find("output exists") != std::string::npos) {
                status = "overwrite_conflict"; code = "CAPCUT_CRYPTO_OVERWRITE_CONFLICT";
            } else {
                status = "crypto_failed"; code = "CAPCUT_CRYPTO_DECRYPT_FAILED";
            }
            break;
        case 12: status = "draft_struct_invalid"; code = "CAPCUT_CRYPTO_DRAFT_STRUCT_INVALID"; break;
        case 14: status = "dir_or_version_invalid"; code = "CAPCUT_CRYPTO_DIR_OR_VERSION_INVALID"; break;
        case 64: status = "adapter_usage_error"; code = "CAPCUT_CRYPTO_ADAPTER_USAGE_ERROR"; break;
        default: status = "adapter_exit"; code = "CAPCUT_CRYPTO_ADAPTER_EXIT"; break;
    }
    return {{"status", status}, {"code", code}, {"exitCode", exit_code}};
}

namespace {
#ifdef _WIN32
struct ScopedWinHandle {
    HANDLE h = nullptr;
    ScopedWinHandle() = default;
    explicit ScopedWinHandle(HANDLE v) : h(v) {}
    ~ScopedWinHandle() { if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h); }
    ScopedWinHandle(const ScopedWinHandle&) = delete;
    ScopedWinHandle& operator=(const ScopedWinHandle&) = delete;
    HANDLE get() const { return h; }
    void reset(HANDLE v = nullptr) {
        if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h);
        h = v;
    }
};

struct ProcAttrListGuard {
    LPBYTE buffer = nullptr;
    LPPROC_THREAD_ATTRIBUTE_LIST list = nullptr;
    ~ProcAttrListGuard() {
        if (list) DeleteProcThreadAttributeList(list);
        if (buffer) HeapFree(GetProcessHeap(), 0, buffer);
    }
};
#endif


CapCutCryptoResult run_jy_draftc_isolated(
    const std::string& operation,
    const fs::path& source_input,
    const fs::path& final_encrypt_target,
    const CapCutCryptoRequest& request,
    bool encrypt_overwrite = false) {

    CapCutCryptoResult result;
    result.operation = operation;
    bool valid_mode = false;
    const std::string normalized_mode = normalize_encrypted_draft_mode(request.mode, &valid_mode);
    result.status = "failed";
    if (!valid_mode || normalized_mode == "plaintext_only") {
        result.status = "invalid_mode";
        result.code = "CAPCUT_CRYPTO_MODE_INVALID";
        result.message = normalized_mode == "plaintext_only"
            ? "adapter subprocess is forbidden in plaintext_only mode"
            : sanitize_utf8_strict_bytes("invalid encrypted draft mode: " + request.mode);
        return result;
    }
    if (request.timeout_ms <= 0) {
        result.status = "options_error";
        result.code = "CAPCUT_CRYPTO_OPTIONS_INVALID";
        result.message = "timeout_ms must be a positive integer (got " + std::to_string(request.timeout_ms) + ")";
        return result;
    }

    const fs::path adapter = resolve_jy_draftc_adapter_path(request.adapter_path);
    std::error_code ec;
    if (adapter.empty() || !fs::is_regular_file(adapter, ec)) {
        result.adapter_info = {{"path", adapter.empty() ? "" : path_to_generic_utf8(adapter)}, {"exists", false}};
        result.engine_info = build_engine_info(resolve_jy_engine_dir_path(request.engine_dir));
        result.status = "adapter_not_found";
        result.code = "CAPCUT_CRYPTO_ADAPTER_NOT_FOUND";
        result.message = "jy-draftc adapter executable not found; set encryptedDraft.adapterPath, DIRECTCUT_JY_DRAFTC, or place it in resources/engines/jy-draftc/jy-draftc.exe";
        return result;
    }
    result.adapter_info = build_adapter_info(adapter);
    result.adapter_info["exists"] = true;

    const fs::path engine_dir = resolve_jy_engine_dir_path(request.engine_dir);
    result.engine_info = build_engine_info(engine_dir);
    if (engine_dir.empty() || !fs::is_directory(engine_dir, ec)) {
        result.status = "engine_not_found";
        result.code = "CAPCUT_CRYPTO_ENGINE_NOT_FOUND";
        result.message = "CapCut/JianYing engine directory not found; set encryptedDraft.engineDir or DIRECTCUT_JY_ENGINE_DIR";
        return result;
    }
    if (!fs::is_regular_file(engine_dir / "videoeditor.dll", ec)) {
        result.status = "engine_not_found";
        result.code = "CAPCUT_CRYPTO_ENGINE_DLL_MISSING";
        result.message = "videoeditor.dll is missing from engineDir: " + path_to_generic_utf8(engine_dir);
        return result;
    }
    if (!fs::is_regular_file(source_input, ec)) {
        result.status = "input_not_found";
        result.code = "CAPCUT_CRYPTO_INPUT_NOT_FOUND";
        result.message = "input draft file does not exist: " + path_to_generic_utf8(source_input);
        return result;
    }

#ifndef _WIN32
    result.status = "unsupported_platform";
    result.code = "CAPCUT_CRYPTO_UNSUPPORTED_PLATFORM";
    result.message = "isolated CreateProcessW adapter is only supported on Windows";
    return result;
#else
    const fs::path source_abs = absolute_clean(source_input);
    const fs::path engine_abs = absolute_clean(engine_dir);
    const fs::path adapter_abs = absolute_clean(adapter);
    const int timeout_ms = request.timeout_ms;

    fs::path work_dir;
    for (int attempt = 0; attempt < 8 && work_dir.empty(); ++attempt) {
        static std::atomic<uint64_t> counter{0};
        static std::mt19937_64 rng{std::random_device{}()};
        const uint64_t nonce = (static_cast<uint64_t>(GetCurrentProcessId()) << 32) ^
            static_cast<uint64_t>(std::chrono::steady_clock::now().time_since_epoch().count()) ^
            (counter.fetch_add(1) + rng());
        std::ostringstream name;
        name << "directcut-jy-draftc-" << std::hex << nonce;
        fs::path candidate = fs::temp_directory_path(ec) / utf8_to_path(name.str());
        ec.clear();
        if (fs::create_directory(candidate, ec)) work_dir = candidate;
        ec.clear();
    }
    if (work_dir.empty()) {
        result.status = "io_error";
        result.code = "CAPCUT_CRYPTO_TEMP_DIR_FAILED";
        result.message = "failed to create unique temporary adapter directory";
        return result;
    }

    const nlohmann::json outer_adapter_info = result.adapter_info;
    const nlohmann::json outer_engine_info = result.engine_info;
    auto run_with_temp_dir = [&]() -> CapCutCryptoResult {
    CapCutCryptoResult result;
    result.operation = operation;
    result.status = "failed";
    result.adapter_info = outer_adapter_info;
    result.engine_info = outer_engine_info;
    TempDirGuard guard{work_dir};
    const fs::path output_file = work_dir / (operation == "encrypt" ? "encrypted.bin" : "decrypted.json");
    const fs::path stdout_file = work_dir / "stdout.log";
    const fs::path stderr_file = work_dir / "stderr.log";

    if (fs::exists(output_file, ec)) {
        result.status = "overwrite_conflict";
        result.code = "CAPCUT_CRYPTO_OVERWRITE_CONFLICT";
        result.message = "temporary output path already exists before adapter launch";
        return result;
    }

    {
        const std::vector<std::wstring> raw_args = {
            adapter_abs.wstring(),
            operation == "encrypt" ? L"-ec" : L"-dc",
            source_abs.wstring(),
            L"-o",
            output_file.wstring(),
            L"--jy-dir",
            engine_abs.wstring(),
            L"-q"
        };
        std::wstring cmdline;
        for (size_t i = 0; i < raw_args.size(); ++i) {
            if (i > 0) cmdline.push_back(L' ');
            cmdline += quote_windows_arg(raw_args[i]);
        }
        std::vector<wchar_t> cmd_buf(cmdline.begin(), cmdline.end());
        cmd_buf.push_back(L'\0');

        SECURITY_ATTRIBUTES sa{};
        sa.nLength = sizeof(sa);
        sa.bInheritHandle = TRUE;

        const DWORD log_share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
        HANDLE raw_stdin = CreateFileW(L"NUL", GENERIC_READ, log_share, &sa, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        HANDLE raw_stdout = CreateFileW(stdout_file.wstring().c_str(), GENERIC_WRITE, log_share, &sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        HANDLE raw_stderr = CreateFileW(stderr_file.wstring().c_str(), GENERIC_WRITE, log_share, &sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);

        ScopedWinHandle stdin_h(raw_stdin);
        ScopedWinHandle stdout_h(raw_stdout);
        ScopedWinHandle stderr_h(raw_stderr);

        if (raw_stdin == INVALID_HANDLE_VALUE || raw_stdout == INVALID_HANDLE_VALUE || raw_stderr == INVALID_HANDLE_VALUE) {
            const DWORD err = GetLastError();
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_REDIRECT_FAILED";
            result.message = handle_error_message("Failed to create redirected stdout/stderr handles", err);
            return result;
        }

        ProcAttrListGuard attr_guard;
        SIZE_T attr_size = 0;
        if (!InitializeProcThreadAttributeList(nullptr, 1, 0, &attr_size) && GetLastError() != ERROR_INSUFFICIENT_BUFFER) {
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_ATTR_SIZE_FAILED";
            result.message = handle_error_message("InitializeProcThreadAttributeList size query failed", GetLastError());
            return result;
        }
        attr_guard.buffer = static_cast<LPBYTE>(HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, attr_size));
        if (!attr_guard.buffer || !InitializeProcThreadAttributeList(
                reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attr_guard.buffer), 1, 0, &attr_size)) {
            const DWORD err = GetLastError();
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_ATTR_INIT_FAILED";
            result.message = handle_error_message("InitializeProcThreadAttributeList failed", err);
            return result;
        }
        attr_guard.list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attr_guard.buffer);
        HANDLE inherit_list[3] = {stdin_h.get(), stdout_h.get(), stderr_h.get()};
        if (!UpdateProcThreadAttribute(attr_guard.list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                inherit_list, sizeof(inherit_list), nullptr, nullptr)) {
            const DWORD err = GetLastError();
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_HANDLE_LIST_FAILED";
            result.message = handle_error_message("UpdateProcThreadAttribute HANDLE_LIST failed", err);
            return result;
        }

        ScopedWinHandle job_h(CreateJobObjectW(nullptr, nullptr));
        if (!job_h.get()) {
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_JOB_CREATE_FAILED";
            result.message = handle_error_message("CreateJobObjectW failed", GetLastError());
            return result;
        }
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (!SetInformationJobObject(job_h.get(), JobObjectExtendedLimitInformation, &jeli, sizeof(jeli))) {
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_JOB_CONFIG_FAILED";
            result.message = handle_error_message("SetInformationJobObject KILL_ON_JOB_CLOSE failed", GetLastError());
            return result;
        }

        STARTUPINFOEXW siex{};
        siex.StartupInfo.cb = sizeof(siex);
        siex.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
        siex.StartupInfo.wShowWindow = SW_HIDE;
        siex.StartupInfo.hStdInput = stdin_h.get();
        siex.StartupInfo.hStdOutput = stdout_h.get();
        siex.StartupInfo.hStdError = stderr_h.get();
        siex.lpAttributeList = attr_guard.list;

        PROCESS_INFORMATION pi{};
        const ULONGLONG start_tick = GetTickCount64();
        const BOOL launched = CreateProcessW(
            adapter_abs.wstring().c_str(),
            cmd_buf.data(),
            nullptr,
            nullptr,
            TRUE,
            CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT,
            nullptr,
            engine_abs.wstring().c_str(),
            reinterpret_cast<LPSTARTUPINFOW>(&siex),
            &pi);

        // Parent copies of redirected handles are closed immediately regardless of launch result.
        stdin_h.reset();
        stdout_h.reset();
        stderr_h.reset();

        if (!launched) {
            const DWORD err = GetLastError();
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_LAUNCH_FAILED";
            result.message = handle_error_message("CreateProcessW failed for adapter executable", err);
            return result;
        }

        result.adapter_launched = true;
        ScopedWinHandle proc_h(pi.hProcess);
        ScopedWinHandle thread_h(pi.hThread);

        if (!AssignProcessToJobObject(job_h.get(), proc_h.get())) {
            const DWORD err = GetLastError();
            TerminateProcess(proc_h.get(), 0xFFFFFFFFu);
            WaitForSingleObject(proc_h.get(), 5000);
            job_h.reset();
            thread_h.reset();
            proc_h.reset();
            result.elapsed_ms = static_cast<std::uint64_t>(GetTickCount64() - start_tick);
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_JOB_ASSIGN_FAILED";
            result.message = handle_error_message("AssignProcessToJobObject failed; suspended child reaped", err);
            return result;
        }

        if (ResumeThread(pi.hThread) == static_cast<DWORD>(-1)) {
            const DWORD err = GetLastError();
            TerminateJobObject(job_h.get(), 0xFFFFFFFFu);
            TerminateProcess(proc_h.get(), 0xFFFFFFFFu);
            WaitForSingleObject(proc_h.get(), 5000);
            job_h.reset();
            thread_h.reset();
            proc_h.reset();
            result.elapsed_ms = static_cast<std::uint64_t>(GetTickCount64() - start_tick);
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_RESUME_FAILED";
            result.message = handle_error_message("ResumeThread failed; job terminated", err);
            return result;
        }
        thread_h.reset();

        const DWORD wait_rc = WaitForSingleObject(proc_h.get(), static_cast<DWORD>(timeout_ms));
        result.elapsed_ms = static_cast<std::uint64_t>(GetTickCount64() - start_tick);
        if (wait_rc == WAIT_TIMEOUT) {
            result.timed_out = true;
            TerminateJobObject(job_h.get(), 0xFFFFFFFFu);
            TerminateProcess(proc_h.get(), 0xFFFFFFFFu);
            WaitForSingleObject(proc_h.get(), 5000);
            job_h.reset();
            proc_h.reset();
            result.status = "timeout";
            result.code = "CAPCUT_CRYPTO_TIMEOUT";
            result.exit_code = -1;
            result.message = "adapter timed out after " + std::to_string(timeout_ms) + " ms (timeoutMs=" + std::to_string(timeout_ms) + ", process tree terminated)";
        } else if (wait_rc == WAIT_FAILED) {
            const DWORD err = GetLastError();
            TerminateJobObject(job_h.get(), 0xFFFFFFFFu);
            TerminateProcess(proc_h.get(), 0xFFFFFFFFu);
            WaitForSingleObject(proc_h.get(), 5000);
            job_h.reset();
            proc_h.reset();
            result.status = "launch_failed";
            result.code = "CAPCUT_CRYPTO_WAIT_FAILED";
            result.message = handle_error_message("WaitForSingleObject failed on adapter process; job terminated", err);
        } else {
            DWORD exit_code = 0;
            if (!GetExitCodeProcess(proc_h.get(), &exit_code)) {
                result.status = "adapter_exit";
                result.code = "CAPCUT_CRYPTO_EXIT_CODE_UNAVAILABLE";
                result.message = "GetExitCodeProcess failed for adapter child process";
            } else {
                result.exit_code = static_cast<int>(exit_code);
            }
            job_h.reset();
            proc_h.reset();
        }

        const std::string log_combined = read_file_prefix(stdout_file, 32768) + "\n" + read_file_prefix(stderr_file, 32768);
        const std::string log_tail = sanitize_log_excerpt(log_combined);

        if (result.status != "failed" || result.timed_out) {
            return result;
        }

        if (result.exit_code != 0) {
            const nlohmann::json cls = capcut_crypto_exit_classification(result.exit_code, log_tail);
            result.status = cls.value("status", std::string("adapter_exit"));
            result.code = cls.value("code", std::string("CAPCUT_CRYPTO_ADAPTER_EXIT"));
            result.message = "jy-draftc exited with code " + std::to_string(result.exit_code) +
                " (" + result.status + ")" + (log_tail.empty() ? "" : ": " + log_tail);
            return result;
        }

        ec.clear();
        const std::uintmax_t out_size = fs::is_regular_file(output_file, ec) ? fs::file_size(output_file, ec) : 0;
        if (ec || out_size == 0) {
            result.status = "output_missing";
            result.code = "CAPCUT_CRYPTO_OUTPUT_MISSING";
            result.message = "adapter exited with 0 but produced no non-empty output file" +
                (log_tail.empty() ? "" : ": " + log_tail);
            return result;
        }
        constexpr std::uintmax_t kMaxOutputBytes = 64ull * 1024ull * 1024ull;
        if (out_size > kMaxOutputBytes) {
            result.status = "output_too_large";
            result.code = "CAPCUT_CRYPTO_OUTPUT_TOO_LARGE";
            result.message = "adapter output exceeds 64 MiB limit (output bytes=" + std::to_string(out_size) +
                ", limit=" + std::to_string(kMaxOutputBytes) + ")";
            return result;
        }

        if (operation == "decrypt") {
            const std::string out_text = read_file_prefix(output_file, static_cast<size_t>(kMaxOutputBytes));
            try {
                nlohmann::json parsed = nlohmann::json::parse(out_text);
                if (!parsed.is_object()) {
                    result.status = "output_not_json";
                    result.code = "CAPCUT_CRYPTO_OUTPUT_NOT_JSON";
                    result.message = "adapter output parsed as JSON but root is not an object";
                    return result;
                }
                result.document = std::move(parsed);
            } catch (const std::exception& e) {
                result.status = "output_not_json";
                result.code = "CAPCUT_CRYPTO_OUTPUT_NOT_JSON";
                result.message = sanitize_utf8_strict_bytes(std::string("adapter output is not valid JSON: ") + e.what());
                return result;
            }
            result.ok = true;
            result.status = "ok";
            result.code = "CAPCUT_CRYPTO_OK";
            return result;
        }

        if (final_encrypt_target.empty()) {
            result.status = "io_error";
            result.code = "CAPCUT_CRYPTO_ENCRYPT_TARGET_MISSING";
            result.message = "encrypt target path was not provided";
            return result;
        }
        if (!encrypt_overwrite) {
            ec.clear();
            if (fs::exists(final_encrypt_target, ec)) {
                result.status = "io_error";
                result.code = "CAPCUT_CRYPTO_ENCRYPT_TARGET_EXISTS";
                result.message = "encrypt target file already exists and overwrite_existing is false";
                return result;
            }
        }
        const fs::path target_parent = final_encrypt_target.parent_path();
        fs::create_directories(target_parent, ec);
        if (ec) {
            result.status = "io_error";
            result.code = "CAPCUT_CRYPTO_ENCRYPT_WRITE_FAILED";
            result.message = sanitize_utf8_strict_bytes("failed to create encrypt target parent directory: " + ec.message());
            return result;
        }
        ec.clear();
        const std::string wd_name = path_to_utf8(work_dir.filename());
        const fs::path tmp_enc_out = target_parent / utf8_to_path(
            (".jyec-" + wd_name.substr(wd_name.size() >= 16 ? wd_name.size() - 16 : 0) + ".tmp"));
        std::error_code rec_clean;
        fs::remove(tmp_enc_out, rec_clean);
        fs::copy_file(output_file, tmp_enc_out, fs::copy_options::none, ec);
        if (ec) {
            result.status = "io_error";
            result.code = "CAPCUT_CRYPTO_ENCRYPT_WRITE_FAILED";
            result.message = sanitize_utf8_strict_bytes("failed to stage encrypted output in target directory: " + ec.message());
            return result;
        }
#ifdef _WIN32
        const DWORD move_flags = MOVEFILE_WRITE_THROUGH | (encrypt_overwrite ? MOVEFILE_REPLACE_EXISTING : 0);
        if (MoveFileExW(tmp_enc_out.c_str(), final_encrypt_target.c_str(), move_flags) == 0) {
            const DWORD last_err = GetLastError();
            std::error_code rem_ec;
            fs::remove(tmp_enc_out, rem_ec);
            result.status = "io_error";
            const bool target_exists_err = (last_err == ERROR_ALREADY_EXISTS || last_err == ERROR_FILE_EXISTS ||
                (!encrypt_overwrite && fs::exists(final_encrypt_target)));
            result.code = target_exists_err ? "CAPCUT_CRYPTO_ENCRYPT_TARGET_EXISTS" : "CAPCUT_CRYPTO_ENCRYPT_WRITE_FAILED";
            result.message = sanitize_utf8_strict_bytes("atomic MoveFileExW failed for encrypt target (win error " +
                std::to_string(last_err) + ")");
            return result;
        }
#else
        if (encrypt_overwrite) {
            fs::rename(tmp_enc_out, final_encrypt_target, ec);
        } else {
            fs::create_hard_link(tmp_enc_out, final_encrypt_target, ec);
            std::error_code rm_ec;
            fs::remove(tmp_enc_out, rm_ec);
        }
        if (ec) {
            std::error_code rem_ec;
            fs::remove(tmp_enc_out, rem_ec);
            result.status = "io_error";
            result.code = (ec == std::errc::file_exists) ? "CAPCUT_CRYPTO_ENCRYPT_TARGET_EXISTS" : "CAPCUT_CRYPTO_ENCRYPT_WRITE_FAILED";
            result.message = sanitize_utf8_strict_bytes("atomic commit of encrypted output failed: " + ec.message());
            return result;
        }
#endif
        result.ok = true;
        result.status = "ok";
        result.code = "CAPCUT_CRYPTO_ENCRYPT_OK";
        result.output_path = absolute_clean(final_encrypt_target);
        return result;
    }
    };
    result = run_with_temp_dir();
    std::error_code clean_ec;
    const bool still_exists = fs::exists(work_dir, clean_ec);
    result.temp_dir_cleaned = !still_exists && !clean_ec;
    return result;
#endif
}

} // namespace

CapCutCryptoResult decrypt_capcut_file_isolated(
    const std::filesystem::path& input_path,
    const CapCutCryptoRequest& request) {
    return run_jy_draftc_isolated("decrypt", input_path, {}, request);
}

CapCutCryptoResult encrypt_capcut_file_isolated(
    const std::filesystem::path& plain_json_path,
    const std::filesystem::path& output_cipher_path,
    const CapCutCryptoRequest& request,
    bool overwrite_existing) {
    if (!overwrite_existing && !output_cipher_path.empty()) {
        std::error_code ec;
        if (fs::exists(output_cipher_path, ec)) {
            CapCutCryptoResult early;
            early.operation = "encrypt";
            early.status = "io_error";
            early.code = "CAPCUT_CRYPTO_ENCRYPT_TARGET_EXISTS";
            early.message = "encrypt target file already exists and overwrite_existing defaults to false";
            early.temp_dir_cleaned = true;
            return early;
        }
    }
    return run_jy_draftc_isolated("encrypt", plain_json_path, output_cipher_path, request, overwrite_existing);
}

} // namespace directcut::capcut
