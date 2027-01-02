// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/mcp_engine.hpp"
#include "directcut/loopback_http.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstring>
#include <iostream>
#include <sstream>
#include <thread>
#include <unordered_map>

namespace directcut {

namespace {

using SockType = LoopbackSock;
constexpr SockType kInvalidSock = kInvalidLoopbackSock;
inline void close_sock(SockType s) { close_loopback_sock(s); }
inline void set_sock_timeouts(SockType s, int timeout_ms) {
    set_loopback_sock_timeouts(s, timeout_ms, timeout_ms);
}
inline void ensure_wsa() { ensure_loopback_wsa(); }
inline std::string to_lower_str(std::string s) { return to_lower_ascii(std::move(s)); }
inline std::string trim_ws(std::string s) { return trim_ascii(s); }
inline bool is_loopback_host(const std::string& host_header) { return is_loopback_http_host(host_header); }
inline bool is_loopback_origin(const std::string& origin) { return is_loopback_http_origin(origin); }
inline void send_all(SockType fd, const std::string& data) { send_loopback_all(fd, data); }
inline void send_http(SockType fd, const std::string& status, const std::string& body = "",
                      const std::vector<std::pair<std::string, std::string>>& headers = {}) {
    send_loopback_http(fd, status, body, headers);
}

std::string display_client_name(const std::string& raw) {
    const std::string s = to_lower_str(raw);
    if (s.find("claude") != std::string::npos) return "Claude";
    if (s.find("codex") != std::string::npos) return "Codex";
    if (s.find("chatgpt") != std::string::npos || s.find("openai") != std::string::npos) return "ChatGPT";
    return raw.empty() ? "Agent" : raw;
}

std::string extract_query_param(const std::string& path, const std::string& key) {
    const auto q = path.find('?');
    if (q == std::string::npos) return "";
    std::string qs = path.substr(q + 1);
    const std::string prefix = key + "=";
    std::istringstream iss(qs);
    std::string item;
    while (std::getline(iss, item, '&')) {
        if (item.rfind(prefix, 0) == 0) {
            std::string val = item.substr(prefix.size());
            // Decode common %2C (comma) for groups query
            std::string decoded;
            for (size_t i = 0; i < val.size(); ++i) {
                if (val[i] == '%' && i + 2 < val.size()) {
                    const std::string hex = val.substr(i + 1, 2);
                    try {
                        decoded.push_back(static_cast<char>(std::stoul(hex, nullptr, 16)));
                        i += 2;
                        continue;
                    } catch (...) {}
                }
                decoded.push_back(val[i] == '+' ? ' ' : val[i]);
            }
            return decoded;
        }
    }
    return "";
}

std::string extract_draft_query(const std::string& path) {
    return extract_query_param(path, "draft");
}

void launch_detached(const std::string& command) {
    if (command.empty()) return;
#ifdef _WIN32
    const int needed = MultiByteToWideChar(CP_UTF8, 0, command.c_str(), static_cast<int>(command.size()), nullptr, 0);
    if (needed <= 0) return;
    std::wstring wide_cmd(static_cast<size_t>(needed) + 1u, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, command.c_str(), static_cast<int>(command.size()), wide_cmd.data(), needed);
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_SHOWNOACTIVATE;
    PROCESS_INFORMATION pi{};
    if (CreateProcessW(nullptr, wide_cmd.data(), nullptr, nullptr, FALSE,
                       DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP, nullptr, nullptr, &si, &pi)) {
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
#else
    std::string bg = command + " >/dev/null 2>&1 &";
    (void)std::system(bg.c_str());
#endif
}

} // namespace

// ============================================================================
// McpHttpServer (127.0.0.1 Streamable HTTP with DNS-Rebinding Guard)
// ============================================================================

McpHttpServer::McpHttpServer(McpEngine& engine) : engine_(engine) {}

McpHttpServer::~McpHttpServer() {
    stop();
}

bool McpHttpServer::start(uint16_t port) {
    if (running_.load()) return true;
    ensure_wsa();

    SockType s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == kInvalidSock) return false;

    int opt = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK); // Strictly 127.0.0.1 only
    addr.sin_port = htons(port);

    if (bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
        if (port != 0) {
            addr.sin_port = htons(0);
            if (bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
                close_sock(s);
                return false;
            }
        } else {
            close_sock(s);
            return false;
        }
    }

