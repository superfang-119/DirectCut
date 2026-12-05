#pragma once

#include <string>

#include "openeditroom/types.hpp"

namespace openeditroom {

/// Generates a complete Final Cut Pro XML 1.10 (FCPXML 1.10) document string compatible with
/// Final Cut Pro and DaVinci Resolve. Faithfully matches Editroom `FCPXMLExporter.swift`.
std::string generate_fcpxml_1_10(const Project& project, const std::string& title = "Untitled");

/// Writes the project timeline to `output_path` as UTF-8 FCPXML 1.10.
bool export_fcpxml_1_10(const Project& project, const std::string& title, const std::string& output_path, std::string* err_out = nullptr);

} // namespace openeditroom
