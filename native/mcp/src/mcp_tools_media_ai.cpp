// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directstudio/studio_mcp_engine.hpp"

#include <chrono>
#include <ctime>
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
#include <shellapi.h>
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
extern char** environ;
#endif

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

struct ValidatedDownloadTarget {
    std::string scheme;
    std::string host;
    int port = 443;
    std::string pinned_ip;
    bool is_loopback = false;
};

bool is_ipv4_loopback(uint32_t ip_be) {
    const uint32_t ip = ntohl(ip_be);
    return ((ip >> 24) & 0xFFu) == 127u;
}

bool is_ipv4_non_public(uint32_t ip_be) {
    const uint32_t ip = ntohl(ip_be);
    const uint32_t a = (ip >> 24) & 0xFFu;
    const uint32_t b = (ip >> 16) & 0xFFu;
    const uint32_t c = (ip >> 8) & 0xFFu;
    if (a == 0u) return true;                             // 0.0.0.0/8
    if (a == 10u) return true;                            // 10.0.0.0/8 (RFC1918)
    if (a == 100u && (b >= 64u && b <= 127u)) return true; // 100.64.0.0/10 (CGNAT)
    if (a == 127u) return true;                           // 127.0.0.0/8 (Loopback)
    if (a == 169u && b == 254u) return true;              // 169.254.0.0/16 (Link-local / Cloud metadata)
    if (a == 172u && (b >= 16u && b <= 31u)) return true; // 172.16.0.0/12 (RFC1918)
    if (a == 192u && b == 0u && c == 0u) return true;     // 192.0.0.0/24
    if (a == 192u && b == 0u && c == 2u) return true;     // 192.0.2.0/24 (TEST-NET-1)
    if (a == 192u && b == 168u) return true;              // 192.168.0.0/16 (RFC1918)
    if (a == 198u && (b == 18u || b == 19u)) return true; // 198.18.0.0/15 (Benchmark)
    if (a == 198u && b == 51u && c == 100u) return true;  // 198.51.100.0/24
    if (a == 203u && b == 0u && c == 113u) return true;   // 203.0.113.0/24
    if (a >= 224u) return true;                           // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved
    return false;
}

bool is_ipv6_loopback(const uint8_t b[16]) {
    for (int i = 0; i < 15; ++i) if (b[i] != 0) return false;
    return b[15] == 1;
}

bool is_ipv6_non_public(const uint8_t b[16]) {
    bool all_zero = true;
    for (int i = 0; i < 16; ++i) if (b[i] != 0) { all_zero = false; break; }
    if (all_zero) return true;                    // ::
    if (is_ipv6_loopback(b)) return true;         // ::1
    if ((b[0] & 0xFEu) == 0xFCu) return true;     // fc00::/7 (ULA)
    if (b[0] == 0xFEu && (b[1] & 0xC0u) == 0x80u) return true; // fe80::/10 (Link-local)
    if (b[0] == 0xFFu) return true;               // ff00::/8 (Multicast)
    // IPv4-mapped IPv6 ::ffff:a.b.c.d
    bool is_v4_mapped = true;
    for (int i = 0; i < 10; ++i) if (b[i] != 0) is_v4_mapped = false;
    if (is_v4_mapped && b[10] == 0xFFu && b[11] == 0xFFu) {
        uint32_t v4_be = 0;
        std::memcpy(&v4_be, b + 12, 4);
        return is_ipv4_non_public(v4_be);
    }
    return false;
}

std::string sanitize_error_paths(std::string msg, const fs::path& local_dir) {
    const std::string d1 = path_to_generic_utf8(local_dir);
    const std::string d2 = path_to_utf8(local_dir);
    for (const auto& needle : {d1, d2}) {
        if (needle.empty()) continue;
        size_t pos = 0;
        while ((pos = msg.find(needle, pos)) != std::string::npos) {
            msg.replace(pos, needle.size(), "<downloads>");
            pos += 11;
        }
    }
    return msg;
}

ValidatedDownloadTarget validate_download_url_ssrf(const std::string& url, bool allow_local_loopback) {
#ifdef _WIN32
    static bool wsa_inited = []() {
        WSADATA wd{};
        return WSAStartup(MAKEWORD(2, 2), &wd) == 0;
    }();
    (void)wsa_inited;
#endif
    const std::string low = to_lower(url);
    ValidatedDownloadTarget t;
    size_t auth_start = 0;
    if (low.rfind("https://", 0) == 0) {
        t.scheme = "https";
        t.port = 443;
        auth_start = 8;
    } else if (allow_local_loopback && low.rfind("http://", 0) == 0) {
        t.scheme = "http";
        t.port = 80;
        auth_start = 7;
    } else {
        throw ToolError("url is needed: an https link to the audio file.");
    }

    const size_t auth_end = url.find_first_of("/?#", auth_start);
    const std::string authority = (auth_end == std::string::npos)
        ? url.substr(auth_start)
        : url.substr(auth_start, auth_end - auth_start);
    if (authority.empty() || authority.find('@') != std::string::npos) {
        throw ToolError("Rejected unsafe download URL authority.");
    }

    std::string host;
    std::string port_str;
    if (authority.front() == '[') {
        const auto rb = authority.find(']');
        if (rb == std::string::npos || rb <= 1) throw ToolError("Invalid IPv6 host in download URL.");
        host = authority.substr(1, rb - 1);
        if (rb + 1 < authority.size()) {
            if (authority[rb + 1] != ':') throw ToolError("Invalid port syntax in download URL.");
            port_str = authority.substr(rb + 2);
        }
    } else {
        const auto colon = authority.rfind(':');
        if (colon != std::string::npos) {
            host = authority.substr(0, colon);
            port_str = authority.substr(colon + 1);
        } else {
            host = authority;
        }
    }
    if (host.empty() || host.front() == '.' || host.back() == '.') {
        throw ToolError("Invalid host in download URL.");
    }
    if (!port_str.empty()) {
        int pv = 0;
        for (char ch : port_str) {
            if (ch < '0' || ch > '9') throw ToolError("Invalid port in download URL.");
            pv = pv * 10 + (ch - '0');
            if (pv > 65535) throw ToolError("Port out of range in download URL.");
        }
        if (pv < 1) throw ToolError("Port out of range in download URL.");
        t.port = pv;
    }
    t.host = to_lower(host);

    // Block localhost / .local / .internal hostnames immediately unless test loopback override is explicitly set.
    const bool is_local_name = (t.host == "localhost" || t.host == "127.0.0.1" || t.host == "::1" ||
                                (t.host.size() > 6 && t.host.substr(t.host.size() - 6) == ".local") ||
                                (t.host.size() > 9 && t.host.substr(t.host.size() - 9) == ".internal"));
    if (is_local_name && !(allow_local_loopback && (t.host == "localhost" || t.host == "127.0.0.1" || t.host == "::1"))) {
        throw ToolError("Blocked non-public download host (SSRF protection): " + t.host);
    }

    // Fast literal IP check before DNS lookup (blocks private/link-local/metadata IPs offline without needing DNS).
    in_addr v4_lit{};
    if (inet_pton(AF_INET, t.host.c_str(), &v4_lit) == 1) {
        const bool lb = is_ipv4_loopback(v4_lit.s_addr);
        if (is_ipv4_non_public(v4_lit.s_addr) && !(allow_local_loopback && lb)) {
            throw ToolError("Blocked private/non-public IPv4 address (SSRF protection): " + t.host);
        }
        t.pinned_ip = t.host;
        t.is_loopback = lb;
        return t;
    }
    in6_addr v6_lit{};
    if (inet_pton(AF_INET6, t.host.c_str(), &v6_lit) == 1) {
        const bool lb = is_ipv6_loopback(v6_lit.s6_addr);
        if (is_ipv6_non_public(v6_lit.s6_addr) && !(allow_local_loopback && lb)) {
            throw ToolError("Blocked private/non-public IPv6 address (SSRF protection): " + t.host);
        }
        t.pinned_ip = t.host;
        t.is_loopback = lb;
        return t;
    }

    // Resolve DNS and inspect EVERY returned IP address to block private/loopback/link-local targets.
    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* res = nullptr;
    const std::string port_s = std::to_string(t.port);
    if (getaddrinfo(t.host.c_str(), port_s.c_str(), &hints, &res) != 0 || !res) {
        throw ToolError("Failed to resolve download host: " + t.host);
    }
    struct AddrGuard { addrinfo* p; ~AddrGuard() { if (p) freeaddrinfo(p); } } ag{res};

    std::string chosen_ip;
    bool chosen_loopback = false;
    for (addrinfo* cur = res; cur != nullptr; cur = cur->ai_next) {
        char ipbuf[INET6_ADDRSTRLEN]{};
        if (cur->ai_family == AF_INET) {
            const auto* sa = reinterpret_cast<const sockaddr_in*>(cur->ai_addr);
            inet_ntop(AF_INET, &sa->sin_addr, ipbuf, sizeof(ipbuf));
            const bool lb = is_ipv4_loopback(sa->sin_addr.s_addr);
            if (is_ipv4_non_public(sa->sin_addr.s_addr) && !(allow_local_loopback && lb)) {
                throw ToolError("Blocked private/non-public IP resolution (SSRF protection) for host: " + t.host);
            }
            if (chosen_ip.empty()) { chosen_ip = ipbuf; chosen_loopback = lb; }
        } else if (cur->ai_family == AF_INET6) {
            const auto* sa6 = reinterpret_cast<const sockaddr_in6*>(cur->ai_addr);
            inet_ntop(AF_INET6, &sa6->sin6_addr, ipbuf, sizeof(ipbuf));
            const bool lb = is_ipv6_loopback(sa6->sin6_addr.s6_addr);
            if (is_ipv6_non_public(sa6->sin6_addr.s6_addr) && !(allow_local_loopback && lb)) {
                throw ToolError("Blocked private/non-public IPv6 resolution (SSRF protection) for host: " + t.host);
            }
            if (chosen_ip.empty()) { chosen_ip = ipbuf; chosen_loopback = lb; }
        }
    }
    if (chosen_ip.empty()) {
        throw ToolError("No usable public IP address resolved for host: " + t.host);
    }
    t.pinned_ip = chosen_ip;
    t.is_loopback = chosen_loopback;
    return t;
}

} // anonymous namespace (temporary break)
namespace mcp_detail {
void validate_public_url_ssrf_guard(const std::string& url, bool allow_local_loopback) {
    (void)validate_download_url_ssrf(url, allow_local_loopback);
}
}
namespace {

std::string resolve_redirect_url(const std::string& base_url, const std::string& location) {
    const std::string loc = trim_str(location);
    if (loc.empty()) return "";
    const std::string low_loc = to_lower(loc);
    if (low_loc.rfind("https://", 0) == 0 || low_loc.rfind("http://", 0) == 0) {
        return loc;
    }
    const auto scheme_sep = base_url.find("://");
    if (scheme_sep == std::string::npos) return "";
    const std::string scheme = base_url.substr(0, scheme_sep);
    if (loc.rfind("//", 0) == 0) {
        return scheme + ":" + loc;
    }
    const size_t auth_start = scheme_sep + 3;
    const size_t path_start = base_url.find_first_of("/?#", auth_start);
    const std::string origin = (path_start == std::string::npos) ? base_url : base_url.substr(0, path_start);
    if (loc.front() == '/') {
        return origin + loc;
    }
    std::string base_dir = "/";
    if (path_start != std::string::npos && base_url[path_start] == '/') {
        const size_t q_pos = base_url.find_first_of("?#", path_start);
        const std::string base_path = (q_pos == std::string::npos)
            ? base_url.substr(path_start)
            : base_url.substr(path_start, q_pos - path_start);
        const auto last_slash = base_path.rfind('/');
        if (last_slash != std::string::npos) base_dir = base_path.substr(0, last_slash + 1);
    }
    return origin + base_dir + loc;
}

} // namespace

std::string McpEngine::format_download_source_entry(
    const std::string& filename,
    const std::string& url,
    const nlohmann::json& args,
    const std::string& iso_utc_timestamp
) {
    auto sanitize_line = [](std::string s) {
        for (char& ch : s) {
            if (ch == '\r' || ch == '\n' || ch == '\t') ch = ' ';
        }
        return trim_str(s);
    };
    auto opt_str = [&](const char* key) -> std::string {
        if (!args.is_object() || !args.contains(key) || !args[key].is_string()) return "";
        return sanitize_line(args[key].get<std::string>());
    };

    std::string ts = sanitize_line(iso_utc_timestamp);
    if (ts.empty()) {
        const auto now_t = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
        std::tm utc_tm{};
#ifdef _WIN32
        gmtime_s(&utc_tm, &now_t);
#else
        gmtime_r(&now_t, &utc_tm);
#endif
        char ts_buf[32]{};
        std::strftime(ts_buf, sizeof(ts_buf), "%Y-%m-%dT%H:%M:%SZ", &utc_tm);
        ts = ts_buf;
    }

    const std::string source_page = !opt_str("source_page").empty() ? opt_str("source_page") : opt_str("sourcePage");
    const std::string licence_uk = opt_str("licence");
    const std::string licence_us = opt_str("license");
    const std::string credit = opt_str("credit");
    const std::string licence = !licence_uk.empty() ? licence_uk : (!licence_us.empty() ? licence_us : credit);

    std::ostringstream oss;
    oss << ts << " | " << sanitize_line(filename) << " | " << sanitize_line(url);
    if (!source_page.empty()) oss << " | source: " << source_page;
    if (!licence.empty()) oss << " | licence: " << licence;
    if (!credit.empty() && credit != licence) oss << " | credit: " << credit;
    oss << "\n";
    return oss.str();
}