    if (listen(s, 16) != 0) {
        close_sock(s);
        return false;
    }

    sockaddr_in bound{};
    socklen_t len = sizeof(bound);
    if (getsockname(s, reinterpret_cast<sockaddr*>(&bound), &len) == 0) {
        port_.store(ntohs(bound.sin_port));
    }

    listen_fd_ = static_cast<intptr_t>(s);
    running_.store(true);
    accept_thread_ = std::thread(&McpHttpServer::accept_loop, this);
    return true;
}

void McpHttpServer::stop() {
    if (!running_.exchange(false)) return;
    SockType s = static_cast<SockType>(listen_fd_);
    listen_fd_ = -1;
    close_sock(s);
    if (accept_thread_.joinable()) accept_thread_.join();
    {
        std::unique_lock<std::mutex> lk(workers_mu_);
        workers_cv_.wait_for(lk, std::chrono::seconds(3), [this]() { return active_workers_ == 0; });
    }
    port_.store(0);
}

void McpHttpServer::accept_loop() {
    constexpr int kMaxConcurrentClients = 16;
    while (running_.load()) {
        SockType s = static_cast<SockType>(listen_fd_);
        if (s == kInvalidSock) break;
        sockaddr_in caddr{};
        socklen_t clen = sizeof(caddr);
        SockType client = accept(s, reinterpret_cast<sockaddr*>(&caddr), &clen);
        if (client == kInvalidSock) {
            if (!running_.load()) break;
            continue;
        }
        {
            std::unique_lock<std::mutex> lk(workers_mu_);
            workers_cv_.wait(lk, [&]() { return !running_.load() || active_workers_ < kMaxConcurrentClients; });
            if (!running_.load()) {
                close_sock(client);
                break;
            }
            ++active_workers_;
        }
        const intptr_t cfd = static_cast<intptr_t>(client);
        std::thread([this, cfd]() {
            try {
                handle_client(cfd);
            } catch (...) {
                close_sock(static_cast<SockType>(cfd));
            }
            {
                std::lock_guard<std::mutex> lk(workers_mu_);
                if (active_workers_ > 0) --active_workers_;
            }
            workers_cv_.notify_all();
        }).detach();
    }
}

