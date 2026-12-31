// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/base64.hpp"
#include "directstudio/tela_runtime.hpp"
#include "directstudio/prompt_compiler.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <functional>
#include <sstream>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <unordered_set>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <winhttp.h>
#endif

#include "directcut/room_io.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

#ifdef _WIN32
std::wstring utf8_to_wide(const std::string& s) {
    if (s.empty()) return {};
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return {};
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
    return out;
}

std::string wide_to_utf8(const std::wstring& ws) {
    if (ws.empty()) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, ws.data(), static_cast<int>(ws.size()), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return {};
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, ws.data(), static_cast<int>(ws.size()), out.data(), n, nullptr, nullptr);
    return out;
}

std::wstring quote_win_arg(const std::wstring& arg) {
    if (!arg.empty() && arg.find_first_of(L" \t\n\v\"") == std::wstring::npos) {
        return arg;
    }
    std::wstring out = L"\"";
    for (auto it = arg.begin();; ++it) {
        size_t backslashes = 0;
        while (it != arg.end() && *it == L'\\') {
            ++it;
            ++backslashes;
        }
        if (it == arg.end()) {
            out.append(backslashes * 2, L'\\');
            break;
        }
        if (*it == L'"') {
            out.append(backslashes * 2 + 1, L'\\');
            out.push_back(L'"');
        } else {
            out.append(backslashes, L'\\');
            out.push_back(*it);
        }
    }
    out.push_back(L'"');
    return out;
}

std::wstring build_env_block(const std::map<std::string, std::string>& overrides) {
    struct WCaseLess {
        bool operator()(const std::wstring& a, const std::wstring& b) const {
            return _wcsicmp(a.c_str(), b.c_str()) < 0;
        }
    };
    std::map<std::wstring, std::wstring, WCaseLess> merged;
    if (LPWCH raw = GetEnvironmentStringsW()) {
        for (const wchar_t* p = raw; *p; p += wcslen(p) + 1) {
            std::wstring entry(p);
            const size_t eq = entry.find(L'=');
            if (eq != std::wstring::npos && eq > 0) {
                merged[entry.substr(0, eq)] = entry.substr(eq + 1);
            }
        }
        FreeEnvironmentStringsW(raw);
    }
    for (const auto& [k, v] : overrides) {
        const std::wstring wk = utf8_to_wide(k);
        if (v == kEnvUnsetSentinel) {
            merged.erase(wk);
        } else if (!v.empty()) {
            merged[wk] = utf8_to_wide(v);
        }
    }
    std::wstring block;
    for (const auto& [k, v] : merged) {
        block += k;
        block.push_back(L'=');
        block += v;
        block.push_back(L'\0');
    }
    block.push_back(L'\0');
    return block;
}

std::string format_win_err(DWORD err) {
    LPSTR buf = nullptr;
    const DWORD len = FormatMessageA(
        FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
        nullptr, err, MAKELANGID(LANG_NEUTRAL, SUBLANG_DEFAULT),
        reinterpret_cast<LPSTR>(&buf), 0, nullptr);
    std::string msg = len && buf ? std::string(buf, len) : ("WinError " + std::to_string(err));
    if (buf) LocalFree(buf);
    while (!msg.empty() && (msg.back() == '\r' || msg.back() == '\n' || msg.back() == ' ')) msg.pop_back();
    return msg;
}
#endif

std::string read_env_str(const char* name) {
#ifdef _WIN32
    const std::wstring wname = utf8_to_wide(name ? name : "");
    if (wname.empty()) return {};
    const DWORD needed = GetEnvironmentVariableW(wname.c_str(), nullptr, 0);
    if (needed == 0) return {};
    std::wstring buf(needed, L'\0');
    const DWORD got = GetEnvironmentVariableW(wname.c_str(), buf.data(), needed);
    if (got == 0) return {};
    buf.resize(got);
    return wide_to_utf8(buf);
#else
    if (const char* v = std::getenv(name); v && *v) return std::string(v);
    return {};
#endif
}

std::string find_in_kv(const std::string& line, const std::string& key) {
    const std::string pat = key + "=";
    const size_t pos = line.find(pat);
    if (pos == std::string::npos) return {};
    size_t start = pos + pat.size();
    size_t end = line.find_first_of(" \t\r\n,", start);
    if (end == std::string::npos) end = line.size();
    return line.substr(start, end - start);
}

HttpResponse winhttp_request(
    const std::string& method,
    const std::string& url,
    const std::string* body,
    const std::map<std::string, std::string>& headers,
    int timeout_ms) {
    HttpResponse res;
#ifndef _WIN32
    (void)method; (void)url; (void)body; (void)headers; (void)timeout_ms;
    res.error = "HTTP client currently implemented for Windows WinHTTP.";
    return res;
#else
    const std::wstring wurl = utf8_to_wide(url);
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    wchar_t host_buf[256]{};
    wchar_t path_buf[2048]{};
    uc.lpszHostName = host_buf;
    uc.dwHostNameLength = static_cast<DWORD>(std::size(host_buf));
    uc.lpszUrlPath = path_buf;
    uc.dwUrlPathLength = static_cast<DWORD>(std::size(path_buf));

    if (!WinHttpCrackUrl(wurl.c_str(), static_cast<DWORD>(wurl.size()), 0, &uc)) {
        res.error = "Invalid URL: " + url;
        return res;
    }

    HINTERNET hSession = WinHttpOpen(L"DirectStudio/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession) {
        res.error = "WinHttpOpen failed: " + format_win_err(GetLastError());
        return res;
    }
    WinHttpSetTimeouts(hSession, timeout_ms, timeout_ms, timeout_ms, timeout_ms);

    HINTERNET hConnect = WinHttpConnect(hSession, host_buf, uc.nPort, 0);
    if (!hConnect) {
        res.error = "WinHttpConnect failed: " + format_win_err(GetLastError());
        WinHttpCloseHandle(hSession);
        return res;
    }

    const DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
    const std::wstring wmethod = utf8_to_wide(method);
    const std::wstring wpath = path_buf[0] ? std::wstring(path_buf) : std::wstring(L"/");
    HINTERNET hReq = WinHttpOpenRequest(hConnect, wmethod.c_str(), wpath.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!hReq) {
        res.error = "WinHttpOpenRequest failed: " + format_win_err(GetLastError());
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return res;
    }

    std::wstring hdr_str;
    for (const auto& [k, v] : headers) {
        hdr_str += utf8_to_wide(k + ": " + v + "\r\n");
    }
    const LPVOID body_ptr = (body && !body->empty()) ? const_cast<char*>(body->data()) : WINHTTP_NO_REQUEST_DATA;
    const DWORD body_len = (body && !body->empty()) ? static_cast<DWORD>(body->size()) : 0;

    BOOL sent = WinHttpSendRequest(
        hReq,
        hdr_str.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : hdr_str.c_str(),
        hdr_str.empty() ? 0 : static_cast<DWORD>(hdr_str.size()),
        body_ptr,
        body_len,
        body_len,
        0);

    if (!sent || !WinHttpReceiveResponse(hReq, nullptr)) {
        res.error = format_win_err(GetLastError());
        WinHttpCloseHandle(hReq);
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return res;
    }

    DWORD status = 0;
    DWORD status_sz = sizeof(status);
    WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &status_sz, WINHTTP_NO_HEADER_INDEX);
    res.status_code = static_cast<int>(status);

    // Capture Tela live preview metadata headers when present
    for (const wchar_t* hdr_name : {L"X-Tela-Preview-Step", L"X-Tela-Preview-Steps", L"X-Tela-Preview-Seq", L"Content-Type"}) {
        DWORD hsz = 0;
        WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CUSTOM, hdr_name, nullptr, &hsz, WINHTTP_NO_HEADER_INDEX);
        if (GetLastError() == ERROR_INSUFFICIENT_BUFFER && hsz > 0) {
            std::wstring hbuf(hsz / sizeof(wchar_t) + 1, L'\0');
            if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CUSTOM, hdr_name, hbuf.data(), &hsz, WINHTTP_NO_HEADER_INDEX)) {
                hbuf.resize(wcslen(hbuf.c_str()));
                std::string k = wide_to_utf8(hdr_name);
                for (char& c : k) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
                res.headers[k] = wide_to_utf8(hbuf);
            }
        }
    }

    DWORD avail = 0;
    while (WinHttpQueryDataAvailable(hReq, &avail) && avail > 0) {
        std::string chunk(avail, '\0');
        DWORD read = 0;
        if (!WinHttpReadData(hReq, chunk.data(), avail, &read) || read == 0) break;
        chunk.resize(read);
        res.body += chunk;
    }

    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConnect);
    WinHttpCloseHandle(hSession);
    return res;
#endif
}

std::string format_wall_sec_2(double v) {
    std::ostringstream oss;
    oss.setf(std::ios::fixed);
    oss.precision(2);
    oss << v;
    return oss.str();
}

std::string read_image_data_uri(const std::string& file_path) {
    if (file_path.empty()) return {};
    std::error_code ec;
    const fs::path p = directcut::utf8_to_path(file_path);
    if (!fs::exists(p, ec) || !fs::is_regular_file(p, ec)) return {};
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs.is_open()) return {};
    std::string bytes((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
    if (bytes.empty()) return {};
    std::string ext = directcut::path_to_utf8(p.extension());
    for (char& ch : ext) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    const std::string mime = (ext == ".jpg" || ext == ".jpeg") ? "image/jpeg"
        : (ext == ".webp") ? "image/webp" : "image/png";
    return "data:" + mime + ";base64," + directcut::base64_encode_bytes(std::string_view(bytes));
}

bool write_binary_atomic(const std::string& utf8_path, const void* data, size_t size) {
    if (!data || size == 0 || utf8_path.empty()) return false;
    std::error_code ec;
    const fs::path p = directcut::utf8_to_path(utf8_path);
    if (p.has_parent_path()) fs::create_directories(p.parent_path(), ec);
    const fs::path tmp = directcut::utf8_to_path(utf8_path + ".tmp_" + directcut::generate_uuid().substr(0, 8));
    {
        std::ofstream ofs(tmp, std::ios::binary);
        if (!ofs.is_open()) return false;
        ofs.write(static_cast<const char*>(data), static_cast<std::streamsize>(size));
        ofs.flush();
        if (!ofs.good()) {
            ofs.close();
            fs::remove(tmp, ec);
            return false;
        }
    }
    fs::rename(tmp, p, ec);
    if (ec) {
        fs::remove(p, ec);
        ec.clear();
        fs::rename(tmp, p, ec);
        if (ec) {
            fs::remove(tmp, ec);
            return false;
        }
    }
    return true;
}

double parse_rate_str(const std::string& r) {
    if (r.empty()) return 0.0;
    const auto slash = r.find('/');
    try {
        if (slash == std::string::npos) return std::stod(r);
        const double num = std::stod(r.substr(0, slash));
        const double den = std::stod(r.substr(slash + 1));
        return den > 0.0 ? (num / den) : 0.0;
    } catch (...) {
        return 0.0;
    }
}

std::string resolve_ffmpeg_tool(const char* name_exe, const char* env_var) {
    std::error_code ec;
    if (const std::string ev = read_env_str(env_var);
        !ev.empty() && fs::exists(directcut::utf8_to_path(ev), ec)) {
        return ev;
    }
    ec.clear();
#ifdef _WIN32
    wchar_t mod_buf[MAX_PATH]{};
    if (GetModuleFileNameW(nullptr, mod_buf, MAX_PATH) > 0) {
        fs::path cur = fs::path(mod_buf).parent_path();
        for (int i = 0; i < 6; ++i) {
            const fs::path bundled = cur / "third_party" / "ffmpeg" / "bin" / name_exe;
            if (fs::exists(bundled, ec)) return directcut::path_to_utf8(bundled);
            ec.clear();
            const fs::path res_native = cur / "resources" / "native" / name_exe;
            if (fs::exists(res_native, ec)) return directcut::path_to_utf8(res_native);
            ec.clear();
            const fs::path res_ffmpeg = cur / "resources" / "ffmpeg" / "bin" / name_exe;
            if (fs::exists(res_ffmpeg, ec)) return directcut::path_to_utf8(res_ffmpeg);
            ec.clear();
            const fs::path sibling = cur / name_exe;
            if (fs::exists(sibling, ec)) return directcut::path_to_utf8(sibling);
            ec.clear();
            if (!cur.has_parent_path()) break;
            cur = cur.parent_path();
        }
    }
#endif
    return name_exe;
}

ProcessRunResult exec_win_process(
    const std::string& exe_path,
    const std::vector<std::string>& args,
    const std::map<std::string, std::string>& env_overrides,
    const std::string& log_path,
    int timeout_sec,
    const std::atomic<bool>* cancel_flag,
    std::function<void(std::string_view)> on_chunk = nullptr) {
    ProcessRunResult res;
#ifndef _WIN32
    (void)exe_path; (void)args; (void)env_overrides; (void)log_path; (void)timeout_sec; (void)cancel_flag;
    res.error = "Process runner requires Windows.";
    return res;
#else
    std::wstring cmd = quote_win_arg(utf8_to_wide(exe_path));
    for (const auto& a : args) {
        cmd.push_back(L' ');
        cmd += quote_win_arg(utf8_to_wide(a));
    }

    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE read_pipe = nullptr;
    HANDLE write_pipe = nullptr;
    if (!CreatePipe(&read_pipe, &write_pipe, &sa, 0)) {
        res.error = "CreatePipe failed: " + format_win_err(GetLastError());
        return res;
    }
    SetHandleInformation(read_pipe, HANDLE_FLAG_INHERIT, 0);

    HANDLE nul_in = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdInput = nul_in != INVALID_HANDLE_VALUE ? nul_in : nullptr;
    si.hStdOutput = write_pipe;
    si.hStdError = write_pipe;

    HANDLE hJob = CreateJobObjectW(nullptr, nullptr);
    if (hJob) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    std::wstring env_block = build_env_block(env_overrides);
    PROCESS_INFORMATION pi{};
    const auto t0 = std::chrono::steady_clock::now();

    // Passing nullptr lpApplicationName lets Windows resolve PATH executables (e.g. ffmpeg.exe) as well as full paths.
    BOOL ok = CreateProcessW(
        nullptr,
        cmd.data(),
        nullptr,
        nullptr,
        TRUE,
        CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
        env_block.data(),
        nullptr,
        &si,
        &pi);

    CloseHandle(write_pipe);
    if (nul_in != INVALID_HANDLE_VALUE) CloseHandle(nul_in);

    if (!ok) {
        res.error = "CreateProcessW failed: " + format_win_err(GetLastError());
        CloseHandle(read_pipe);
        if (hJob) CloseHandle(hJob);
        return res;
    }

    if (hJob) AssignProcessToJobObject(hJob, pi.hProcess);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);

    std::string captured;
    std::thread reader([&]() {
        char buf[4096];
        DWORD read = 0;
        while (ReadFile(read_pipe, buf, sizeof(buf), &read, nullptr) && read > 0) {
            if (on_chunk) {
                on_chunk(std::string_view(buf, read));
            }
            captured.append(buf, read);
        }
        CloseHandle(read_pipe);
    });

    while (true) {
        const DWORD wait_rc = WaitForSingleObject(pi.hProcess, 100);
        if (wait_rc == WAIT_OBJECT_0) break;
        if (cancel_flag && cancel_flag->load(std::memory_order_acquire)) {
            res.cancelled = true;
            TerminateProcess(pi.hProcess, 130);
            break;
        }
        const double elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        if (timeout_sec > 0 && elapsed > static_cast<double>(timeout_sec)) {
            res.timed_out = true;
            TerminateProcess(pi.hProcess, 124);
            break;
        }
    }

    WaitForSingleObject(pi.hProcess, 3000);
    DWORD exit_code = 1;
    GetExitCodeProcess(pi.hProcess, &exit_code);
    CloseHandle(pi.hProcess);
    if (reader.joinable()) reader.join();
    if (hJob) CloseHandle(hJob);

    res.exit_code = static_cast<int>(exit_code);
    res.wall_sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    res.output = strip_kitty_and_ansi(captured);
    res.perf = parse_tela_perf(res.output);

    if (!log_path.empty()) {
        const fs::path lp = directcut::utf8_to_path(log_path);
        if (lp.has_parent_path()) {
            std::error_code ec;
            fs::create_directories(lp.parent_path(), ec);
        }
        std::ofstream ofs(lp, std::ios::binary | std::ios::trunc);
        if (ofs.is_open()) {
            ofs << "EXIT=" << res.exit_code << " WALL_S=" << res.wall_sec << "\n" << res.output;
        }
    }
    return res;
#endif
}