std::optional<nlohmann::json> McpEngine::dispatch_media_ai_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    (void)client_name;
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();

    auto not_in_draft = [&]() {
        if (draft) throw ToolError(name + " isn't available while making a Magic edit.");
    };
    (void)not_in_draft;

    auto mutate = [&](const std::function<void(Project&)>& fn) -> bool {
        const bool changed = active.mutate(fn);
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };
    (void)mutate;

    auto clips_json_by_ids = [&](const std::vector<std::string>& ids) {
        nlohmann::json arr = nlohmann::json::array();
        const Project& cur = active.project();
        for (const auto& cid : ids) {
            if (const auto* c = cur.find_clip(cid)) arr.push_back(clip_to_mcp_json_locked(*c, cur));
        }
        return arr;
    };
    (void)clips_json_by_ids;

    // ---- 2. list_media ----
    if (name == "list_media") {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& a : p.assets) arr.push_back(asset_to_mcp_json_locked(a, true, &p));

        // Filter out overly generic scene tags appearing in >= 60% of tagged assets (when >= 3 tagged assets exist).
        std::unordered_map<std::string, size_t> tag_docs;
        size_t tagged_assets = 0;
        for (const auto& item : arr) {
            if (!item.is_object() || !item.contains("shows") || !item["shows"].is_array() || item["shows"].empty()) continue;
            ++tagged_assets;
            std::unordered_set<std::string> seen;
            for (const auto& tv : item["shows"]) {
                if (tv.is_string()) {
                    const std::string t = tv.get<std::string>();
                    if (seen.insert(t).second) ++tag_docs[t];
                }
            }
        }
        if (tagged_assets >= 3) {
            for (auto& item : arr) {
                if (!item.is_object() || !item.contains("shows") || !item["shows"].is_array() || item["shows"].empty()) continue;
                nlohmann::json filtered = nlohmann::json::array();
                for (const auto& tv : item["shows"]) {
                    if (!tv.is_string()) continue;
                    const std::string t = tv.get<std::string>();
                    if (tag_docs[t] * 10 < tagged_assets * 6) filtered.push_back(t);
                }
                if (!filtered.empty()) item["shows"] = std::move(filtered);
            }
        }
        if (args.value("envelope", false)) return json_content({{"assets", arr}, {"media", arr}, {"count", arr.size()}});
        return json_content(arr);
    }

    // ---- 4. import_media ----
    if (name == "import_media") {
        not_in_draft();
        if (!args.contains("paths") || !args["paths"].is_array()) throw ToolError("paths array is required.");
        struct ImportItem { fs::path path; std::string folder_name; std::string folder_disk_path; };
        std::vector<ImportItem> files;
        for (const auto& pj : args["paths"]) {
            if (!pj.is_string()) continue;
            fs::path fp = utf8_to_path(pj.get<std::string>());
            if (!fs::exists(fp)) throw ToolError("No file at " + pj.get<std::string>());
            if (fs::is_directory(fp)) {
                const std::string root_name = path_to_utf8(fp.filename());
                constexpr int kMaxImportDepth = 8;
                constexpr size_t kMaxImportFiles = 5000;
                std::error_code rec_ec;
                for (auto it = fs::recursive_directory_iterator(
                         fp, fs::directory_options::skip_permission_denied, rec_ec);
                     !rec_ec && it != fs::recursive_directory_iterator();
                     it.increment(rec_ec)) {
                    if (it.depth() > kMaxImportDepth) {
                        it.disable_recursion_pending();
                        continue;
                    }
                    std::error_code fe_ec;
                    if (!it->is_regular_file(fe_ec) || fe_ec || !is_supported_media_ext(it->path())) continue;
                    std::error_code ec;
                    const fs::path parent_dir = it->path().parent_path();
                    const fs::path rel_parent = fs::relative(parent_dir, fp, ec);
                    std::string folder_label = root_name;
                    if (!ec && !rel_parent.empty() && rel_parent != ".") {
                        const std::string rel_str = path_to_generic_utf8(rel_parent);
                        if (!rel_str.empty() && rel_str != ".") {
                            folder_label = folder_label.empty() ? rel_str : (folder_label + "/" + rel_str);
                        }
                    }
                    const fs::path canon_dir = fs::weakly_canonical(parent_dir, ec);
                    const std::string disk_p = path_to_generic_utf8(ec ? parent_dir : canon_dir);
                    files.push_back({it->path(), folder_label, disk_p});
                    if (files.size() >= kMaxImportFiles) break;
                }
            } else {
                files.push_back({fp, "", ""});
            }
        }
        nlohmann::json imported = nlohmann::json::array();
        int failed = 0;
        int deduplicated = 0;
        std::map<std::string, std::vector<std::string>> folder_assignments;
        std::map<std::string, std::string> folder_disk_paths;
        auto norm_path = [](std::string s) {
            for (char& ch : s) {
                if (ch == '\\') ch = '/';
                if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            }
            return s;
        };
        for (const auto& item : files) {
            const std::string utf8p = path_to_generic_utf8(item.path);
            const std::string key = norm_path(utf8p);
            const MediaAsset* existing = nullptr;
            for (const auto& a : active.project().assets) {
                if (norm_path(a.path) == key) { existing = &a; break; }
            }
            if (existing) {
                ++deduplicated;
                if (!item.folder_name.empty()) {
                    folder_assignments[item.folder_name].push_back(existing->id);
                    if (!item.folder_disk_path.empty()) folder_disk_paths[item.folder_name] = item.folder_disk_path;
                }
                imported.push_back(asset_to_mcp_json_locked(*existing, false));
                continue;
            }
            const auto probed = probe_media_file(utf8p);
            if (!probed.ok) { ++failed; continue; }
            MediaAsset asset = probed.asset;
            const std::string aid = asset.id;
            active.add_asset(asset);
            meta.live_project_mutated = true;
            if (!item.folder_name.empty()) {
                folder_assignments[item.folder_name].push_back(aid);
                if (!item.folder_disk_path.empty()) folder_disk_paths[item.folder_name] = item.folder_disk_path;
            }
            nlohmann::json aj = asset_to_mcp_json_locked(asset, false);
            if (probed.asset.kind == MediaKind::Video) {
                aj["is_vfr"] = probed.is_vfr;
                aj["vfr_ratio"] = round3(probed.vfr_ratio);
                if (probed.is_vfr) {
                    aj["avg_fps"] = round3(probed.avg_fps);
                    aj["r_fps"] = round3(probed.r_fps);
                    aj["vfr_note"] = probed.vfr_note;
                }
            }
            imported.push_back(std::move(aj));
        }

        // Automatically mirror imported directory hierarchy (with bound diskPath) into project.folders.
        nlohmann::json created_folders = nlohmann::json::array();
        if (!folder_assignments.empty()) {
            mutate([&](Project& q) {
                if (!q.folders.has_value()) q.folders = std::vector<MediaFolder>{};
                auto& flist = *q.folders;
                for (const auto& [fname, aids] : folder_assignments) {
                    MediaFolder* target = nullptr;
                    for (auto& f : flist) {
                        if (f.name == fname) { target = &f; break; }
                    }
                    const auto dpit = folder_disk_paths.find(fname);
                    const std::string dp_val = (dpit != folder_disk_paths.end()) ? dpit->second : "";
                    if (!target) {
                        MediaFolder nf;
                        nf.id = generate_uuid();
                        nf.name = fname;
                        if (!dp_val.empty()) nf.disk_path = dp_val;
                        flist.push_back(std::move(nf));
                        target = &flist.back();
                        nlohmann::json cf = {{"id", target->id}, {"name", target->name}, {"asset_count", aids.size()}};
                        if (target->disk_path.has_value()) cf["diskPath"] = *target->disk_path;
                        created_folders.push_back(std::move(cf));
                    } else if (!dp_val.empty() && !target->disk_path.has_value()) {
                        target->disk_path = dp_val;
                    }
                    for (const auto& aid : aids) {
                        if (std::find(target->asset_ids.begin(), target->asset_ids.end(), aid) == target->asset_ids.end()) {
                            target->asset_ids.push_back(aid);
                        }
                    }
                }
            });
        }
        nlohmann::json resp = {{"assets", imported}, {"imported", imported}, {"failed", failed}, {"deduplicated", deduplicated}};
        if (!created_folders.empty()) resp["created_folders"] = created_folders;
        return json_content(resp);
    }

    // ---- 5. download_media ----
    if (name == "download_media") {
        const std::string url = trim_str(args.value("url", ""));
        for (unsigned char ch : url) {
            if (ch <= 0x20 || ch == 0x7F || ch == '"' || ch == '\'' || ch == '\r' || ch == '\n') {
                throw ToolError("Invalid control or quote character in url.");
            }
        }
        const bool allow_local_dl = (get_env_directcut("ALLOW_LOCAL_DOWNLOAD") == "1");
        const auto initial_target = validate_download_url_ssrf(url, allow_local_dl);
        const bool initial_was_https = (initial_target.scheme == "https");

        fs::path dl_dir = utf8_to_path(ai_cache_root()) / "Downloads";
        std::error_code ec;
        fs::create_directories(dl_dir, ec);

        std::string safe_name = trim_str(args.value("name", "audio-" + generate_uuid().substr(0, 8)));
        for (char& ch : safe_name) {
            const unsigned char u = static_cast<unsigned char>(ch);
            if (u < 0x20 || ch == '<' || ch == '>' || ch == ':' || ch == '"' ||
                ch == '/' || ch == '\\' || ch == '|' || ch == '?' || ch == '*') {
                ch = '_';
            }
        }
        if (safe_name.empty()) safe_name = "audio-" + generate_uuid().substr(0, 8);

        std::string ext = ".mp3";
        const std::string url_no_q = [&]() {
            const auto qpos = url.find_first_of("?#");
            return to_lower(qpos == std::string::npos ? url : url.substr(0, qpos));
        }();
        if (url_no_q.size() >= 4 && url_no_q.substr(url_no_q.size() - 4) == ".wav") ext = ".wav";
        else if (url_no_q.size() >= 4 && url_no_q.substr(url_no_q.size() - 4) == ".m4a") ext = ".m4a";
        else if (url_no_q.size() >= 5 && url_no_q.substr(url_no_q.size() - 5) == ".flac") ext = ".flac";
        else if (url_no_q.size() >= 4 && url_no_q.substr(url_no_q.size() - 4) == ".ogg") ext = ".ogg";
        else if (url_no_q.size() >= 4 && url_no_q.substr(url_no_q.size() - 4) == ".aac") ext = ".aac";

        std::string stem = safe_name;
        const std::string low_safe = to_lower(safe_name);
        if (low_safe.size() > ext.size() && low_safe.substr(low_safe.size() - ext.size()) == ext) {
            stem = safe_name.substr(0, safe_name.size() - ext.size());
        }
        if (stem.empty()) stem = "audio-" + generate_uuid().substr(0, 8);

        // Download to unique temp file first; clean up unconditionally on any error.
        const std::string tmp_tag = generate_uuid().substr(0, 8);
        const fs::path tmp_dst = dl_dir / utf8_to_path(".tmp_" + tmp_tag + ext);
        const fs::path hdr_dst = dl_dir / utf8_to_path(".hdr_" + tmp_tag + ".txt");
        struct TempFileGuard {
            fs::path a;
            fs::path b;
            bool keep_a = false;
            ~TempFileGuard() {
                std::error_code e;
                if (!keep_a && !a.empty()) fs::remove(a, e);
                if (!b.empty()) fs::remove(b, e);
            }
        } guard{tmp_dst, hdr_dst, false};

        constexpr uint64_t kMaxBytes = 200ULL * 1024ULL * 1024ULL;
        constexpr int kMaxRedirects = 5;

        auto run_single_curl_hop = [&](const std::string& hop_url, const ValidatedDownloadTarget& hop_target) -> int {
            const std::string pin_arg = hop_target.host + ":" + std::to_string(hop_target.port) + ":" +
                (hop_target.pinned_ip.find(':') != std::string::npos ? ("[" + hop_target.pinned_ip + "]") : hop_target.pinned_ip);
            const std::string proto_allow = (allow_local_dl && hop_target.is_loopback) ? "=http,https" : "=https";
            int hop_rc = -1;
            std::error_code rm_ec;
            fs::remove(tmp_dst, rm_ec);
            fs::remove(hdr_dst, rm_ec);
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
            auto utf8_to_wide = [](const std::string& s) -> std::wstring {
                if (s.empty()) return {};
                const int need = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
                if (need <= 0) return {};
                std::wstring w(static_cast<size_t>(need), L'\0');
                MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), w.data(), need);
                return w;
            };

            std::wstring curl_exe = L"curl.exe";
            wchar_t sys_dir[MAX_PATH]{};
            if (GetSystemDirectoryW(sys_dir, MAX_PATH) > 0) {
                const fs::path sys_curl = fs::path(sys_dir) / L"curl.exe";
                if (fs::exists(sys_curl, ec)) curl_exe = sys_curl.wstring();
            }

            // No `-L` auto-redirect: every 3xx hop is validated through validate_download_url_ssrf() and re-pinned.
            const std::vector<std::wstring> wargs = {
                curl_exe,
                L"-sS",
                L"--proto", utf8_to_wide(proto_allow),
                L"--resolve", utf8_to_wide(pin_arg),
                L"--retry", L"2",
                L"--connect-timeout", L"10",
                L"--speed-time", L"15",
                L"--speed-limit", L"1024",
                L"--max-time", L"90",
                L"--max-filesize", L"209715200",
                L"-D", hdr_dst.wstring(),
                L"-o", tmp_dst.wstring(),
                L"--", utf8_to_wide(hop_url)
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
                const DWORD wr = WaitForSingleObject(pi.hProcess, 95000);
                if (wr == WAIT_TIMEOUT) {
                    TerminateProcess(pi.hProcess, 1);
                    hop_rc = -2;
                } else {
                    DWORD exit_code = 1;
                    if (GetExitCodeProcess(pi.hProcess, &exit_code)) hop_rc = static_cast<int>(exit_code);
                }
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
            }
#else
            std::vector<std::string> sargs = {
                "curl", "-sS",
                "--proto", proto_allow,
                "--resolve", pin_arg,
                "--retry", "2", "--connect-timeout", "10",
                "--speed-time", "15", "--speed-limit", "1024",
                "--max-time", "90", "--max-filesize", "209715200",
                "-D", hdr_dst.string(), "-o", tmp_dst.string(), "--", hop_url
            };
            std::vector<char*> argv;
            argv.reserve(sargs.size() + 1);
            for (auto& a : sargs) argv.push_back(a.data());
            argv.push_back(nullptr);
            pid_t pid = 0;
            if (posix_spawnp(&pid, "curl", nullptr, nullptr, argv.data(), environ) == 0) {
                int status = 0;
                if (waitpid(pid, &status, 0) >= 0 && WIFEXITED(status)) hop_rc = WEXITSTATUS(status);
            }
