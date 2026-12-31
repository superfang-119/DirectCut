// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/ai_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"
#include "directcut/str_util.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <thread>

#include <nlohmann/json.hpp>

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

namespace fs = std::filesystem;

namespace directcut {

namespace {

std::mutex& registry_mutex() {
    static std::mutex mu;
    return mu;
}

std::string utc_now_iso8601() {
    const auto now_t = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
    std::tm utc_tm{};
#ifdef _WIN32
    gmtime_s(&utc_tm, &now_t);
#else
    gmtime_r(&now_t, &utc_tm);
#endif
    char buf[32]{};
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &utc_tm);
    return std::string(buf);
}

// Pure C++20 FIPS 180-4 SHA-256 (streaming, zero external dependencies).
class Sha256 {
public:
    Sha256() { reset(); }

    void reset() {
        h_[0] = 0x6a09e667u; h_[1] = 0xbb67ae85u; h_[2] = 0x3c6ef372u; h_[3] = 0xa54ff53au;
        h_[4] = 0x510e527fu; h_[5] = 0x9b05688cu; h_[6] = 0x1f83d9abu; h_[7] = 0x5be0cd19u;
        bit_len_ = 0;
        buf_len_ = 0;
    }

    void update(const uint8_t* data, size_t len) {
        for (size_t i = 0; i < len; ++i) {
            buf_[buf_len_++] = data[i];
            if (buf_len_ == 64) {
                transform(buf_);
                bit_len_ += 512;
                buf_len_ = 0;
            }
        }
    }