std::string lower_ascii_rt(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

bool is_complete_regular_file(const fs::path& p) {
    std::error_code ec;
    if (!fs::exists(p, ec) || !fs::is_regular_file(p, ec)) return false;
    const std::string ext = lower_ascii_rt(directcut::path_to_utf8(p.extension()));
    if (ext == ".download" || ext == ".part" || ext == ".tmp") return false;
    return true;
}

std::string search_executable_in_path(const std::string& exe_name) {
    const std::string path_env = read_env_str("PATH");
    if (path_env.empty() || exe_name.empty()) return {};
#ifdef _WIN32
    constexpr char kDelim = ';';
#else
    constexpr char kDelim = ':';
#endif
    size_t pos = 0;
    while (pos <= path_env.size()) {
        size_t next = path_env.find(kDelim, pos);
        if (next == std::string::npos) next = path_env.size();
        std::string dir = path_env.substr(pos, next - pos);
        while (!dir.empty() && (dir.front() == ' ' || dir.front() == '"')) dir.erase(dir.begin());
        while (!dir.empty() && (dir.back() == ' ' || dir.back() == '"')) dir.pop_back();
        if (!dir.empty()) {
            const fs::path cand = directcut::utf8_to_path(dir) / directcut::utf8_to_path(exe_name);
            if (is_complete_regular_file(cand)) {
                return directcut::path_to_utf8(cand);
            }
        }
        if (next == path_env.size()) break;
        pos = next + 1;
    }
    return {};
}

std::string pick_first_string(const nlohmann::json& obj, std::initializer_list<const char*> keys) {
    if (!obj.is_object()) return {};
    for (const char* k : keys) {
        if (obj.contains(k) && obj.at(k).is_string()) {
            const std::string v = obj.at(k).get<std::string>();
            if (!v.empty()) return v;
        }
    }
    return {};
}

constexpr const char* kEngineNotConfiguredCode = "ENGINE_NOT_CONFIGURED";
constexpr const char* kEngineNotConfiguredMsg =
    "ENGINE_NOT_CONFIGURED: Tela engine is not configured. Configure Tela in Settings -> AI Engine (%APPDATA%/DirectCut/engines/tela.json) or set DIRECTCUT_TELA_EXE.";

} // namespace

std::string default_local_tela_config_path() {
    if (const std::string override_path = read_env_str("DIRECTCUT_TELA_CONFIG_PATH"); !override_path.empty()) {
        return override_path;
    }
#ifdef _WIN32
    const std::string appdata = read_env_str("APPDATA");
    if (!appdata.empty()) {
        return directcut::path_to_utf8(directcut::utf8_to_path(appdata) / "DirectCut" / "engines" / "tela.json");
    }
#else
    if (const std::string xdg = read_env_str("XDG_CONFIG_HOME"); !xdg.empty()) {
        return directcut::path_to_utf8(directcut::utf8_to_path(xdg) / "DirectCut" / "engines" / "tela.json");
    }
    if (const std::string home = read_env_str("HOME"); !home.empty()) {
        return directcut::path_to_utf8(directcut::utf8_to_path(home) / ".config" / "DirectCut" / "engines" / "tela.json");
    }
#endif
    return {};
}

LocalTelaConfig load_local_tela_config() {
    auto apply_yue2_env = [](LocalTelaConfig& cfg) {
        const std::string yue2_cfg_env = lower_ascii_rt(read_env_str("DIRECTCUT_YUE2_CONFIG_PATH"));
        if (yue2_cfg_env == "none" || yue2_cfg_env == "off" || yue2_cfg_env == "disabled") {
            cfg.yue2_dir.clear();
            cfg.yue2_mcp_url.clear();
            cfg.yue2_auto_pause_vram = true;
            return;
        }
        if (const std::string d = read_env_str("DIRECTCUT_YUE2_DIR"); !d.empty()) {
            cfg.yue2_dir = d;
        }
        if (const std::string u = read_env_str("DIRECTCUT_YUE2_MCP_URL"); !u.empty()) {
            cfg.yue2_mcp_url = u;
        }
    };
    auto apply_residency_env = [](LocalTelaConfig& cfg) {
        if (const std::string m = lower_ascii_rt(read_env_str("DIRECTCUT_TELA_RESIDENCY_MODE")); !m.empty()) {
            cfg.residency_mode = m;
        }
        if (const std::string s = read_env_str("DIRECTCUT_TELA_MAX_SLOTS"); !s.empty()) {
            try { cfg.residency_max_slots = std::stoi(s); } catch (...) {}
        }
        if (const std::string s = read_env_str("DIRECTCUT_TELA_IDLE_SECONDS"); !s.empty()) {
            try { cfg.residency_idle_seconds = std::stoi(s); } catch (...) {}
        }
    };
    auto apply_overrides = [&](LocalTelaConfig& c) {
        apply_yue2_env(c);
        apply_residency_env(c);
    };

    LocalTelaConfig out;
    const std::string cfg_path = default_local_tela_config_path();
    const std::string low_cfg = lower_ascii_rt(cfg_path);
    if (cfg_path.empty() || low_cfg == "none" || low_cfg == "off") {
        apply_overrides(out);
        return out;
    }
    out.config_path = cfg_path;
    const fs::path fp = directcut::utf8_to_path(cfg_path);
    std::error_code ec;
    if (!fs::exists(fp, ec) || !fs::is_regular_file(fp, ec)) {
        apply_overrides(out);
        return out;
    }
    const std::string ext = lower_ascii_rt(directcut::path_to_utf8(fp.extension()));
    if (ext == ".download" || ext == ".part" || ext == ".tmp") {
        apply_overrides(out);
        return out;
    }

    const uintmax_t fsize = fs::file_size(fp, ec);
    const bool size_ok = !ec;
    ec.clear();
    const auto mtime = fs::last_write_time(fp, ec);
    const int64_t mtime_ticks = ec ? -1 : static_cast<int64_t>(mtime.time_since_epoch().count());
    ec.clear();

    struct LocalTelaCfgCache {
        std::mutex mu;
        std::string resolved_path;
        uintmax_t file_size = 0;
        int64_t mtime_ticks = -1;
        bool valid = false;
        LocalTelaConfig value;
    };
    static LocalTelaCfgCache s_cache;
    if (size_ok && mtime_ticks >= 0) {
        std::lock_guard<std::mutex> lk(s_cache.mu);
        if (s_cache.valid &&
            s_cache.resolved_path == cfg_path &&
            s_cache.file_size == fsize &&
            s_cache.mtime_ticks == mtime_ticks) {
            LocalTelaConfig cached = s_cache.value;
            apply_overrides(cached);
            return cached;
        }
    }

    try {
        std::ifstream ifs(fp, std::ios::binary);
        if (!ifs.is_open()) return out;
        const nlohmann::json j = nlohmann::json::parse(ifs);
        if (!j.is_object()) return out;
        out.loaded_from_file = true;

        out.active_version_id = pick_first_string(j, {"activeVersionId", "active_version_id"});
        if (j.contains("versions") && j.at("versions").is_array()) {
            std::string fallback_exe;
            for (const auto& item : j.at("versions")) {
                if (!item.is_object()) continue;
                const std::string vid = pick_first_string(item, {"id", "version"});
                const std::string ver = pick_first_string(item, {"version", "id"});
                const std::string exe = pick_first_string(item, {"exePath", "telaExe", "binaryPath", "path"});
                if (exe.empty()) continue;
                if (!out.active_version_id.empty() && (vid == out.active_version_id || ver == out.active_version_id)) {
                    out.tela_exe = exe;
                    break;
                }
                if (item.value("active", false) || fallback_exe.empty()) {
                    fallback_exe = exe;
                }
            }
            if (out.tela_exe.empty() && out.active_version_id.empty() && !fallback_exe.empty()) {
                out.tela_exe = fallback_exe;
            }
        }
        if (out.tela_exe.empty()) {
            out.tela_exe = pick_first_string(j, {"telaExe", "exePath"});
        }

        out.models_dir = pick_first_string(j, {"modelsDir", "models_dir"});
        auto push_extra = [&](const std::string& d) {
            if (d.empty() || d == out.models_dir) return;
            for (const auto& ex : out.extra_model_dirs) {
                if (ex == d) return;
            }
            out.extra_model_dirs.push_back(d);
        };
        if (j.contains("extraModelDirs") && j.at("extraModelDirs").is_array()) {
            for (const auto& el : j.at("extraModelDirs")) {
                if (el.is_string()) push_extra(el.get<std::string>());
            }
        }
        if (const std::string comfy = pick_first_string(j, {"comfyuiModelsDir", "comfyui_models_dir"}); !comfy.empty()) {
            push_extra(comfy);
        }

        if (j.contains("registeredFiles") && j.at("registeredFiles").is_object()) {
            for (auto it = j.at("registeredFiles").begin(); it != j.at("registeredFiles").end(); ++it) {
                if (it.value().is_string()) {
                    const std::string p = it.value().get<std::string>();
                    if (!p.empty()) out.registered_files[it.key()] = p;
                } else if (it.value().is_object()) {
                    const auto& obj = it.value();
                    const std::string p = pick_first_string(obj, {"localPath", "path", "filePath", "absPath"});
                    if (!p.empty()) {
                        out.registered_files[it.key()] = p;
                        const std::string fn = pick_first_string(obj, {"filename", "name"});
                        const std::string sub = pick_first_string(obj, {"targetSubdir", "subdir"});
                        if (!fn.empty()) {
                            out.registered_files[fn] = p;
                            if (!sub.empty()) out.registered_files[sub + "/" + fn] = p;
                        }
                    }
                }
            }
        }

        out.indextts_dir = pick_first_string(j, {"indexttsDir", "indexTtsDir"});
        out.voxcpm2_dir = pick_first_string(j, {"voxcpm2Dir", "voxCpm2Dir"});
        if (j.contains("tts") && j.at("tts").is_object()) {
            if (out.indextts_dir.empty()) out.indextts_dir = pick_first_string(j.at("tts"), {"indexttsDir", "indexTtsDir"});
            if (out.voxcpm2_dir.empty()) out.voxcpm2_dir = pick_first_string(j.at("tts"), {"voxcpm2Dir", "voxCpm2Dir"});
        }
        if (j.contains("yue2") && j.at("yue2").is_object()) {
            const auto& y2 = j.at("yue2");
            out.yue2_dir = pick_first_string(y2, {"installDir", "install_dir", "dir"});
            out.yue2_mcp_url = pick_first_string(y2, {"mcpUrl", "mcp_url"});
            if (y2.contains("autoPauseVram") && y2.at("autoPauseVram").is_boolean()) {
                out.yue2_auto_pause_vram = y2.at("autoPauseVram").get<bool>();
            } else if (y2.contains("auto_pause_vram") && y2.at("auto_pause_vram").is_boolean()) {
                out.yue2_auto_pause_vram = y2.at("auto_pause_vram").get<bool>();
            }
        }
        if (j.contains("network") && j.at("network").is_object()) {
            const auto& net = j.at("network");
            const std::string mode = lower_ascii_rt(net.value("hfSourceMode", "official"));
            if (mode == "mirror") {
                const std::string mid = lower_ascii_rt(net.value("hfMirrorId", ""));
                if (mid == "hf-mirror") out.hf_endpoint = "https://hf-mirror.com";
            } else if (mode == "custom") {
                const std::string tpl = net.value("hfCustomUrlTemplate", "");
                const size_t scheme = tpl.find("://");
                if (scheme != std::string::npos) {
                    const size_t slash = tpl.find('/', scheme + 3);
                    out.hf_endpoint = (slash == std::string::npos) ? tpl : tpl.substr(0, slash);
                }
            }
            const std::string tok = net.value("hfToken", "");
            if (!tok.empty()) out.hf_token = tok;
        }
        out.spill_dir = pick_first_string(j, {"spillDir", "spill_dir"});
        out.vram_budget = pick_first_string(j, {"vramBudget", "vram_budget"});
        out.vram_tier_preset = pick_first_string(j, {"vramTierPreset", "vram_tier_preset"});
        out.video_vae_quant = pick_first_string(j, {"videoVaeQuant", "video_vae_quant"});
        if (j.contains("autoDownscaleRefs1024") && j.at("autoDownscaleRefs1024").is_boolean()) {
            out.auto_downscale_refs_1024 = j.at("autoDownscaleRefs1024").get<bool>();
        }
        if (j.contains("allowLowVramSpectral") && j.at("allowLowVramSpectral").is_boolean()) {
            out.allow_low_vram_spectral = j.at("allowLowVramSpectral").get<bool>();
        }
        if (j.contains("runtime") && j.at("runtime").is_object()) {
            const auto& rt = j.at("runtime");
            if (out.spill_dir.empty()) out.spill_dir = pick_first_string(rt, {"spillDir", "spill_dir"});
            if (out.vram_budget.empty()) out.vram_budget = pick_first_string(rt, {"vramBudget", "vram_budget"});
            if (out.vram_tier_preset.empty()) out.vram_tier_preset = pick_first_string(rt, {"vramTierPreset", "vram_tier_preset"});
            if (out.video_vae_quant.empty()) out.video_vae_quant = pick_first_string(rt, {"videoVaeQuant", "video_vae_quant"});
            if (rt.contains("autoDownscaleRefs1024") && rt.at("autoDownscaleRefs1024").is_boolean()) {
                out.auto_downscale_refs_1024 = rt.at("autoDownscaleRefs1024").get<bool>();
            }
            if (rt.contains("allowLowVramSpectral") && rt.at("allowLowVramSpectral").is_boolean()) {
                out.allow_low_vram_spectral = rt.at("allowLowVramSpectral").get<bool>();
            }
        }
        if (j.contains("modelResidency") && j.at("modelResidency").is_object()) {
            const auto& mr = j.at("modelResidency");
            out.residency_mode = lower_ascii_rt(mr.value("mode", std::string{}));
            if (mr.contains("maxResidentSlots") && mr.at("maxResidentSlots").is_number_integer()) {
                out.residency_max_slots = mr.at("maxResidentSlots").get<int>();
            }
            if (mr.contains("idleSeconds") && mr.at("idleSeconds").is_number_integer()) {
                out.residency_idle_seconds = mr.at("idleSeconds").get<int>();
            }
            out.residency_granularity = lower_ascii_rt(mr.value("unloadGranularity", std::string{}));
        }
    } catch (...) {
        apply_overrides(out);
        return out;
    }

    if (const std::string env_spill = read_env_str("DIRECTCUT_TELA_SPILL_DIR"); !env_spill.empty()) {
        out.spill_dir = env_spill;
    }
    if (const std::string env_vram = read_env_str("DIRECTCUT_TELA_VRAM_BUDGET"); !env_vram.empty()) {
        out.vram_budget = env_vram;
    }

    if (size_ok && mtime_ticks >= 0) {
        std::lock_guard<std::mutex> lk(s_cache.mu);
        s_cache.resolved_path = cfg_path;
        s_cache.file_size = fsize;
        s_cache.mtime_ticks = mtime_ticks;
        s_cache.valid = true;
        s_cache.value = out;
    }
    apply_overrides(out);
    return out;
}