void McpHttpServer::handle_client(intptr_t client_fd) {
    SockType fd = static_cast<SockType>(client_fd);
    set_sock_timeouts(fd, 15000); // 15s recv/send guard against stalled clients
    constexpr size_t kMaxHttpBytes = 32u << 20;
    std::string buf;
    buf.reserve(4096);
    char chunk[4096];
    size_t header_end = std::string::npos;
    size_t content_len = 0;
    bool payload_too_large = false;

    while (true) {
        const int n = static_cast<int>(recv(fd, chunk, sizeof(chunk), 0));
        if (n <= 0) break;
        if (buf.size() + static_cast<size_t>(n) > kMaxHttpBytes) {
            payload_too_large = true;
            break;
        }
        buf.append(chunk, static_cast<size_t>(n));
        if (header_end == std::string::npos) {
            header_end = buf.find("\r\n\r\n");
            if (header_end != std::string::npos) {
                std::istringstream hs(buf.substr(0, header_end));
                std::string line;
                std::getline(hs, line);
                while (std::getline(hs, line)) {
                    const auto colon = line.find(':');
                    if (colon == std::string::npos) continue;
                    if (to_lower_str(trim_ws(line.substr(0, colon))) == "content-length") {
                        try { content_len = static_cast<size_t>(std::stoul(trim_ws(line.substr(colon + 1)))); } catch (...) {}
                    }
                }
                if (header_end + 4 + content_len > kMaxHttpBytes) {
                    payload_too_large = true;
                    break;
                }
            }
        }
        if (header_end != std::string::npos && buf.size() >= header_end + 4 + content_len) break;
    }

    if (payload_too_large) {
        send_http(fd, "413 Payload Too Large");
        close_sock(fd);
        return;
    }
    if (header_end == std::string::npos) {
        close_sock(fd);
        return;
    }

    std::istringstream hs(buf.substr(0, header_end));
    std::string req_line;
    std::getline(hs, req_line);
    std::istringstream rls(req_line);
    std::string method, path;
    rls >> method >> path;

    std::unordered_map<std::string, std::string> headers;
    std::string line;
    while (std::getline(hs, line)) {
        const auto colon = line.find(':');
        if (colon == std::string::npos) continue;
        headers[to_lower_str(trim_ws(line.substr(0, colon)))] = trim_ws(line.substr(colon + 1));
    }

    // DNS Rebinding & CSRF protection (matching Editroom MCPServer.swift)
    if (!is_loopback_host(headers["host"]) || !is_loopback_origin(headers["origin"])) {
        send_http(fd, "403 Forbidden");
        close_sock(fd);
        return;
    }
    if (path.rfind("/mcp", 0) != 0) {
        send_http(fd, "404 Not Found");
        close_sock(fd);
        return;
    }

    if (method == "DELETE") {
        const std::string sid = headers["mcp-session-id"];
        if (!sid.empty()) {
            std::lock_guard<std::mutex> lk(clients_mu_);
            session_clients_.erase(sid);
        }
        send_http(fd, "200 OK");
        close_sock(fd);
        return;
    }
    if (method != "POST") {
        send_http(fd, "405 Method Not Allowed", "", {{"Allow", "POST, DELETE"}});
        close_sock(fd);
        return;
    }

    const std::string body = buf.substr(header_end + 4, content_len);
    nlohmann::json req_json;
    try {
        req_json = nlohmann::json::parse(body);
    } catch (...) {
        send_http(fd, "400 Bad Request", McpEngine::jsonrpc_error(nullptr, -32700, "Parse error").dump(),
                  {{"Content-Type", "application/json"}});
        close_sock(fd);
        return;
    }

    std::string from_hdr = to_lower_str(headers["x-directcut-from"]);
    if (from_hdr.empty()) from_hdr = to_lower_str(headers["x-editroom-from"]);
    if (from_hdr == "claude-app" && !claude_app_enabled()) {
        const nlohmann::json req_id = req_json.contains("id") ? req_json["id"] : nlohmann::json(nullptr);
        send_http(
            fd, "200 OK",
            McpEngine::jsonrpc_error(req_id, -32001, "Claude Desktop connection is paused in DirectCut.").dump(),
            {{"Content-Type", "application/json"}}
        );
        close_sock(fd);
        return;
    }

    const std::string draft_tok = extract_draft_query(path);
    McpEngine::DispatchOptions dispatch_opts;
    dispatch_opts.prefer_serialized_response = true;
    dispatch_opts.groups_query = extract_query_param(path, "groups");
    const std::string inc_a = to_lower_str(trim_ws(extract_query_param(path, "include_aliases")));
    dispatch_opts.include_aliases = (inc_a == "1" || inc_a == "true" || inc_a == "yes");
    const std::string compact_q = to_lower_str(trim_ws(extract_query_param(path, "compact")));
    dispatch_opts.compact = (compact_q == "1" || compact_q == "true" || compact_q == "yes");
    std::string session = headers["mcp-session-id"];
    std::string client_name = from_hdr.empty() ? "Agent" : display_client_name(from_hdr);
    if (req_json.value("method", "") == "initialize") {
        session = generate_uuid();
        std::string raw_name = "Agent";
        if (req_json.contains("params") && req_json["params"].is_object() &&
            req_json["params"].contains("clientInfo") && req_json["params"]["clientInfo"].is_object()) {
            raw_name = req_json["params"]["clientInfo"].value("name", "Agent");
        }
        client_name = display_client_name(raw_name);
        if (draft_tok.empty()) {
            std::lock_guard<std::mutex> lk(clients_mu_);
            if (session_clients_.size() >= 128) session_clients_.erase(session_clients_.begin());
            session_clients_[session] = client_name;
        }
    } else if (!session.empty()) {
        std::lock_guard<std::mutex> lk(clients_mu_);
        auto it = session_clients_.find(session);
        if (it != session_clients_.end()) {
            client_name = it->second;
        } else if (draft_tok.empty()) {
            // Transparent session auto-renewal for stale/post-restart loopback sessions (v3.1.0 DC-F37)
            if (session_clients_.size() >= 128) session_clients_.erase(session_clients_.begin());
            session_clients_[session] = client_name;
        }
    } else {
        // Auto-issue a session id for stateless loopback callers so downstream requests stay sticky
        session = generate_uuid();
        if (draft_tok.empty()) {
            std::lock_guard<std::mutex> lk(clients_mu_);
            if (session_clients_.size() >= 128) session_clients_.erase(session_clients_.begin());
            session_clients_[session] = client_name;
        }
    }

    auto dispatch = engine_.dispatch_jsonrpc(req_json, client_name, draft_tok, dispatch_opts);
    if (dispatch.is_notification) {
        send_http(fd, "202 Accepted");
        close_sock(fd);
        return;
    }

    std::vector<std::pair<std::string, std::string>> resp_headers = {{"Content-Type", "application/json"}};
    if (!session.empty()) resp_headers.push_back({"Mcp-Session-Id", session});
    send_http(fd, "200 OK", dispatch.serialized_response.empty() ? dispatch.response.dump() : std::move(dispatch.serialized_response), resp_headers);
    close_sock(fd);
}