    std::string final_hex() {
        bit_len_ += static_cast<uint64_t>(buf_len_) * 8ULL;
        buf_[buf_len_++] = 0x80u;
        if (buf_len_ > 56) {
            while (buf_len_ < 64) buf_[buf_len_++] = 0;
            transform(buf_);
            buf_len_ = 0;
        }
        while (buf_len_ < 56) buf_[buf_len_++] = 0;
        for (int i = 7; i >= 0; --i) {
            buf_[56 + (7 - i)] = static_cast<uint8_t>((bit_len_ >> (i * 8)) & 0xFFu);
        }
        transform(buf_);

        std::ostringstream oss;
        oss << std::hex << std::setfill('0');
        for (uint32_t w : h_) {
            oss << std::setw(8) << w;
        }
        return oss.str();
    }

private:
    static uint32_t rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32u - n)); }

    void transform(const uint8_t block[64]) {
        static constexpr uint32_t kK[64] = {
            0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
            0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
            0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
            0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
            0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
            0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
            0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
            0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
        };
        uint32_t w[64]{};
        for (int i = 0; i < 16; ++i) {
            w[i] = (static_cast<uint32_t>(block[i * 4]) << 24) |
                   (static_cast<uint32_t>(block[i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(block[i * 4 + 2]) << 8) |
                   static_cast<uint32_t>(block[i * 4 + 3]);
        }
        for (int i = 16; i < 64; ++i) {
            const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h_[0], b = h_[1], c = h_[2], d = h_[3];
        uint32_t e = h_[4], f = h_[5], g = h_[6], h = h_[7];
        for (int i = 0; i < 64; ++i) {
            const uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const uint32_t ch = (e & f) ^ ((~e) & g);
            const uint32_t temp1 = h + S1 + ch + kK[i] + w[i];
            const uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            const uint32_t temp2 = S0 + maj;
            h = g; g = f; f = e; e = d + temp1;
            d = c; c = b; b = a; a = temp1 + temp2;
        }
        h_[0] += a; h_[1] += b; h_[2] += c; h_[3] += d;
        h_[4] += e; h_[5] += f; h_[6] += g; h_[7] += h;
    }

    uint32_t h_[8]{};
    uint64_t bit_len_ = 0;
    uint8_t buf_[64]{};
    size_t buf_len_ = 0;
};

#ifdef _WIN32
std::wstring utf8_to_wide(const std::string& s) {
    if (s.empty()) return {};
    const int need = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (need <= 0) return {};
    std::wstring w(static_cast<size_t>(need), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), w.data(), need);
    return w;
}
#endif

bool is_valid_port_suffix(const std::string& port_str) {
    if (port_str.empty() || port_str.size() > 5) return false;
    uint32_t val = 0;
    for (char ch : port_str) {
        if (ch < '0' || ch > '9') return false;
        val = val * 10u + static_cast<uint32_t>(ch - '0');
    }
    return val >= 1u && val <= 65535u;
}

bool url_is_safe_http(const std::string& url) {
    if (url.empty()) return false;
    for (unsigned char ch : url) {
        if (ch <= 0x20 || ch == 0x7F || ch == '"' || ch == '\'' || ch == '\\' || ch == '\r' || ch == '\n') {
            return false;
        }
    }
    const std::string low = to_lower_ascii(url);
    auto extract_authority = [](const std::string& s, size_t start) -> std::string {
        const size_t end = s.find_first_of("/?#", start);
        return (end == std::string::npos) ? s.substr(start) : s.substr(start, end - start);
    };

    if (low.rfind("https://", 0) == 0) {
        const std::string auth = extract_authority(low, 8);
        if (auth.empty() || auth.find('@') != std::string::npos) return false;
        if (auth[0] == ':' || auth[0] == '.') return false;
        return true;
    }

    if (low.rfind("http://", 0) == 0) {
        // Plain HTTP is strictly limited to loopback hosts with exact authority boundaries (blocks localhost.evil.com & userinfo@).
        const std::string auth = extract_authority(low, 7);
        if (auth.empty() || auth.find('@') != std::string::npos) return false;
        auto match_loopback = [&](const std::string& host) -> bool {
            if (auth == host) return true;
            if (auth.size() > host.size() + 1 && auth.rfind(host + ":", 0) == 0) {
                return is_valid_port_suffix(auth.substr(host.size() + 1));
            }
            return false;
        };
        return match_loopback("localhost") || match_loopback("127.0.0.1") || match_loopback("[::1]");
    }
    return false;
}

int last_http_status_from_headers(const fs::path& hdr_path) {
    std::ifstream ifs(hdr_path, std::ios::binary);
    if (!ifs) return 0;
    std::string line;
    int last_status = 0;
    while (std::getline(ifs, line)) {
        const std::string t = trim_ascii(line);
        if (t.rfind("HTTP/", 0) == 0) {
            const size_t sp = t.find(' ');
            if (sp != std::string::npos && sp + 4 <= t.size()) {
                int code = 0;
                bool ok = true;
                for (size_t i = 1; i <= 3; ++i) {
                    const char ch = t[sp + i];
                    if (ch < '0' || ch > '9') { ok = false; break; }
                    code = code * 10 + (ch - '0');
                }
                if (ok) last_status = code;
            }
        }
    }
    return last_status;
}

int run_curl_download(const std::string& url, const fs::path& dst_part, const fs::path& hdr_path, int timeout_sec = 600, bool allow_resume = false) {
    if (!url_is_safe_http(url)) return -1;
    const bool require_https_redir = (to_lower_ascii(url).rfind("https://", 0) == 0);
    std::error_code ec;
    const bool use_resume = allow_resume && fs::exists(dst_part, ec) && fs::file_size(dst_part, ec) > 0;
    int rc = -1;
#ifdef _WIN32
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

    std::wstring curl_exe = L"curl.exe";
    wchar_t sys_dir[MAX_PATH]{};
    if (GetSystemDirectoryW(sys_dir, MAX_PATH) > 0) {
        const fs::path sys_curl = fs::path(sys_dir) / L"curl.exe";
        if (fs::exists(sys_curl, ec)) curl_exe = sys_curl.wstring();
    }

    const std::wstring max_t = std::to_wstring(std::max(15, timeout_sec));
    std::vector<std::wstring> wargs = {
        curl_exe,
        L"-fLsS",
        L"--proto", L"=http,https",
        L"--proto-redir", require_https_redir ? L"=https" : L"=http,https",
        L"--retry", L"2",
        L"--connect-timeout", L"15",
        L"--max-time", max_t
    };
    if (use_resume) {
        wargs.push_back(L"-C");
        wargs.push_back(L"-");
    }
    wargs.push_back(L"-D");
    wargs.push_back(hdr_path.wstring());
    wargs.push_back(L"-o");
    wargs.push_back(dst_part.wstring());
    wargs.push_back(L"--");
    wargs.push_back(utf8_to_wide(url));

    std::wstring cmdline;
    for (size_t i = 0; i < wargs.size(); ++i) {
        if (i > 0) cmdline.push_back(L' ');
        cmdline += quote_warg(wargs[i]);
    }
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (CreateProcessW(
            nullptr,
            cmdline.data(),
            nullptr, nullptr, FALSE,
            CREATE_NO_WINDOW,
            nullptr, nullptr, &si, &pi)) {
        const DWORD wr = WaitForSingleObject(pi.hProcess, static_cast<DWORD>(std::max(20, timeout_sec + 10) * 1000));
        if (wr == WAIT_TIMEOUT) {
            TerminateProcess(pi.hProcess, 1);
            rc = -2;
        } else {
            DWORD exit_code = 1;
            if (GetExitCodeProcess(pi.hProcess, &exit_code)) rc = static_cast<int>(exit_code);
        }
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
#else
    const std::string max_t = std::to_string(std::max(15, timeout_sec));
    std::vector<std::string> sargs = {
        "curl", "-fLsS",
        "--proto", "=http,https",
        "--proto-redir", require_https_redir ? "=https" : "=http,https",
        "--retry", "2", "--connect-timeout", "15",
        "--max-time", max_t
    };
    if (use_resume) {
        sargs.push_back("-C");
        sargs.push_back("-");
    }
    sargs.push_back("-D");
    sargs.push_back(hdr_path.string());
    sargs.push_back("-o");
    sargs.push_back(dst_part.string());
    sargs.push_back("--");
    sargs.push_back(url);

    std::vector<char*> argv;
    argv.reserve(sargs.size() + 1);
    for (auto& a : sargs) argv.push_back(a.data());
    argv.push_back(nullptr);
    pid_t pid = 0;
    if (posix_spawnp(&pid, "curl", nullptr, nullptr, argv.data(), environ) == 0) {
        int status = 0;
        if (waitpid(pid, &status, 0) >= 0 && WIFEXITED(status)) rc = WEXITSTATUS(status);
    }
#endif
    // If resumed request returned HTTP 416 (Range Not Satisfiable), discard stale .part and restart cleanly once.
    if (use_resume && rc != 0 && last_http_status_from_headers(hdr_path) == 416) {
        fs::remove(dst_part, ec);
        fs::remove(hdr_path, ec);
        return run_curl_download(url, dst_part, hdr_path, timeout_sec, false);
    }
    return rc;
}

int run_tar_bz2_extract(const fs::path& archive_path, const fs::path& dst_dir, int timeout_sec = 180) {
    std::error_code ec;
    fs::create_directories(dst_dir, ec);
    int rc = -1;
#ifdef _WIN32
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
    std::wstring tar_exe = L"tar.exe";
    wchar_t sys_dir[MAX_PATH]{};
    if (GetSystemDirectoryW(sys_dir, MAX_PATH) > 0) {
        const fs::path sys_tar = fs::path(sys_dir) / L"tar.exe";
        if (fs::exists(sys_tar, ec)) tar_exe = sys_tar.wstring();
    }
    const std::vector<std::wstring> wargs = {
        tar_exe, L"-xjf", archive_path.wstring(), L"-C", dst_dir.wstring(), L"--strip-components=1"
    };
    std::wstring cmdline;
    for (size_t i = 0; i < wargs.size(); ++i) {
        if (i > 0) cmdline.push_back(L' ');
        cmdline += quote_warg(wargs[i]);
    }
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (CreateProcessW(nullptr, cmdline.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        const DWORD wr = WaitForSingleObject(pi.hProcess, static_cast<DWORD>(std::max(30, timeout_sec) * 1000));
        if (wr == WAIT_TIMEOUT) {
            TerminateProcess(pi.hProcess, 1);
            rc = -2;
        } else {
            DWORD exit_code = 1;
            if (GetExitCodeProcess(pi.hProcess, &exit_code)) rc = static_cast<int>(exit_code);
        }
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
#else
    std::vector<std::string> sargs = {
        "tar", "-xjf", archive_path.string(), "-C", dst_dir.string(), "--strip-components=1"
    };
    std::vector<char*> argv;
    argv.reserve(sargs.size() + 1);
    for (auto& a : sargs) argv.push_back(a.data());
    argv.push_back(nullptr);
    pid_t pid = 0;
    if (posix_spawnp(&pid, "tar", nullptr, nullptr, argv.data(), environ) == 0) {
        int status = 0;
        if (waitpid(pid, &status, 0) >= 0 && WIFEXITED(status)) rc = WEXITSTATUS(status);
    }
#endif
    return rc;
}

bool headers_indicate_html_error(const fs::path& hdr_path) {
    std::ifstream ifs(hdr_path, std::ios::binary);
    if (!ifs) return false;
    std::string line, last_ct;
    while (std::getline(ifs, line)) {
        const std::string low = to_lower_ascii(trim_ascii(line));
        if (low.rfind("content-type:", 0) == 0) {
            last_ct = trim_ascii(low.substr(13));
        }
    }
    return last_ct.find("text/html") != std::string::npos || last_ct.find("application/xhtml") != std::string::npos;
}

ModelRegistrySnapshot load_registry_unlocked() {
    ModelRegistrySnapshot snap;
    snap.version = 1;
    snap.models_dir = models_cache_dir();
    const fs::path reg_p = utf8_to_path(snap.models_dir) / "registry.json";
    snap.registry_path = path_to_generic_utf8(reg_p);

    std::error_code ec;
    if (!fs::exists(reg_p, ec)) return snap;

    try {
        std::ifstream ifs(reg_p, std::ios::binary);
        if (!ifs) return snap;
        nlohmann::json j = nlohmann::json::parse(ifs);
        if (!j.is_object()) return snap;
        snap.version = j.value("version", 1);
        if (j.contains("mirror") && j["mirror"].is_string()) {
            const std::string m = to_lower_ascii(trim_ascii(j["mirror"].get<std::string>()));
            snap.mirror = (m == "hf-mirror" || m == "mirror" || m == "china") ? "hf-mirror" : "official";
        }

        if (j.contains("installed") && j["installed"].is_object()) {
            for (auto it = j["installed"].begin(); it != j["installed"].end(); ++it) {
                if (!it.value().is_object()) continue;
                const auto& e = it.value();
                InstalledModelEntry entry;
                entry.id = e.value("id", it.key());
                entry.kind = e.value("kind", "");
                entry.filename = e.value("filename", "");
                entry.path = e.value("path", "");
                entry.bytes = e.value("bytes", static_cast<uint64_t>(0));
                entry.sha256 = e.value("sha256", "");
                entry.installed_at = e.value("installedAt", e.value("installed_at", ""));
                if (const auto* spec = find_builtin_model_spec(entry.id)) {
                    if (entry.kind.empty()) entry.kind = spec->kind;
                    if (entry.filename.empty()) entry.filename = spec->filename;
                }
                const fs::path ep = utf8_to_path(entry.path);
                if (!entry.path.empty() && fs::exists(ep, ec)) {
                    if (entry.bytes == 0) {
                        if (fs::is_regular_file(ep, ec)) {
                            const auto sz = fs::file_size(ep, ec);
                            if (!ec) entry.bytes = sz;
                        } else if (fs::is_directory(ep, ec)) {
                            uint64_t total_sz = 0;
                            for (const auto& de : fs::directory_iterator(ep, ec)) {
                                if (ec) break;
                                std::error_code fec;
                                if (de.is_regular_file(fec)) {
                                    const auto sz = de.file_size(fec);
                                    if (!fec) total_sz += sz;
                                }
                            }
                            entry.bytes = total_sz;
                        }
                    }
                    snap.installed[entry.id] = std::move(entry);
                }
            }
        }

        if (j.contains("active") && j["active"].is_object()) {
            for (auto it = j["active"].begin(); it != j["active"].end(); ++it) {
                if (!it.value().is_string()) continue;
                const std::string mid = it.value().get<std::string>();
                if (!mid.empty() && snap.installed.count(mid) > 0) {
                    snap.active[it.key()] = mid;
                }
            }
        }
    } catch (...) {
    }
    return snap;
}

bool save_registry_unlocked(const ModelRegistrySnapshot& snap) {
    std::error_code ec;
    const fs::path dir = utf8_to_path(snap.models_dir.empty() ? models_cache_dir() : snap.models_dir);
    fs::create_directories(dir, ec);
    const fs::path reg_p = dir / "registry.json";

    nlohmann::json active_j = {
        {"sherpa_asr", ""},
        {"whisper", ""},
        {"face_onnx", ""},
        {"identity_onnx", ""},
        {"speaker_embedding_onnx", ""},
        {"vision_onnx", ""},
        {"aesthetic_onnx", ""},
        {"vad_onnx", ""},
        {"matting_onnx", ""},
        {"interactive_matte_onnx", ""},
        {"stem_onnx", ""},
        {"tts_onnx", ""},
        {"tts_clone_onnx", ""}
    };
    for (const auto& [k, v] : snap.active) {
        active_j[k] = v;
    }

    nlohmann::json installed_j = nlohmann::json::object();
    for (const auto& [id, e] : snap.installed) {
        installed_j[id] = {
            {"id", e.id},
            {"kind", e.kind},
            {"filename", e.filename},
            {"path", e.path},
            {"bytes", e.bytes},
            {"sha256", e.sha256},
            {"installedAt", e.installed_at}
        };
    }

    const std::string norm_mirror = (to_lower_ascii(trim_ascii(snap.mirror)) == "hf-mirror") ? "hf-mirror" : "official";
    nlohmann::json root = {
        {"version", 1},
        {"mirror", norm_mirror},
        {"active", active_j},
        {"installed", installed_j}
    };

    static std::atomic<uint64_t> tmp_seq{0};
    fs::path tmp_p = reg_p;
    tmp_p += ".tmp." + std::to_string(tmp_seq.fetch_add(1, std::memory_order_relaxed)) + "." +
             std::to_string(std::hash<std::thread::id>{}(std::this_thread::get_id()));
    {
        std::ofstream ofs(tmp_p, std::ios::binary | std::ios::trunc);
        if (!ofs) return false;
        ofs << root.dump(2) << "\n";
        ofs.flush();
        if (!ofs.good()) {
            ofs.close();
            fs::remove(tmp_p, ec);
            return false;
        }
    }
    fs::remove(reg_p, ec);
    ec.clear();
    fs::rename(tmp_p, reg_p, ec);
    if (ec) {
        fs::copy_file(tmp_p, reg_p, fs::copy_options::overwrite_existing, ec);
        fs::remove(tmp_p, ec);
        return !ec;
    }
    return true;
}

// ONNX Runtime dynamic probing is implemented centrally in onnx_runtime_runner.cpp (`get_onnx_runtime_status()`).

} // namespace

std::string models_cache_dir() {
    const fs::path p = utf8_to_path(ai_cache_root()) / "Models";
    std::error_code ec;
    fs::create_directories(p, ec);
    return path_to_generic_utf8(p);
}

std::string compute_bytes_sha256_hex(const uint8_t* data, size_t len) {
    Sha256 sha;
    if (data && len > 0) sha.update(data, len);
    return sha.final_hex();
}

std::string compute_file_sha256_hex(const std::string& file_path) {
    std::ifstream ifs(utf8_to_path(file_path), std::ios::binary);
    if (!ifs) return {};
    Sha256 sha;
    std::array<uint8_t, 65536> chunk{};
    while (ifs) {
        ifs.read(reinterpret_cast<char*>(chunk.data()), static_cast<std::streamsize>(chunk.size()));
        const std::streamsize got = ifs.gcount();
        if (got > 0) sha.update(chunk.data(), static_cast<size_t>(got));
    }
    return sha.final_hex();
}

const std::vector<BuiltinModelSpec>& builtin_model_catalog() {
    static const std::vector<BuiltinModelSpec> kCatalog = {
        {
            "sherpa-sensevoice-small-int8", "sherpa_asr", "sherpa-sensevoice-small-int8/model.int8.onnx",
            "SenseVoice Small INT8 (sherpa-onnx, ZH/EN/JA/KO/YUE, Punct + ITN + Token Timestamps)",
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2",
            163002883ULL, true,
            "Apache-2.0", "https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models"
        },
        {
            "sherpa-paraformer-zh-int8", "sherpa_asr", "sherpa-paraformer-zh-int8/model.int8.onnx",
            "Paraformer ZH INT8 (sherpa-onnx, Mandarin High-Precision Token Timestamps)",
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-paraformer-zh-2023-09-14.tar.bz2",
            234051698ULL, false,
            "MIT", "https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models"
        },
        {
            "whisper-tiny", "whisper", "ggml-tiny.bin",
            "Whisper Tiny (Multilingual, Fast)",
            "ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            75ULL * 1024ULL * 1024ULL, false,
            "MIT", "https://huggingface.co/ggerganov/whisper.cpp"
        },
        {
            "whisper-base", "whisper", "ggml-base.bin",
            "Whisper Base (Balanced Accuracy)",
            "ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            142ULL * 1024ULL * 1024ULL, true,
            "MIT", "https://huggingface.co/ggerganov/whisper.cpp"
        },
        {
            "whisper-small", "whisper", "ggml-small.bin",
            "Whisper Small (High Accuracy)",
            "ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
            466ULL * 1024ULL * 1024ULL, false,
            "MIT", "https://huggingface.co/ggerganov/whisper.cpp"
        },
        {
            "whisper-large-v3-turbo-q5", "whisper", "ggml-large-v3-turbo-q5_0.bin",
            "Whisper Large v3 Turbo Q5 (Studio)",
            "ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
            547ULL * 1024ULL * 1024ULL, false,
            "MIT", "https://huggingface.co/ggerganov/whisper.cpp"
        },
        {
            "onnx-yunet-face", "face_onnx", "face_detection_yunet_2023mar.onnx",
            "YuNet Face Detector (ONNX)",
            "opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
            232ULL * 1024ULL, true,
            "MIT", "https://huggingface.co/opencv/face_detection_yunet"
        },
        {
            "onnx-sface-identity", "identity_onnx", "face_recognition_sface_2021dec.onnx",
            "SFace Identity Embedding (ONNX, YuNet five-landmark alignment)",
            "opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
            38696353ULL, false,
            "Apache-2.0", "https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface",
            {}, "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"
        },
        {
            "onnx-campplus-speaker", "speaker_embedding_onnx", "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
            "3D-Speaker CAM++ Speaker Embedding (ONNX, 16kHz, sherpa-onnx API 17 compatible)",
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
            28281139ULL, true,
            "Apache-2.0", "https://github.com/modelscope/3D-Speaker",
            {}, "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25"
        },
        {
            "onnx-clip-vit-b32-visual", "vision_onnx", "clip-vit-b32-visual-int8.onnx",
            "CLIP ViT-B/32 Vision (ONNX)",
            "Qdrant/clip-ViT-B-32-vision/resolve/main/model.onnx",
            351686194ULL, true,
            "MIT", "https://huggingface.co/Qdrant/clip-ViT-B-32-vision",
            {}, "c68d3d9a200ddd2a8c8a5510b576d4c94d1ae383bf8b36dd8c084f94e1fb4d63"
        },
        {
            "onnx-aesthetic-v2", "aesthetic_onnx", "aesthetic_scorer_mlp.onnx",
            "Aesthetic Scorer v2 MLP (ONNX)",
            "shunk031/aesthetics-predictor-v2-sac-logos-ava1-l14-linearMSE/resolve/main/model.onnx",
            2ULL * 1024ULL * 1024ULL, false,
            "MIT (Code) / Upstream Model Card", "https://huggingface.co/shunk031/aesthetics-predictor-v2-sac-logos-ava1-l14-linearMSE"
        },
        {
            "silero-vad", "vad_onnx", "silero_vad.onnx",
            "Silero VAD v5 (ONNX)",
            "onnx-community/silero-vad/resolve/main/onnx/model.onnx",
            2300000ULL, true,
            "MIT", "https://huggingface.co/onnx-community/silero-vad"
        },
        {
            "onnx-modnet-portrait", "matting_onnx", "modnet_photographic_portrait_matting.onnx",
            "MODNet Portrait Matting (ONNX)",
            "Xenova/modnet/resolve/main/onnx/model.onnx",
            25888640ULL, true,
            "Apache-2.0", "https://huggingface.co/Xenova/modnet"
        },
        {
            "slimsam-77-encoder", "interactive_matte_onnx", "slimsam-77-encoder.onnx",
            "SlimSAM-77 Vision Encoder (ONNX, Interactive Matting)",
            "Xenova/slimsam-77-uniform/resolve/main/onnx/vision_encoder.onnx",
            23276014ULL, true,
            "Apache-2.0", "https://huggingface.co/Xenova/slimsam-77-uniform"
        },
        {
            "slimsam-77-decoder", "interactive_matte_onnx", "slimsam-77-decoder.onnx",
            "SlimSAM-77 Prompt & Mask Decoder (ONNX, Interactive Matting)",
            "Xenova/slimsam-77-uniform/resolve/main/onnx/prompt_encoder_mask_decoder.onnx",
            16557892ULL, true,
            "Apache-2.0", "https://huggingface.co/Xenova/slimsam-77-uniform"
        },
        {
            "spleeter-2stems-vocals", "stem_onnx", "spleeter-2stems-vocals.fp16.onnx",
            "Spleeter 2-Stems Vocals FP16 (ONNX)",
            "csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/main/vocals.fp16.onnx",
            19681017ULL, true,
            "MIT", "https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16"
        },
        {
            "spleeter-2stems-accompaniment", "stem_onnx", "spleeter-2stems-accompaniment.fp16.onnx",
            "Spleeter 2-Stems Accompaniment FP16 (ONNX)",
            "csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/main/accompaniment.fp16.onnx",
            19681024ULL, true,
            "MIT", "https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16"
        },
        {
            "kokoro-82m-v1.0", "tts_onnx", "kokoro-v1.0.onnx",
            "Kokoro 82M v1.0 Multilingual Neural TTS (ONNX)",
            "onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model.onnx",
            325532387ULL, true,
            "Apache-2.0", "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX"
        },
        {
            "kokoro-82m-voices", "tts_onnx", "voices-v1.0.bin",
            "Kokoro 82M v1.0 54-Voice Embeddings (voices-v1.0.bin)",
            "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin",
            28214398ULL, true,
            "Apache-2.0", "https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0",
            {},
            "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"
        },
        {
            "chatterbox-turbo-onnx", "tts_clone_onnx", "chatterbox-turbo-speech-encoder.onnx",
            "Chatterbox Turbo Zero-Shot Voice Cloning (ONNX)",
            "ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/speech_encoder.onnx",
            120000000ULL, false,
            "MIT", "https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX"
        },
        {
            "pocket-tts-onnx", "tts_clone_onnx", "pocket-tts-flow-lm-main.onnx",
            "Pocket TTS Neural Speech & Cloning (ONNX)",
            "KevinAHM/pocket-tts-onnx/resolve/main/onnx/flow_lm_main.onnx",
            95000000ULL, false,
            "CC-BY-4.0", "https://huggingface.co/KevinAHM/pocket-tts-onnx"
        },
        {
            "slimsam-77-bundle", "interactive_matte_onnx", "slimsam-77-bundle",
            "SlimSAM-77 Complete Bundle (Encoder + Prompt/Mask Decoder, ONNX)",
            "Xenova/slimsam-77-uniform/resolve/main/onnx/vision_encoder.onnx",
            39833906ULL, true,
            "Apache-2.0", "https://huggingface.co/Xenova/slimsam-77-uniform",
            {
                {
                    "slimsam-77-encoder.onnx",
                    "Xenova/slimsam-77-uniform/resolve/main/onnx/vision_encoder.onnx",
                    23276014ULL,
                    "9f8433273a6750b587779baa0cf5508111001bf7e7acfcf585d370139fd366d0"
                },
                {
                    "slimsam-77-decoder.onnx",
                    "Xenova/slimsam-77-uniform/resolve/main/onnx/prompt_encoder_mask_decoder.onnx",
                    16557892ULL,
                    "f4514391764fbd56e08e119060d874ecd7d52994bfb1968af159e12d4943b5bb"
                }
            },
            ""
        },
        {
            "spleeter-2stems-bundle", "stem_onnx", "spleeter-2stems-bundle",
            "Spleeter 2-Stems Complete Bundle (Vocals + Accompaniment FP16, ONNX)",
            "csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/main/vocals.fp16.onnx",
            39362041ULL, true,
            "MIT", "https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16",
            {
                {
                    "spleeter-2stems-vocals.fp16.onnx",
                    "csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/main/vocals.fp16.onnx",
                    19681017ULL,
                    "24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668"
                },
                {
                    "spleeter-2stems-accompaniment.fp16.onnx",
                    "csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/main/accompaniment.fp16.onnx",
                    19681024ULL,
                    "d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0"
                }
            },
            ""
        },
        {
            "chatterbox-turbo-bundle", "tts_clone_onnx", "chatterbox-turbo-bundle",
            "Chatterbox Turbo Complete Bundle (5-File Zero-Shot Voice Cloning, ONNX)",
            "ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/speech_encoder.onnx",
            580000000ULL, false,
            "MIT", "https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX",
            {
                {
                    "speech_encoder.onnx",
                    "ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/speech_encoder.onnx",
                    120000000ULL,
                    ""
                },
                {
                    "embed_tokens.onnx",
                    "ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/embed_tokens.onnx",
                    40000000ULL,
                    ""
                },
                {
                    "language_model.onnx",
                    "ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/language_model.onnx",
                    280000000ULL,
                    ""
                },
                {
                    "conditional_decoder.onnx",
                    "ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/conditional_decoder.onnx",
                    138000000ULL,
                    ""
                },
                {
                    "tokenizer.json",
                    "ResembleAI/chatterbox-turbo-ONNX/resolve/main/tokenizer.json",
                    2000000ULL,
                    ""
                }
            },
            ""
        },
        {
            "pocket-tts-bundle", "tts_clone_onnx", "pocket-tts-bundle",
            "Pocket TTS Complete Bundle (4-File Neural Speech & Cloning, ONNX)",
            "KevinAHM/pocket-tts-onnx/resolve/main/onnx/flow_lm_main.onnx",
            220000000ULL, false,
            "CC-BY-4.0", "https://huggingface.co/KevinAHM/pocket-tts-onnx",
            {
                {
                    "mimi_encoder.onnx",
                    "KevinAHM/pocket-tts-onnx/resolve/main/onnx/mimi_encoder.onnx",
                    45000000ULL,
                    ""
                },
                {
                    "flow_lm_main.onnx",
                    "KevinAHM/pocket-tts-onnx/resolve/main/onnx/flow_lm_main.onnx",
                    95000000ULL,
                    ""
                },
                {
                    "mimi_decoder.onnx",
                    "KevinAHM/pocket-tts-onnx/resolve/main/onnx/mimi_decoder.onnx",
                    78000000ULL,
                    ""
                },
                {
                    "tokenizer.model",
                    "KevinAHM/pocket-tts-onnx/resolve/main/tokenizer.model",
                    2000000ULL,
                    ""
                }
            },
            ""
        }
    };
    return kCatalog;
}

const BuiltinModelSpec* find_builtin_model_spec(const std::string& model_id) {
    for (const auto& s : builtin_model_catalog()) {
        if (s.id == model_id) return &s;
    }
    return nullptr;
}

ModelRegistrySnapshot load_model_registry() {
    std::lock_guard<std::mutex> lk(registry_mutex());
    return load_registry_unlocked();
}

bool save_model_registry(const ModelRegistrySnapshot& snap) {
    std::lock_guard<std::mutex> lk(registry_mutex());
    return save_registry_unlocked(snap);
}

std::string resolve_active_model_path(const std::string& kind, std::string* out_model_id) {
    const auto snap = load_model_registry();
    auto ait = snap.active.find(kind);
    if (ait != snap.active.end() && !ait->second.empty()) {
        auto iit = snap.installed.find(ait->second);
        if (iit != snap.installed.end() && !iit->second.path.empty()) {
            std::error_code ec;
            if (fs::exists(utf8_to_path(iit->second.path), ec)) {
                if (out_model_id) *out_model_id = iit->second.id;
                return iit->second.path;
            }
        }
    }
    // Fallback: if any installed model of `kind` exists on disk, return the first deterministic match.
    for (const auto& spec : builtin_model_catalog()) {
        if (spec.kind != kind) continue;
        auto iit = snap.installed.find(spec.id);
        if (iit != snap.installed.end() && !iit->second.path.empty()) {
            std::error_code ec;
            if (fs::exists(utf8_to_path(iit->second.path), ec)) {
                if (out_model_id) *out_model_id = iit->second.id;
                return iit->second.path;
            }
        }
    }
    if (out_model_id) out_model_id->clear();
    return {};
}

ModelOperationResult register_local_model(
    const std::string& model_id,
    const std::string& local_file_path,
    bool copy_into_models_dir,
    bool activate
) {
    ModelOperationResult res;
    res.model_id = model_id;
    const auto* spec = find_builtin_model_spec(model_id);
    if (!spec) {
        res.error = "Unknown model_id: " + model_id;
        return res;
    }
    std::error_code ec;
    fs::path src = utf8_to_path(local_file_path);
    if (spec->kind == "sherpa_asr" && fs::exists(src, ec) && fs::is_directory(src, ec)) {
        if (fs::exists(src / "model.int8.onnx", ec)) src = src / "model.int8.onnx";
        else if (fs::exists(src / "model.onnx", ec)) src = src / "model.onnx";
    }
    if (!fs::exists(src, ec) || !fs::is_regular_file(src, ec)) {
        res.error = "Local model file not found: " + local_file_path;
        return res;
    }
    const uint64_t fbytes = fs::file_size(src, ec);
    if (ec || fbytes == 0) {
        res.error = "Local model file is empty: " + local_file_path;
        return res;
    }

    fs::path final_path = fs::weakly_canonical(src, ec);
    if (ec) final_path = src;
    if (copy_into_models_dir) {
        const fs::path mdir = utf8_to_path(models_cache_dir());
        const fs::path dst = mdir / utf8_to_path(spec->filename);
        fs::create_directories(dst.parent_path(), ec);
        ec.clear();
        if (final_path != dst) {
            static std::atomic<uint64_t> copy_seq{0};
            const fs::path tmp_dst = dst.parent_path() / utf8_to_path(dst.filename().string() + ".part.copy." + std::to_string(copy_seq.fetch_add(1, std::memory_order_relaxed)));
            fs::copy_file(src, tmp_dst, fs::copy_options::overwrite_existing, ec);
            if (ec) {
                fs::remove(tmp_dst, ec);
                res.error = "Failed to copy model file into Models directory.";
                return res;
            }
            fs::remove(dst, ec);
            ec.clear();
            fs::rename(tmp_dst, dst, ec);
            if (ec) {
                fs::remove(tmp_dst, ec);
                res.error = "Failed to commit copied model file into Models directory.";
                return res;
            }
            // Also copy companion tokens.txt for sherpa_asr packages when present beside the source model.
            if (spec->kind == "sherpa_asr") {
                const fs::path src_tok = src.parent_path() / "tokens.txt";
                const fs::path dst_tok = dst.parent_path() / "tokens.txt";
                if (fs::exists(src_tok, ec) && src_tok != dst_tok) {
                    fs::copy_file(src_tok, dst_tok, fs::copy_options::overwrite_existing, ec);
                }
            }
        }
        final_path = dst;
    }

    const std::string final_utf8 = path_to_generic_utf8(final_path);
    const std::string sha = compute_file_sha256_hex(final_utf8);
    if (sha.empty()) {
        res.error = "Failed to compute SHA-256 for model file.";
        return res;
    }

    {
        std::lock_guard<std::mutex> lk(registry_mutex());
        auto snap = load_registry_unlocked();
        InstalledModelEntry entry;
        entry.id = spec->id;
        entry.kind = spec->kind;
        entry.filename = spec->filename;
        entry.path = final_utf8;
        entry.bytes = fbytes;
        entry.sha256 = sha;
        entry.installed_at = utc_now_iso8601();
        snap.installed[spec->id] = entry;
        if (activate || snap.active[spec->kind].empty()) {
            snap.active[spec->kind] = spec->id;
        }
        if (!save_registry_unlocked(snap)) {
            res.error = "Failed to persist registry.json.";
            return res;
        }
    }

    if (spec->kind == "matting_onnx") {
        invalidate_portrait_matte_cache();
    } else if (spec->kind == "interactive_matte_onnx") {
        clear_slimsam_embedding_cache();
        invalidate_interactive_matte_cache();
    }
    res.ok = true;
    res.path = final_utf8;
    res.sha256 = sha;
    res.bytes = fbytes;
    return res;
}

ModelOperationResult activate_installed_model(const std::string& model_id) {
    ModelOperationResult res;
    res.model_id = model_id;
    std::lock_guard<std::mutex> lk(registry_mutex());
    auto snap = load_registry_unlocked();
    auto it = snap.installed.find(model_id);
    if (it == snap.installed.end()) {
        res.error = "Model is not installed: " + model_id;
        return res;
    }
    snap.active[it->second.kind] = model_id;
    if (!save_registry_unlocked(snap)) {
        res.error = "Failed to save registry.json.";
        return res;
    }
    if (it->second.kind == "matting_onnx") {
        invalidate_portrait_matte_cache();
    } else if (it->second.kind == "interactive_matte_onnx") {
        clear_slimsam_embedding_cache();
        invalidate_interactive_matte_cache();
    }
    res.ok = true;
    res.path = it->second.path;
    res.sha256 = it->second.sha256;
    res.bytes = it->second.bytes;
    return res;
}

ModelOperationResult delete_installed_model(const std::string& model_id, bool remove_file) {
    ModelOperationResult res;
    res.model_id = model_id;
    std::lock_guard<std::mutex> lk(registry_mutex());
    auto snap = load_registry_unlocked();
    auto it = snap.installed.find(model_id);
    if (it == snap.installed.end()) {
        res.error = "Model is not installed: " + model_id;
        return res;
    }
    const std::string kind = it->second.kind;
    const std::string mpath = it->second.path;
    const fs::path models_dir = utf8_to_path(snap.models_dir);
    snap.installed.erase(it);

    if (snap.active[kind] == model_id) {
        snap.active[kind].clear();
        for (const auto& [oid, oe] : snap.installed) {
            if (oe.kind == kind) {
                snap.active[kind] = oid;
                break;
            }
        }
    }

    if (remove_file && !mpath.empty()) {
        std::error_code ec;
        const fs::path fp = fs::weakly_canonical(utf8_to_path(mpath), ec);
        const fs::path md = fs::weakly_canonical(models_dir, ec);
        if (!ec && !fp.empty() && !md.empty()) {
            const fs::path rel = fs::relative(fp, md, ec);
            const std::string rel_s = path_to_generic_utf8(rel);
            // Only unlink regular files or non-symlink subdirectories strictly inside our managed Models/ directory (blocks `..` & symlink escapes).
            if (!ec && !rel.empty() && !rel.is_absolute() && rel_s != "." &&
                rel_s.rfind("..", 0) != 0 && rel_s.find("/../") == std::string::npos) {
                if (fs::is_regular_file(fp, ec)) {
                    fs::remove(fp, ec);
                } else if (fs::is_directory(fp, ec) && !fs::is_symlink(fp, ec)) {
                    fs::remove_all(fp, ec);
                }
            }
        }
    }

    if (!save_registry_unlocked(snap)) {
        res.error = "Failed to save registry.json after deletion.";
        return res;
    }
    if (kind == "matting_onnx") {
        invalidate_portrait_matte_cache();
    } else if (kind == "interactive_matte_onnx") {
        clear_slimsam_embedding_cache();
        invalidate_interactive_matte_cache();
    }
    res.ok = true;
    res.path = mpath;
    return res;
}

ModelOperationResult set_model_registry_mirror(const std::string& mirror) {
    ModelOperationResult res;
    const std::string mlow = to_lower_ascii(trim_ascii(mirror));
    if (mlow != "official" && mlow != "hf-mirror") {
        res.error = "mirror must be \"official\" or \"hf-mirror\".";
        return res;
    }
    std::lock_guard<std::mutex> lk(registry_mutex());
    auto snap = load_registry_unlocked();
    snap.mirror = mlow;
    if (!save_registry_unlocked(snap)) {
        res.error = "Failed to persist mirror in registry.json.";
        return res;
    }
    res.ok = true;
    res.path = snap.registry_path;
    return res;
}

ModelOperationResult download_builtin_model(
    const std::string& model_id,
    const std::string& mirror,
    const std::string& expected_sha256,
    bool activate,
    bool resume
) {
    static std::mutex dl_mutex;
    std::lock_guard<std::mutex> dl_lock(dl_mutex);

    ModelOperationResult res;
    res.model_id = model_id;
    const auto* spec = find_builtin_model_spec(model_id);
    if (!spec) {
        res.error = "Unknown model_id: " + model_id;
        return res;
    }

    std::string eff_mirror = to_lower_ascii(trim_ascii(mirror));
    if (eff_mirror.empty()) {
        eff_mirror = load_model_registry().mirror;
    }

    auto build_candidate_urls = [&](
        const std::string& filename,
        const std::string& hf_path,
        const std::string& bundle_subdir
    ) -> std::vector<std::string> {
        const bool is_direct_url = (hf_path.rfind("https://", 0) == 0 || hf_path.rfind("http://", 0) == 0);
        std::vector<std::string> urls;
        if (const std::string env_base = get_env_directcut("MODEL_BASE_URL"); !env_base.empty()) {
            std::string base = trim_ascii(env_base);
            while (!base.empty() && base.back() == '/') base.pop_back();
            const std::string low_b = to_lower_ascii(base);
            const bool is_hf_host = (low_b.find("huggingface.co") != std::string::npos || low_b.find("hf-mirror.com") != std::string::npos);
            if (is_direct_url) {
                urls.push_back(hf_path);
            } else if (is_hf_host) {
                urls.push_back(base + "/" + hf_path);
            } else {
                if (!bundle_subdir.empty()) {
                    urls.push_back(base + "/" + bundle_subdir + "/" + filename);
                }
                urls.push_back(base + "/" + filename);
                urls.push_back(base + "/" + hf_path);
            }
        } else if (is_direct_url) {
            urls.push_back(hf_path);
        } else {
            const std::string host = (eff_mirror == "hf-mirror" || eff_mirror == "mirror" || eff_mirror == "china")
                ? "https://hf-mirror.com"
                : "https://huggingface.co";
            urls.push_back(host + "/" + hf_path);
        }
        return urls;
    };

    std::error_code ec;
    const fs::path mdir = utf8_to_path(models_cache_dir());
    fs::create_directories(mdir, ec);

    // Multi-file atomic bundle download path (<Models>/<spec->id>/<file.filename>).
    if (!spec->bundle_files.empty()) {
        struct StagedBundleFile {
            std::string filename;
            fs::path part_path;
            fs::path hdr_path;
            std::string sha256;
            uint64_t bytes = 0;
        };
        std::vector<StagedBundleFile> staged;
        staged.reserve(spec->bundle_files.size());

        struct BundleCleanup {
            std::vector<StagedBundleFile>& files;
            bool committed = false;
            bool preserve_parts = false;
            ~BundleCleanup() {
                std::error_code e;
                for (const auto& sf : files) {
                    if (!committed && !preserve_parts && !sf.part_path.empty()) fs::remove(sf.part_path, e);
                    if (!sf.hdr_path.empty()) fs::remove(sf.hdr_path, e);
                }
            }
        } bguard{staged, false, false};

        std::string first_url;
        uint64_t total_bytes = 0;
        std::ostringstream manifest_ss;

        for (size_t idx = 0; idx < spec->bundle_files.size(); ++idx) {
            const auto& bf = spec->bundle_files[idx];
            if (bf.filename.empty() || bf.filename.find("..") != std::string::npos ||
                bf.filename.find('/') != std::string::npos || bf.filename.find('\\') != std::string::npos) {
                res.error = "Invalid bundle filename in spec " + model_id + ": " + bf.filename;
                return res;
            }
            const auto urls = build_candidate_urls(bf.filename, bf.hf_path, spec->id);
            const std::string tag = spec->id + "." + std::to_string(idx);
            StagedBundleFile sf;
            sf.filename = bf.filename;
            sf.part_path = mdir / utf8_to_path(tag + ".part");
            sf.hdr_path = mdir / utf8_to_path(tag + ".hdr");
            staged.push_back(sf);
            auto& cur = staged.back();
            const std::string exp_file_sha = to_lower_ascii(trim_ascii(bf.sha256));

            bool downloaded = false;
            bool had_safe_url = false;
            bool preserve_for_resume = false;
            std::string used_url;

            if (!resume) {
                fs::remove(cur.part_path, ec);
            } else if (!exp_file_sha.empty() && fs::exists(cur.part_path, ec) && fs::file_size(cur.part_path, ec) > 0) {
                const std::string existing_sha = compute_file_sha256_hex(path_to_generic_utf8(cur.part_path));
                if (existing_sha == exp_file_sha) {
                    downloaded = true;
                    cur.sha256 = existing_sha;
                }
            }

            if (!downloaded) {
                for (const auto& u : urls) {
                    if (!url_is_safe_http(u)) continue;
                    had_safe_url = true;
                    fs::remove(cur.hdr_path, ec);
                    const int rc = run_curl_download(u, cur.part_path, cur.hdr_path, 600, resume);
                    const int status = last_http_status_from_headers(cur.hdr_path);
                    const bool is_html = headers_indicate_html_error(cur.hdr_path);
                    if (rc == 0 && fs::exists(cur.part_path, ec) && fs::file_size(cur.part_path, ec) > 0 && !is_html) {
                        downloaded = true;
                        used_url = u;
                        break;
                    }
                    if (resume && !is_html && !(status >= 400 && status < 500) &&
                        fs::exists(cur.part_path, ec) && fs::file_size(cur.part_path, ec) > 0) {
                        preserve_for_resume = true;
                    } else {
                        fs::remove(cur.part_path, ec);
                    }
                    fs::remove(cur.hdr_path, ec);
                }
            }
            if (first_url.empty() && !used_url.empty()) first_url = used_url;
            res.url = first_url;
            if (!downloaded) {
                bguard.preserve_parts = preserve_for_resume;
                res.error = had_safe_url
                    ? (preserve_for_resume
                        ? ("Interrupted downloading bundle file " + bf.filename + " for " + model_id + " (partial .part retained for resume).")
                        : ("Failed to download bundle file " + bf.filename + " for " + model_id + " (cleaned up .part files)."))
                    : ("Rejected unsafe model download URL for " + model_id + "/" + bf.filename + " (HTTPS or strict loopback HTTP required).");
                return res;
            }

            if (cur.sha256.empty()) {
                cur.sha256 = compute_file_sha256_hex(path_to_generic_utf8(cur.part_path));
            }
            if (!exp_file_sha.empty() && cur.sha256 != exp_file_sha) {
                res.error = "SHA-256 mismatch for " + model_id + "/" + bf.filename +
                            " (expected " + exp_file_sha + ", got " + cur.sha256 + ").";
                return res; // BundleCleanup removes all .part files automatically
            }
            cur.bytes = fs::file_size(cur.part_path, ec);
            total_bytes += cur.bytes;
            manifest_ss << cur.filename << ":" << cur.sha256 << "\n";
        }

        const std::string manifest_str = manifest_ss.str();
        const std::string bundle_sha = compute_bytes_sha256_hex(
            reinterpret_cast<const uint8_t*>(manifest_str.data()), manifest_str.size()
        );
        const std::string exp_bundle_sha = to_lower_ascii(trim_ascii(
            !expected_sha256.empty() ? expected_sha256 : spec->expected_sha256
        ));
        if (!exp_bundle_sha.empty() && bundle_sha != exp_bundle_sha) {
            res.error = "Bundle SHA-256 mismatch for " + model_id +
                        " (expected " + exp_bundle_sha + ", got " + bundle_sha + ").";
            return res;
        }

        const fs::path bundle_dir = mdir / utf8_to_path(spec->id);
        fs::create_directories(bundle_dir, ec);
        if (ec) {
            res.error = "Failed to create bundle directory for " + model_id + ".";
            return res;
        }

        for (const auto& sf : staged) {
            const fs::path dst = bundle_dir / utf8_to_path(sf.filename);
            fs::remove(dst, ec);
            ec.clear();
            fs::rename(sf.part_path, dst, ec);
            if (ec) {
                ec.clear();
                fs::copy_file(sf.part_path, dst, fs::copy_options::overwrite_existing, ec);
                if (ec) {
                    res.error = "Failed to commit bundle file " + sf.filename + " for " + model_id + ".";
                    return res;
                }
                fs::remove(sf.part_path, ec);
            }
        }
        bguard.committed = true;

        const std::string bundle_utf8 = path_to_generic_utf8(bundle_dir);
        {
            std::lock_guard<std::mutex> lk(registry_mutex());
            auto snap = load_registry_unlocked();
            InstalledModelEntry entry;
            entry.id = spec->id;
            entry.kind = spec->kind;
            entry.filename = spec->filename;
            entry.path = bundle_utf8;
            entry.bytes = total_bytes;
            entry.sha256 = bundle_sha;
            entry.installed_at = utc_now_iso8601();
            snap.installed[spec->id] = entry;
            if (activate || snap.active[spec->kind].empty()) {
                snap.active[spec->kind] = spec->id;
            }
            if (!save_registry_unlocked(snap)) {
                res.error = "Downloaded model bundle saved, but failed to update registry.json.";
                return res;
            }
        }

        if (spec->kind == "matting_onnx") {
            invalidate_portrait_matte_cache();
        } else if (spec->kind == "interactive_matte_onnx") {
            clear_slimsam_embedding_cache();
            invalidate_interactive_matte_cache();
        }
        res.ok = true;
        res.path = bundle_utf8;
        res.sha256 = bundle_sha;
        res.bytes = total_bytes;
        return res;
    }

    const std::vector<std::string> candidate_urls = build_candidate_urls(spec->filename, spec->hf_path, "");
    const fs::path final_dst = mdir / utf8_to_path(spec->filename);
    fs::create_directories(final_dst.parent_path(), ec);
    const std::string safe_tag = spec->id;
    const fs::path part_dst = mdir / utf8_to_path(safe_tag + ".part");
    const fs::path hdr_dst = mdir / utf8_to_path(safe_tag + ".hdr");

    struct PartCleanup {
        fs::path p;
        fs::path h;
        bool keep = false;
        ~PartCleanup() {
            std::error_code e;
            if (!keep && !p.empty()) fs::remove(p, e);
            if (!h.empty()) fs::remove(h, e);
        }
    } guard{part_dst, hdr_dst, false};

    if (!resume) {
        fs::remove(part_dst, ec);
    }

    bool downloaded = false;
    bool had_safe_url = false;
    bool preserve_for_resume = false;
    std::string used_url;
    for (const auto& u : candidate_urls) {
        if (!url_is_safe_http(u)) continue;
        had_safe_url = true;
        fs::remove(hdr_dst, ec);
        const int rc = run_curl_download(u, part_dst, hdr_dst, 600, resume);
        const int status = last_http_status_from_headers(hdr_dst);
        const bool is_html = headers_indicate_html_error(hdr_dst);
        if (rc == 0 && fs::exists(part_dst, ec) && fs::file_size(part_dst, ec) > 0 && !is_html) {
            downloaded = true;
            used_url = u;
            break;
        }
        if (resume && !is_html && !(status >= 400 && status < 500) &&
            fs::exists(part_dst, ec) && fs::file_size(part_dst, ec) > 0) {
            preserve_for_resume = true;
        } else {
            fs::remove(part_dst, ec);
        }
        fs::remove(hdr_dst, ec);
    }
    res.url = used_url;
    if (!downloaded) {
        if (preserve_for_resume) guard.keep = true;
        res.error = had_safe_url
            ? (preserve_for_resume
                ? ("Interrupted downloading model " + model_id + " (partial .part retained for resume).")
                : ("Failed to download model " + model_id + " (cleaned up .part file)."))
            : ("Rejected unsafe model download URL for " + model_id + " (HTTPS or strict loopback HTTP required).");
        return res;
    }

    const std::string actual_sha = compute_file_sha256_hex(path_to_generic_utf8(part_dst));
    const std::string exp_sha = to_lower_ascii(trim_ascii(
        !expected_sha256.empty() ? expected_sha256 : spec->expected_sha256
    ));
    if (!exp_sha.empty() && actual_sha != exp_sha) {
        res.error = "SHA-256 mismatch for " + model_id + " (expected " + exp_sha + ", got " + actual_sha + ").";
        return res; // PartCleanup removes .part automatically
    }

    const bool is_tar_bz2 = (to_lower_ascii(used_url).size() >= 8 &&
                             to_lower_ascii(used_url).substr(used_url.size() - 8) == ".tar.bz2");
    fs::path resolved_final_dst = final_dst;
    uint64_t fbytes = 0;
    std::string stored_sha = actual_sha;
    if (is_tar_bz2) {
        const fs::path extract_dir = final_dst.parent_path();
        const int trc = run_tar_bz2_extract(part_dst, extract_dir);
        if (trc != 0) {
            res.error = "Failed to extract tar.bz2 model archive for " + model_id + " (tar exit " + std::to_string(trc) + ").";
            return res;
        }
        if (!fs::exists(resolved_final_dst, ec)) {
            if (fs::exists(extract_dir / "model.int8.onnx", ec)) resolved_final_dst = extract_dir / "model.int8.onnx";
            else if (fs::exists(extract_dir / "model.onnx", ec)) resolved_final_dst = extract_dir / "model.onnx";
        }
        if (!fs::exists(resolved_final_dst, ec)) {
            res.error = "Extracted archive did not contain expected ONNX model file for " + model_id + ".";
            return res;
        }
        fbytes = fs::file_size(resolved_final_dst, ec);
        stored_sha = compute_file_sha256_hex(path_to_generic_utf8(resolved_final_dst));
    } else {
        fbytes = fs::file_size(part_dst, ec);
        fs::remove(final_dst, ec);
        ec.clear();
        fs::rename(part_dst, final_dst, ec);
        if (ec) {
            fs::copy_file(part_dst, final_dst, fs::copy_options::overwrite_existing, ec);
            if (ec) {
                res.error = "Failed to move downloaded model into Models directory.";
                return res;
            }
            fs::remove(part_dst, ec);
        }
        guard.keep = true;
    }

    const std::string final_utf8 = path_to_generic_utf8(resolved_final_dst);
    {
        std::lock_guard<std::mutex> lk(registry_mutex());
        auto snap = load_registry_unlocked();
        InstalledModelEntry entry;
        entry.id = spec->id;
        entry.kind = spec->kind;
        entry.filename = spec->filename;
        entry.path = final_utf8;
        entry.bytes = fbytes;
        entry.sha256 = stored_sha;
        entry.installed_at = utc_now_iso8601();
        snap.installed[spec->id] = entry;
        if (activate || snap.active[spec->kind].empty()) {
            snap.active[spec->kind] = spec->id;
        }
        if (!save_registry_unlocked(snap)) {
            res.error = "Downloaded model saved, but failed to update registry.json.";
            return res;
        }
    }

    if (spec->kind == "matting_onnx") {
        invalidate_portrait_matte_cache();
    } else if (spec->kind == "interactive_matte_onnx") {
        clear_slimsam_embedding_cache();
        invalidate_interactive_matte_cache();
    }
    res.ok = true;
    res.path = final_utf8;
    res.sha256 = stored_sha;
    res.bytes = fbytes;
    return res;
}

VisionModelRoutingInfo probe_vision_model_routing() {
    VisionModelRoutingInfo info;
    info.onnx_runtime = get_onnx_runtime_status();
    info.onnx_runtime_loaded = info.onnx_runtime.available;

    std::string fid, vid, aid;
    const std::string fpath = resolve_active_model_path("face_onnx", &fid);
    const std::string vpath = resolve_active_model_path("vision_onnx", &vid);
    const std::string apath = resolve_active_model_path("aesthetic_onnx", &aid);

    info.face_model = fid;
    info.vision_model = vid;
    info.aesthetic_model = aid;

    std::vector<std::string> active_ids;
    if (!fpath.empty() && !fid.empty()) active_ids.push_back(fid);
    if (!vpath.empty() && !vid.empty()) active_ids.push_back(vid);
    if (!apath.empty() && !aid.empty()) active_ids.push_back(aid);

    if (active_ids.empty()) {
        info.model_used = "builtin_cv";
        info.model_source = "builtin_cv";
        return info;
    }

    std::ostringstream oss;
    for (size_t i = 0; i < active_ids.size(); ++i) {
        if (i > 0) oss << ",";
        oss << active_ids[i];
    }
    info.model_used = oss.str();
    info.model_source = info.onnx_runtime_loaded ? "onnx_runtime" : "registered_model_fallback_cv";
    return info;
}

} // namespace directcut