ModelResidencyPolicy resolve_model_residency_policy(const LocalTelaConfig& local, int total_vram_mib) {
    ModelResidencyPolicy p;
    const bool low_vram = total_vram_mib > 0 && total_vram_mib < 24 * 1024;
    const bool big_vram = total_vram_mib >= 48 * 1024;
    p.mode = low_vram ? "idle_timeout" : "keep_resident";
    p.max_resident_slots = big_vram ? 2 : 1;
    p.idle_seconds = low_vram ? 180 : 300;
    p.unload_granularity = "soft";

    const std::string mode = lower_ascii_rt(local.residency_mode);
    if (!mode.empty()) p.mode = mode;
    if (local.residency_max_slots >= 1) p.max_resident_slots = local.residency_max_slots;
    if (local.residency_idle_seconds > 0) p.idle_seconds = local.residency_idle_seconds;
    if (!local.residency_granularity.empty()) p.unload_granularity = lower_ascii_rt(local.residency_granularity);

    if (p.mode != "keep_resident" && p.mode != "idle_timeout" && p.mode != "unload_after_each" && p.mode != "off") {
        p.mode = "keep_resident";
    }
    if (p.unload_granularity != "soft" && p.unload_granularity != "hard") p.unload_granularity = "soft";
    p.max_resident_slots = std::clamp(p.max_resident_slots, 1, 4);
    p.idle_seconds = std::clamp(p.idle_seconds, 10, 86400);
    return p;
}

std::string decide_post_job_residency_action(
    const ModelResidencyPolicy& policy,
    bool queue_busy,
    int batch_scope_count,
    double sec_since_last_drain,
    int in_flight,
    int jobs_in_progress,
    int jobs_queued) {
    if (policy.mode != "unload_after_each") return "keep";
    if (in_flight != 0 || jobs_in_progress > 0 || jobs_queued > 0) return "keep";
    if (queue_busy || batch_scope_count > 0) return "keep";
    if (sec_since_last_drain < 2.0) return "keep";
    return policy.unload_granularity == "hard" ? "stop" : "free";
}

bool parse_tela_semver(const std::string& version_text, int& major, int& minor, int& patch) {
    major = minor = patch = 0;
    size_t pos = 0;
    while (pos < version_text.size() && !(std::isdigit(static_cast<unsigned char>(version_text[pos])))) ++pos;
    if (pos >= version_text.size()) return false;
    const size_t start = pos;
    size_t end = start;
    while (end < version_text.size() && std::isdigit(static_cast<unsigned char>(version_text[end]))) ++end;
    if (end >= version_text.size() || version_text[end] != '.') return false;
    try {
        major = std::stoi(version_text.substr(start, end - start));
        size_t p2 = end + 1;
        size_t e2 = p2;
        while (e2 < version_text.size() && std::isdigit(static_cast<unsigned char>(version_text[e2]))) ++e2;
        if (e2 == p2 || e2 >= version_text.size() || version_text[e2] != '.') return false;
        minor = std::stoi(version_text.substr(p2, e2 - p2));
        size_t p3 = e2 + 1;
        size_t e3 = p3;
        while (e3 < version_text.size() && std::isdigit(static_cast<unsigned char>(version_text[e3]))) ++e3;
        if (e3 == p3) return false;
        patch = std::stoi(version_text.substr(p3, e3 - p3));
        return true;
    } catch (...) {
        return false;
    }
}

bool tela_version_at_least(const std::string& version_text, int req_major, int req_minor, int req_patch) {
    int maj = 0, min = 0, pat = 0;
    if (!parse_tela_semver(version_text, maj, min, pat)) return false;
    if (maj != req_major) return maj > req_major;
    if (min != req_minor) return min > req_minor;
    return pat >= req_patch;
}

std::vector<std::string> resolve_tela_model_roots(const TelaConfig& cfg) {
    std::vector<std::string> roots;
    auto push_root = [&](const std::string& r) {
        if (r.empty()) return;
        for (const auto& ex : roots) {
            if (ex == r) return;
        }
        roots.push_back(r);
    };

    // 1. Explicit in-memory config overrides (empty by default)
    push_root(cfg.models_dir);
    push_root(cfg.comfyui_models_dir);
    for (const auto& d : cfg.extra_model_dirs) push_root(d);

    // 2. Local machine %APPDATA%\DirectCut\engines\tela.json
    const LocalTelaConfig local = load_local_tela_config();
    push_root(local.models_dir);
    for (const auto& d : local.extra_model_dirs) push_root(d);

    // 3. Environment variables
    push_root(read_env_str("TELA_MODELS"));
    push_root(read_env_str("COMFYUI_MODELS"));
    return roots;
}

std::string resolve_tela_model_file(
    const TelaConfig& cfg,
    const std::string& explicit_or_filename,
    const std::vector<std::string>& subdirs,
    const std::vector<std::string>& fallback_filenames) {
    // 1. Explicit path on disk
    if (!explicit_or_filename.empty()) {
        const bool has_sep = explicit_or_filename.find('/') != std::string::npos ||
                             explicit_or_filename.find('\\') != std::string::npos ||
                             explicit_or_filename.find(':') != std::string::npos;
        if (has_sep && is_complete_regular_file(directcut::utf8_to_path(explicit_or_filename))) {
            return explicit_or_filename;
        }
    }

    // Build deduplicated candidate filenames
    std::vector<std::string> names;
    auto push_name = [&](const std::string& n) {
        if (n.empty()) return;
        for (const auto& ex : names) {
            if (lower_ascii_rt(ex) == lower_ascii_rt(n)) return;
        }
        names.push_back(n);
    };
    if (!explicit_or_filename.empty()) {
        const std::string fn = directcut::path_to_utf8(directcut::utf8_to_path(explicit_or_filename).filename());
        if (!fn.empty()) push_name(fn);
    }
    for (const auto& fn : fallback_filenames) push_name(fn);

    const std::vector<std::string> default_subdirs = {
        "diffusion_models", "loras", "text_encoders", "vae", "model_patches", "latent_upscale_models"
    };
    const std::vector<std::string>& eff_subdirs = subdirs.empty() ? default_subdirs : subdirs;

    // 2. Check registeredFiles map (cfg override -> local tela.json)
    auto match_registered = [&](const std::map<std::string, std::string>& reg) -> std::string {
        if (reg.empty() || names.empty()) return {};
        for (const auto& fn : names) {
            const std::string fn_low = lower_ascii_rt(fn);
            for (const auto& [k, v] : reg) {
                if (v.empty()) continue;
                const std::string k_low = lower_ascii_rt(k);
                const std::string v_fn_low = lower_ascii_rt(directcut::path_to_utf8(directcut::utf8_to_path(v).filename()));
                const bool key_match = (k_low == fn_low) ||
                                       (k_low.size() > fn_low.size() &&
                                        k_low.compare(k_low.size() - fn_low.size(), fn_low.size(), fn_low) == 0 &&
                                        (k_low[k_low.size() - fn_low.size() - 1] == '/' || k_low[k_low.size() - fn_low.size() - 1] == '\\'));
                if ((key_match || v_fn_low == fn_low) && is_complete_regular_file(directcut::utf8_to_path(v))) {
                    return v;
                }
            }
        }
        return {};
    };
    if (const std::string hit = match_registered(cfg.registered_files); !hit.empty()) return hit;
    const LocalTelaConfig local = load_local_tela_config();
    if (const std::string hit = match_registered(local.registered_files); !hit.empty()) return hit;

    // 3. Scan resolved model roots (cfg -> tela.json -> env) x subdirs x filenames
    const std::vector<std::string> roots = resolve_tela_model_roots(cfg);
    std::error_code ec;
    for (const auto& root : roots) {
        if (root.empty()) continue;
        const fs::path rp = directcut::utf8_to_path(root);
        if (!fs::exists(rp, ec)) {
            ec.clear();
            continue;
        }
        for (const auto& sub : eff_subdirs) {
            for (const auto& fn : names) {
                const fs::path cand = sub.empty()
                    ? (rp / directcut::utf8_to_path(fn))
                    : (rp / directcut::utf8_to_path(sub) / directcut::utf8_to_path(fn));
                if (is_complete_regular_file(cand)) {
                    return directcut::path_to_utf8(cand);
                }
            }
        }
    }
    return {};
}

std::string resolve_external_tts_dir(const std::string& engine_id) {
    const std::string voice_cfg_env = lower_ascii_rt(read_env_str("DIRECTCUT_VOICE_CONFIG_PATH"));
    const std::string tela_cfg_env = lower_ascii_rt(read_env_str("DIRECTCUT_TELA_CONFIG_PATH"));
    if (voice_cfg_env == "none" || voice_cfg_env == "off" || voice_cfg_env == "disabled" ||
        tela_cfg_env == "none" || tela_cfg_env == "off" || tela_cfg_env == "disabled") {
        // Explicit isolation sentinel suppresses filesystem/config auto-discovery unless env dir is explicitly injected.
        const std::string low = lower_ascii_rt(engine_id);
        if (low == "indextts" || low == "index-tts") {
            if (const std::string v = read_env_str("DIRECTCUT_INDEXTTS_DIR"); !v.empty()) return v;
            if (const std::string v = read_env_str("DIRECTSTUDIO_INDEXTTS_DIR"); !v.empty()) return v;
        } else if (low == "voxcpm2" || low == "voxcpm") {
            if (const std::string v = read_env_str("DIRECTCUT_VOXCPM2_DIR"); !v.empty()) return v;
            if (const std::string v = read_env_str("DIRECTSTUDIO_VOXCPM2_DIR"); !v.empty()) return v;
        }
        return {};
    }
    const std::string low = lower_ascii_rt(engine_id);
    const LocalTelaConfig local = load_local_tela_config();
    if (low == "indextts" || low == "index-tts") {
        if (!local.indextts_dir.empty()) return local.indextts_dir;
        if (const std::string v = read_env_str("DIRECTCUT_INDEXTTS_DIR"); !v.empty()) return v;
        if (const std::string v = read_env_str("DIRECTSTUDIO_INDEXTTS_DIR"); !v.empty()) return v;
        return {};
    }
    if (low == "voxcpm2" || low == "voxcpm") {
        if (!local.voxcpm2_dir.empty()) return local.voxcpm2_dir;
        if (const std::string v = read_env_str("DIRECTCUT_VOXCPM2_DIR"); !v.empty()) return v;
        if (const std::string v = read_env_str("DIRECTSTUDIO_VOXCPM2_DIR"); !v.empty()) return v;
        return {};
    }
    return {};
}

std::string resolve_tela_executable(const std::string& preferred) {
    // 1. Explicit caller-provided existing path
    if (!preferred.empty() && is_complete_regular_file(directcut::utf8_to_path(preferred))) {
        return preferred;
    }
    // 2. Local machine config: %APPDATA%\DirectCut\engines\tela.json
    const LocalTelaConfig local = load_local_tela_config();
    if (!local.tela_exe.empty() && is_complete_regular_file(directcut::utf8_to_path(local.tela_exe))) {
        return local.tela_exe;
    }
    // 3. Environment variables: DIRECTCUT_TELA_EXE (compat DIRECTSTUDIO_TELA_EXE)
    if (const std::string env_dc = read_env_str("DIRECTCUT_TELA_EXE");
        !env_dc.empty() && is_complete_regular_file(directcut::utf8_to_path(env_dc))) {
        return env_dc;
    }
    if (const std::string env_ds = read_env_str("DIRECTSTUDIO_TELA_EXE");
        !env_ds.empty() && is_complete_regular_file(directcut::utf8_to_path(env_ds))) {
        return env_ds;
    }
    // 4. System PATH
#ifdef _WIN32
    if (const std::string from_path = search_executable_in_path("tela.exe"); !from_path.empty()) {
        return from_path;
    }
#else
    if (const std::string from_path = search_executable_in_path("tela"); !from_path.empty()) {
        return from_path;
    }
#endif
    // 5. Unconfigured: return empty string so callers report ENGINE_NOT_CONFIGURED
    return {};
}