// ============================================================================
// Loopback HTTP Client + Silent On-Demand Stdio Bridge (--mcp)
// ============================================================================

LoopbackHttpResponse loopback_http_request(
    uint16_t port,
    const std::string& method,
    const std::string& path,
    const std::string& body,
    const std::string& host_header,
    const std::string& origin_header,
    const std::string& session_id,
    const std::string& from_header,
    const std::string& from_header_name
) {
    LoopbackHttpResponse res;
    ensure_wsa();

    SockType s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == kInvalidSock) return res;
    set_sock_timeouts(s, 30000);

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(port);

    if (connect(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
        close_sock(s);
        return res;
    }

    std::ostringstream req;
    req << method << " " << path << " HTTP/1.1\r\n"
        << "Host: " << host_header << "\r\n"
        << "Content-Type: application/json\r\n"
        << "Accept: application/json, text/event-stream\r\n"
        << "Content-Length: " << body.size() << "\r\n"
        << "Connection: close\r\n";
    if (!origin_header.empty()) req << "Origin: " << origin_header << "\r\n";
    if (!session_id.empty()) req << "Mcp-Session-Id: " << session_id << "\r\n";
    if (!from_header.empty()) {
        const std::string hdr_key = from_header_name.empty() ? "X-DirectCut-From" : from_header_name;
        req << hdr_key << ": " << from_header << "\r\n";
    }
    req << "\r\n" << body;
    send_all(s, req.str());

    std::string raw;
    char chunk[4096];
    while (true) {
        const int n = static_cast<int>(recv(s, chunk, sizeof(chunk), 0));
        if (n <= 0) break;
        raw.append(chunk, static_cast<size_t>(n));
    }
    close_sock(s);

    const auto hdr_end = raw.find("\r\n\r\n");
    if (hdr_end == std::string::npos) return res;

    std::istringstream hs(raw.substr(0, hdr_end));
    std::string status_line;
    std::getline(hs, status_line);
    std::istringstream sls(status_line);
    std::string http_ver;
    sls >> http_ver >> res.status_code;

    std::string line;
    bool is_chunked = false;
    while (std::getline(hs, line)) {
        const auto colon = line.find(':');
        if (colon == std::string::npos) continue;
        const std::string key = to_lower_str(trim_ws(line.substr(0, colon)));
        const std::string val = trim_ws(line.substr(colon + 1));
        if (key == "mcp-session-id") {
            res.session_id = val;
        } else if (key == "transfer-encoding" && to_lower_str(val).find("chunked") != std::string::npos) {
            is_chunked = true;
        }
    }
    std::string raw_body = raw.substr(hdr_end + 4);
    if (is_chunked) {
        std::string decoded;
        size_t pos = 0;
        while (pos < raw_body.size()) {
            const auto crlf = raw_body.find("\r\n", pos);
            if (crlf == std::string::npos) break;
            std::string hex_len = trim_ws(raw_body.substr(pos, crlf - pos));
            const auto semi = hex_len.find(';');
            if (semi != std::string::npos) hex_len = hex_len.substr(0, semi);
            size_t chunk_sz = 0;
            try { chunk_sz = static_cast<size_t>(std::stoul(hex_len, nullptr, 16)); } catch (...) { break; }
            pos = crlf + 2;
            if (chunk_sz == 0) break;
            if (pos + chunk_sz > raw_body.size()) break;
            decoded.append(raw_body, pos, chunk_sz);
            pos += chunk_sz;
            if (pos + 2 <= raw_body.size() && raw_body[pos] == '\r' && raw_body[pos + 1] == '\n') pos += 2;
        }
        res.body = std::move(decoded);
    } else {
        res.body = std::move(raw_body);
    }
    return res;
}

