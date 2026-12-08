#include "directcut/ai_engine.hpp"
#include "directcut/room_io.hpp"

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

std::string to_lower_ascii(std::string s) {
    for (char& ch : s) {
        if (static_cast<unsigned char>(ch) < 0x80) {
            ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
    }
    return s;
}

std::string trim_ascii(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && std::isspace(static_cast<unsigned char>(s[b]))) ++b;
    size_t e = s.size();
    while (e > b && std::isspace(static_cast<unsigned char>(s[e - 1]))) --e;
    return s.substr(b, e - b);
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

int run_curl_download(const std::string& url, const fs::path& dst_part, const fs::path& hdr_path, int timeout_sec = 600) {
    if (!url_is_safe_http(url)) return -1;
    const bool require_https_redir = (to_lower_ascii(url).rfind("https://", 0) == 0);
    std::error_code ec;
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
        L"--max-time", max_t,
        L"-D", hdr_path.wstring(),
        L"-o", dst_part.wstring(),
        L"--",
        utf8_to_wide(url)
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
        "--max-time", max_t, "-D", hdr_path.string(),
        "-o", dst_part.string(),
        "--", url
    };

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
                if (!entry.path.empty() && fs::exists(utf8_to_path(entry.path), ec)) {
                    if (entry.bytes == 0) entry.bytes = fs::file_size(utf8_to_path(entry.path), ec);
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
        {"whisper", ""},
        {"face_onnx", ""},
        {"vision_onnx", ""},
        {"aesthetic_onnx", ""},
        {"vad_onnx", ""}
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
            "whisper-tiny", "whisper", "ggml-tiny.bin",
            "Whisper Tiny (Multilingual, Fast)",
            "ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            75ULL * 1024ULL * 1024ULL, false
        },
        {
            "whisper-base", "whisper", "ggml-base.bin",
            "Whisper Base (Balanced Accuracy)",
            "ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            142ULL * 1024ULL * 1024ULL, true
        },
        {
            "whisper-small", "whisper", "ggml-small.bin",
            "Whisper Small (High Accuracy)",
            "ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
            466ULL * 1024ULL * 1024ULL, false
        },
        {
            "whisper-large-v3-turbo-q5", "whisper", "ggml-large-v3-turbo-q5_0.bin",
            "Whisper Large v3 Turbo Q5 (Studio)",
            "ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
            547ULL * 1024ULL * 1024ULL, false
        },
        {
            "onnx-yunet-face", "face_onnx", "face_detection_yunet_2023mar.onnx",
            "YuNet Face Detector (ONNX)",
            "opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
            232ULL * 1024ULL, true
        },
        {
            "onnx-clip-vit-b32-visual", "vision_onnx", "clip-vit-b32-visual-int8.onnx",
            "CLIP ViT-B/32 Vision INT8 (ONNX)",
            "Qdrant/clip-ViT-B-32-vision/resolve/main/model.onnx",
            88ULL * 1024ULL * 1024ULL, true
        },
        {
            "onnx-aesthetic-v2", "aesthetic_onnx", "aesthetic_scorer_mlp.onnx",
            "Aesthetic Scorer v2 MLP (ONNX)",
            "shunk031/aesthetics-predictor-v2-sac-logos-ava1-l14-linearMSE/resolve/main/model.onnx",
            2ULL * 1024ULL * 1024ULL, false
        },
        {
            "silero-vad", "vad_onnx", "silero_vad.onnx",
            "Silero VAD v5 (ONNX)",
            "onnx-community/silero-vad/resolve/main/onnx/model.onnx",
            2300000ULL, true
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
    const fs::path src = utf8_to_path(local_file_path);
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
        ec.clear();
        if (final_path != dst) {
            static std::atomic<uint64_t> copy_seq{0};
            const fs::path tmp_dst = mdir / utf8_to_path(spec->filename + ".part.copy." + std::to_string(copy_seq.fetch_add(1, std::memory_order_relaxed)));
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
            // Only unlink regular files strictly inside our managed Models/ directory (blocks `..` & symlink escapes).
            if (!ec && !rel.empty() && !rel.is_absolute() && rel_s != "." &&
                rel_s.rfind("..", 0) != 0 && rel_s.find("/../") == std::string::npos &&
                fs::is_regular_file(fp, ec)) {
                fs::remove(fp, ec);
            }
        }
    }

    if (!save_registry_unlocked(snap)) {
        res.error = "Failed to save registry.json after deletion.";
        return res;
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
    bool activate
) {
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

    std::vector<std::string> candidate_urls;
    if (const std::string env_base = get_env_directcut("MODEL_BASE_URL"); !env_base.empty()) {
        std::string base = trim_ascii(env_base);
        while (!base.empty() && base.back() == '/') base.pop_back();
        const std::string low_b = to_lower_ascii(base);
        const bool is_hf_host = (low_b.find("huggingface.co") != std::string::npos || low_b.find("hf-mirror.com") != std::string::npos);
        if (is_hf_host) {
            candidate_urls.push_back(base + "/" + spec->hf_path);
        } else {
            candidate_urls.push_back(base + "/" + spec->filename);
            candidate_urls.push_back(base + "/" + spec->hf_path);
        }
    } else {
        const std::string host = (eff_mirror == "hf-mirror" || eff_mirror == "mirror" || eff_mirror == "china")
            ? "https://hf-mirror.com"
            : "https://huggingface.co";
        candidate_urls.push_back(host + "/" + spec->hf_path);
    }

    const fs::path mdir = utf8_to_path(models_cache_dir());
    const fs::path final_dst = mdir / utf8_to_path(spec->filename);
    static std::atomic<uint64_t> dl_seq{0};
    const std::string seq_s = std::to_string(dl_seq.fetch_add(1, std::memory_order_relaxed));
    const fs::path part_dst = mdir / utf8_to_path(spec->filename + ".part." + seq_s);
    const fs::path hdr_dst = mdir / utf8_to_path(spec->filename + ".hdr." + seq_s);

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

    bool downloaded = false;
    bool had_safe_url = false;
    std::string used_url;
    std::error_code ec;
    for (const auto& u : candidate_urls) {
        if (!url_is_safe_http(u)) continue;
        had_safe_url = true;
        fs::remove(part_dst, ec);
        fs::remove(hdr_dst, ec);
        const int rc = run_curl_download(u, part_dst, hdr_dst, 600);
        if (rc == 0 && fs::exists(part_dst, ec) && fs::file_size(part_dst, ec) > 0 && !headers_indicate_html_error(hdr_dst)) {
            downloaded = true;
            used_url = u;
            break;
        }
        fs::remove(part_dst, ec);
        fs::remove(hdr_dst, ec);
    }
    res.url = used_url;
    if (!downloaded) {
        res.error = had_safe_url
            ? ("Failed to download model " + model_id + " (cleaned up .part file).")
            : ("Rejected unsafe model download URL for " + model_id + " (HTTPS or strict loopback HTTP required).");
        return res;
    }

    const std::string actual_sha = compute_file_sha256_hex(path_to_generic_utf8(part_dst));
    const std::string exp_sha = to_lower_ascii(trim_ascii(expected_sha256));
    if (!exp_sha.empty() && actual_sha != exp_sha) {
        res.error = "SHA-256 mismatch for " + model_id + " (expected " + exp_sha + ", got " + actual_sha + ").";
        return res; // PartCleanup removes .part automatically
    }

    const uint64_t fbytes = fs::file_size(part_dst, ec);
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

    const std::string final_utf8 = path_to_generic_utf8(final_dst);
    {
        std::lock_guard<std::mutex> lk(registry_mutex());
        auto snap = load_registry_unlocked();
        InstalledModelEntry entry;
        entry.id = spec->id;
        entry.kind = spec->kind;
        entry.filename = spec->filename;
        entry.path = final_utf8;
        entry.bytes = fbytes;
        entry.sha256 = actual_sha;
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

    res.ok = true;
    res.path = final_utf8;
    res.sha256 = actual_sha;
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