#endif
            return hop_rc;
        };

        auto parse_hop_headers = [&]() -> std::pair<int, std::string> {
            int status_code = 0;
            std::string location;
            if (!fs::exists(hdr_dst, ec)) return {0, ""};
            std::ifstream hfs(hdr_dst, std::ios::binary);
            std::string hline;
            while (std::getline(hfs, hline)) {
                const std::string tr = trim_str(hline);
                if (tr.rfind("HTTP/", 0) == 0) {
                    const auto sp = tr.find(' ');
                    if (sp != std::string::npos) {
                        try { status_code = std::stoi(trim_str(tr.substr(sp + 1))); } catch (...) { status_code = 0; }
                    }
                    location.clear();
                    continue;
                }
                const std::string low_h = to_lower(tr);
                if (low_h.rfind("location:", 0) == 0) {
                    location = trim_str(tr.substr(9));
                }
            }
            return {status_code, location};
        };

        std::string cur_url = url;
        ValidatedDownloadTarget cur_target = initial_target;
        int final_status = 0;
        for (int hop = 0; hop <= kMaxRedirects; ++hop) {
            if (hop > 0) {
                for (unsigned char ch : cur_url) {
                    if (ch <= 0x20 || ch == 0x7F || ch == '"' || ch == '\'' || ch == '\r' || ch == '\n') {
                        throw ToolError("Rejected unsafe redirect URL.");
                    }
                }
                cur_target = validate_download_url_ssrf(cur_url, allow_local_dl);
                if (initial_was_https && cur_target.scheme != "https" && !(allow_local_dl && cur_target.is_loopback)) {
                    throw ToolError("Blocked insecure HTTPS-to-HTTP redirect (SSRF protection).");
                }
            }
            const int hop_rc = run_single_curl_hop(cur_url, cur_target);
            if (hop_rc != 0) {
                const std::string stage_msg = (hop_rc == -2) ? "Download timed out" : "Couldn't download audio";
                throw ToolError(sanitize_error_paths(stage_msg + " from host " + cur_target.host + " (code " + std::to_string(hop_rc) + ").", dl_dir));
            }
            const auto [st, loc] = parse_hop_headers();
            final_status = st;
            const bool is_redir = (st == 301 || st == 302 || st == 303 || st == 307 || st == 308);
            if (is_redir && !loc.empty()) {
                if (hop == kMaxRedirects) {
                    throw ToolError("Too many HTTP redirects (> 5) while downloading audio.");
                }
                const std::string next_url = resolve_redirect_url(cur_url, loc);
                if (next_url.empty()) throw ToolError("Invalid redirect Location header.");
                cur_url = next_url;
                continue;
            }
            break;
        }
        if (final_status < 200 || final_status >= 300 || !fs::exists(tmp_dst, ec)) {
            throw ToolError(sanitize_error_paths(
                "Couldn't download audio from host " + cur_target.host + " (HTTP " + std::to_string(final_status) + ").", dl_dir));
        }

        // 1. Validate size <= 200 MB.
        const uint64_t fbytes = fs::file_size(tmp_dst, ec);
        if (ec || fbytes == 0 || fbytes > kMaxBytes) {
            throw ToolError("Downloaded file is empty or exceeds the 200 MB limit.");
        }

        // 2. Validate final HTTP Content-Type header (reject HTML/JSON/text error pages).
        std::string content_type;
        if (fs::exists(hdr_dst, ec)) {
            std::ifstream hfs(hdr_dst, std::ios::binary);
            std::string hline;
            while (std::getline(hfs, hline)) {
                const std::string low_h = to_lower(trim_str(hline));
                if (low_h.rfind("content-type:", 0) == 0) {
                    content_type = trim_str(low_h.substr(13));
                    const auto semi = content_type.find(';');
                    if (semi != std::string::npos) content_type = trim_str(content_type.substr(0, semi));
                }
            }
        }
        if (!content_type.empty()) {
            const bool allowed_mime =
                content_type.rfind("audio/", 0) == 0 ||
                content_type.rfind("video/", 0) == 0 ||
                content_type == "application/octet-stream" ||
                content_type == "binary/octet-stream" ||
                content_type == "application/ogg";
            if (!allowed_mime) {
                throw ToolError("Downloaded resource has unsupported Content-Type: " + content_type);
            }
        }

        // 3. Probe media & require readable audio stream >= 1.0s.
        const auto probed = probe_media_file(path_to_generic_utf8(tmp_dst));
        if (!probed.ok || (!probed.asset.has_audio && probed.asset.kind != MediaKind::Audio)) {
            throw ToolError("Downloaded file is not readable audio.");
        }
        if (probed.asset.duration < 1.0) {
            throw ToolError("Downloaded audio is shorter than 1 second (" + std::to_string(round3(probed.asset.duration)) + "s).");
        }

        // 4. Prevent overwriting any existing file with the same name.
        fs::path final_dst = dl_dir / utf8_to_path(stem + ext);
        for (int n = 2; fs::exists(final_dst, ec); ++n) {
            final_dst = dl_dir / utf8_to_path(stem + " " + std::to_string(n) + ext);
        }
        fs::rename(tmp_dst, final_dst, ec);
        if (ec) {
            fs::copy_file(tmp_dst, final_dst, fs::copy_options::none, ec);
            if (ec) throw ToolError("Failed to save downloaded audio file.");
            fs::remove(tmp_dst, ec);
        }
        guard.keep_a = true;

        // 5. Append provenance line to Downloads/Sources.txt (reads MCP schema `source_page` & `licence`, plus legacy `license`/`credit`).
        const std::string source_entry = McpEngine::format_download_source_entry(
            path_to_utf8(final_dst.filename()), url, args);
        {
            const fs::path sources_file = dl_dir / "Sources.txt";
            std::ofstream sfs(sources_file, std::ios::binary | std::ios::app);
            if (sfs) {
                sfs << source_entry;
            }
        }

        MediaAsset asset = probed.asset;
        asset.path = path_to_generic_utf8(final_dst);
        asset.name = path_to_utf8(final_dst.filename());
        active.add_asset(asset);
        if (!draft) meta.live_project_mutated = true;
        else draft->base.assets.push_back(asset);

        nlohmann::json added = asset_to_mcp_json_locked(asset, false);
        added["saved_to"] = asset.path;
        added["sources_log"] = path_to_generic_utf8(dl_dir / "Sources.txt");
        auto opt_str_arg = [&](const char* k) -> std::string {
            return (args.is_object() && args.contains(k) && args[k].is_string()) ? trim_str(args[k].get<std::string>()) : "";
        };
        const std::string sp = !opt_str_arg("source_page").empty() ? opt_str_arg("source_page") : opt_str_arg("sourcePage");
        const std::string lic = !opt_str_arg("licence").empty() ? opt_str_arg("licence")
            : (!opt_str_arg("license").empty() ? opt_str_arg("license") : opt_str_arg("credit"));
        if (!sp.empty()) added["source_page"] = sp;
        if (!lic.empty()) added["licence"] = lic;
        return json_content({{"added", added}, {"note", "In the library now; add it with add_clip."}});
    }

    // ---- 6. analyze_media ----
    if (name == "analyze_media") {
        const auto& a = find_asset_arg(args, p);
        const std::string src = a.playable_path.value_or(a.path);
        if (a.kind == MediaKind::Audio) {
            auto m = analyze_music_file(src, true);
            if (!m.has_value()) throw ToolError("Couldn't read the sound in " + a.name + ".");
            nlohmann::json bars = nlohmann::json::array();
            for (size_t i = 0; i < m->beats.size() && bars.size() < 80; ++i) {
                if (m->is_bar_start(static_cast<int>(i))) bars.push_back(round3(m->beats[i]));
            }
            return json_content({
                {"bpm", round3(m->bpm)},
                {"beat_length", round3(m->period())},
                {"beat_count", m->beats.size()},
                {"first_beat", round3(m->beats.empty() ? 0.0 : m->beats.front())},
                {"bar_starts", bars}
            });
        }
        auto ca = analyze_clip_file(src, a.kind, decoders_, true);
        if (!ca.has_value()) throw ToolError("Couldn't look at " + a.name + ".");
        const double len = opt_num(args, "moment_length").value_or(2.0);
        const auto moments = find_best_moments(*ca, a.duration, len, 5);
        double luma_sum = 0.0;
        bool has_faces = false;
        int max_faces = 0;
        bool has_utility = false;
        const std::vector<FaceBox>* best_face_boxes = nullptr;
        for (const auto& s : ca->samples) {
            luma_sum += s.luma;
            if (s.faces > 0) has_faces = true;
            if (s.faces > max_faces) max_faces = s.faces;
            if (!s.face_boxes.empty() && (!best_face_boxes || s.face_boxes.size() > best_face_boxes->size())) {
                best_face_boxes = &s.face_boxes;
            }
            if (s.utility.value_or(false)) has_utility = true;
        }
        nlohmann::json mj = nlohmann::json::array();
        for (const auto& m : moments) {
            mj.push_back({{"start", round3(m.start)}, {"end", round3(m.end)}, {"score", round3(m.score)}, {"faces", m.faces}});
        }
        nlohmann::json boxes_j = nlohmann::json::array();
        if (best_face_boxes) {
            for (const auto& b : *best_face_boxes) {
                boxes_j.push_back({
                    {"x", round3(b.x)}, {"y", round3(b.y)},
                    {"w", round3(b.w)}, {"h", round3(b.h)},
                    {"score", round3(b.score)}
                });
            }
        }
        const auto vision_routing = probe_vision_model_routing();
        const std::string honest_source = ca->onnx_executed
            ? "onnx_runtime"
            : (!ca->model_source.empty() ? ca->model_source : vision_routing.model_source);
        nlohmann::json out = {
            {"duration", round3(std::min(ca->duration, a.duration > 0.0 ? a.duration : ca->duration))},
            {"best_moments", mj},
            {"average_brightness", round3(luma_sum / static_cast<double>(std::max<size_t>(1, ca->samples.size())))},
            {"has_faces", has_faces},
            {"faces", max_faces},
            {"face_boxes", boxes_j},
            {"onnx_executed", ca->onnx_executed},
            {"model_used", vision_routing.model_used},
            {"model_source", honest_source},
            {"active_models", {
                {"face_onnx", vision_routing.face_model},
                {"vision_onnx", vision_routing.vision_model},
                {"aesthetic_onnx", vision_routing.aesthetic_model}
            }}
        };
        if (auto stags = get_or_create_scene_tags(src, a.kind, a.duration, decoders_, true)) {
            out["tags"] = stags->top(8);
            out["summary"] = summarize_scene_tags(*stags, max_faces, 12);
        }
        if (has_utility) out["looks_like_a_screenshot_or_document"] = true;
        if (const auto pr = probe_media_file(src); pr.ok && !pr.creation_time.empty()) {
            out["filmed"] = pr.creation_time;
            out["creation_time"] = pr.creation_time;
        }
        return json_content(out);
    }

    // ---- 7. get_transcript ----
    if (name == "get_transcript") {
        const auto& a = find_asset_arg(args, p);
        if (a.kind == MediaKind::Image || (a.kind == MediaKind::Video && !a.has_audio)) {
            return json_content({{"asset_id", a.id}, {"status", "no_sound"}, {"note", a.name + " has no sound."}});
        }
        const auto res = get_or_create_transcript(a.playable_path.value_or(a.path), true);
        if (!res.transcript.has_value()) {
            return json_content({{"asset_id", a.id}, {"status", res.status}, {"note", res.note}});
        }
        const auto& t = *res.transcript;
        nlohmann::json d = {{"asset_id", a.id}, {"name", a.name}, {"duration", round3(a.duration)}};
        if (t.empty()) {
            d["status"] = "no_speech";
            d["note"] = "Nobody talks in it (or only music or noise).";
            return json_content(d);
        }
        d["status"] = "ready";
        d["language"] = t.language;
        d["times"] = "Seconds in the file. A clip plays the file from its source_start.";
        nlohmann::json sents = nlohmann::json::array();
        for (const auto& s : t.sentences()) {
            sents.push_back({{"start", round3(s.start)}, {"end", round3(s.end)}, {"text", s.text}});
        }
        d["sentences"] = sents;
        nlohmann::json pauses = nlohmann::json::array();
        double at = 0.0;
        for (const auto& sp : t.speech_spans()) {
            if (sp.first - at >= 0.5) pauses.push_back({{"start", round3(at)}, {"end", round3(sp.first)}});
            at = sp.second;
        }
        if (a.duration - at >= 0.5) pauses.push_back({{"start", round3(at)}, {"end", round3(a.duration)}});
        d["pauses"] = pauses;
        if (args.value("words", false)) {
            nlohmann::json ws = nlohmann::json::array();
            for (const auto& w : t.words) ws.push_back({round3(w.start), round3(w.end), w.text});
            d["words"] = ws;
        }
        return json_content(d);
    }

    // ---- 8. look_at_media ----
    if (name == "look_at_media") {
        const auto& a = find_asset_arg(args, p);
        if (a.kind == MediaKind::Audio) throw ToolError(a.name + " is sound only; analyze_media finds its beats.");
        const int frames = args.value("frames", 6);
        std::vector<double> times;
        if (args.contains("times") && args["times"].is_array()) {
            for (const auto& tj : args["times"]) if (tj.is_number()) times.push_back(tj.get<double>());
        }
        auto sheet = make_contact_sheet(a, decoders_, frames, times);
        if (!sheet.has_value()) throw ToolError("Couldn't look at " + a.name + ".");

        std::ostringstream note;
        if (a.kind == MediaKind::Image) {
            note << a.name << ", a photo.";
        } else {
            note << a.name << ", " << std::fixed << std::setprecision(1) << a.duration << "s long. Frames at ";
            for (size_t i = 0; i < sheet->times.size(); ++i) {
                if (i > 0) note << ", ";
                note << std::fixed << std::setprecision(1) << sheet->times[i] << "s";
            }
            note << ", left to right, top to bottom.";
        }
        if (auto saved = load_media_note(a.path)) {
            note << " Its saved notes: " << *saved << " Update them with note_media if you see more.";
        } else {
            note << " Save what you see with note_media.";
        }
        return nlohmann::json::array({
            {{"type", "image"}, {"data", base64_encode(sheet->jpeg.data(), sheet->jpeg.size())}, {"mimeType", "image/jpeg"}},
            {{"type", "text"}, {"text", note.str()}}
        });
    }

    // ---- 9. note_media ----
    if (name == "note_media") {
        const auto& a = find_asset_arg(args, p);
        const std::string notes = trim_str(args.value("notes", ""));
        if (notes.empty()) throw ToolError("Give notes: what's in it, with times.");
        save_media_note(a.path, notes, client_name);
        return text_content("Saved. list_media will show it with " + a.name + ".");
    }

    // ---- 30. auto_edit ----
    if (name == "auto_edit") {
        const std::string ae_action = to_lower(trim_str(args.value("action", "auto_edit")));
        if (ae_action == "fit_bgm_bars") {
            const std::string req_cid = trim_str(args.value("audio_clip_id", args.value("clip_id", "")));
            const std::string req_aid = trim_str(args.value("asset_id", ""));
            const Clip* bgm_clip = nullptr;
            if (!req_cid.empty()) {
                const std::string qu = to_upper(req_cid);
                for (const auto& c : p.clips) {
                    if (to_upper(c.id) == qu && c.kind == ClipKind::Audio) { bgm_clip = &c; break; }
                }
                if (!bgm_clip) throw ToolError("No audio clip with id " + req_cid + ".");
            } else if (!req_aid.empty()) {
                const std::string qu = to_upper(req_aid);
                for (const auto& c : p.clips) {
                    if (c.kind == ClipKind::Audio && c.asset_id.has_value() && to_upper(*c.asset_id) == qu) {
                        bgm_clip = &c; break;
                    }
                }
                if (!bgm_clip) {
                    const MediaAsset* found_asset = nullptr;
                    for (const auto& a : p.assets) {
                        if (to_upper(a.id) == qu && (a.kind == MediaKind::Audio || a.has_audio)) { found_asset = &a; break; }
                    }
                    if (!found_asset) throw ToolError("No audio asset or clip with id " + req_aid + ".");
                    std::string src_track_id;
                    for (const auto& tr : p.audio_tracks) {
                        if (!tr.locked) { src_track_id = tr.id; break; }
                    }
                    if (src_track_id.empty()) {
                        mutate([&](Project& q) {
                            Track t;
                            t.id = generate_uuid();
                            t.kind = TrackKind::Audio;
                            src_track_id = t.id;
                            q.audio_tracks.push_back(t);
                        });
                    }
                    const std::string new_id = generate_uuid();
                    mutate([&](Project& q) {
                        Clip nc;
                        nc.id = new_id;
                        nc.track_id = src_track_id;
                        nc.kind = ClipKind::Audio;
                        nc.asset_id = found_asset->id;
                        nc.start = 0.0;
                        nc.duration = std::max(0.5, found_asset->duration);
                        nc.source_start = 0.0;
                        nc.speed = 1.0;
                        q.clips.push_back(nc);
                    });
                    bgm_clip = active.project().find_clip(new_id);
                }
            } else {
                for (const auto& tr : p.audio_tracks) {
                    if (tr.locked) continue;
                    for (const auto& c : p.clips) {
                        if (c.track_id == tr.id && c.kind == ClipKind::Audio) {
                            if (!bgm_clip || c.start < bgm_clip->start) bgm_clip = &c;
                        }
                    }
                    if (bgm_clip) break;
                }
            }
            if (!bgm_clip) throw ToolError("No audio clip found on an unlocked audio track to fit.");

            const Project& curp = active.project();
            const std::string bgm_track_id = bgm_clip->track_id;
            const std::string bgm_asset_id = bgm_clip->asset_id.value_or("");
            const double bgm_gain_db = bgm_clip->gain_db;
            const double bgm_start = bgm_clip->start;
            const std::string bgm_src_id = bgm_clip->id;
            const MediaAsset* bgm_asset = bgm_asset_id.empty() ? nullptr : curp.find_asset(bgm_asset_id);
            const double src_dur = bgm_asset ? std::max(0.5, bgm_asset->duration) : std::max(0.5, bgm_clip->duration);

            double bpm = opt_num(args, "bpm").value_or(0.0);
            double first_downbeat = 0.0;
            if (bpm <= 0.0 && bgm_asset) {
                const std::string src_path = bgm_asset->playable_path.value_or(bgm_asset->path);
                if (!src_path.empty()) {
                    if (auto ma = analyze_music_file(src_path, true)) {
                        if (ma->bpm > 20.0) bpm = ma->bpm;
                        if (!ma->beats.empty()) first_downbeat = ma->beats.front();
                    }
                }
            }
            if (bpm <= 0.0 || !std::isfinite(bpm)) bpm = 120.0;

            double target_dur = opt_num(args, "target_duration").value_or(0.0);
            if (target_dur <= 0.0) {
                for (const auto& tr : curp.video_tracks) {
                    if (tr.hidden) continue;
                    for (const auto& c : curp.clips) {
                        if (c.track_id == tr.id) target_dur = std::max(target_dur, c.end());
                    }
                }
            }
            if (target_dur <= 0.0) target_dur = std::max(src_dur, curp.duration());

            const int beats_per_bar = std::clamp(args.value("beats_per_bar", 4), 1, 16);
            const double crossfade_sec = std::clamp(opt_num(args, "crossfade_sec").value_or(0.12), 0.0, 2.0);
            const double outro_fade_sec = std::clamp(opt_num(args, "outro_fade_sec").value_or(1.5), 0.0, 10.0);
            const auto fit = plan_bar_aligned_bgm_segments(
                src_dur, target_dur, bpm, beats_per_bar, first_downbeat, crossfade_sec, outro_fade_sec);

            std::vector<std::string> created_ids;
            nlohmann::json segs_json = nlohmann::json::array();
            mutate([&](Project& q) {
                q.clips.erase(std::remove_if(q.clips.begin(), q.clips.end(), [&](const Clip& c) {
                    if (!req_cid.empty()) return c.id == bgm_src_id;
                    return c.track_id == bgm_track_id && c.kind == ClipKind::Audio &&
                           (bgm_asset_id.empty() || c.asset_id.value_or("") == bgm_asset_id);
                }), q.clips.end());
                for (const auto& seg : fit.segments) {
                    Clip nc;
                    nc.id = generate_uuid();
                    nc.track_id = bgm_track_id;
                    nc.kind = ClipKind::Audio;
                    if (!bgm_asset_id.empty()) nc.asset_id = bgm_asset_id;
                    nc.start = bgm_start + seg.timeline_start;
                    nc.duration = seg.duration;
                    nc.source_start = seg.source_start;
                    nc.speed = 1.0;
                    nc.gain_db = bgm_gain_db;
                    nc.fade_in = seg.fade_in;
                    nc.fade_out = seg.fade_out;
                    nc.clamp_fades();
                    created_ids.push_back(nc.id);
                    segs_json.push_back({
                        {"clip_id", nc.id},
                        {"timeline_start", round3(nc.start)},
                        {"duration", round3(nc.duration)},
                        {"source_start", round3(nc.source_start)},
                        {"fade_in", round3(nc.fade_in)},
                        {"fade_out", round3(nc.fade_out)},
                        {"bars", seg.bars}
                    });
                    q.clips.push_back(std::move(nc));
                }
            });

            return json_content({
                {"ok", true},
                {"action", "fit_bgm_bars"},
                {"bpm", round3(fit.bpm)},
                {"beats_per_bar", fit.beats_per_bar},
                {"bar_duration_sec", round3(fit.bar_duration_sec)},
                {"target_duration_sec", round3(fit.target_duration_sec)},
                {"loop_count", fit.loop_count},
                {"clip_ids", created_ids},
                {"segments", segs_json}
            });
        }

        if (ae_action == "beat_onset_cut") {
            const std::string req_drum_path = trim_str(args.value("drum_stem_path", ""));
            const std::string req_drum_aid = trim_str(args.value("drum_asset_id", ""));
            const std::string req_audio_aid = trim_str(args.value("audio_asset_id", args.value("asset_id", "")));

            auto find_audio_asset_opt = [&](const std::string& q) -> const MediaAsset* {
                if (q.empty()) return nullptr;
                const std::string qu = to_upper(q);
                for (const auto& a : p.assets) {
                    if (to_upper(a.id) == qu || a.name == q) return &a;
                }
                return nullptr;
            };

            const MediaAsset* bgm_asset = find_audio_asset_opt(req_audio_aid);
            if (!bgm_asset) {
                for (const auto& a : p.assets) {
                    if (a.kind == MediaKind::Audio) { bgm_asset = &a; break; }
                }
            }
            if (!bgm_asset) {
                for (const auto& a : p.assets) {
                    if (a.has_audio) { bgm_asset = &a; break; }
                }
            }

            const MediaAsset* drum_asset = find_audio_asset_opt(req_drum_aid);
            std::string analysis_path;
            bool drum_mode = false;
            if (!req_drum_path.empty()) {
                analysis_path = req_drum_path;
                drum_mode = true;
            } else if (drum_asset) {
                analysis_path = drum_asset->playable_path.value_or(drum_asset->path);
                drum_mode = true;
            } else if (bgm_asset) {
                analysis_path = bgm_asset->playable_path.value_or(bgm_asset->path);
                drum_mode = false;
            }
            if (analysis_path.empty()) {
                throw ToolError("beat_onset_cut needs drum_stem_path, drum_asset_id, audio_asset_id, or an audio asset in the library.");
            }
            if (!fs::exists(utf8_to_path(analysis_path))) {
                throw ToolError("Audio file not found for beat_onset_cut: " + analysis_path);
            }

            const double min_shot = std::clamp(opt_num(args, "min_shot_sec").value_or(0.70), 0.25, 5.0);
            const double max_dur = std::clamp(opt_num(args, "max_duration_sec").value_or(30.0), 1.0, 600.0);
            const double snap_fps = opt_num(args, "snap_fps").value_or(p.fps > 1.0 ? p.fps : 24.0);
            const double bgm_gain = std::clamp(opt_num(args, "bgm_gain_db").value_or(-14.0), -60.0, 12.0);
            const bool mute_src_audio = args.value("mute_source_audio", true);
            const bool plan_only = args.value("plan_only", false);

            const auto plan = plan_drum_onset_cuts(analysis_path, max_dur, snap_fps, min_shot, drum_mode);
            if (!plan.ok || plan.cuts.empty()) {
                throw ToolError("beat_onset_cut failed to detect cuts: " + plan.note);
            }

            nlohmann::json cuts_json = nlohmann::json::array();
            for (const auto& c : plan.cuts) {
                cuts_json.push_back({
                    {"index", c.index},
                    {"start_sec", round3(c.start_sec)},
                    {"end_sec", round3(c.end_sec)},
                    {"duration_sec", round3(c.duration_sec)},
                    {"start_frame", c.start_frame},
                    {"end_frame", c.end_frame},
                    {"onset_strength", round3(c.onset_strength)}
                });
            }

            if (plan_only) {
                return json_content({
                    {"ok", true},
                    {"action", "beat_onset_cut"},
                    {"plan_only", true},
                    {"drum_mode", plan.drum_mode},
                    {"used_fallback_grid", plan.used_fallback_grid},
                    {"analysis_source", analysis_path},
                    {"fps", round3(plan.fps)},
                    {"estimated_bpm", round3(plan.estimated_bpm)},
                    {"intro_skipped_sec", round3(plan.intro_skipped_sec)},
                    {"duration_sec", round3(plan.analyzed_duration_sec)},
                    {"max_frame_snap_error_frames", round3(plan.max_frame_snap_error_frames)},
                    {"cut_count", plan.cuts.size()},
                    {"cuts", cuts_json},
                    {"note", plan.note}
                });
            }

            // Collect visual assets to cycle across detected drum cuts
            std::vector<MediaAsset> visuals;
            if (args.contains("video_asset_ids") && args["video_asset_ids"].is_array() && !args["video_asset_ids"].empty()) {
                for (const auto& idj : args["video_asset_ids"]) {
                    if (!idj.is_string()) continue;
                    const std::string q = idj.get<std::string>();
                    const std::string qu = to_upper(q);
                    for (const auto& a : p.assets) {
                        if ((to_upper(a.id) == qu || a.name == q) && a.kind != MediaKind::Audio) {
                            visuals.push_back(a);
                            break;
                        }
                    }
                }
            } else {
                for (const auto& a : p.assets) {
                    if (a.kind != MediaKind::Audio) visuals.push_back(a);
                }
            }
            if (visuals.empty()) {
                throw ToolError("beat_onset_cut needs at least one video or image asset in the library (or pass plan_only:true).");
            }

            // Ensure BGM asset is registered if user only passed drum_stem_path
            std::optional<MediaAsset> placed_bgm;
            if (bgm_asset) {
                placed_bgm = *bgm_asset;
            } else if (drum_asset) {
                placed_bgm = *drum_asset;
            } else {
                const auto probed = probe_media_file(analysis_path);
                if (probed.ok) placed_bgm = probed.asset;
            }

            std::vector<std::string> created_video_ids;
            std::string created_bgm_id;
            std::vector<double> asset_cursor(visuals.size(), 0.0);

            mutate([&](Project& q) {
                if (q.video_tracks.empty()) q.video_tracks.push_back(Track::make(TrackKind::Video));
                if (q.audio_tracks.empty()) q.audio_tracks.push_back(Track::make(TrackKind::Audio));
                const std::string v1_id = q.video_tracks[0].id;
                const std::string a1_id = q.audio_tracks[0].id;
                if (q.video_tracks[0].locked) throw ToolError("V1 is locked.");
                if (q.audio_tracks[0].locked) throw ToolError("A1 is locked.");

                if (placed_bgm.has_value() && !q.find_asset(placed_bgm->id)) {
                    q.assets.push_back(*placed_bgm);
                }

                // Clear V1 and A1 so beat-synced cut lands cleanly with atomic Undo
                q.clips.erase(std::remove_if(q.clips.begin(), q.clips.end(), [&](const Clip& c) {
                    return c.track_id == v1_id || c.track_id == a1_id;
                }), q.clips.end());

                if (mute_src_audio && q.audio_tracks.size() >= 2 && !q.audio_tracks[1].locked) {
                    q.audio_tracks[1].muted = true;
                }

                for (size_t i = 0; i < plan.cuts.size(); ++i) {
                    const auto& cut = plan.cuts[i];
                    const size_t vi = i % visuals.size();
                    const auto& va = visuals[vi];
                    Clip vc;
                    vc.id = generate_uuid();
                    vc.track_id = v1_id;
                    vc.kind = (va.kind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
                    vc.asset_id = va.id;
                    vc.start = cut.start_sec;
                    vc.duration = std::max(1.0 / plan.fps, cut.duration_sec);
                    vc.speed = 1.0;
                    if (va.kind == MediaKind::Video && va.duration > 0.1) {
                        const double max_ss = std::max(0.0, va.duration - vc.duration);
                        double ss = asset_cursor[vi];
                        if (ss > max_ss) ss = std::fmod(ss, std::max(0.05, max_ss + 0.05));
                        vc.source_start = std::clamp(ss, 0.0, max_ss);
                        asset_cursor[vi] = vc.source_start + vc.duration * 0.65;
                    } else {
                        vc.source_start = 0.0;
                    }
                    created_video_ids.push_back(vc.id);
                    q.clips.push_back(std::move(vc));
                }

                if (placed_bgm.has_value()) {
                    Clip ac;
                    ac.id = generate_uuid();
                    ac.track_id = a1_id;
                    ac.kind = ClipKind::Audio;
                    ac.asset_id = placed_bgm->id;
                    ac.start = 0.0;
                    ac.source_start = 0.0;
                    ac.duration = std::min(plan.analyzed_duration_sec,
                                           placed_bgm->duration > 0.1 ? placed_bgm->duration : plan.analyzed_duration_sec);
                    ac.speed = 1.0;
                    ac.gain_db = bgm_gain;
                    ac.fade_in = std::min(0.15, ac.duration * 0.1);
                    ac.fade_out = std::min(1.2, ac.duration * 0.25);
                    ac.clamp_fades();
                    created_bgm_id = ac.id;
                    q.clips.push_back(std::move(ac));
                }

                if (opt_num(args, "snap_fps").has_value()) {
                    q.fps = standard_fps(snap_fps);
                }
            });

            return json_content({
                {"ok", true},
                {"action", "beat_onset_cut"},
                {"plan_only", false},
                {"drum_mode", plan.drum_mode},
                {"used_fallback_grid", plan.used_fallback_grid},
                {"analysis_source", analysis_path},
                {"fps", round3(plan.fps)},
                {"estimated_bpm", round3(plan.estimated_bpm)},
                {"intro_skipped_sec", round3(plan.intro_skipped_sec)},
                {"duration_sec", round3(plan.analyzed_duration_sec)},
                {"max_frame_snap_error_frames", round3(plan.max_frame_snap_error_frames)},
                {"cut_count", plan.cuts.size()},
                {"clip_ids", created_video_ids},
                {"bgm_clip_id", created_bgm_id},
                {"bgm_gain_db", round3(bgm_gain)},
                {"mute_source_audio", mute_src_audio},
                {"cuts", cuts_json},
                {"note", plan.note}
            });
        }

        std::vector<std::pair<MediaAsset, ClipAnalysis>> visual_clips;
        std::optional<std::pair<MediaAsset, MusicAnalysis>> music_track;
        for (const auto& a : p.assets) {
            const std::string src = a.playable_path.value_or(a.path);
            if (a.kind == MediaKind::Audio && !music_track.has_value()) {
                if (auto m = analyze_music_file(src, true)) music_track = {a, std::move(*m)};
            } else if (a.kind != MediaKind::Audio) {
                if (auto ca = analyze_clip_file(src, a.kind, decoders_, true)) {
                    visual_clips.push_back({a, std::move(*ca)});
                }
            }
        }
        if (visual_clips.empty()) throw ToolError("No video or photo assets in the library to auto-edit.");
        const double target_sec = std::clamp(opt_num(args, "target_seconds").value_or(0.0), 0.0, 300.0);
        auto decision = plan_auto_edit(visual_clips, music_track, target_sec);
        if (!decision.has_value()) throw ToolError("Couldn't build an automatic cut from the current library.");
        mutate([&](Project& q) { apply_auto_edit_to_project(q, *decision); });
        return json_content(project_to_mcp_json_locked(active.project(), playhead_load()));
    }

    // ---- 34. search_media ----
    if (name == "search_media") {
        const std::string shows = to_lower(trim_str(args.value("shows", "")));
        const std::string said = trim_str(args.value("said", ""));
        if (shows.empty() && said.empty()) throw ToolError("Give shows and/or said.");

        static const std::set<std::string> kStop = {"a", "an", "the", "of", "in", "on", "at", "with"};
        std::vector<std::string> show_words;
        {
            std::istringstream iss(shows);
            std::string w;
            while (iss >> w) if (!kStop.count(w)) show_words.push_back(w);
        }

        nlohmann::json found = nlohmann::json::array();
        int unseen = 0, unheard = 0;
        for (const auto& a : p.assets) {
            nlohmann::json hit = {{"asset_id", a.id}, {"name", a.name}};
            if (!show_words.empty()) {
                auto tags = get_or_create_scene_tags(a.path, a.kind, a.duration, decoders_, a.kind != MediaKind::Audio);
                if (!tags.has_value() && a.kind != MediaKind::Audio) ++unseen;
                const auto note = load_media_note(a.path);
                const std::string note_low = note.has_value() ? to_lower(*note) : "";
                const std::string name_low = to_lower(a.name);
                bool all_match = true;
                nlohmann::json matched_tags = nlohmann::json::array();
                for (const auto& w : show_words) {
                    const bool in_name = name_low.find(w) != std::string::npos;
                    const bool in_note = !note_low.empty() && note_low.find(w) != std::string::npos;
                    const bool in_tag = tags.has_value() && tags->shows(w);
                    if (!in_name && !in_note && !in_tag) {
                        all_match = false;
                        break;
                    }
                    if (in_tag) {
                        for (const auto& mt : tags->matching(w)) {
                            nlohmann::json ts = nlohmann::json::array();
                            for (size_t i = 0; i < std::min<size_t>(8, mt.times.size()); ++i) ts.push_back(round3(mt.times[i]));
                            matched_tags.push_back({{"tag", mt.name}, {"times", ts}});
                        }
                    }
                }
                if (!all_match) continue;
                if (!matched_tags.empty()) hit["shows"] = matched_tags;
                if (note.has_value()) hit["notes"] = *note;
            }
            if (!said.empty()) {
                if (a.kind == MediaKind::Image) continue;
                const auto tr = get_or_create_transcript(a.playable_path.value_or(a.path), false);
                if (!tr.transcript.has_value()) { ++unheard; continue; }
                const auto occ = tr.transcript->occurrences(said);
                if (occ.empty()) continue;
                nlohmann::json oj = nlohmann::json::array();
                for (size_t i = 0; i < std::min<size_t>(10, occ.size()); ++i) {
                    oj.push_back({{"start", round3(occ[i].start)}, {"end", round3(occ[i].end)}, {"words", occ[i].context}});
                }
                hit["said"] = oj;
            }
            found.push_back(std::move(hit));
        }
        nlohmann::json out = {{"found", found}, {"times", "Seconds in each file, like source_start."}};
        if (unseen > 0 || unheard > 0) {
            out["note"] = "Some items have not been analyzed or transcribed yet.";
        }
        return json_content(out);
    }

    // ---- 47. load_demo_media ----
    if (name == "load_demo_media") {
        std::vector<fs::path> candidates;
        if (!samples_dir_.empty()) candidates.push_back(utf8_to_path(samples_dir_));
        std::error_code ec;
        fs::path cur_dir = fs::current_path(ec);
        for (int up = 0; up < 5 && !cur_dir.empty(); ++up) {
            candidates.push_back(cur_dir / "samples" / "media");
            if (!cur_dir.has_parent_path() || cur_dir.parent_path() == cur_dir) break;
            cur_dir = cur_dir.parent_path();
        }
        fs::path found_dir;
        for (const auto& cdir : candidates) {
            if (fs::exists(cdir, ec) && fs::is_directory(cdir, ec)) {
                found_dir = cdir;
                break;
            }
        }
        if (found_dir.empty()) throw ToolError("Built-in samples/media directory not found.");

        std::vector<fs::path> media_files;
        for (const auto& ent : fs::directory_iterator(found_dir, ec)) {
            if (ent.is_regular_file(ec) && is_supported_media_ext(ent.path())) {
                media_files.push_back(ent.path());
            }
        }
        std::sort(media_files.begin(), media_files.end(), [](const fs::path& a, const fs::path& b) {
            return path_to_utf8(a.filename()) < path_to_utf8(b.filename());
        });
        if (media_files.empty()) throw ToolError("No supported demo media files found in " + path_to_generic_utf8(found_dir));

        std::set<std::string> existing;
        for (const auto& a : active.project().assets) existing.insert(to_lower(a.path));

        nlohmann::json imported = nlohmann::json::array();
        bool any_added = false;
        const MediaAsset* first_video_meta = nullptr;
        MediaAsset first_video_copy;

        for (const auto& fp : media_files) {
            const std::string utf8_p = path_to_generic_utf8(fp);
            if (existing.count(to_lower(utf8_p))) continue;
            auto pr = probe_media_file(utf8_p);
            if (!pr.ok) continue;
            if (!first_video_meta && pr.asset.kind == MediaKind::Video && pr.asset.width > 0) {
                first_video_copy = pr.asset;
                first_video_meta = &first_video_copy;
            }
            const MediaAsset saved_a = pr.asset;
            active.add_asset(std::move(pr.asset));
            imported.push_back(asset_to_mcp_json_locked(saved_a, false));
            existing.insert(to_lower(utf8_p));
            any_added = true;
        }
        if (any_added) {
            if (!active.project().settings_locked && first_video_meta) {
                Project next_p = active.project();
                next_p.width = first_video_meta->width;
                next_p.height = first_video_meta->height;
                next_p.fps = standard_fps(first_video_meta->fps);
                next_p.settings_locked = true;
                active.set_project_direct(std::move(next_p));
            }
            if (!draft) meta.live_project_mutated = true;
        }
        return json_content({{"imported", imported}, {"total_assets", active.project().assets.size()}, {"samples_dir", path_to_generic_utf8(found_dir)}});
    }

    // ---- 48. remove_media ----
    if (name == "remove_media") {
        if (!args.contains("asset_ids") || !args["asset_ids"].is_array() || args["asset_ids"].empty()) {
            throw ToolError("asset_ids array is required.");
        }
        const bool remove_clips = args.value("remove_clips", true);
        std::set<std::string> target_ids;
        for (const auto& x : args["asset_ids"]) {
            if (!x.is_string()) continue;
            const std::string q = x.get<std::string>();
            const std::string qu = to_upper(q);
            bool matched = false;
            for (const auto& a : p.assets) {
                if (to_upper(a.id) == qu || a.name == q) {
                    target_ids.insert(a.id);
                    matched = true;
                    break;
                }
            }
            if (!matched) throw ToolError("No library item matching " + q + ".");
        }
        size_t removed_clips = 0;
        mutate([&](Project& q) {
            if (remove_clips) {
                std::set<std::string> cids;
                for (const auto& c : q.clips) {
                    if (c.asset_id.has_value() && target_ids.count(*c.asset_id)) cids.insert(c.id);
                }
                cids = q.linked_ids(cids);
                removed_clips = cids.size();
                q.clips.erase(std::remove_if(q.clips.begin(), q.clips.end(), [&](const Clip& c) {
                    return cids.count(c.id) > 0;
                }), q.clips.end());
            }
            q.assets.erase(std::remove_if(q.assets.begin(), q.assets.end(), [&](const MediaAsset& a) {
                return target_ids.count(a.id) > 0;
            }), q.assets.end());
            if (q.folders.has_value()) {
                for (auto& f : *q.folders) {
                    f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(), [&](const std::string& aid) {
                        return target_ids.count(aid) > 0;
                    }), f.asset_ids.end());
                }
            }
            if (q.hidden_media.has_value()) {
                q.hidden_media->erase(std::remove_if(q.hidden_media->begin(), q.hidden_media->end(), [&](const std::string& aid) {
                    return target_ids.count(aid) > 0;
                }), q.hidden_media->end());
                if (q.hidden_media->empty()) q.hidden_media.reset();
            }
        });
        return json_content({
            {"removed_assets", target_ids.size()},
            {"removed_clips", removed_clips},
            {"remaining_assets", active.project().assets.size()}
        });
    }

    // ---- 57. organize_media ----
    if (name == "organize_media") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action.empty()) {
            throw ToolError("action is create_folder, rename_folder, delete_folder, move_to_folder, hide or unhide.");
        }

        auto resolve_asset_ids = [&](bool required) -> std::vector<std::string> {
            std::vector<std::string> out;
            if (!args.contains("asset_ids") || !args["asset_ids"].is_array()) {
                if (required) throw ToolError("asset_ids array is required for " + action + ".");
                return out;
            }
            for (const auto& x : args["asset_ids"]) {
                if (!x.is_string()) continue;
                const std::string q = x.get<std::string>();
                const std::string qu = to_upper(q);
                bool matched = false;
                for (const auto& a : p.assets) {
                    if (to_upper(a.id) == qu || a.name == q) {
                        if (std::find(out.begin(), out.end(), a.id) == out.end()) out.push_back(a.id);
                        matched = true;
                        break;
                    }
                }
                if (!matched) throw ToolError("No library item matching " + q + ".");
            }
            if (required && out.empty()) throw ToolError("asset_ids must contain at least one valid asset.");
            return out;
        };

        auto find_folder_idx = [&](const std::vector<MediaFolder>& fs_list, const std::string& fid, const std::string& fname) -> int {
            const std::string fidu = to_upper(fid);
            if (!fidu.empty()) {
                for (size_t i = 0; i < fs_list.size(); ++i) {
                    if (to_upper(fs_list[i].id) == fidu) return static_cast<int>(i);
                }
            }
            if (!fname.empty()) {
                for (size_t i = 0; i < fs_list.size(); ++i) {
                    if (fs_list[i].name == fname) return static_cast<int>(i);
                }
            }
            return -1;
        };

        const std::string req_fid = (args.contains("folder_id") && args["folder_id"].is_string())
            ? trim_str(args["folder_id"].get<std::string>()) : "";
        const std::string req_fname = (args.contains("folder_name") && args["folder_name"].is_string())
            ? trim_str(args["folder_name"].get<std::string>()) : "";

        if (action == "create_folder") {
            if (req_fname.empty()) throw ToolError("folder_name is required for create_folder.");
            const auto aids = resolve_asset_ids(false);
            const std::string req_disk = (args.contains("disk_path") && args["disk_path"].is_string())
                ? trim_str(args["disk_path"].get<std::string>())
                : ((args.contains("diskPath") && args["diskPath"].is_string()) ? trim_str(args["diskPath"].get<std::string>()) : "");
            mutate([&](Project& q) {
                if (!q.folders.has_value()) q.folders = std::vector<MediaFolder>{};
                if (!aids.empty()) {
                    for (auto& existing : *q.folders) {
                        existing.asset_ids.erase(std::remove_if(existing.asset_ids.begin(), existing.asset_ids.end(),
                            [&](const std::string& id) { return std::find(aids.begin(), aids.end(), id) != aids.end(); }),
                            existing.asset_ids.end());
                    }
                }
                MediaFolder nf;
                nf.id = generate_uuid();
                nf.name = req_fname;
                nf.asset_ids = aids;
                if (!req_disk.empty()) nf.disk_path = req_disk;
                q.folders->push_back(std::move(nf));
            });
        } else if (action == "sync_folders") {
            not_in_draft();
            auto norm_path = [](std::string s) {
                for (char& ch : s) {
                    if (ch == '\\') ch = '/';
                    if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
                }
                return s;
            };
            size_t synced_folders = 0;
            size_t added_assets = 0;
            size_t attached_assets = 0;
            size_t removed_assets = 0;
            size_t preserved_in_use_assets = 0;
            size_t pruned_folders = 0;

            struct FolderSyncPlan {
                std::string folder_id;
                std::vector<MediaAsset> new_assets;
                std::vector<std::string> existing_attach_ids;
                std::set<std::string> dead_asset_ids;
            };
            std::vector<FolderSyncPlan> plans;

            const auto& cur_folders = p.folders.value_or(std::vector<MediaFolder>{});
            std::unordered_map<std::string, std::string> norm_to_asset_id;
            std::unordered_map<std::string, const MediaAsset*> id_to_asset;
            for (const auto& a : p.assets) {
                norm_to_asset_id[norm_path(a.path)] = a.id;
                id_to_asset[a.id] = &a;
            }

            constexpr int kMaxSyncDepth = 8;
            constexpr size_t kMaxSyncFiles = 5000;
            std::error_code ec;
            for (const auto& f : cur_folders) {
                if (!f.disk_path.has_value() || f.disk_path->empty()) continue;
                if (!req_fid.empty() && to_upper(f.id) != to_upper(req_fid)) continue;
                if (!req_fname.empty() && f.name != req_fname) continue;
                ++synced_folders;

                FolderSyncPlan fp;
                fp.folder_id = f.id;
                const fs::path dir_p = utf8_to_path(*f.disk_path);
                std::unordered_set<std::string> folder_existing_ids(f.asset_ids.begin(), f.asset_ids.end());

                // Detect removed files on disk among assets tracked in this folder.
                for (const auto& aid : f.asset_ids) {
                    auto ait = id_to_asset.find(aid);
                    if (ait == id_to_asset.end()) continue;
                    std::error_code ex_ec;
                    if (!fs::exists(utf8_to_path(ait->second->path), ex_ec)) {
                        fp.dead_asset_ids.insert(aid);
                    }
                }

                // Bounded, symlink-cycle-safe recursive scan of real filesystem directory.
                if (fs::exists(dir_p, ec) && fs::is_directory(dir_p, ec)) {
                    std::unordered_set<std::string> visited_dirs;
                    std::vector<std::pair<fs::path, int>> dir_stack;
                    size_t scanned_files = 0;
                    {
                        std::error_code cec;
                        const fs::path canon = fs::weakly_canonical(dir_p, cec);
                        visited_dirs.insert(norm_path(path_to_generic_utf8(cec ? dir_p : canon)));
                        dir_stack.push_back({dir_p, 0});
                    }
                    while (!dir_stack.empty() && scanned_files < kMaxSyncFiles) {
                        const auto [cur_dir, depth] = dir_stack.back();
                        dir_stack.pop_back();
                        std::error_code dir_ec;
                        for (auto it = fs::directory_iterator(
                                 cur_dir, fs::directory_options::skip_permission_denied, dir_ec);
                             !dir_ec && it != fs::directory_iterator() && scanned_files < kMaxSyncFiles;
                             it.increment(dir_ec)) {
                            std::error_code ent_ec;
                            if (it->is_directory(ent_ec) && !ent_ec) {
                                if (depth < kMaxSyncDepth) {
                                    std::error_code cec;
                                    const fs::path sub_canon = fs::weakly_canonical(it->path(), cec);
                                    const std::string sub_key = norm_path(path_to_generic_utf8(cec ? it->path() : sub_canon));
                                    if (visited_dirs.insert(sub_key).second) {
                                        dir_stack.push_back({it->path(), depth + 1});
                                    }
                                }
                                continue;
                            }
                            if (!it->is_regular_file(ent_ec) || ent_ec || !is_supported_media_ext(it->path())) continue;
                            ++scanned_files;
                            const std::string utf8_file = path_to_generic_utf8(it->path());
                            const std::string nkey = norm_path(utf8_file);
                            auto existing_it = norm_to_asset_id.find(nkey);
                            if (existing_it != norm_to_asset_id.end()) {
                                if (folder_existing_ids.insert(existing_it->second).second) {
                                    fp.existing_attach_ids.push_back(existing_it->second);
                                }
                                continue;
                            }
                            const auto pr = probe_media_file(utf8_file);
                            if (pr.ok) {
                                norm_to_asset_id[nkey] = pr.asset.id;
                                folder_existing_ids.insert(pr.asset.id);
                                fp.new_assets.push_back(pr.asset);
                            }
                        }
                    }
                }
                plans.push_back(std::move(fp));
            }

            mutate([&](Project& q) {
                std::set<std::string> all_dead;
                for (const auto& fp : plans) {
                    for (const auto& a : fp.new_assets) {
                        q.assets.push_back(a);
                        ++added_assets;
                    }
                    for (const auto& did : fp.dead_asset_ids) all_dead.insert(did);
                }

                // Always remove missing files from their synced folder membership, and attach existing/new assets.
                if (q.folders.has_value()) {
                    for (const auto& fp : plans) {
                        for (auto& f : *q.folders) {
                            if (f.id != fp.folder_id) continue;
                            if (!fp.dead_asset_ids.empty()) {
                                f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(),
                                    [&](const std::string& aid) { return fp.dead_asset_ids.count(aid) > 0; }),
                                    f.asset_ids.end());
                            }
                            for (const auto& eid : fp.existing_attach_ids) {
                                if (std::find(f.asset_ids.begin(), f.asset_ids.end(), eid) == f.asset_ids.end()) {
                                    f.asset_ids.push_back(eid);
                                    ++attached_assets;
                                }
                            }
                            for (const auto& a : fp.new_assets) {
                                if (std::find(f.asset_ids.begin(), f.asset_ids.end(), a.id) == f.asset_ids.end()) {
                                    f.asset_ids.push_back(a.id);
                                }
                            }
                        }
                    }
                }

                // Protect assets still referenced by timeline clips so sync never creates dangling clip.asset_id refs.
                if (!all_dead.empty()) {
                    std::unordered_set<std::string> in_use_assets;
                    for (const auto& c : q.clips) {
                        if (c.asset_id.has_value() && !c.asset_id->empty()) {
                            in_use_assets.insert(*c.asset_id);
                        }
                    }
                    std::set<std::string> removable_dead;
                    for (const auto& did : all_dead) {
                        if (in_use_assets.count(did) > 0) {
                            ++preserved_in_use_assets;
                        } else {
                            removable_dead.insert(did);
                        }
                    }
                    if (!removable_dead.empty()) {
                        const size_t before_a = q.assets.size();
                        q.assets.erase(std::remove_if(q.assets.begin(), q.assets.end(), [&](const MediaAsset& a) {
                            return removable_dead.count(a.id) > 0;
                        }), q.assets.end());
                        removed_assets = before_a - q.assets.size();
                        if (q.hidden_media.has_value()) {
                            q.hidden_media->erase(std::remove_if(q.hidden_media->begin(), q.hidden_media->end(), [&](const std::string& aid) {
                                return removable_dead.count(aid) > 0;
                            }), q.hidden_media->end());
                            if (q.hidden_media->empty()) q.hidden_media.reset();
                        }
                    }
                }
                pruned_folders = q.prune_folders();
            });

            const Project& cur = active.project();
            nlohmann::json folders_j = nlohmann::json::array();
            if (cur.folders.has_value()) {
                for (const auto& f : *cur.folders) {
                    nlohmann::json fj = {{"id", f.id}, {"name", f.name}, {"assetIDs", f.asset_ids}};
                    if (f.disk_path.has_value()) fj["diskPath"] = *f.disk_path;
                    folders_j.push_back(std::move(fj));
                }
            }
            nlohmann::json hidden_j = nlohmann::json::array();
            if (cur.hidden_media.has_value()) {
                for (const auto& id : *cur.hidden_media) hidden_j.push_back(id);
            }
            return json_content({
                {"synced_folders", synced_folders},
                {"added_assets", added_assets},
                {"attached_assets", attached_assets},
                {"removed_assets", removed_assets},
                {"preserved_in_use_assets", preserved_in_use_assets},
                {"pruned_folders", pruned_folders},
                {"folders", folders_j},
                {"hidden_media", hidden_j}
            });
        } else if (action == "rename_folder") {
            if (req_fid.empty()) throw ToolError("folder_id is required for rename_folder.");
            if (req_fname.empty()) throw ToolError("folder_name is required for rename_folder.");
            const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
            const int idx = find_folder_idx(cur_fs, req_fid, "");
            if (idx < 0) throw ToolError("No folder with id " + req_fid + ".");
            mutate([&](Project& q) {
                if (q.folders.has_value() && static_cast<size_t>(idx) < q.folders->size()) {
                    (*q.folders)[static_cast<size_t>(idx)].name = req_fname;
                }
            });
        } else if (action == "delete_folder") {
            if (req_fid.empty() && req_fname.empty()) throw ToolError("folder_id or folder_name is required for delete_folder.");
            const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
            const int idx = find_folder_idx(cur_fs, req_fid, req_fname);
            if (idx < 0) throw ToolError("Folder not found.");
            mutate([&](Project& q) {
                if (q.folders.has_value() && static_cast<size_t>(idx) < q.folders->size()) {
                    q.folders->erase(q.folders->begin() + idx);
                    if (q.folders->empty()) q.folders.reset();
                }
            });
        } else if (action == "move_to_folder") {
            const auto aids = resolve_asset_ids(true);
            const bool to_root = req_fid.empty() && req_fname.empty();
            int target_idx = -1;
            if (!to_root) {
                const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
                target_idx = find_folder_idx(cur_fs, req_fid, req_fname);
                if (target_idx < 0) throw ToolError("Target folder not found.");
            }
            mutate([&](Project& q) {
                if (!q.folders.has_value()) return;
                for (auto& f : *q.folders) {
                    f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(),
                        [&](const std::string& id) { return std::find(aids.begin(), aids.end(), id) != aids.end(); }),
                        f.asset_ids.end());
                }
                if (!to_root && target_idx >= 0 && static_cast<size_t>(target_idx) < q.folders->size()) {
                    auto& dst = (*q.folders)[static_cast<size_t>(target_idx)].asset_ids;
                    for (const auto& id : aids) {
                        if (std::find(dst.begin(), dst.end(), id) == dst.end()) dst.push_back(id);
                    }
                }
            });
        } else if (action == "hide") {
            const auto aids = resolve_asset_ids(true);
            mutate([&](Project& q) {
                if (!q.hidden_media.has_value()) q.hidden_media = std::vector<std::string>{};
                for (const auto& id : aids) {
                    if (std::find(q.hidden_media->begin(), q.hidden_media->end(), id) == q.hidden_media->end()) {
                        q.hidden_media->push_back(id);
                    }
                }
            });
        } else if (action == "unhide") {
            const auto aids = resolve_asset_ids(true);
            mutate([&](Project& q) {
                if (!q.hidden_media.has_value()) return;
                q.hidden_media->erase(std::remove_if(q.hidden_media->begin(), q.hidden_media->end(),
                    [&](const std::string& id) { return std::find(aids.begin(), aids.end(), id) != aids.end(); }),
                    q.hidden_media->end());
                if (q.hidden_media->empty()) q.hidden_media.reset();
            });
        } else if (action == "watch_disk" || action == "unwatch_disk" || action == "list_watched") {
            const std::string req_disk = (args.contains("disk_path") && args["disk_path"].is_string())
                ? trim_str(args["disk_path"].get<std::string>())
                : ((args.contains("diskPath") && args["diskPath"].is_string()) ? trim_str(args["diskPath"].get<std::string>()) : "");

            auto build_watched_json = [&](const Project& pr) -> nlohmann::json {
                nlohmann::json w = nlohmann::json::array();
                if (pr.folders.has_value()) {
                    for (const auto& f : *pr.folders) {
                        if (!f.disk_path.has_value() || f.disk_path->empty()) continue;
                        const bool is_watching = (unwatched_folders_.count(f.id) == 0);
                        w.push_back({
                            {"folder_id", f.id},
                            {"folder_name", f.name},
                            {"disk_path", *f.disk_path},
                            {"watching", is_watching},
                            {"asset_count", f.asset_ids.size()}
                        });
                    }
                }
                return w;
            };

            if (action == "list_watched") {
                const auto w = build_watched_json(p);
                size_t active_w = 0;
                for (const auto& item : w) if (item.value("watching", false)) ++active_w;
                return json_content({
                    {"action", "list_watched"},
                    {"active_count", active_w},
                    {"watched", w}
                });
            }

            const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
            int idx = find_folder_idx(cur_fs, req_fid, req_fname);
            if (idx < 0 && !req_disk.empty()) {
                for (size_t i = 0; i < cur_fs.size(); ++i) {
                    if (cur_fs[i].disk_path.has_value() && *cur_fs[i].disk_path == req_disk) {
                        idx = static_cast<int>(i);
                        break;
                    }
                }
            }

            std::string target_fid;
            std::string target_disk = req_disk;
            bool unwatched_all = false;
            if (action == "watch_disk") {
                not_in_draft();
                if (idx >= 0) {
                    target_fid = cur_fs[static_cast<size_t>(idx)].id;
                    if (target_disk.empty() && cur_fs[static_cast<size_t>(idx)].disk_path.has_value()) {
                        target_disk = *cur_fs[static_cast<size_t>(idx)].disk_path;
                    }
                    if (target_disk.empty()) throw ToolError("disk_path is required for watch_disk when folder has no diskPath.");
                    std::error_code ec;
                    const fs::path dp = utf8_to_path(target_disk);
                    if (!fs::exists(dp, ec) || !fs::is_directory(dp, ec)) {
                        throw ToolError("watch_disk directory does not exist: " + target_disk);
                    }
                    const fs::path canon = fs::weakly_canonical(dp, ec);
                    const std::string norm_disk = path_to_generic_utf8(ec ? dp : canon);
                    mutate([&](Project& q) {
                        if (q.folders.has_value() && static_cast<size_t>(idx) < q.folders->size()) {
                            (*q.folders)[static_cast<size_t>(idx)].disk_path = norm_disk;
                        }
                    });
                    target_disk = norm_disk;
                    unwatched_folders_.erase(target_fid);
                } else {
                    if (target_disk.empty()) throw ToolError("folder_id, folder_name or disk_path is required for watch_disk.");
                    std::error_code ec;
                    const fs::path dp = utf8_to_path(target_disk);
                    if (!fs::exists(dp, ec) || !fs::is_directory(dp, ec)) {
                        throw ToolError("watch_disk directory does not exist: " + target_disk);
                    }
                    const fs::path canon = fs::weakly_canonical(dp, ec);
                    const std::string norm_disk = path_to_generic_utf8(ec ? dp : canon);
                    const std::string fname = !req_fname.empty() ? req_fname
                        : (!dp.filename().empty() ? path_to_utf8(dp.filename()) : "Watched Folder");
                    target_fid = generate_uuid();
                    mutate([&](Project& q) {
                        if (!q.folders.has_value()) q.folders = std::vector<MediaFolder>{};
                        MediaFolder nf;
                        nf.id = target_fid;
                        nf.name = fname;
                        nf.disk_path = norm_disk;
                        q.folders->push_back(std::move(nf));
                    });
                    target_disk = norm_disk;
                    unwatched_folders_.erase(target_fid);
                }
            } else { // unwatch_disk
                not_in_draft();
                if (args.value("all", false)) {
                    for (const auto& f : cur_fs) {
                        if (f.disk_path.has_value() && !f.disk_path->empty()) {
                            unwatched_folders_.insert(f.id);
                        }
                    }
                    unwatched_all = true;
                } else {
                    if (idx < 0) throw ToolError("No matching watched folder found for unwatch_disk.");
                    target_fid = cur_fs[static_cast<size_t>(idx)].id;
                    if (cur_fs[static_cast<size_t>(idx)].disk_path.has_value()) {
                        target_disk = *cur_fs[static_cast<size_t>(idx)].disk_path;
                    }
                    unwatched_folders_.insert(target_fid);
                }
            }

            const Project& cur = active.project();
            nlohmann::json wresp = {
                {"action", action},
                {"ok", true},
                {"folder_id", target_fid},
                {"disk_path", target_disk},
                {"watching", action == "watch_disk"},
                {"watched", build_watched_json(cur)}
            };
            if (unwatched_all) wresp["unwatched_all"] = true;
            return json_content(wresp);
        } else {
            throw ToolError("action is create_folder, rename_folder, delete_folder, move_to_folder, hide, unhide, sync_folders, watch_disk, unwatch_disk or list_watched.");
        }

        const Project& cur = active.project();
        nlohmann::json folders_j = nlohmann::json::array();
        if (cur.folders.has_value()) {
            for (const auto& f : *cur.folders) {
                nlohmann::json fj = {{"id", f.id}, {"name", f.name}, {"assetIDs", f.asset_ids}};
                if (f.disk_path.has_value()) fj["diskPath"] = *f.disk_path;
                folders_j.push_back(std::move(fj));
            }
        }
        nlohmann::json hidden_j = nlohmann::json::array();
        if (cur.hidden_media.has_value()) {
            for (const auto& id : *cur.hidden_media) hidden_j.push_back(id);
        }
        return json_content({{"folders", folders_j}, {"hidden_media", hidden_j}});
    }

    // ---- 58. remove_silences ----
    if (name == "remove_silences") {
        SilenceCutOptions opts;
        if (args.contains("clip_id") && args["clip_id"].is_string()) {
            const auto& c = find_clip_arg(args, p);
            opts.clip_id = c.id;
        }
        if (args.contains("track") && args["track"].is_string() && !trim_str(args["track"].get<std::string>()).empty()) {
            const std::string tn = to_upper(trim_str(args["track"].get<std::string>()));
            const TrackKind tk = (!tn.empty() && tn[0] == 'A') ? TrackKind::Audio : TrackKind::Video;
            opts.track_id = resolve_track_id(tn, p, tk);
        }
        if (auto v = opt_num(args, "threshold_db")) opts.threshold_db = std::clamp(*v, -90.0, -3.0);
        if (auto v = opt_num(args, "min_silence_sec")) opts.min_silence_sec = std::clamp(*v, 0.05, 30.0);
        if (auto v = opt_num(args, "padding_sec")) opts.padding_sec = std::clamp(*v, 0.0, 2.0);
        opts.dry_run = args.value("dry_run", false);

        SilenceCutReport rep;
        if (opts.dry_run) {
            Project copy = p;
            rep = remove_silences_in_project(copy, opts);
        } else {
            mutate([&](Project& q) {
                rep = remove_silences_in_project(q, opts);
            });
        }

        nlohmann::json sils = nlohmann::json::array();
        for (const auto& s : rep.silences) {
            sils.push_back({
                {"start", round3(s.start)},
                {"end", round3(s.end)},
                {"duration", round3(s.duration)},
                {"avg_db", std::round(s.avg_db * 100.0) / 100.0}
            });
        }
        return json_content({
            {"dry_run", rep.dry_run},
            {"threshold_db", round3(rep.threshold_db)},
            {"min_silence_sec", round3(rep.min_silence_sec)},
            {"padding_sec", round3(rep.padding_sec)},
            {"vad_backend", rep.vad_backend},
            {"clips_processed", rep.clips_processed},
            {"segments_removed", rep.segments_removed},
            {"removed_seconds", round3(rep.removed_seconds)},
            {"silences", sils}
        });
    }

    // ---- 62. project_health_check ----
    if (name == "project_health_check") {
        HealthCheckOptions opts;
        opts.auto_fix = args.value("auto_fix", false);
        opts.prune_unused_media = args.value("prune_unused_media", false);
        opts.check_loudness = args.value("check_loudness", false);
        if (args.contains("fix_codes") && args["fix_codes"].is_array()) {
            for (const auto& fc : args["fix_codes"]) {
                if (fc.is_string()) opts.fix_codes.insert(to_upper(trim_str(fc.get<std::string>())));
            }
        }

        if (opts.check_loudness && p.duration() > 0.05) {
            AudioMixerCore mixer;
            mixer.set_project(p);
            std::set<std::string> used_ids;
            for (const auto& c : p.clips) {
                if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                    used_ids.insert(*c.asset_id);
                }
            }
            for (const auto& a : p.assets) {
                if (!used_ids.count(a.id)) continue;
                if (!a.has_audio && a.kind != MediaKind::Audio) continue;
                auto pcm = decode_audio_48k_stereo(a.playable_path.value_or(a.path), 300.0);
                if (!pcm.empty()) mixer.register_pcm_asset(a.id, std::move(pcm));
            }
            const double span = std::min(p.duration(), 300.0);
            const int64_t total_samples = static_cast<int64_t>(std::llround(span * AudioMixerCore::kSampleRate));
            if (total_samples > 0) {
                std::vector<float> buf(static_cast<size_t>(total_samples) * 2, 0.0f);
                constexpr int64_t kChunk = 8192;
                for (int64_t off = 0; off < total_samples; off += kChunk) {
                    const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, total_samples - off));
                    mixer.render_block(off, buf.data() + static_cast<size_t>(off) * 2, n);
                }
                const auto lu = measure_loudness_bs1770(buf.data(), static_cast<size_t>(total_samples));
                if (lu.valid) {
                    opts.measured_lufs = lu.lufs;
                    opts.measured_true_peak_dbtp = lu.true_peak_dbtp;
                }
            }
        }

        HealthCheckReport rep;
        const bool wants_fix = opts.auto_fix || !opts.fix_codes.empty() || opts.prune_unused_media;
        if (!wants_fix) {
            Project copy = p;
            rep = run_project_health_check(copy, opts);
        } else {
            mutate([&](Project& q) {
                rep = run_project_health_check(q, opts);
            });
        }
        nlohmann::json out = rep.to_json();
        const std::string scope = to_lower(trim_str(args.value("scope", "edit")));
        if (scope == "all") {
            auto& sm = ensure_studio_mcp_locked();
            const auto ds_res = sm.call_tool("lint_h3_prompt", {
                {"scope", "project"},
                {"tier", args.value("tier", "draft")}
            });
            if (!ds_res.value("isError", false) && ds_res.contains("content") &&
                ds_res["content"].is_array() && !ds_res["content"].empty()) {
                try {
                    out["studio_audit"] = nlohmann::json::parse(ds_res["content"][0].value("text", "{}"));
                } catch (...) {}
            }
        }
        return json_content(out);
    }

    // ---- 63. relink_media ----
    if (name == "relink_media") {
        const std::string asset_q = trim_str(args.value("asset_id", ""));
        const std::string new_path_str = trim_str(args.value("new_path", ""));
        const std::string search_dir_str = trim_str(args.value("search_dir", ""));
        if (new_path_str.empty() && search_dir_str.empty()) {
            throw ToolError("Provide either (asset_id + new_path) or search_dir.");
        }

        std::error_code ec;
        nlohmann::json relinked = nlohmann::json::array();
        nlohmann::json still_missing = nlohmann::json::array();

        if (!new_path_str.empty()) {
            if (asset_q.empty()) throw ToolError("asset_id is required when specifying new_path.");
            const auto& target_a = find_asset_arg(args, p);
            const fs::path np = utf8_to_path(new_path_str);
            if (!fs::exists(np, ec) || !fs::is_regular_file(np, ec)) {
                throw ToolError("Target file does not exist: " + new_path_str);
            }
            const std::string canonical = path_to_generic_utf8(fs::weakly_canonical(np, ec));
            const auto pr = probe_media_file(canonical);
            const std::string aid = target_a.id;
            mutate([&](Project& q) {
                for (auto& a : q.assets) {
                    if (a.id != aid) continue;
                    a.path = canonical;
                    a.playable_path.reset();
                    a.name = path_to_utf8(np.filename());
                    if (pr.ok) {
                        a.duration = pr.asset.duration;
                        a.width = pr.asset.width;
                        a.height = pr.asset.height;
                        a.fps = pr.asset.fps;
                        a.has_audio = pr.asset.has_audio;
                        a.kind = pr.asset.kind;
                    }
                    break;
                }
            });
            relinked.push_back({{"id", aid}, {"new_path", canonical}});
        } else {
            const fs::path sdir = utf8_to_path(search_dir_str);
            if (!fs::exists(sdir, ec) || !fs::is_directory(sdir, ec)) {
                throw ToolError("search_dir is not an existing directory: " + search_dir_str);
            }
            // Build lowercase filename -> full path map (bounded depth scan).
            std::unordered_map<std::string, fs::path> index;
            for (const auto& entry : fs::recursive_directory_iterator(sdir, fs::directory_options::skip_permission_denied, ec)) {
                if (entry.is_regular_file(ec)) {
                    const std::string key = to_lower(path_to_utf8(entry.path().filename()));
                    if (!index.count(key)) index.emplace(key, entry.path());
                }
            }
            std::vector<std::pair<std::string, std::string>> matches;
            for (const auto& a : p.assets) {
                const fs::path cur_p = utf8_to_path(a.playable_path.value_or(a.path));
                if (fs::exists(cur_p, ec)) continue;
                const std::string fname_key = to_lower(a.name.empty() ? path_to_utf8(cur_p.filename()) : a.name);
                auto it = index.find(fname_key);
                if (it != index.end()) {
                    matches.emplace_back(a.id, path_to_generic_utf8(fs::weakly_canonical(it->second, ec)));
                } else {
                    still_missing.push_back({{"id", a.id}, {"name", a.name}, {"old_path", a.path}});
                }
            }
            if (!matches.empty()) {
                mutate([&](Project& q) {
                    for (const auto& [aid, found_path] : matches) {
                        const auto pr = probe_media_file(found_path);
                        for (auto& a : q.assets) {
                            if (a.id != aid) continue;
                            a.path = found_path;
                            a.playable_path.reset();
                            if (pr.ok) {
                                a.duration = pr.asset.duration;
                                a.width = pr.asset.width;
                                a.height = pr.asset.height;
                                a.fps = pr.asset.fps;
                                a.has_audio = pr.asset.has_audio;
                            }
                            break;
                        }
                    }
                });
                for (const auto& [aid, found_path] : matches) {
                    relinked.push_back({{"id", aid}, {"new_path", found_path}});
                }
            }
        }
        return json_content({
            {"relinked_count", relinked.size()},
            {"relinked", relinked},
            {"still_missing", still_missing}
        });
    }

    // ---- 64. transcribe_media ----
    if (name == "transcribe_media") {
        std::string target_asset_id;
        std::string target_file;
        if (args.contains("asset_id") && args["asset_id"].is_string() && !trim_str(args["asset_id"].get<std::string>()).empty()) {
            const auto& a = find_asset_arg(args, p);
            target_asset_id = a.id;
            target_file = a.playable_path.value_or(a.path);
        } else if (args.contains("clip_id") && args["clip_id"].is_string() && !trim_str(args["clip_id"].get<std::string>()).empty()) {
            const auto& c = find_clip_arg(args, p);
            if (!c.asset_id.has_value()) throw ToolError("That clip does not reference a media file.");
            const auto* a = p.find_asset(*c.asset_id);
            if (!a) throw ToolError("Referenced media asset not found.");
            target_asset_id = a->id;
            target_file = a->playable_path.value_or(a->path);
        } else {
            // Auto-pick first audio-bearing asset used on timeline, or first audio-bearing library asset.
            for (const auto& c : p.clips) {
                if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                    if (const auto* a = p.find_asset(*c.asset_id); a && (a->has_audio || a->kind == MediaKind::Audio)) {
                        target_asset_id = a->id;
                        target_file = a->playable_path.value_or(a->path);
                        break;
                    }
                }
            }
            if (target_file.empty()) {
                for (const auto& a : p.assets) {
                    if (a.has_audio || a.kind == MediaKind::Audio) {
                        target_asset_id = a.id;
                        target_file = a.playable_path.value_or(a.path);
                        break;
                    }
                }
            }
            if (target_file.empty()) throw ToolError("Provide asset_id or clip_id with audio to transcribe.");
        }

        AsrOptions aopts;
        aopts.language = args.value("language", "auto");
        aopts.whisper_bin = args.value("whisper_bin", "");
        aopts.model_path = args.value("model_path", "");
        aopts.force = args.value("force", false);
        aopts.vad_fallback = args.value("vad_fallback", true);
        const bool one_click_styled = args.value("one_click_styled", false);
        const bool apply_caps = one_click_styled || args.value("apply_to_captions", true);
        const bool dynamic_sync = args.value("dynamic_sync", false);
        const int max_chars = args.value("max_chars_per_line", 36);
        const bool replace_existing = args.value("replace_existing", true);
        std::string style_preset_used;
        if (one_click_styled) {
            const std::string requested_preset = (args.contains("preset") && args["preset"].is_string() && !trim_str(args["preset"].get<std::string>()).empty())
                ? trim_str(args["preset"].get<std::string>())
                : "tiktok_pop";
            if (!CaptionStyle::is_known_preset(to_lower(requested_preset))) {
                throw ToolError("Unknown caption preset '" + requested_preset + "'.");
            }
            style_preset_used = to_lower(requested_preset);
        }

        const auto tres = transcribe_media_offline(target_file, aopts);
        int cues_written = 0;
        if (tres.ok && !tres.transcript.empty() && apply_caps) {
            mutate([&](Project& q) {
                if (dynamic_sync) {
                    // Bind dynamically to clip(s) without static overrides so move/trim/speed/remove_silences stay 100% synced!
                    CaptionTrack ct = q.captions.value_or(CaptionTrack{});
                    ct.hidden = false;
                    if (replace_existing) ct.overrides.clear();
                    q.captions = std::move(ct);
                    for (auto& c : q.clips) {
                        if (c.asset_id.has_value() && *c.asset_id == target_asset_id &&
                            (c.kind == ClipKind::Video || c.kind == ClipKind::Audio)) {
                            c.captioned = true;
                        }
                    }
                    cues_written = static_cast<int>(collect_project_export_cues(q, false).size());
                } else {
                    cues_written = apply_transcript_to_captions(q, target_asset_id, tres.transcript, max_chars, replace_existing);
                }
                if (one_click_styled && q.captions.has_value()) {
                    q.captions->hidden = false;
                    apply_caption_preset_style_defaults(q.captions->style, style_preset_used);
                }
            });
        }
        nlohmann::json words_j = nlohmann::json::array();
        for (size_t i = 0; i < std::min<size_t>(tres.transcript.words.size(), 200); ++i) {
            const auto& w = tres.transcript.words[i];
            nlohmann::json wj = {{"start", round3(w.start)}, {"end", round3(w.end)}, {"text", w.text}};
            if (w.speaker.has_value() && !w.speaker->empty()) wj["speaker"] = *w.speaker;
            words_j.push_back(std::move(wj));
        }
        nlohmann::json resp = {
            {"ok", tres.ok},
            {"status", tres.status},
            {"backend", tres.backend},
            {"vad_backend", tres.vad_backend},
            {"model_used", tres.model_used},
            {"note", tres.note},
            {"asset_id", target_asset_id},
            {"language", tres.transcript.language},
            {"word_count", tres.transcript.words.size()},
            {"cues_written", cues_written},
            {"dynamic_sync", dynamic_sync},
            {"full_text", tres.transcript.full_text()},
            {"words", words_j}
        };
        if (one_click_styled) {
            resp["one_click_styled"] = true;
            resp["preset"] = style_preset_used;
        }
        return json_content(resp);
    }

    // ---- 66. model_manager ----
    if (name == "model_manager") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action.empty()) {
            throw ToolError("action is list, status, activate, register_local, delete, download, download_bundle, list_downloads, pause_download, resume_download, cancel_download, clear_downloads, set_ep, set_mirror, set_onnx_runtime, set_sherpa_onnx_runtime or open_folder.");
        }

        auto build_status_json = []() -> nlohmann::json {
            const auto snap = load_model_registry();
            const auto& catalog = builtin_model_catalog();
            nlohmann::json models_arr = nlohmann::json::array();
            uint64_t total_bytes = 0;
            for (const auto& spec : catalog) {
                auto iit = snap.installed.find(spec.id);
                const bool is_inst = (iit != snap.installed.end());
                auto ait = snap.active.find(spec.kind);
                const bool is_act = (ait != snap.active.end() && ait->second == spec.id);
                if (is_inst) total_bytes += iit->second.bytes;
                nlohmann::json bf_arr = nlohmann::json::array();
                for (const auto& bf : spec.bundle_files) {
                    bf_arr.push_back({
                        {"filename", bf.filename},
                        {"hf_path", bf.hf_path},
                        {"approx_bytes", bf.approx_bytes},
                        {"sha256", bf.sha256}
                    });
                }
                const bool is_bundle = !spec.bundle_files.empty();
                nlohmann::json item = {
                    {"id", spec.id},
                    {"kind", spec.kind},
                    {"filename", spec.filename},
                    {"display_name", spec.display_name},
                    {"approx_bytes", spec.approx_bytes},
                    {"recommended", spec.recommended},
                    {"license", spec.license},
                    {"license_url", spec.license_url},
                    {"is_bundle", is_bundle},
                    {"bundle_files", std::move(bf_arr)},
                    {"installed", is_inst},
                    {"active", is_act}
                };
                if (is_inst) {
                    item["path"] = iit->second.path;
                    item["bytes"] = iit->second.bytes;
                    item["sha256"] = iit->second.sha256;
                    item["installedAt"] = iit->second.installed_at;
                }
                models_arr.push_back(std::move(item));
            }
            nlohmann::json active_j = {
                {"sherpa_asr", ""},
                {"whisper", ""},
                {"face_onnx", ""},
                {"vision_onnx", ""},
                {"aesthetic_onnx", ""},
                {"vad_onnx", ""},
                {"matting_onnx", ""},
                {"interactive_matte_onnx", ""},
                {"stem_onnx", ""},
                {"tts_onnx", ""},
                {"tts_clone_onnx", ""}
            };
            for (const auto& [k, v] : snap.active) active_j[k] = v;

            const auto vrouting = probe_vision_model_routing();
            const auto sherpa_st = get_sherpa_onnx_status();
            const std::string last_ep = get_last_onnx_session_ep();
            const auto& ort = vrouting.onnx_runtime;
            nlohmann::json providers_arr = nlohmann::json::array();
            for (const auto& pv : ort.available_providers) providers_arr.push_back(pv);

            nlohmann::json ort_camel = {
                {"available", ort.available},
                {"path", ort.path},
                {"apiVersion", ort.api_version},
                {"version", ort.version_string},
                {"versionString", ort.version_string},
                {"executionProvider", ort.execution_provider},
                {"epPreference", ort.ep_preference},
                {"dmlAvailable", ort.dml_available},
                {"cudaAvailable", ort.cuda_available},
                {"availableProviders", providers_arr},
                {"lastSessionEp", last_ep}
            };
            nlohmann::json ort_snake = {
                {"available", ort.available},
                {"path", ort.path},
                {"api_version", ort.api_version},
                {"version", ort.version_string},
                {"version_string", ort.version_string},
                {"execution_provider", ort.execution_provider},
                {"ep_preference", ort.ep_preference},
                {"dml_available", ort.dml_available},
                {"cuda_available", ort.cuda_available},
                {"available_providers", std::move(providers_arr)},
                {"last_session_ep", last_ep}
            };

            return {
                {"version", snap.version},
                {"mirror", snap.mirror},
                {"models_dir", snap.models_dir},
                {"registry_path", snap.registry_path},
                {"onnx_runtime_available", vrouting.onnx_runtime_loaded},
                {"onnxRuntime", std::move(ort_camel)},
                {"onnx_runtime", std::move(ort_snake)},
                {"sherpa_onnx_available", sherpa_st.available},
                {"sherpaOnnx", {
                    {"available", sherpa_st.available},
                    {"path", sherpa_st.path},
                    {"version", sherpa_st.version_string}
                }},
                {"vision_model_source", vrouting.model_source},
                {"total_bytes", total_bytes},
                {"installed_count", snap.installed.size()},
                {"models_license_notice", "Optional third-party AI weights are downloaded on demand by the user and governed by their respective upstream licenses, separate from DirectCut's software license."},
                {"active", active_j},
                {"models", models_arr}
            };
        };

        if (action == "list" || action == "status") {
            return json_content(build_status_json());
        }

        if (action == "set_ep") {
            not_in_draft();
            std::string ep_pref;
            if (args.contains("execution_provider") && args["execution_provider"].is_string()) {
                ep_pref = to_lower(trim_str(args["execution_provider"].get<std::string>()));
            } else if (args.contains("executionProvider") && args["executionProvider"].is_string()) {
                ep_pref = to_lower(trim_str(args["executionProvider"].get<std::string>()));
            } else if (args.contains("ep") && args["ep"].is_string()) {
                ep_pref = to_lower(trim_str(args["ep"].get<std::string>()));
            }
            if (ep_pref == "dml") ep_pref = "directml";
            if (ep_pref != "auto" && ep_pref != "directml" && ep_pref != "cuda" && ep_pref != "cpu") {
                throw ToolError("execution_provider must be \"auto\", \"directml\", \"cuda\" or \"cpu\".");
            }
            set_onnx_execution_provider_preference(ep_pref);
            const auto st = get_onnx_runtime_status();
            const std::string last_ep = get_last_onnx_session_ep();
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["available"] = st.available;
            resp["path"] = st.path;
            resp["api_version"] = st.api_version;
            resp["version_string"] = st.version_string;
            resp["execution_provider"] = st.execution_provider;
            resp["ep_preference"] = st.ep_preference;
            resp["dml_available"] = st.dml_available;
            resp["cuda_available"] = st.cuda_available;
            resp["available_providers"] = st.available_providers;
            resp["last_session_ep"] = last_ep;
            return json_content(resp);
        }

        if (action == "set_mirror") {
            not_in_draft();
            const std::string mirror = to_lower(trim_str(args.value("mirror", "")));
            if (mirror != "official" && mirror != "hf-mirror") {
                throw ToolError("mirror must be \"official\" or \"hf-mirror\".");
            }
            const auto r = set_model_registry_mirror(mirror);
            if (!r.ok) throw ToolError(r.error);
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["mirror"] = mirror;
            return json_content(resp);
        }

        if (action == "set_onnx_runtime") {
            not_in_draft();
            if (!args.contains("dll_path") || !args["dll_path"].is_string()) {
                throw ToolError("dll_path string is required for set_onnx_runtime (pass empty string to restore auto-probe).");
            }
            const std::string dll_path = trim_str(args["dll_path"].get<std::string>());
            const auto prev_ort = get_onnx_runtime_status();
            std::string want_norm;
            if (!dll_path.empty()) {
                std::error_code ec;
                const fs::path p_dll = utf8_to_path(dll_path);
                if (!fs::exists(p_dll, ec) || !fs::is_regular_file(p_dll, ec)) {
                    throw ToolError("ONNX Runtime library file not found: " + dll_path);
                }
                const fs::path canon = fs::weakly_canonical(p_dll, ec);
                want_norm = to_lower(path_to_generic_utf8(ec ? p_dll : canon));
            }
            set_onnx_runtime_dll_override(dll_path);
            if (!dll_path.empty()) {
                const auto after_ort = get_onnx_runtime_status();
                std::error_code ec2;
                const fs::path loaded_p = utf8_to_path(after_ort.path);
                const fs::path loaded_canon = after_ort.path.empty() ? fs::path{} : fs::weakly_canonical(loaded_p, ec2);
                const std::string loaded_norm = after_ort.path.empty() ? std::string{} : to_lower(path_to_generic_utf8(ec2 ? loaded_p : loaded_canon));
                if (!after_ort.available || loaded_norm != want_norm) {
                    set_onnx_runtime_dll_override(prev_ort.available ? prev_ort.path : std::string{});
                    throw ToolError("Failed to load ONNX Runtime library from " + dll_path +
                                    " (invalid shared library or missing OrtGetApiBase symbol).");
                }
            }
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["dll_path"] = dll_path;
            return json_content(resp);
        }

        if (action == "open_folder") {
            const std::string mdir = models_cache_dir();
            std::error_code ec;
            fs::create_directories(utf8_to_path(mdir), ec);
            bool opened = false;
            const bool open_os = args.value("open_os", false) && !args.value("dry_run", false);
#ifdef _WIN32
            if (open_os) {
                const std::wstring wdir = utf8_to_path(mdir).wstring();
                const HINSTANCE hi = ShellExecuteW(nullptr, L"open", wdir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                opened = reinterpret_cast<intptr_t>(hi) > 32;
            }
#else
            (void)open_os;
#endif
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["path"] = mdir;
            resp["exists"] = fs::exists(utf8_to_path(mdir), ec);
            resp["opened"] = opened;
            return json_content(resp);
        }

        if (action == "set_sherpa_onnx_runtime") {
            not_in_draft();
            if (!args.contains("dll_path") || !args["dll_path"].is_string()) {
                throw ToolError("dll_path string is required for set_sherpa_onnx_runtime (pass empty string to restore auto-probe).");
            }
            const std::string dll_path = trim_str(args["dll_path"].get<std::string>());
            const auto prev_sh = get_sherpa_onnx_status();
            std::string want_norm;
            if (!dll_path.empty()) {
                std::error_code ec;
                const fs::path p_dll = utf8_to_path(dll_path);
                if (!fs::exists(p_dll, ec) || !fs::is_regular_file(p_dll, ec)) {
                    throw ToolError("sherpa-onnx C-API library file not found: " + dll_path);
                }
                const fs::path canon = fs::weakly_canonical(p_dll, ec);
                want_norm = to_lower(path_to_generic_utf8(ec ? p_dll : canon));
            }
            set_sherpa_onnx_dll_override(dll_path);
            if (!dll_path.empty()) {
                const auto after_sh = get_sherpa_onnx_status();
                std::error_code ec2;
                const fs::path loaded_p = utf8_to_path(after_sh.path);
                const fs::path loaded_canon = after_sh.path.empty() ? fs::path{} : fs::weakly_canonical(loaded_p, ec2);
                const std::string loaded_norm = after_sh.path.empty() ? std::string{} : to_lower(path_to_generic_utf8(ec2 ? loaded_p : loaded_canon));
                if (!after_sh.available || loaded_norm != want_norm) {
                    set_sherpa_onnx_dll_override(prev_sh.available ? prev_sh.path : std::string{});
                    throw ToolError("Failed to load sherpa-onnx C-API library from " + dll_path +
                                    " (invalid shared library or missing SherpaOnnxCreateOfflineRecognizer symbol).");
                }
            }
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["dll_path"] = dll_path;
            return json_content(resp);
        }

        if (action == "list_downloads" || action == "pause_download" || action == "resume_download" ||
            action == "cancel_download" || action == "clear_downloads") {
            const fs::path mdir = utf8_to_path(models_cache_dir());
            const fs::path qpath = mdir / "download-queue.json";
            nlohmann::json queue = {
                {"schemaVersion", 1},
                {"activeCount", 0},
                {"queuedCount", 0},
                {"pausedCount", 0},
                {"failedCount", 0},
                {"completedCount", 0},
                {"totalBytes", 0},
                {"downloadedBytes", 0},
                {"aggregateSpeedBytesPerSec", 0},
                {"tasks", nlohmann::json::array()}
            };
            std::error_code ec;
            if (fs::exists(qpath, ec)) {
                std::ifstream ifs(qpath, std::ios::binary);
                if (ifs) {
                    try {
                        nlohmann::json loaded = nlohmann::json::parse(ifs);
                        if (loaded.is_object() && loaded.contains("tasks") && loaded["tasks"].is_array()) {
                            queue = std::move(loaded);
                        }
                    } catch (...) {
                    }
                }
            }
            const std::string target_id = trim_str(args.value("task_id", args.value("model_id", "")));
            int affected = 0;
            if (action == "pause_download" || action == "resume_download" || action == "cancel_download" || action == "clear_downloads") {
                nlohmann::json next_tasks = nlohmann::json::array();
                for (auto& t : queue["tasks"]) {
                    if (!t.is_object()) continue;
                    const std::string tid = t.value("id", "");
                    const std::string mid = t.value("modelId", "");
                    const std::string st = t.value("state", "");
                    const bool match = target_id.empty() || tid == target_id || mid == target_id || tid == ("local_model:" + target_id);
                    if (action == "clear_downloads") {
                        if (st == "completed" || st == "cancelled" || st == "failed") {
                            ++affected;
                            continue;
                        }
                        next_tasks.push_back(t);
                        continue;
                    }
                    if (match) {
                        if (action == "pause_download" && (st == "downloading" || st == "queued" || st == "verifying")) {
                            t["state"] = "paused";
                            t["speedBytesPerSec"] = 0;
                            ++affected;
                        } else if (action == "resume_download" && (st == "paused" || st == "failed")) {
                            t["state"] = "queued";
                            ++affected;
                        } else if (action == "cancel_download" && st != "completed" && st != "cancelled") {
                            t["state"] = "cancelled";
                            t["speedBytesPerSec"] = 0;
                            const std::string part_s = t.value("partPath", "");
                            if (!part_s.empty()) {
                                const fs::path part_p = fs::weakly_canonical(utf8_to_path(part_s), ec);
                                const fs::path root_p = fs::weakly_canonical(mdir, ec);
                                if (!ec && !part_p.empty() && !root_p.empty()) {
                                    const fs::path rel = fs::relative(part_p, root_p, ec);
                                    const std::string rel_s = path_to_generic_utf8(rel);
                                    if (!ec && !rel.empty() && !rel.is_absolute() && rel_s.rfind("..", 0) != 0 &&
                                        fs::is_regular_file(part_p, ec)) {
                                        fs::remove(part_p, ec);
                                    }
                                }
                            }
                            ++affected;
                        }
                    }
                    next_tasks.push_back(t);
                }
                if (action == "clear_downloads") queue["tasks"] = std::move(next_tasks);
                int act_c = 0, q_c = 0, p_c = 0, f_c = 0, ok_c = 0;
                for (const auto& t : queue["tasks"]) {
                    const std::string st = t.value("state", "");
                    if (st == "downloading" || st == "verifying" || st == "extracting") ++act_c;
                    else if (st == "queued") ++q_c;
                    else if (st == "paused") ++p_c;
                    else if (st == "failed") ++f_c;
                    else if (st == "completed") ++ok_c;
                }
                queue["activeCount"] = act_c;
                queue["queuedCount"] = q_c;
                queue["pausedCount"] = p_c;
                queue["failedCount"] = f_c;
                queue["completedCount"] = ok_c;
                if (affected > 0 && fs::exists(mdir, ec)) {
                    const fs::path tmp_q = qpath.string() + ".tmp";
                    std::ofstream ofs(tmp_q, std::ios::binary | std::ios::trunc);
                    if (ofs) {
                        const std::string dump = queue.dump(2) + "\n";
                        ofs.write(dump.data(), static_cast<std::streamsize>(dump.size()));
                        ofs.flush();
                        ofs.close();
                        std::error_code re_ec;
                        fs::remove(qpath, re_ec);
                        re_ec.clear();
                        fs::rename(tmp_q, qpath, re_ec);
                    }
                }
            }
            nlohmann::json resp = {
                {"ok", true},
                {"action", action},
                {"mode", "headless"},
                {"task_id", target_id},
                {"queue", std::move(queue)}
            };
            if (action == "pause_download") resp["paused"] = affected;
            if (action == "resume_download") resp["resumed"] = affected;
            if (action == "cancel_download") resp["canceled"] = affected;
            if (action == "clear_downloads") resp["cleared"] = affected;
            return json_content(resp);
        }

        const std::string model_id = trim_str(args.value("model_id", ""));
        if (model_id.empty()) throw ToolError("model_id is required for action " + action + ".");

        if (action == "register_local") {
            const std::string local_path = trim_str(args.value("path", ""));
            if (local_path.empty()) throw ToolError("path is required for register_local.");
            const bool copy_in = args.value("copy", false);
            const bool do_act = args.value("activate", true);
            const auto r = register_local_model(model_id, local_path, copy_in, do_act);
            if (!r.ok) throw ToolError(r.error);
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["model_id"] = r.model_id;
            resp["path"] = r.path;
            resp["bytes"] = r.bytes;
            resp["sha256"] = r.sha256;
            return json_content(resp);
        }

        if (action == "activate") {
            const auto r = activate_installed_model(model_id);
            if (!r.ok) throw ToolError(r.error);
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["model_id"] = r.model_id;
            resp["path"] = r.path;
            return json_content(resp);
        }

        if (action == "delete") {
            const bool rm_file = args.value("remove_file", true);
            const auto r = delete_installed_model(model_id, rm_file);
            if (!r.ok) throw ToolError(r.error);
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["model_id"] = r.model_id;
            return json_content(resp);
        }

        if (action == "download" || action == "download_bundle") {
            const std::string mirror = (args.contains("mirror") && args["mirror"].is_string())
                ? trim_str(args["mirror"].get<std::string>()) : "";
            const std::string exp_sha = trim_str(args.value("expected_sha256", ""));
            const bool do_act = args.value("activate", true);
            const bool do_resume = args.value("resume", true);
            const auto r = download_builtin_model(model_id, mirror, exp_sha, do_act, do_resume);
            if (!r.ok) throw ToolError(r.error);
            nlohmann::json resp = build_status_json();
            resp["action"] = action;
            resp["ok"] = true;
            resp["model_id"] = r.model_id;
            resp["path"] = r.path;
            resp["bytes"] = r.bytes;
            resp["sha256"] = r.sha256;
            resp["url"] = r.url;
            resp["resume"] = do_resume;
            return json_content(resp);
        }

        throw ToolError("action is list, status, activate, register_local, delete, download, download_bundle, list_downloads, pause_download, resume_download, cancel_download, clear_downloads, set_ep, set_mirror, set_onnx_runtime, set_sherpa_onnx_runtime or open_folder.");
    }

    return std::nullopt;
}

} // namespace directcut
