// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/room_io.hpp"

namespace directcut {

struct CapCutImportResult {
    SavedDocument document;
    nlohmann::json report;
    std::string title;
};

struct CapCutExportOptions {
    std::string output_path;
    std::string target_variant;
    bool verify_roundtrip = true;
    std::string output_encryption = "plaintext";
    std::string engine_dir;
    std::string adapter_path;
    int timeout_ms = 30000;
};
struct CapCutExportResult {
    bool ok = false;
    std::string draft_dir;
    std::string error;
    nlohmann::json report;
};

struct CapCutImportOptions {
    std::string encrypted_mode = "plaintext_only";
    std::string engine_dir;
    std::string adapter_path;
    int timeout_ms = 30000;
};

bool is_capcut_project_path(const std::string& path);
CapCutImportResult import_capcut_project(const std::string& path);
CapCutImportResult import_capcut_project(const std::string& path, const CapCutImportOptions& options);
CapCutExportResult export_capcut_project(const Project&, const CapCutExportOptions&);

} // namespace directcut
