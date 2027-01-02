// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/gpu_compositor.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"

#include <atomic>
#include <chrono>
#include <csignal>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <nlohmann/json.hpp>
#include <string>
#include <thread>

#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

namespace directcut {

namespace detail {

inline std::atomic<bool>& mcp_serve_stop_flag() {
    static std::atomic<bool> flag{false};
    return flag;
}

inline void mcp_serve_signal_handler(int) {
    mcp_serve_stop_flag().store(true, std::memory_order_relaxed);
}

inline int current_pid() {
#ifdef _WIN32
    return static_cast<int>(_getpid());
#else
    return static_cast<int>(getpid());
#endif
}

} // namespace detail

struct McpServeRunOptions {
    uint16_t port = 47920;
    std::string groups;
    std::string ready_file;
    bool ready_json = false;
    bool keep_alive = false;
};

inline int run_headless_mcp_serve(
    const std::filesystem::path& exe_dir,
    const std::filesystem::path& samples_dir,
    const McpServeRunOptions& opts
) {
    WgpuCompositor gpu;
    gpu.initialize(path_to_utf8(exe_dir / "shaders"));
    DecoderPool decoders(8);
    McpEngine engine(decoders, gpu);
    if (!opts.groups.empty()) {
        engine.set_default_groups(opts.groups);
    }
    if (!samples_dir.empty()) {
        engine.set_samples_dir(path_to_generic_utf8(samples_dir));
        std::cerr << "[DirectCut] Samples dir: " << path_to_generic_utf8(samples_dir) << "\n";
    }

    McpHttpServer server(engine);
    if (!server.start(opts.port)) {
        std::cerr << "Failed to start MCP server on port " << opts.port << "\n";
        return 1;
    }

    const nlohmann::json ready_payload = {
        {"ready", true},
        {"port", opts.port},
        {"endpoint", server.endpoint()},
        {"pid", detail::current_pid()},
        {"keep_alive", opts.keep_alive},
        {"groups", opts.groups.empty() ? "all" : opts.groups}
    };

    if (!opts.ready_file.empty()) {
        std::error_code ec;
        const std::filesystem::path rp = utf8_to_path(opts.ready_file);
        if (rp.has_parent_path()) std::filesystem::create_directories(rp.parent_path(), ec);
        const std::filesystem::path tmp_rp = rp.string() + ".tmp";
        std::ofstream ofs(tmp_rp, std::ios::binary | std::ios::trunc);
        if (ofs.is_open()) {
            const std::string dump = ready_payload.dump();
            ofs.write(dump.data(), static_cast<std::streamsize>(dump.size()));
            ofs.close();
            std::filesystem::rename(tmp_rp, rp, ec);
            if (ec) {
                std::filesystem::copy_file(tmp_rp, rp, std::filesystem::copy_options::overwrite_existing, ec);
                std::filesystem::remove(tmp_rp, ec);
            }
        }
    }

    if (opts.ready_json) {
        std::cout << ready_payload.dump() << std::endl;
    }
    std::cerr << "[DirectCut] Headless MCP server listening at " << server.endpoint() << "\n";

    if (opts.keep_alive) {
        detail::mcp_serve_stop_flag().store(false, std::memory_order_relaxed);
        std::signal(SIGINT, detail::mcp_serve_signal_handler);
        std::signal(SIGTERM, detail::mcp_serve_signal_handler);
        while (!detail::mcp_serve_stop_flag().load(std::memory_order_relaxed)) {
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
        }
    } else {
        std::string wait_line;
        while (std::getline(std::cin, wait_line)) {
            if (wait_line == "quit" || wait_line == "exit") break;
        }
    }

    server.stop();
    if (!opts.ready_file.empty()) {
        std::error_code ec;
        std::filesystem::remove(utf8_to_path(opts.ready_file), ec);
    }
    return 0;
}

} // namespace directcut
