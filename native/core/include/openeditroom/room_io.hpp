#pragma once

#include <filesystem>
#include <string>
#include <string_view>
#include "openeditroom/types.hpp"

namespace openeditroom {

inline std::filesystem::path utf8_to_path(const std::string& s) {
    return std::filesystem::path(std::u8string_view(reinterpret_cast<const char8_t*>(s.data()), s.size()));
}

inline std::string path_to_utf8(const std::filesystem::path& p) {
    const auto u8 = p.u8string();
    return std::string(reinterpret_cast<const char*>(u8.data()), u8.size());
}

inline std::string path_to_generic_utf8(const std::filesystem::path& p) {
    const auto u8 = p.generic_u8string();
    return std::string(reinterpret_cast<const char*>(u8.data()), u8.size());
}

nlohmann::json to_json_doc(const SavedDocument& doc);
SavedDocument from_json_doc(const nlohmann::json& j);

/// Serializes a SavedDocument into sorted, pretty-printed UTF-8 JSON (matching Editroom).
std::string serialize_room(const SavedDocument& doc);

/// Parses a .room / .cutplay UTF-8 JSON string into a SavedDocument, preserving unknown fields.
SavedDocument parse_room(const std::string& text);

/// Atomically writes a .room file via temp file + replace.
void save_room_file(const std::string& file_path, SavedDocument doc);

/// Reads a .room file and resolves any moved media relative to its parent directory.
SavedDocument load_room_file(const std::string& file_path);

} // namespace openeditroom