ExecutionPlan plan_execution(const TelaHardwareInfo& hw) {
    ExecutionPlan p;
    const int vram = hw.total_vram_mib > 0 ? hw.total_vram_mib : hw.free_vram_mib;
    if (vram >= 48 * 1024) {
        p.mode = "high_vram_split_workers";
        p.recommended_vram_budget = "auto";
        p.allow_concurrent_serve_and_upscale = true;
        p.allow_pixel_upscaler_in_serve = false;
        p.rationale = "VRAM >= 48 GiB: keep generator resident in tela serve (no upscaler in serve requests to avoid deloading 32B TE), run pixel upscalers via isolated CLI worker or use --latent-upscaler.";
    } else if (vram >= 24 * 1024) {
        p.mode = "balanced_split";
        p.recommended_vram_budget = "auto";
        p.allow_concurrent_serve_and_upscale = false;
        p.allow_pixel_upscaler_in_serve = false;
        p.rationale = "24-48 GiB VRAM: keep single primary model resident in serve and run upscaling serially.";
    } else {
        p.mode = "low_vram_serial_budget";
        p.recommended_vram_budget = (vram > 0 && vram < 7 * 1024) ? "3gb" : "6gb";
        p.allow_concurrent_serve_and_upscale = false;
        p.allow_pixel_upscaler_in_serve = false;
        p.rationale = "VRAM < 24 GiB: enforce serial execution with adaptive --vram-budget streaming.";
    }
    return p;
}

TelaPerfStats parse_tela_perf(const std::string& text) {
    TelaPerfStats st;
    if (text.find("upscaler deloaded base generator") != std::string::npos) {
        st.deload_detected = true;
    }
    std::istringstream iss(text);
    std::string line;
    while (std::getline(iss, line)) {
        if (line.find("[tela:perf]") != std::string::npos) {
            st.raw_line = line;
            if (auto v = find_in_kv(line, "load"); !v.empty()) st.load_s = v;
            if (auto v = find_in_kv(line, "enc"); !v.empty()) st.enc_s = v;
            if (auto v = find_in_kv(line, "dit"); !v.empty()) st.dit_s = v;
            if (auto v = find_in_kv(line, "vae"); !v.empty()) st.vae_s = v;
            if (auto v = find_in_kv(line, "total"); !v.empty()) st.total_s = v;
            if (auto v = find_in_kv(line, "peak_vram"); !v.empty()) st.peak_vram = v;
            if (auto v = find_in_kv(line, "streamed_blocks"); !v.empty()) st.streamed_blocks = v;
        }
    }
    return st;
}

std::string resolve_ffmpeg_executable() {
    return resolve_ffmpeg_tool("ffmpeg.exe", "DIRECTCUT_FFMPEG");
}

std::string resolve_ffprobe_executable() {
    return resolve_ffmpeg_tool("ffprobe.exe", "DIRECTCUT_FFPROBE");
}

ProcessRunResult run_external_process(
    const std::string& exe_path,
    const std::vector<std::string>& args,
    const std::map<std::string, std::string>& env_overrides,
    const std::string& log_path,
    int timeout_sec,
    const std::atomic<bool>* cancel_flag) {
    return exec_win_process(exe_path, args, env_overrides, log_path, timeout_sec, cancel_flag);
}

bool validate_reference_media_kind(const std::string& path, ReferenceMediaKind expected, std::string& error) {
    if (path.empty()) {
        error = "Reference path is empty";
        return false;
    }
    const auto probe = probe_media_file(path, false);
    if (!probe.ok) {
        error = probe.error.empty() ? "Reference media cannot be decoded: " + path : probe.error;
        return false;
    }
    const std::string extension = lower_ascii_rt(directcut::path_to_utf8(directcut::utf8_to_path(path).extension()));
    static const std::unordered_set<std::string> video_extensions = {
        ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mts", ".m2ts", ".mpg", ".mpeg", ".wmv"
    };
    const bool has_visual = probe.width > 0 && probe.height > 0;
    const bool is_video = has_visual &&
        (probe.nb_frames > 1 || probe.duration_sec > 0.1 || video_extensions.count(extension) > 0);
    const bool matches = (expected == ReferenceMediaKind::Video) ? is_video : (has_visual && !is_video);
    if (!matches) {
        error = std::string(expected == ReferenceMediaKind::Video ? "REFERENCE_VIDEO_REQUIRED" : "REFERENCE_IMAGE_REQUIRED") +
            ": incompatible reference media type: " + path;
    }
    return matches;
}

MediaProbeInfo probe_media_file(const std::string& path, bool run_xerror_check) {
    MediaProbeInfo info;
    std::error_code ec;
    const fs::path fp = directcut::utf8_to_path(path);
    if (path.empty() || !fs::exists(fp, ec) || !fs::is_regular_file(fp, ec)) {
        info.error = "Media file does not exist: " + path;
        return info;
    }

    const uintmax_t fsize = fs::file_size(fp, ec);
    if (ec) ec.clear();
    const auto fmt = fs::last_write_time(fp, ec);
    const int64_t mtime_ticks = ec ? -1 : static_cast<int64_t>(fmt.time_since_epoch().count());
    ec.clear();

    struct ProbeCacheEntry {
        uintmax_t size = 0;
        int64_t mtime_ticks = -1;
        MediaProbeInfo info;
    };
    static std::mutex s_probe_mu;
    static std::unordered_map<std::string, ProbeCacheEntry> s_probe_cache;

    if (!run_xerror_check && mtime_ticks >= 0) {
        std::lock_guard<std::mutex> lk(s_probe_mu);
        auto it = s_probe_cache.find(path);
        if (it != s_probe_cache.end() && it->second.size == fsize && it->second.mtime_ticks == mtime_ticks) {
            return it->second.info;
        }
    }

    const std::string ffprobe = resolve_ffprobe_executable();
    const ProcessRunResult pr = exec_win_process(
        ffprobe,
        {"-v", "error", "-show_format", "-show_streams", "-of", "json", path},
        {}, {}, 30, nullptr);
    if (pr.exit_code != 0) {
        info.error = pr.output.empty() ? pr.error : pr.output;
        return info;
    }

    try {
        const auto j = nlohmann::json::parse(pr.output);
        double v_dur = 0.0;
        double a_dur = -1.0;
        double v_start = 0.0;
        double a_start = 0.0;
        bool has_v_start = false;
        bool has_a_start = false;
        if (j.contains("format") && j.at("format").is_object()) {
            const auto& fm = j.at("format");
            if (fm.contains("duration") && fm.at("duration").is_string()) {
                try { info.duration_sec = std::stod(fm.at("duration").get<std::string>()); } catch (...) {}
            }
        }
        if (j.contains("streams") && j.at("streams").is_array()) {
            for (const auto& s : j.at("streams")) {
                const std::string ctype = s.value("codec_type", "");
                if (ctype == "video" && info.width == 0) {
                    info.width = s.value("width", 0);
                    info.height = s.value("height", 0);
                    info.codec_name = s.value("codec_name", "");
                    if (s.contains("nb_frames") && s.at("nb_frames").is_string()) {
                        try { info.nb_frames = std::stoi(s.at("nb_frames").get<std::string>()); } catch (...) {}
                    }
                    info.fps = parse_rate_str(s.value("r_frame_rate", ""));
                    if (info.fps <= 0.0) info.fps = parse_rate_str(s.value("avg_frame_rate", ""));
                    if (s.contains("duration") && s.at("duration").is_string()) {
                        try { v_dur = std::stod(s.at("duration").get<std::string>()); } catch (...) {}
                    }
                    if (s.contains("start_time") && s.at("start_time").is_string()) {
                        try {
                            v_start = std::stod(s.at("start_time").get<std::string>());
                            has_v_start = true;
                        } catch (...) {}
                    }
                    if (v_dur <= 0.0) v_dur = info.duration_sec;
                } else if (ctype == "audio" && !info.has_audio) {
                    info.has_audio = true;
                    if (s.contains("sample_rate") && s.at("sample_rate").is_string()) {
                        try { info.audio_sr = std::stoi(s.at("sample_rate").get<std::string>()); } catch (...) {}
                    }
                    if (s.contains("duration") && s.at("duration").is_string()) {
                        try { a_dur = std::stod(s.at("duration").get<std::string>()); } catch (...) {}
                    }
                    if (s.contains("start_time") && s.at("start_time").is_string()) {
                        try {
                            a_start = std::stod(s.at("start_time").get<std::string>());
                            has_a_start = true;
                        } catch (...) {}
                    }
                }
            }
        }
        if (has_v_start && has_a_start) {
            info.av_start_delta_ms = std::round(std::abs(v_start - a_start) * 1000.0 * 1000.0) / 1000.0;
        }
        if (v_dur > 0.0) info.duration_sec = v_dur;
        if (info.has_audio && v_dur > 0.0 && a_dur >= 0.0) {
            info.av_drift_ms = std::round(std::abs(v_dur - a_dur) * 1000.0 * 1000.0) / 1000.0;
        }
        info.ok = (info.width > 0 || info.has_audio);
    } catch (const std::exception& e) {
        info.error = std::string("Failed parsing ffprobe JSON: ") + e.what();
        return info;
    }

    if (run_xerror_check && info.ok) {
        const std::string ffmpeg = resolve_ffmpeg_executable();
        const ProcessRunResult xr = exec_win_process(
            ffmpeg,
            {"-v", "error", "-xerror", "-i", path, "-f", "null", "-"},
            {}, {}, 60, nullptr);
        info.decode_xerror_ok = (xr.exit_code == 0 && xr.output.find_first_not_of(" \t\r\n") == std::string::npos);
        if (!info.decode_xerror_ok && !xr.output.empty()) {
            info.error = xr.output;
        }
    }
    if (!run_xerror_check && info.ok && mtime_ticks >= 0) {
        std::lock_guard<std::mutex> lk(s_probe_mu);
        if (s_probe_cache.size() >= 1024) s_probe_cache.clear();
        s_probe_cache[path] = ProbeCacheEntry{fsize, mtime_ticks, info};
    }
    return info;
}

HttpResponse http_get(const std::string& url, const std::map<std::string, std::string>& headers, int timeout_ms) {
    return winhttp_request("GET", url, nullptr, headers, timeout_ms);
}

HttpResponse http_post_json(const std::string& url, const nlohmann::json& body, const std::map<std::string, std::string>& headers, int timeout_ms) {
    auto hdrs = headers;
    if (!hdrs.count("Content-Type")) hdrs["Content-Type"] = "application/json";
    const std::string payload = body.dump();
    return winhttp_request("POST", url, &payload, hdrs, timeout_ms);
}

HttpResponse http_delete(const std::string& url, const std::map<std::string, std::string>& headers, int timeout_ms) {
    return winhttp_request("DELETE", url, nullptr, headers, timeout_ms);
}

HttpResponse http_download_bytes(const std::string& url, const std::map<std::string, std::string>& headers, int timeout_ms) {
    return winhttp_request("GET", url, nullptr, headers, timeout_ms);
}

struct TelaRuntime::WorkerEntry {
    ServeWorkerStatus status;
    std::string api_key;
    bool recycle_pending = false;
    std::chrono::steady_clock::time_point last_used_at = std::chrono::steady_clock::now();
#ifdef _WIN32
    HANDLE process = nullptr;
    HANDLE job = nullptr;
    HANDLE log_file = INVALID_HANDLE_VALUE;
#endif
};

struct TelaRuntime::ServeSlotHandle {
    std::string worker_id;
    int port = 0;
    std::string api_key;
    bool auto_managed = false;
};

TelaRuntime::TelaRuntime(TelaConfig config) : config_(std::move(config)) {
    config_.tela_exe = resolve_tela_executable(config_.tela_exe);
    res_thread_ = std::thread(&TelaRuntime::residency_housekeeping_loop, this);
}

TelaRuntime::~TelaRuntime() {
    res_stop_.store(true);
    res_cv_.notify_all();
    if (res_thread_.joinable()) res_thread_.join();
    stop_all_workers();
}

void TelaRuntime::set_config(TelaConfig cfg) {
    cfg.tela_exe = resolve_tela_executable(cfg.tela_exe);
    {
        std::lock_guard<std::mutex> lk(mu_);
        config_ = std::move(cfg);
    }
    std::lock_guard<std::mutex> dlk(doctor_mu_);
    cached_doctor_.reset();
}

std::map<std::string, std::string> TelaRuntime::build_child_env() const {
    std::map<std::string, std::string> env;
    const LocalTelaConfig local = load_local_tela_config();
    const std::string models_root = !config_.models_dir.empty() ? config_.models_dir : local.models_dir;
    std::string comfy_root = config_.comfyui_models_dir;
    if (comfy_root.empty() && !config_.extra_model_dirs.empty()) comfy_root = config_.extra_model_dirs.front();
    if (comfy_root.empty() && !local.extra_model_dirs.empty()) comfy_root = local.extra_model_dirs.front();

    if (!models_root.empty()) env["TELA_MODELS"] = models_root;
    if (!comfy_root.empty()) env["COMFYUI_MODELS"] = comfy_root;
    if (!local.hf_endpoint.empty()) env["HF_ENDPOINT"] = local.hf_endpoint;
    if (!local.hf_token.empty()) env["HF_TOKEN"] = local.hf_token;
    if (!config_.preview_proto.empty() && config_.preview_proto != "off") {
        env["TELA_PREVIEW_PROTO"] = config_.preview_proto;
    }
    env["TELA_OVERWRITE"] = "1";
    if (std::getenv("TELA_TOKENIZER_THREADS") == nullptr) {
        const std::string ver = detect_tela_version_for_exe(resolve_tela_executable(config_.tela_exe));
        if (tela_version_at_least(ver, 0, 6, 1)) {
            env["TELA_TOKENIZER_THREADS"] = "4";
        }
    }
    // Strip Windows PROGRAMFILES/PROGRAMW6432 to prevent Chinese Windows localized path crashes in tela.exe
    env["PROGRAMFILES"] = kEnvUnsetSentinel;
    env["PROGRAMW6432"] = kEnvUnsetSentinel;
    return env;
}

LivePreviewSnapshot TelaRuntime::live_preview() const {
    std::lock_guard<std::mutex> lk(preview_mu_);
    return live_preview_;
}