int run_mcp_stdio_bridge(
    uint16_t port,
    const std::string& from_app,
    const std::string& launch_command,
    const std::string& groups_filter
) {
    std::string session;
    std::string held_hello;
    bool launched = false;
    const std::string mcp_http_path = groups_filter.empty()
        ? "/mcp"
        : ("/mcp?groups=" + groups_filter);
    McpEngine::DispatchOptions local_opts;
    local_opts.groups_query = groups_filter;

    auto emit_line = [](std::string s) {
        std::replace(s.begin(), s.end(), '\n', ' ');
        std::replace(s.begin(), s.end(), '\r', ' ');
        std::cout << s << "\n" << std::flush;
    };

    std::string line;
    while (std::getline(std::cin, line)) {
        line = trim_ws(line);
        if (line.empty()) continue;

        nlohmann::json req;
        bool parsed = false;
        try {
            req = nlohmann::json::parse(line);
            parsed = req.is_object();
        } catch (...) {}

        const bool has_id = parsed && req.contains("id") && !req["id"].is_null();
        const std::string method = parsed ? req.value("method", "") : "";

        // Handshake, ping, tools/list, resources/list, resources/read, prompts/list: answer locally when desktop app is closed!
        if (parsed && !McpEngine::opens_editor(method)) {
            const auto r = loopback_http_request(port, "POST", mcp_http_path, line, "127.0.0.1:" + std::to_string(port), "", session, from_app);
            if (!r.session_id.empty()) session = r.session_id;
            if (r.status_code == 200) {
                if (has_id) emit_line(r.body);
            } else if (r.status_code == 202) {
                // Notification accepted
            } else if (r.status_code == 0) {
                if (method == "initialize") held_hello = line;
                if (!method.empty() && has_id) {
                    if (auto hs = McpEngine::handle_handshake(req, local_opts)) {
                        emit_line(hs->dump());
                    } else {
                        emit_line(McpEngine::jsonrpc_error(req["id"], -32601, "Method not found: " + method).dump());
                    }
                }
            } else if (has_id && !r.body.empty()) {
                emit_line(r.body);
            }
            continue;
        }

        // tools/call: try running desktop server; if absent, lazily launch and replay held initialize.
        std::string reply_body;
        bool got_reply = false;
        const int max_attempts = launch_command.empty() ? 1 : 80;
        for (int attempt = 0; attempt < max_attempts; ++attempt) {
            if (!held_hello.empty()) {
                const auto hr = loopback_http_request(port, "POST", mcp_http_path, held_hello, "127.0.0.1:" + std::to_string(port), "", session, from_app);
                if (!hr.session_id.empty()) session = hr.session_id;
                if (hr.status_code == 0) {
                    if (!launched) { launched = true; launch_detached(launch_command); }
                    std::this_thread::sleep_for(std::chrono::milliseconds(250));
                    continue;
                }
                held_hello.clear();
            }
            const auto r = loopback_http_request(port, "POST", mcp_http_path, line, "127.0.0.1:" + std::to_string(port), "", session, from_app);
            if (!r.session_id.empty()) session = r.session_id;
            if (r.status_code == 200 || r.status_code == 202) {
                if (r.status_code == 200) { reply_body = r.body; got_reply = true; }
                launched = false;
                break;
            }
            if (r.status_code == 0) {
                if (!launched) { launched = true; launch_detached(launch_command); }
                std::this_thread::sleep_for(std::chrono::milliseconds(250));
                continue;
            }
            reply_body = r.body;
            got_reply = !reply_body.empty();
            break;
        }

        if (!got_reply && has_id) {
            reply_body = McpEngine::jsonrpc_error(
                req["id"], -32000,
                "DirectCut isn't answering on 127.0.0.1:" + std::to_string(port) + ". Open DirectCut and make sure MCP is enabled."
            ).dump();
            got_reply = true;
        }
        if (got_reply && has_id) emit_line(reply_body);
    }
    return 0;
}

} // namespace directcut
