// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <filesystem>
#include <string>

#include "nlohmann/json.hpp"

namespace directcut::capcut {

struct CapCutCryptoRequest {
    std::string mode = "plaintext_only";
    std::string engine_dir;
    std::string adapter_path;
    int timeout_ms = 30000;
};

struct CapCutCryptoResult {
    bool ok = false;
    bool adapter_launched = false;
    std::string status = "not_run";
    std::string code;
    std::string message;
    std::string operation = "decrypt";
    int exit_code = -1;
    bool timed_out = false;
    bool temp_dir_cleaned = false;
    std::uint64_t elapsed_ms = 0;
    std::filesystem::path output_path;
    nlohmann::json document = nlohmann::json::object();
    nlohmann::json adapter_info = nlohmann::json::object();
    nlohmann::json engine_info = nlohmann::json::object();
};

std::string normalize_encrypted_draft_mode(const std::string& raw, bool* valid = nullptr);

std::filesystem::path resolve_jy_draftc_adapter_path(const std::string& explicit_path = {});
std::filesystem::path resolve_jy_engine_dir_path(const std::string& explicit_dir = {});

std::string capcut_file_sha256_hex(const std::filesystem::path& path);
std::string capcut_file_sha256_hex_uncached(const std::filesystem::path& path);
std::string sanitize_capcut_utf8(const std::string& text);
nlohmann::json capcut_crypto_exit_classification(int exit_code, const std::string& log_excerpt);

CapCutCryptoResult decrypt_capcut_file_isolated(
    const std::filesystem::path& input_path,
    const CapCutCryptoRequest& request);

CapCutCryptoResult encrypt_capcut_file_isolated(
    const std::filesystem::path& plain_json_path,
    const std::filesystem::path& output_cipher_path,
    const CapCutCryptoRequest& request,
    bool overwrite_existing = false);

} // namespace directcut::capcut