TelaHardwareInfo TelaRuntime::run_doctor(bool force_refresh) const {
    std::string configured_exe;
    {
        std::lock_guard<std::mutex> lk(mu_);
        configured_exe = resolve_tela_executable(config_.tela_exe);
    }
    if (configured_exe.empty()) {
        TelaHardwareInfo info;
        info.ok = false;
        info.configured = false;
        info.error_code = kEngineNotConfiguredCode;
        info.error = kEngineNotConfiguredMsg;
        return info;
    }

    if (!force_refresh) {
        std::lock_guard<std::mutex> dlk(doctor_mu_);
        if (cached_doctor_.has_value() && cached_doctor_->ok) {
            const auto age = std::chrono::steady_clock::now() - cached_doctor_at_;
            if (age < std::chrono::seconds(30)) {
                return *cached_doctor_;
            }
        }
    }

    TelaHardwareInfo info;
    info.configured = true;
    const ProcessRunResult r = run_render_cli({"__RAW_SUBCOMMAND__", "doctor", "--json"}, {}, 30, nullptr);
    info.raw_json = r.output;
    if (r.output.empty()) {
        info.error_code = r.error_code;
        info.error = r.error.empty() ? "tela doctor produced no output" : r.error;
        return info;
    }

    const size_t lb = r.output.find('{');
    const size_t rb = r.output.rfind('}');
    if (lb == std::string::npos || rb == std::string::npos || rb < lb) {
        info.error = "Failed to locate JSON object in tela doctor output";
        return info;
    }

    try {
        const nlohmann::json j = nlohmann::json::parse(r.output.substr(lb, rb - lb + 1));
        if (j.contains("version") && j.at("version").is_string()) {
            info.tela_version = j.at("version").get<std::string>();
        }
        if (j.contains("build") && j.at("build").is_object()) {
            const auto& b = j.at("build");
            info.l2_hints = b.value("l2_hints", false);
            info.cuda_toolkit = b.value("cuda_toolkit", std::string{});
        }
        if (j.contains("host") && j.at("host").is_object()) {
            info.host_ram_avail_mb = j.at("host").value("ram_avail_mb", 0);
        }
        if (j.contains("gpu") && j.at("gpu").is_object()) {
            const auto& g = j.at("gpu");
            if (g.contains("name") && g.at("name").is_string()) info.gpu_name = g.at("name").get<std::string>();
            if (g.contains("vram_total_mb") && g.at("vram_total_mb").is_number_integer()) info.total_vram_mib = g.at("vram_total_mb").get<int>();
            if (g.contains("vram_free_mb") && g.at("vram_free_mb").is_number_integer()) info.free_vram_mib = g.at("vram_free_mb").get<int>();
            if (g.contains("cc") && g.at("cc").is_number_integer()) info.sm_arch = g.at("cc").get<int>();
            if (g.contains("ok") && g.at("ok").is_boolean()) info.ok = g.at("ok").get<bool>();
        }
        if (j.contains("models") && j.at("models").is_object()) {
            const auto& m = j.at("models");
            if (m.contains("missing_components") && m.at("missing_components").is_array()) {
                info.missing_components = m.at("missing_components").get<std::vector<std::string>>();
            }
            if (m.contains("checkpoints") && m.at("checkpoints").is_array()) {
                for (const auto& ck : m.at("checkpoints")) {
                    if (!ck.is_object()) continue;
                    if (ck.value("upscaler", false)) continue;
                    DiscoveredModelInfo dm;
                    dm.name = ck.value("name", "");
                    dm.source = ck.value("source", "");
                    dm.family = ck.value("family", "");
                    if (ck.contains("bytes") && ck.at("bytes").is_number()) {
                        dm.size_mb = ck.at("bytes").get<double>() / (1024.0 * 1024.0);
                    }
                    if (ck.contains("capabilities") && ck.at("capabilities").is_object()) {
                        const auto& caps = ck.at("capabilities");
                        dm.can_image = caps.value("image", false);
                        dm.can_video = caps.value("video", false);
                    }
                    const LocalTelaConfig local_cfg = load_local_tela_config();
                    const std::string eff_models = !config_.models_dir.empty() ? config_.models_dir : local_cfg.models_dir;
                    std::string eff_comfy = config_.comfyui_models_dir;
                    if (eff_comfy.empty() && !local_cfg.extra_model_dirs.empty()) eff_comfy = local_cfg.extra_model_dirs.front();
                    if (dm.name == "Ideogram") {
                        const auto ideo = resolve_image_model_bundle("ideogram_4_6", config_);
                        dm.path = !ideo.checkpoint_path.empty() ? ideo.checkpoint_path : config_.ideogram_checkpoint;
                    } else if (dm.source == "tela" && !eff_models.empty()) {
                        dm.path = directcut::path_to_utf8(directcut::utf8_to_path(eff_models) / "diffusion_models" / directcut::utf8_to_path(dm.name));
                    } else if (dm.source == "comfyui" && !eff_comfy.empty()) {
                        dm.path = directcut::path_to_utf8(directcut::utf8_to_path(eff_comfy) / "diffusion_models" / directcut::utf8_to_path(dm.name));
                    } else if (dm.source == "hf" || dm.source == "huggingface") {
                        dm.path = dm.name;
                    } else {
                        dm.path = dm.name;
                    }
                    if (!dm.name.empty()) {
                        info.discovered_checkpoints.push_back(std::move(dm));
                    }
                }
            }
            if (m.contains("loras") && m.at("loras").is_array()) {
                for (const auto& lr : m.at("loras")) {
                    if (!lr.is_string()) continue;
                    const std::string lname = lr.get<std::string>();
                    if (lname.empty()) continue;
                    DiscoveredModelInfo dm;
                    dm.name = lname;
                    dm.path = lname;
                    dm.family = "lora";
                    dm.can_image = true;
                    dm.can_video = true;
                    info.discovered_loras.push_back(std::move(dm));
                }
            }
        }
        if (!info.ok && j.contains("ok") && j.at("ok").is_boolean()) {
            info.ok = j.at("ok").get<bool>();
        }
    } catch (const std::exception& e) {
        info.error = std::string("Failed parsing tela doctor JSON: ") + e.what();
    }
    if (info.ok) {
        std::lock_guard<std::mutex> dlk(doctor_mu_);
        cached_doctor_ = info;
        cached_doctor_at_ = std::chrono::steady_clock::now();
    }
    return info;
}

ProcessRunResult TelaRuntime::run_render_cli(
    const std::vector<std::string>& args,
    const std::string& log_path,
    int timeout_sec,
    const std::atomic<bool>* cancel_flag) const {
    std::string exe_path;
    std::map<std::string, std::string> env_map;
    std::string proto_snap;
    {
        std::lock_guard<std::mutex> lk(mu_);
        exe_path = resolve_tela_executable(config_.tela_exe);
        env_map = build_child_env();
        proto_snap = config_.preview_proto;
    }

    if (exe_path.empty()) {
        ProcessRunResult rr;
        rr.exit_code = -1;
        rr.error_code = kEngineNotConfiguredCode;
        rr.error = kEngineNotConfiguredMsg;
        return rr;
    }

    const bool is_raw_cmd = !args.empty() && args.front() == "__RAW_SUBCOMMAND__";
    std::vector<std::string> full_args;
    if (is_raw_cmd) {
        full_args.assign(args.begin() + 1, args.end());
        return exec_win_process(exe_path, full_args, env_map, log_path, timeout_sec, cancel_flag);
    }

    full_args.push_back("render");
    full_args.insert(full_args.end(), args.begin(), args.end());

    KittyStreamParser parser(proto_snap.empty() ? "kitty" : proto_snap);
    {
        std::lock_guard<std::mutex> lk(preview_mu_);
        live_preview_ = LivePreviewSnapshot{};
        live_preview_.active = true;
        live_preview_.stage = "starting";
        live_preview_.proto = proto_snap.empty() ? "kitty" : proto_snap;
    }

    auto cb = [&](std::string_view chunk) {
        parser.feed(chunk);
        LivePreviewSnapshot next = parser.snapshot();
        next.active = true;
        std::lock_guard<std::mutex> lk(preview_mu_);
        live_preview_ = std::move(next);
    };

    const ProcessRunResult rr = exec_win_process(exe_path, full_args, env_map, log_path, timeout_sec, cancel_flag, cb);
    {
        std::lock_guard<std::mutex> lk(preview_mu_);
        live_preview_.active = false;
        if (live_preview_.stage.empty() || live_preview_.stage == "starting") {
            live_preview_.stage = (rr.exit_code == 0) ? "done" : "failed";
        }
    }
    return rr;
}

bool TelaRuntime::start_serve_worker(
    const std::string& worker_id,
    const std::string& model_label,
    int port,
    const std::vector<std::string>& serve_args,
    const std::string& api_key,
    const std::string& log_path,
    std::string& out_error,
    bool start_free,
    int idle_unload_seconds) {
    stop_serve_worker(worker_id);
#ifndef _WIN32
    (void)model_label; (void)port; (void)serve_args; (void)api_key; (void)log_path;
    out_error = "tela serve worker requires Windows.";
    return false;
#else
    std::string exe_path;
    std::map<std::string, std::string> env_map;
    {
        std::lock_guard<std::mutex> lk(mu_);
        exe_path = resolve_tela_executable(config_.tela_exe);
        env_map = build_child_env();
    }

    if (exe_path.empty()) {
        out_error = kEngineNotConfiguredMsg;
        return false;
    }

    std::wstring cmd = quote_win_arg(utf8_to_wide(exe_path))
        + L" serve --listen " + utf8_to_wide("127.0.0.1:" + std::to_string(port));
    if (!api_key.empty()) {
        cmd += L" --api-key " + quote_win_arg(utf8_to_wide(api_key));
    }
    bool has_start_free = false;
    bool has_idle_flag = false;
    for (const auto& a : serve_args) {
        if (a == "--start-free") has_start_free = true;
        if (a == "--idle-unload-seconds") has_idle_flag = true;
    }
    if (start_free && !has_start_free) {
        cmd += L" --start-free";
    }
    if (idle_unload_seconds > 0 && !has_idle_flag) {
        cmd += L" --idle-unload-seconds " + utf8_to_wide(std::to_string(idle_unload_seconds));
    }
    for (const auto& a : serve_args) {
        cmd.push_back(L' ');
        cmd += quote_win_arg(utf8_to_wide(a));
    }

    const fs::path lp = directcut::utf8_to_path(log_path);
    if (lp.has_parent_path()) {
        std::error_code ec;
        fs::create_directories(lp.parent_path(), ec);
    }

    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;
    HANDLE hLog = CreateFileW(lp.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    HANDLE hNul = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdInput = hNul != INVALID_HANDLE_VALUE ? hNul : nullptr;
    si.hStdOutput = hLog != INVALID_HANDLE_VALUE ? hLog : nullptr;
    si.hStdError = hLog != INVALID_HANDLE_VALUE ? hLog : nullptr;

    HANDLE hJob = CreateJobObjectW(nullptr, nullptr);
    if (hJob) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    std::wstring env_block = build_env_block(env_map);
    PROCESS_INFORMATION pi{};
    BOOL ok = CreateProcessW(
        utf8_to_wide(exe_path).c_str(),
        cmd.data(),
        nullptr,
        nullptr,
        TRUE,
        CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
        env_block.data(),
        nullptr,
        &si,
        &pi);
    if (hNul != INVALID_HANDLE_VALUE) CloseHandle(hNul);

    if (!ok) {
        out_error = "Failed starting tela serve: " + format_win_err(GetLastError());
        if (hLog != INVALID_HANDLE_VALUE) CloseHandle(hLog);
        if (hJob) CloseHandle(hJob);
        return false;
    }

    if (hJob) AssignProcessToJobObject(hJob, pi.hProcess);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);

    auto entry = std::make_unique<WorkerEntry>();
    entry->status.worker_id = worker_id;
    entry->status.model_label = model_label;
    entry->status.port = port;
    entry->status.running = true;
    entry->status.start_free = start_free;
    entry->status.idle_unload_seconds = idle_unload_seconds;
    entry->status.log_path = log_path;
    entry->api_key = api_key;
    entry->process = pi.hProcess;
    entry->job = hJob;
    entry->log_file = hLog;

    {
        std::lock_guard<std::mutex> lk(mu_);
        workers_[worker_id] = std::move(entry);
    }
    return true;
#endif
}

bool TelaRuntime::free_serve_worker(const std::string& worker_id, nlohmann::json* out_resp) {
    int port = 0;
    std::string api_key;
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(worker_id);
        if (it == workers_.end()) return false;
        port = it->second->status.port;
        api_key = it->second->api_key;
    }
    std::map<std::string, std::string> hdrs;
    if (!api_key.empty()) {
        hdrs["Authorization"] = "Bearer " + api_key;
    }
    const HttpResponse hr = http_post_json("http://127.0.0.1:" + std::to_string(port) + "/free", nlohmann::json::object(), hdrs, 15000);
    if (out_resp) {
        try {
            *out_resp = hr.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(hr.body);
        } catch (...) {
            *out_resp = {{"raw", hr.body}, {"status", hr.status_code}};
        }
    }
    return hr.ok();
}

int TelaRuntime::free_all_workers() {
    std::vector<std::string> ids;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (const auto& [k, _] : workers_) ids.push_back(k);
    }
    int freed = 0;
    for (const auto& id : ids) {
        if (free_serve_worker(id, nullptr)) ++freed;
    }
    return freed;
}

bool TelaRuntime::stop_serve_worker(const std::string& worker_id) {
    std::unique_ptr<WorkerEntry> removed;
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(worker_id);
        if (it == workers_.end()) return false;
        removed = std::move(it->second);
        workers_.erase(it);
    }
#ifdef _WIN32
    if (removed) {
        if (removed->process) {
            TerminateProcess(removed->process, 0);
            WaitForSingleObject(removed->process, 3000);
            CloseHandle(removed->process);
        }
        if (removed->job) CloseHandle(removed->job);
        if (removed->log_file != INVALID_HANDLE_VALUE) CloseHandle(removed->log_file);
    }
#endif
    return true;
}

void TelaRuntime::stop_all_workers() {
    std::vector<std::string> ids;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (const auto& [k, _] : workers_) ids.push_back(k);
    }
    for (const auto& id : ids) stop_serve_worker(id);
}

std::vector<ServeWorkerStatus> TelaRuntime::list_workers() const {
    std::vector<ServeWorkerStatus> out;
    std::lock_guard<std::mutex> lk(mu_);
    for (const auto& [_, w] : workers_) {
        ServeWorkerStatus st = w->status;
#ifdef _WIN32
        DWORD code = 0;
        if (w->process && GetExitCodeProcess(w->process, &code)) {
            st.running = (code == STILL_ACTIVE);
        }
#endif
        st.in_flight = std::max(0, w->status.in_flight);
        st.auto_managed = w->status.auto_managed;
        st.residency_key = w->status.residency_key;
        if (st.running) {
            std::map<std::string, std::string> hdrs;
            if (!w->api_key.empty()) hdrs["Authorization"] = "Bearer " + w->api_key;
            const HttpResponse hr = http_get("http://127.0.0.1:" + std::to_string(st.port) + "/health", hdrs, 1000);
            if (hr.ok()) {
                try {
                    const auto j = nlohmann::json::parse(hr.body);
                    const bool alive_ok = (j.value("status", "") == "ok");
                    const bool loaded = j.value("vram_loaded", j.value("ready", true));
                    st.weights_loaded = loaded;
                    st.ready = alive_ok;
                    st.idle_unload_seconds = j.value("idle_unload_seconds", st.idle_unload_seconds);
                    st.jobs_in_progress = j.value("jobs_in_progress", 0);
                    if (j.contains("vram_free_mb") && j.at("vram_free_mb").is_number()) {
                        st.vram_free_mb = j.at("vram_free_mb").get<int>();
                    } else if (j.contains("gpu") && j.at("gpu").is_object()) {
                        st.vram_free_mb = j.at("gpu").value("vram_free_mb", 0);
                    }
                    if (j.contains("perf") && j.at("perf").is_object()) {
                        const auto& pf = j.at("perf");
                        if (pf.contains("cuda_graph")) {
                            st.cuda_graph_state = pf.at("cuda_graph").is_string() ? pf.at("cuda_graph").get<std::string>() : pf.at("cuda_graph").dump();
                            if (st.cuda_graph_state.size() > 80) st.cuda_graph_state.resize(80);
                        }
                        if (pf.contains("text_evictions") && pf.at("text_evictions").is_number()) {
                            st.text_evictions = pf.at("text_evictions").get<int>();
                        }
                    }
                    if (j.contains("residency") && j.at("residency").is_object()) {
                        const auto& rs = j.at("residency");
                        if (rs.contains("aux_evictions") && rs.at("aux_evictions").is_number()) {
                            st.aux_evictions = rs.at("aux_evictions").get<int>();
                        }
                        if (rs.contains("degraded_reason") && rs.at("degraded_reason").is_string()) {
                            st.degraded_reason = rs.at("degraded_reason").get<std::string>();
                        }
                    }
                } catch (...) {
                }
            }
        }
        out.push_back(std::move(st));
    }
    return out;
}

std::optional<std::pair<ServeWorkerStatus, std::string>> TelaRuntime::find_ready_worker(const std::string& model_label) const {
    std::optional<std::pair<ServeWorkerStatus, std::string>> cand;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (const auto& [_, w] : workers_) {
            if (w->status.model_label != model_label) continue;
            ServeWorkerStatus st = w->status;
#ifdef _WIN32
            DWORD code = 0;
            if (w->process && GetExitCodeProcess(w->process, &code)) {
                st.running = (code == STILL_ACTIVE);
            }
#endif
            if (st.running) {
                cand = {st, w->api_key};
                break;
            }
        }
    }
    if (!cand.has_value()) return std::nullopt;
    std::map<std::string, std::string> hdrs;
    if (!cand->second.empty()) hdrs["Authorization"] = "Bearer " + cand->second;
    const HttpResponse hr = http_get("http://127.0.0.1:" + std::to_string(cand->first.port) + "/health", hdrs, 1000);
    if (!hr.ok()) return std::nullopt;
    try {
        const auto j = nlohmann::json::parse(hr.body);
        if (j.value("status", "") == "ok") {
            cand->first.weights_loaded = j.value("vram_loaded", j.value("ready", true));
            cand->first.ready = true;
            cand->first.idle_unload_seconds = j.value("idle_unload_seconds", cand->first.idle_unload_seconds);
            cand->first.jobs_in_progress = j.value("jobs_in_progress", 0);
            return cand;
        }
    } catch (...) {
    }
    return std::nullopt;
}

namespace {

std::string extract_semver_token(const std::string& text) {
    for (size_t i = 0; i < text.size(); ++i) {
        if (!std::isdigit(static_cast<unsigned char>(text[i]))) continue;
        size_t p = i;
        while (p < text.size() && std::isdigit(static_cast<unsigned char>(text[p]))) ++p;
        if (p >= text.size() || text[p] != '.') continue;
        size_t q = p + 1;
        while (q < text.size() && std::isdigit(static_cast<unsigned char>(text[q]))) ++q;
        if (q >= text.size() || q == p + 1 || text[q] != '.') continue;
        size_t r = q + 1;
        while (r < text.size() && std::isdigit(static_cast<unsigned char>(text[r]))) ++r;
        if (r == q + 1) continue;
        return text.substr(i, r - i);
    }
    return {};
}

int allocate_free_loopback_port() {
#ifdef _WIN32
    static const bool wsa_ready = []() {
        WSADATA wsa{};
        return WSAStartup(MAKEWORD(2, 2), &wsa) == 0;
    }();
    if (wsa_ready) {
        SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (s != INVALID_SOCKET) {
            sockaddr_in addr{};
            addr.sin_family = AF_INET;
            addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
            addr.sin_port = htons(0);
            if (bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == 0) {
                int len = sizeof(addr);
                if (getsockname(s, reinterpret_cast<sockaddr*>(&addr), &len) == 0) {
                    const int port = static_cast<int>(ntohs(addr.sin_port));
                    closesocket(s);
                    if (port > 1024) return port;
                }
            }
            closesocket(s);
        }
    }
#endif
    return 19000 + static_cast<int>((std::hash<std::string>{}(directcut::generate_uuid())) % 30000);
}

std::map<std::string, std::string> bearer_hdrs(const std::string& api_key) {
    std::map<std::string, std::string> hdrs;
    if (!api_key.empty()) hdrs["Authorization"] = "Bearer " + api_key;
    return hdrs;
}

struct ScopeExitGuard {
    std::function<void()> fn;
    ~ScopeExitGuard() { if (fn) fn(); }
};

} // namespace

std::string TelaRuntime::detect_tela_version_for_exe(const std::string& exe) const {
    if (exe.empty()) return {};
    std::lock_guard<std::mutex> vlk(ver_mu_);
    if (cached_version_for_exe_ == exe && !cached_tela_version_str_.empty()) {
        return cached_tela_version_str_;
    }
    const ProcessRunResult rr = run_external_process(exe, {"--version"}, {}, {}, 15, nullptr);
    std::string token = extract_semver_token(rr.output);
    if (token.empty()) token = extract_semver_token(rr.error);
    if (!token.empty()) {
        cached_version_for_exe_ = exe;
        cached_tela_version_str_ = token;
    }
    return token;
}

ModelResidencyPolicy TelaRuntime::current_residency_policy() {
    {
        std::lock_guard<std::mutex> plk(policy_mu_);
        if (policy_override_.has_value()) return *policy_override_;
    }
    int total_vram = 0;
    {
        std::lock_guard<std::mutex> dlk(doctor_mu_);
        if (cached_doctor_.has_value()) total_vram = cached_doctor_->total_vram_mib;
    }
    return resolve_model_residency_policy(load_local_tela_config(), total_vram);
}

bool TelaRuntime::set_residency_policy(const ModelResidencyPolicy& policy_in, std::string& err) {
    ModelResidencyPolicy policy = policy_in;
    if (policy.mode != "keep_resident" && policy.mode != "idle_timeout" &&
        policy.mode != "unload_after_each" && policy.mode != "off") {
        err = "Invalid residency mode: " + policy.mode;
        return false;
    }
    if (policy.unload_granularity != "soft" && policy.unload_granularity != "hard") {
        err = "Invalid unload granularity: " + policy.unload_granularity;
        return false;
    }
    policy.max_resident_slots = std::clamp(policy.max_resident_slots, 1, 4);
    policy.idle_seconds = std::clamp(policy.idle_seconds, 10, 86400);

    ModelResidencyPolicy prev = current_residency_policy();
    const std::string cfg_path = default_local_tela_config_path();
    const std::string low_cfg = lower_ascii_rt(cfg_path);
    if (!cfg_path.empty() && low_cfg != "none" && low_cfg != "off" && low_cfg != "disabled") {
        const fs::path fp = directcut::utf8_to_path(cfg_path);
        nlohmann::json j = nlohmann::json::object();
        std::error_code ec;
        if (fs::exists(fp, ec) && fs::is_regular_file(fp, ec)) {
            try {
                std::ifstream ifs(fp, std::ios::binary);
                j = nlohmann::json::parse(ifs);
            } catch (const std::exception& e) {
                err = std::string("Failed to parse tela.json for residency persistence: ") + e.what();
                return false;
            }
            if (!j.is_object()) {
                err = "tela.json root is not a JSON object";
                return false;
            }
        }
        j["modelResidency"] = {
            {"mode", policy.mode},
            {"maxResidentSlots", policy.max_resident_slots},
            {"idleSeconds", policy.idle_seconds},
            {"unloadGranularity", policy.unload_granularity}
        };
        const std::string text = j.dump(2);
        if (!write_binary_atomic(cfg_path, text.data(), text.size())) {
            err = "Failed writing modelResidency to tela.json";
            return false;
        }
    }

    {
        std::lock_guard<std::mutex> plk(policy_mu_);
        policy_override_ = policy;
    }
    if (prev.mode != policy.mode || prev.idle_seconds != policy.idle_seconds) {
        std::lock_guard<std::mutex> lk(mu_);
        for (auto& [_, w] : workers_) {
            if (w->status.auto_managed) w->recycle_pending = true;
        }
    }
    res_cv_.notify_all();
    return true;
}

nlohmann::json TelaRuntime::get_residency_info() {
    const ModelResidencyPolicy p = current_residency_policy();
    const std::string ver = detect_tela_version_for_exe(resolve_tela_executable(config_.tela_exe));
    return {
        {"mode", p.mode},
        {"maxResidentSlots", p.max_resident_slots},
        {"idleSeconds", p.idle_seconds},
        {"unloadGranularity", p.unload_granularity},
        {"supported", tela_version_supports_residency(ver)},
        {"currentVersion", ver},
        {"minResidencyVersion", "0.5.26"}
    };
}

void TelaRuntime::on_render_queue_activity(bool queue_busy, int batch_count, const std::string& mode_override) {
    {
        std::lock_guard<std::mutex> plk(policy_mu_);
        last_job_mode_override_ = mode_override;
    }
    render_queue_busy_.store(queue_busy);
    batch_scope_count_.store(batch_count);
    const int64_t now_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count();
    last_queue_drain_steady_ms_.store(now_ms);
    res_cv_.notify_all();
}

int TelaRuntime::queue_in_flight_count() const {
    std::lock_guard<std::mutex> lk(mu_);
    int n = 0;
    for (const auto& [_, w] : workers_) {
        if (w->status.in_flight > 0) n += w->status.in_flight;
    }
    return n;
}

bool TelaRuntime::find_auto_slot_for_recipe(const std::string& residency_key, ServeSlotHandle& out) {
    std::string wid, api_key;
    int port = 0;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (const auto& [k, w] : workers_) {
            if (!w->status.auto_managed || w->status.residency_key != residency_key || w->recycle_pending) continue;
            if (w->status.in_flight < 0) continue;
#ifdef _WIN32
            DWORD code = 0;
            if (!w->process || !GetExitCodeProcess(w->process, &code) || code != STILL_ACTIVE) continue;
#endif
            wid = k;
            port = w->status.port;
            api_key = w->api_key;
            break;
        }
    }
    if (wid.empty()) return false;
    const HttpResponse hr = http_get("http://127.0.0.1:" + std::to_string(port) + "/health", bearer_hdrs(api_key), 1000);
    if (!hr.ok()) return false;
    try {
        const auto j = nlohmann::json::parse(hr.body);
        if (j.value("status", "") != "ok") return false;
    } catch (...) {
        return false;
    }
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(wid);
        if (it != workers_.end() && it->second->status.in_flight >= 0) {
            it->second->last_used_at = std::chrono::steady_clock::now();
        }
    }
    out.worker_id = wid;
    out.port = port;
    out.api_key = api_key;
    out.auto_managed = true;
    return true;
}

bool TelaRuntime::ensure_resident_slot(
    const ServeModelRecipe& recipe,
    const ModelResidencyPolicy& policy,
    ServeSlotHandle& out,
    std::string& err) {
    if (find_auto_slot_for_recipe(recipe.residency_key, out)) return true;
    if (policy.mode == "off") { err = "residency_off"; return false; }

    std::lock_guard<std::mutex> rlk(residency_mu_);
    if (find_auto_slot_for_recipe(recipe.residency_key, out)) return true;
    if (res_stop_.load()) { err = "runtime_shutting_down"; return false; }

    std::string exe, models_dir, tela_pref;
    {
        std::lock_guard<std::mutex> lk(mu_);
        tela_pref = config_.tela_exe;
        models_dir = config_.models_dir;
    }
    exe = resolve_tela_executable(tela_pref);
    if (exe.empty()) { err = kEngineNotConfiguredMsg; return false; }
    if (!tela_version_supports_residency(detect_tela_version_for_exe(exe))) {
        err = "Tela >= 0.5.26 required for model residency";
        return false;
    }
    const LocalTelaConfig local = load_local_tela_config();
    if (models_dir.empty()) models_dir = local.models_dir;

    struct SlotInfo { std::string id; bool recycle; std::chrono::steady_clock::time_point last_used; int in_flight; };
    std::vector<SlotInfo> alive;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (const auto& [id, w] : workers_) {
            if (!w->status.auto_managed) continue;
#ifdef _WIN32
            DWORD code = 0;
            if (!w->process || !GetExitCodeProcess(w->process, &code) || code != STILL_ACTIVE) continue;
#endif
            alive.push_back({id, w->recycle_pending, w->last_used_at, w->status.in_flight});
        }
    }
    std::sort(alive.begin(), alive.end(), [](const SlotInfo& a, const SlotInfo& b) { return a.last_used < b.last_used; });

    int active_count = 0;
    for (const auto& s : alive) if (!s.recycle) ++active_count;
    for (const auto& s : alive) {
        if (active_count < policy.max_resident_slots) break;
        if (s.in_flight > 0) continue;
        stop_serve_worker(s.id);
        --active_count;
    }
    if (active_count >= policy.max_resident_slots) {
        err = "max_resident_slots_all_busy";
        return false;
    }

    const int port = allocate_free_loopback_port();
    std::vector<std::string> sargs = recipe.serve_args;
    sargs.push_back("--allow-local-paths");
    if (!models_dir.empty()) sargs.insert(sargs.end(), {"--models", models_dir});

    const fs::path log_dir = fs::temp_directory_path() / "directcut_tela_serve";
    std::error_code ec;
    fs::create_directories(log_dir, ec);
    const std::string log_path = directcut::path_to_utf8(log_dir / ("serve_" + recipe.model_label + "_" + std::to_string(port) + ".log"));

    std::string wid = "auto_" + recipe.model_label + "_" + recipe.residency_key.substr(0, 8);
    {
        std::lock_guard<std::mutex> lk(mu_);
        if (workers_.find(wid) != workers_.end()) wid += "_" + std::to_string(port);
    }
    const int idle_sec = policy.mode == "idle_timeout" ? policy.idle_seconds : 0;
    if (!start_serve_worker(wid, recipe.model_label, port, sargs, "directstudio_local", log_path, err, true, idle_sec)) {
        return false;
    }
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(wid);
        if (it != workers_.end()) {
            it->second->status.auto_managed = true;
            it->second->status.residency_key = recipe.residency_key;
            it->second->last_used_at = std::chrono::steady_clock::now();
        }
    }

    const auto hdrs = bearer_hdrs("directstudio_local");
    bool ready = false;
    for (int i = 0; i < 60 && !res_stop_.load(); ++i) {
#ifdef _WIN32
        HANDLE hproc = nullptr;
        {
            std::lock_guard<std::mutex> lk(mu_);
            auto it = workers_.find(wid);
            if (it != workers_.end()) hproc = it->second->process;
        }
        if (hproc) {
            DWORD code = 0;
            if (GetExitCodeProcess(hproc, &code) && code != STILL_ACTIVE) {
                stop_serve_worker(wid);
                err = "tela serve worker exited before /health ready. Log: " + log_path;
                return false;
            }
        }
#endif
        const HttpResponse hr = http_get("http://127.0.0.1:" + std::to_string(port) + "/health", hdrs, 1500);
        if (hr.ok()) {
            try {
                const auto j = nlohmann::json::parse(hr.body);
                if (j.value("status", "") == "ok") { ready = true; break; }
            } catch (...) {}
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(500));
    }
    if (!ready) {
        stop_serve_worker(wid);
        err = "tela serve worker timed out waiting for /health. Log: " + log_path;
        return false;
    }

    out.worker_id = wid;
    out.port = port;
    out.api_key = "directstudio_local";
    out.auto_managed = true;
    res_cv_.notify_all();
    return true;
}

bool TelaRuntime::begin_worker_request(const std::string& worker_id) {
    std::lock_guard<std::mutex> lk(mu_);
    auto it = workers_.find(worker_id);
    if (it == workers_.end()) return false;
    if (it->second->status.in_flight < 0) return false;
    ++it->second->status.in_flight;
    it->second->last_used_at = std::chrono::steady_clock::now();
    return true;
}

void TelaRuntime::end_worker_request(const std::string& worker_id) {
    std::lock_guard<std::mutex> lk(mu_);
    auto it = workers_.find(worker_id);
    if (it == workers_.end()) return;
    if (it->second->status.in_flight > 0) --it->second->status.in_flight;
    it->second->last_used_at = std::chrono::steady_clock::now();
}

bool TelaRuntime::free_or_stop_auto_slot(const std::string& worker_id, bool hard) {
    int port = 0;
    std::string api_key;
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(worker_id);
        if (it == workers_.end() || !it->second->status.auto_managed) return false;
        if (it->second->status.in_flight != 0) return false;
        it->second->status.in_flight = -1;
        port = it->second->status.port;
        api_key = it->second->api_key;
    }

    const HttpResponse hr = http_get("http://127.0.0.1:" + std::to_string(port) + "/health", bearer_hdrs(api_key), 2000);
    bool idle_ok = false;
    if (hr.ok()) {
        try {
            const auto j = nlohmann::json::parse(hr.body);
            idle_ok = (j.value("jobs_in_progress", 0) == 0) && (j.value("jobs_queued", 0) == 0);
        } catch (...) {}
    }
    if (!idle_ok) {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(worker_id);
        if (it != workers_.end() && it->second->status.in_flight == -1) it->second->status.in_flight = 0;
        return false;
    }

    if (hard) {
        return stop_serve_worker(worker_id);
    }
    const bool freed = free_serve_worker(worker_id, nullptr);
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(worker_id);
        if (it != workers_.end() && it->second->status.in_flight == -1) {
            it->second->status.in_flight = 0;
            it->second->last_used_at = std::chrono::steady_clock::now();
        }
    }
    return freed;
}

void TelaRuntime::apply_post_image_residency(
    const std::string& worker_id,
    bool will_run_pixel_upscale,
    const std::string& residency_mode_override) {
    if (worker_id.empty()) return;
    bool is_auto = false;
    {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = workers_.find(worker_id);
        if (it == workers_.end() || !it->second->status.auto_managed) return;
        is_auto = it->second->status.auto_managed;
    }
    if (!is_auto) return;

    ModelResidencyPolicy policy = current_residency_policy();
    if (residency_mode_override == "keep_resident" || residency_mode_override == "idle_timeout" ||
        residency_mode_override == "unload_after_each" || residency_mode_override == "off") {
        policy.mode = residency_mode_override;
    }

    if (policy.mode == "unload_after_each") {
        free_or_stop_auto_slot(worker_id, policy.unload_granularity == "hard");
        return;
    }
    if (will_run_pixel_upscale && policy.mode != "off") {
        int port = 0;
        std::string api_key;
        {
            std::lock_guard<std::mutex> lk(mu_);
            auto it = workers_.find(worker_id);
            if (it != workers_.end()) { port = it->second->status.port; api_key = it->second->api_key; }
        }
        if (port > 0) {
            const HttpResponse hr = http_get("http://127.0.0.1:" + std::to_string(port) + "/health", bearer_hdrs(api_key), 1500);
            if (hr.ok()) {
                try {
                    const auto j = nlohmann::json::parse(hr.body);
                    const int free_mb = j.value("vram_free_mb", 0);
                    if (free_mb > 0 && free_mb < 24000) free_or_stop_auto_slot(worker_id, false);
                } catch (...) {}
            }
        }
    }
}

void TelaRuntime::residency_housekeeping_loop() {
    while (!res_stop_.load()) {
        {
            std::unique_lock<std::mutex> lk(res_cv_mu_);
            res_cv_.wait_for(lk, std::chrono::milliseconds(500), [this]() { return res_stop_.load(); });
            if (res_stop_.load()) break;
        }

        std::vector<std::pair<std::string, bool>> auto_ids;
        {
            std::lock_guard<std::mutex> lk(mu_);
            for (const auto& [id, w] : workers_) {
                if (w->status.auto_managed) auto_ids.push_back({id, w->recycle_pending});
            }
        }
        if (auto_ids.empty()) continue;

        for (const auto& [id, recycle] : auto_ids) {
            if (recycle) free_or_stop_auto_slot(id, true);
        }

        ModelResidencyPolicy policy = current_residency_policy();
        {
            std::lock_guard<std::mutex> plk(policy_mu_);
            if (!last_job_mode_override_.empty() &&
                (last_job_mode_override_ == "keep_resident" || last_job_mode_override_ == "idle_timeout" ||
                 last_job_mode_override_ == "unload_after_each" || last_job_mode_override_ == "off")) {
                policy.mode = last_job_mode_override_;
            }
        }
        if (policy.mode != "unload_after_each") continue;
        const int64_t now_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count();
        const int64_t last_ms = last_queue_drain_steady_ms_.load();
        const double sec_since = last_ms <= 0 ? 999.0 : static_cast<double>(now_ms - last_ms) / 1000.0;
        const std::string action = decide_post_job_residency_action(
            policy,
            render_queue_busy_.load(),
            batch_scope_count_.load(),
            sec_since,
            0, 0, 0);
        if (action == "keep") continue;
        for (const auto& [id, recycle] : auto_ids) {
            if (recycle) continue;
            free_or_stop_auto_slot(id, action == "stop");
        }
    }
}

bool TelaRuntime::try_render_image_via_serve(
    const StudioShot& shot,
    const std::string& output_path,
    ProcessRunResult& out_res,
    std::string& out_worker_id,
    const std::string& residency_mode_override) {
    TelaConfig cfg;
    {
        std::lock_guard<std::mutex> lk(mu_);
        cfg = config_;
    }
    const LocalTelaConfig local = load_local_tela_config();
    const ServeModelRecipe recipe = build_serve_recipe_image(shot, cfg, local);
    if (!recipe.ok) return false;

    ModelResidencyPolicy policy = current_residency_policy();
    if (residency_mode_override == "keep_resident" || residency_mode_override == "idle_timeout" ||
        residency_mode_override == "unload_after_each" || residency_mode_override == "off") {
        policy.mode = residency_mode_override;
    }

    ServeSlotHandle slot;
    std::string slot_err;
    if (policy.mode != "off") {
        if (!ensure_resident_slot(recipe, policy, slot, slot_err)) return false;
    } else {
        const auto w = find_ready_worker(recipe.model_label);
        if (!w.has_value()) return false;
        slot.worker_id = w->first.worker_id;
        slot.port = w->first.port;
        slot.api_key = w->second;
        slot.auto_managed = false;
    }

    const ServePayloadResult sp = build_serve_payload_safe(shot, false);
    if (!sp.ok) return false;
    nlohmann::json payload = sp.payload;
    if (!recipe.request_lora.empty()) {
        if (!payload.contains("options") || !payload["options"].is_array()) payload["options"] = nlohmann::json::array();
        payload["options"].push_back("lora=" + recipe.request_lora);
    }

    if (!begin_worker_request(slot.worker_id)) return false;
    ScopeExitGuard guard{[this, wid = slot.worker_id]() { this->end_worker_request(wid); }};

    const auto t0 = std::chrono::steady_clock::now();
    const std::string url = "http://127.0.0.1:" + std::to_string(slot.port) + "/v1/images/generations";
    const HttpResponse hr = http_post_json(url, payload, bearer_hdrs(slot.api_key), 180000);
    if (!hr.ok()) return false;

    try {
        const auto j = nlohmann::json::parse(hr.body);
        if (!j.contains("data") || !j.at("data").is_array() || j.at("data").empty()) return false;
        const std::string b64 = j.at("data").at(0).value("b64_json", "");
        if (b64.empty()) return false;
        const std::vector<uint8_t> png = base64_decode(b64);
        if (png.size() < 64 || !write_binary_atomic(output_path, png.data(), png.size())) return false;

        const double wall_sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        out_worker_id = slot.worker_id;
        out_res = ProcessRunResult{};
        out_res.exit_code = 0;
        out_res.wall_sec = wall_sec;
        out_res.served_via = slot.auto_managed ? "serve_resident" : "serve_manual";
        out_res.perf.total_s = format_wall_sec_2(wall_sec) + "s";
        out_res.perf.raw_line = "[tela:serve] worker=" + out_worker_id + " residency=" + policy.mode +
            " residency_key=" + recipe.residency_key + " total=" + out_res.perf.total_s;
        return true;
    } catch (...) {
        return false;
    }
}

bool TelaRuntime::try_render_video_via_serve(
    const StudioShot& shot,
    QualityTier tier,
    const std::vector<StudioAsset>& assets,
    const std::string& compiled_prompt,
    const std::string& output_path,
    ProcessRunResult& out_res,
    std::string& out_worker_id,
    const std::atomic<bool>* cancel_flag,
    const std::string& residency_mode_override) {
    TelaConfig cfg;
    {
        std::lock_guard<std::mutex> lk(mu_);
        cfg = config_;
    }
    const LocalTelaConfig local = load_local_tela_config();
    const ServeModelRecipe recipe = build_serve_recipe_video(shot, tier, cfg, local, assets);
    if (!recipe.ok) return false;

    ModelResidencyPolicy policy = current_residency_policy();
    if (residency_mode_override == "keep_resident" || residency_mode_override == "idle_timeout" ||
        residency_mode_override == "unload_after_each" || residency_mode_override == "off") {
        policy.mode = residency_mode_override;
    }

    ServeSlotHandle slot;
    std::string slot_err;
    if (policy.mode != "off") {
        if (!ensure_resident_slot(recipe, policy, slot, slot_err)) return false;
    } else {
        const auto w = find_ready_worker(recipe.model_label);
        if (!w.has_value()) return false;
        slot.worker_id = w->first.worker_id;
        slot.port = w->first.port;
        slot.api_key = w->second;
        slot.auto_managed = false;
    }

    std::string input_ref_uri;
    std::string last_frame_path;
    if (shot.mode == ShotMode::I2VA || shot.mode == ShotMode::FL2VA) {
        if (!shot.first_frame_asset_id.has_value()) return false;
        std::string ff_path;
        for (const auto& a : assets) {
            if (a.id == *shot.first_frame_asset_id) { ff_path = a.file_path; break; }
        }
        input_ref_uri = read_image_data_uri(ff_path);
        if (input_ref_uri.empty()) return false;
        if (shot.mode == ShotMode::FL2VA && shot.last_frame_asset_id.has_value()) {
            for (const auto& a : assets) {
                if (a.id == *shot.last_frame_asset_id) { last_frame_path = a.file_path; break; }
            }
        }
        if (!last_frame_path.empty() && !slot.auto_managed) return false;
    }

    const std::string two_stage = lower_ascii_rt(shot.two_stage_upscaler);
    const bool is_latent_refine = (tier == QualityTier::BalancedLatentUp || two_stage == "h3_latent_upscaler" || two_stage == "inplace_refine");
    const auto [rw, rh] = compute_video_render_dims(shot, tier);
    StudioShot effective = shot;
    effective.width = rw;
    effective.height = rh;
    effective.frames = align_h3_frames(shot.frames);
    effective.steps = is_latent_refine ? std::max(shot.steps, 8) : 4;
    effective.prompt = compiled_prompt.empty() ? shot.prompt : compiled_prompt;

    const ServePayloadResult sp = build_serve_payload_safe(effective, false);
    if (!sp.ok) return false;
    nlohmann::json payload = sp.payload;
    if (!payload.contains("options") || !payload["options"].is_array()) {
        payload["options"] = nlohmann::json::array();
    }
    if (is_latent_refine) {
        payload["options"].push_back("lora=none");
        const std::string t8 = cfg.h3_turbo8_lora.empty()
            ? std::string("minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors")
            : directcut::path_to_utf8(fs::path(directcut::utf8_to_path(cfg.h3_turbo8_lora)).filename());
        payload["options"].push_back("lora=" + t8 + ":1.0");
        const std::string lu_spec = (two_stage == "inplace_refine")
            ? std::string("none:denoise=0.40:steps=4")
            : ([&]() {
                const std::string lu = resolve_tela_model_file(
                    cfg, cfg.latent_upscaler_3d, {"latent_upscale_models", "upscale_models"});
                if (!lu.empty()) {
                    return directcut::path_to_utf8(fs::path(directcut::utf8_to_path(lu)).filename());
                }
                return std::string("none:denoise=0.40:steps=4");
            })();
        payload["options"].push_back("latent-upscaler=" + lu_spec);
    } else {
        if (!shot.step_cache.empty() && shot.step_cache != "off") {
            payload["options"].push_back("step-cache=" + lower_ascii_rt(shot.step_cache));
        }
        if (shot.ref_cache_dna) payload["options"].push_back("ref-cache=dna");
    }
    if (!last_frame_path.empty()) {
        payload["options"].push_back("last-frame=" + last_frame_path);
    }
    if (!effective.generate_audio) {
        payload["options"].push_back("audio=none");
    }
    if (cfg.preview_mode != "off") {
        payload["preview"] = "on";
    }
    if (!input_ref_uri.empty()) {
        payload["input_reference"] = std::move(input_ref_uri);
    }

    const auto hdrs = bearer_hdrs(slot.api_key);
    if (!begin_worker_request(slot.worker_id)) return false;
    ScopeExitGuard guard{[this, wid = slot.worker_id]() { this->end_worker_request(wid); }};

    const std::string base = "http://127.0.0.1:" + std::to_string(slot.port);
    const auto t0 = std::chrono::steady_clock::now();
    const HttpResponse post_res = http_post_json(base + "/v1/videos", payload, hdrs, 15000);
    if (!post_res.ok()) return false;

    std::string vid_id;
    try {
        const auto pj = nlohmann::json::parse(post_res.body);
        vid_id = pj.value("id", "");
    } catch (...) {
        return false;
    }
    if (vid_id.empty()) return false;

    {
        std::lock_guard<std::mutex> lk(preview_mu_);
        live_preview_ = LivePreviewSnapshot{};
        live_preview_.active = true;
        live_preview_.proto = "http_serve";
        live_preview_.stage = "queued";
    }

    bool completed = false;
    int last_preview_seq = -1;
    for (int i = 0; i < 900; ++i) {
        if (cancel_flag && cancel_flag->load(std::memory_order_acquire)) {
            out_res.cancelled = true;
            break;
        }
        const HttpResponse st_res = http_get(base + "/v1/videos/" + vid_id, hdrs, 5000);
        if (st_res.ok()) {
            try {
                const auto sj = nlohmann::json::parse(st_res.body);
                const std::string st = sj.value("status", "");
                const int prog = sj.value("progress", -1);
                const bool prev_avail = sj.value("preview_available", false);
                {
                    std::lock_guard<std::mutex> lk(preview_mu_);
                    live_preview_.stage = st;
                    if (prog >= 0) {
                        live_preview_.step_text = std::to_string(prog) + "%";
                    }
                }
                if (prev_avail && cfg.preview_mode != "off") {
                    const HttpResponse pv_res = http_get(base + "/v1/videos/" + vid_id + "/preview", hdrs, 2000);
                    if (pv_res.ok() && pv_res.body.size() > 64) {
                        int seq = last_preview_seq + 1;
                        if (auto it_seq = pv_res.headers.find("x-tela-preview-seq"); it_seq != pv_res.headers.end()) {
                            try { seq = std::stoi(it_seq->second); } catch (...) {}
                        }
                        if (seq != last_preview_seq) {
                            last_preview_seq = seq;
                            std::string pstep, psteps;
                            if (auto it = pv_res.headers.find("x-tela-preview-step"); it != pv_res.headers.end()) pstep = it->second;
                            if (auto it = pv_res.headers.find("x-tela-preview-steps"); it != pv_res.headers.end()) psteps = it->second;
                            const std::string b64_png = directcut::base64_encode_bytes(std::string_view(pv_res.body));
                            std::lock_guard<std::mutex> lk(preview_mu_);
                            live_preview_.frame_data_url = "data:image/png;base64," + b64_png;
                            live_preview_.kitty_frame_count += 1;
                            if (!pstep.empty() && !psteps.empty()) {
                                live_preview_.step_text = "step " + pstep + "/" + psteps + (prog >= 0 ? (" (" + std::to_string(prog) + "%)") : "");
                            }
                        }
                    }
                }
                if (st == "completed") {
                    completed = true;
                    break;
                }
                if (st == "failed" || st == "error" || st == "cancelled") {
                    break;
                }
            } catch (...) {
            }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(150));
    }

    bool dl_ok = false;
    if (completed) {
        const HttpResponse dl = http_get(base + "/v1/videos/" + vid_id + "/content", hdrs, 30000);
        dl_ok = dl.ok() && dl.body.size() >= 256 && write_binary_atomic(output_path, dl.body.data(), dl.body.size());
    }
    (void)http_delete(base + "/v1/videos/" + vid_id, hdrs, 3000);

    {
        std::lock_guard<std::mutex> lk(preview_mu_);
        live_preview_.active = false;
        live_preview_.stage = (completed && dl_ok) ? "done" : (out_res.cancelled ? "cancelled" : "failed");
    }

    if (!completed || !dl_ok) {
        return false;
    }

    const double wall_sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    out_worker_id = slot.worker_id;
    out_res = ProcessRunResult{};
    out_res.exit_code = 0;
    out_res.wall_sec = wall_sec;
    out_res.served_via = slot.auto_managed ? "serve_resident" : "serve_manual";
    out_res.perf.total_s = format_wall_sec_2(wall_sec) + "s";
    out_res.perf.raw_line = "[tela:serve] worker=" + out_worker_id + " residency=" + policy.mode +
        " residency_key=" + recipe.residency_key + " total=" + out_res.perf.total_s;
    return true;
}

struct RenderJobQueue::PendingJob {
    RenderJobRecord record;
    std::vector<std::string> render_args;
    FastExecutor fast_executor;
    std::vector<std::string> stage2_upscale_args;
    std::string stage1_output_path;
    std::string stage2_label;
    std::atomic<bool> cancel_flag{false};
};

RenderJobQueue::RenderJobQueue(TelaRuntime& runtime) : runtime_(runtime) {
    worker_ = std::thread([this]() { worker_loop(); });
}

RenderJobQueue::~RenderJobQueue() {
    {
        std::lock_guard<std::mutex> lk(mu_);
        stopping_ = true;
        for (const auto& j : all_jobs_) j->cancel_flag.store(true, std::memory_order_release);
    }
    cv_.notify_all();
    if (worker_.joinable()) worker_.join();
}

void RenderJobQueue::set_on_complete(CompletionCallback cb) {
    std::lock_guard<std::mutex> lk(mu_);
    on_complete_ = std::move(cb);
}

std::string RenderJobQueue::enqueue_cli_job(
    const std::string& shot_id,
    const std::string& label,
    QualityTier tier,
    const std::vector<std::string>& render_args,
    const std::string& output_path,
    const std::string& log_path,
    std::string input_fingerprint,
    FastExecutor fast_executor,
    std::vector<std::string> stage2_upscale_args,
    std::string stage1_output_path,
    std::string stage2_label,
    bool attach_take,
    std::string preview_take_path,
    std::string residency_mode_override) {
    auto pj = std::make_shared<PendingJob>();
    pj->record.job_id = directcut::generate_uuid();
    pj->record.shot_id = shot_id;
    pj->record.label = label;
    pj->record.tier = tier;
    pj->record.status = JobStatus::Queued;
    pj->record.output_path = output_path;
    pj->record.log_path = log_path;
    pj->record.input_fingerprint = std::move(input_fingerprint);
    pj->render_args = render_args;
    pj->fast_executor = std::move(fast_executor);
    pj->stage2_upscale_args = std::move(stage2_upscale_args);
    pj->stage1_output_path = std::move(stage1_output_path);
    pj->stage2_label = std::move(stage2_label);
    pj->record.attach_take = attach_take;
    pj->record.preview_take_path = std::move(preview_take_path);
    pj->record.residency_mode_override = std::move(residency_mode_override);

    const std::string id = pj->record.job_id;
    {
        std::lock_guard<std::mutex> lk(mu_);
        queue_.push_back(pj);
        all_jobs_.push_back(pj);
    }
    cv_.notify_one();
    runtime_.on_render_queue_activity(true, batch_scope_count_.load());
    return id;
}

void RenderJobQueue::begin_batch_scope() {
    const int n = batch_scope_count_.fetch_add(1) + 1;
    runtime_.on_render_queue_activity(true, n);
}

void RenderJobQueue::end_batch_scope() {
    const int n = std::max(0, batch_scope_count_.fetch_sub(1) - 1);
    bool busy = false;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (const auto& j : all_jobs_) {
            if (j->record.status == JobStatus::Queued || j->record.status == JobStatus::Running) { busy = true; break; }
        }
    }
    runtime_.on_render_queue_activity(busy, n);
}

bool RenderJobQueue::cancel_job(const std::string& job_id) {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& j : all_jobs_) {
        if (j->record.job_id == job_id) {
            j->cancel_flag.store(true, std::memory_order_release);
            if (j->record.status == JobStatus::Queued) {
                j->record.status = JobStatus::Cancelled;
            }
            return true;
        }
    }
    return false;
}

std::optional<RenderJobRecord> RenderJobQueue::get_job(const std::string& job_id) const {
    std::lock_guard<std::mutex> lk(mu_);
    for (const auto& j : all_jobs_) {
        if (j->record.job_id == job_id) return j->record;
    }
    return std::nullopt;
}

std::vector<RenderJobRecord> RenderJobQueue::list_jobs() const {
    std::lock_guard<std::mutex> lk(mu_);
    std::vector<RenderJobRecord> out;
    out.reserve(all_jobs_.size());
    for (const auto& j : all_jobs_) out.push_back(j->record);
    return out;
}

void RenderJobQueue::wait_all() {
    std::unique_lock<std::mutex> lk(mu_);
    cv_.wait(lk, [&]() {
        for (const auto& j : all_jobs_) {
            if (j->record.status == JobStatus::Queued || j->record.status == JobStatus::Running) {
                return false;
            }
        }
        return true;
    });
}

void RenderJobQueue::worker_loop() {
    while (true) {
        std::shared_ptr<PendingJob> next;
        {
            std::unique_lock<std::mutex> lk(mu_);
            cv_.wait(lk, [&]() { return stopping_ || !queue_.empty(); });
            if (stopping_ && queue_.empty()) break;
            next = queue_.front();
            queue_.erase(queue_.begin());
            if (next->record.status == JobStatus::Cancelled || next->cancel_flag.load()) {
                next->record.status = JobStatus::Cancelled;
                cv_.notify_all();
                continue;
            }
            next->record.status = JobStatus::Running;
        }
        runtime_.on_render_queue_activity(true, batch_scope_count_.load());

        ProcessRunResult rr;
        bool fast_ok = false;
        if (next->fast_executor) {
            try {
                fast_ok = next->fast_executor(rr, &next->cancel_flag);
            } catch (...) {
                fast_ok = false;
            }
        }
        if (!fast_ok && !next->cancel_flag.load(std::memory_order_acquire)) {
            rr = runtime_.run_render_cli(next->render_args, next->record.log_path, 480, &next->cancel_flag);
        }
        if (!next->stage2_upscale_args.empty() && !next->cancel_flag.load(std::memory_order_acquire) &&
            !rr.cancelled && rr.exit_code == 0 &&
            fs::exists(directcut::utf8_to_path(next->stage1_output_path))) {
            const double stage1_wall = rr.wall_sec;
            const std::string s1_summary = rr.perf.raw_line;
            const ProcessRunResult rr2 = runtime_.run_render_cli(
                next->stage2_upscale_args, next->record.log_path + ".stage2.log", 480, &next->cancel_flag);
            rr.exit_code = rr2.exit_code;
            rr.cancelled = rr2.cancelled;
            rr.timed_out = rr2.timed_out;
            rr.wall_sec = stage1_wall + rr2.wall_sec;
            rr.error = rr2.error;
            rr.perf = rr2.perf;
            rr.perf.raw_line = "stage1=" + format_wall_sec_2(stage1_wall) + "s + stage2(" +
                               next->stage2_label + ")=" + format_wall_sec_2(rr2.wall_sec) + "s" +
                               (rr2.perf.raw_line.empty() ? "" : (" | " + rr2.perf.raw_line)) +
                               (s1_summary.empty() ? "" : (" | s1: " + s1_summary));
        }
        RenderJobRecord snapshot;
        CompletionCallback cb;
        JobStatus final_status = JobStatus::Failed;
        std::string final_err;
        if (rr.cancelled) {
            final_status = JobStatus::Cancelled;
        } else if (rr.exit_code == 0 && fs::exists(directcut::utf8_to_path(next->record.output_path))) {
            final_status = JobStatus::Completed;
        } else {
            final_status = JobStatus::Failed;
            final_err = rr.error.empty() ? ("tela exited with code " + std::to_string(rr.exit_code)) : rr.error;
        }
        {
            std::lock_guard<std::mutex> lk(mu_);
            next->record.wall_sec = rr.wall_sec;
            next->record.perf = rr.perf;
            next->record.served_via = rr.served_via.empty() ? "cli" : rr.served_via;
            next->record.error = final_err;
            // Populate snapshot with intended final status for callback before waking wait_all()
            snapshot = next->record;
            snapshot.status = final_status;
            cb = on_complete_;
        }
        if (cb) {
            try { cb(snapshot); } catch (...) {}
        }
        {
            std::lock_guard<std::mutex> lk(mu_);
            next->record.status = final_status;
        }
        cv_.notify_all();
        bool still_busy = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            for (const auto& j : all_jobs_) {
                if (j->record.status == JobStatus::Queued || j->record.status == JobStatus::Running) { still_busy = true; break; }
            }
        }
        runtime_.on_render_queue_activity(still_busy, batch_scope_count_.load(), next->record.residency_mode_override);
    }
}

} // namespace directstudio
