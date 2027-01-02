// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_import.hpp"
#include "directcut/capcut_common.hpp"
#include "directcut/capcut_crypto.hpp"
#include "directcut/capcut_effect_registry.hpp"
#include "directcut/capcut_phase_a.hpp"
#include "directcut/capcut_phase_b.hpp"
#include "directcut/str_util.hpp"
#include "capcut_fast_index.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <map>
#include <set>
#include <stdexcept>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

namespace fs = std::filesystem;

namespace directcut {

using capcut::array_field_or_empty;
using capcut::bool_field;
using capcut::canonical_path;
using capcut::draft_root_from_source_file;
using capcut::number_field;
using capcut::object_field_or_empty;
using capcut::string_field;
using capcut::text_from_material;

namespace {

bool is_non_empty_array(const nlohmann::json& object, const char* key) {
    return object.is_object() && object.contains(key) && object.at(key).is_array() && !object.at(key).empty();
}

bool safe_timeline_id(const std::string& id) {
    return !id.empty() && id != "." && id != ".." &&
        id.find('/') == std::string::npos && id.find('\\') == std::string::npos;
}

struct SelectedDraft {
    fs::path source_file;
    fs::path draft_root;
    nlohmann::json document;
    nlohmann::json meta_info = nlohmann::json::object();
    bool has_meta_info = false;
    bool document_decrypted = false;
    bool meta_decrypted = false;
    bool adapter_launched = false;
    bool had_decrypt_failure = false;
    bool meta_decrypt_failed = false;
    bool fell_back_to_plaintext = false;
    int decrypt_attempt_count = 0;
    std::string main_file_name = "draft_content.json";
    std::string meta_decrypt_error;
    nlohmann::json failed_decrypt_notes = nlohmann::json::array();
    std::vector<std::string> decrypted_files;
    nlohmann::json candidate_attempts = nlohmann::json::array();
    nlohmann::json crypto_adapter_info = nlohmann::json::object();
    nlohmann::json crypto_engine_info = nlohmann::json::object();
};

std::string strip_txt_json_suffix(const std::string& filename) {
    const std::string low = to_lower_ascii(filename);
    if (low.size() > 9 && low.compare(low.size() - 9, 9, ".json.txt") == 0) {
        return filename.substr(0, filename.size() - 4);
    }
    return filename;
}

std::string candidate_main_file_name(const fs::path& path) {
    const std::string name = strip_txt_json_suffix(path_to_utf8(path.filename()));
    if (to_lower_ascii(name) == "draft_info.json") return "draft_info.json";
    return "draft_content.json";
}

struct CandidateEntry {
    std::string label;
    fs::path path;
    bool is_sidecar = false;
};

std::vector<CandidateEntry> build_directory_candidates(const fs::path& root, std::vector<std::string>& failure_notes) {
    std::vector<CandidateEntry> candidates;
    std::error_code ec;
    const fs::path pointer_file = root / "Timelines" / "project.json";
    if (fs::exists(pointer_file, ec)) {
        nlohmann::json pointer_json;
        std::string pointer_error;
        if (capcut::read_plaintext_json_object(pointer_file, pointer_json, &pointer_error)) {
            const std::string main_id = string_field(pointer_json, "main_timeline_id");
            if (safe_timeline_id(main_id)) {
                const fs::path nested = root / "Timelines" / utf8_to_path(main_id) / "draft_content.json";
                candidates.push_back({"Timelines/" + main_id + "/draft_content.json", nested, false});
            } else {
                failure_notes.push_back("Timelines/project.json main_timeline_id missing or invalid");
            }
        } else {
            failure_notes.push_back("Timelines/project.json: " + pointer_error);
        }
    }
    candidates.push_back({"draft_content.json", root / "draft_content.json", false});
    candidates.push_back({"draft_info.json", root / "draft_info.json", false});
    return candidates;
}

nlohmann::json plaintext_attempt_json(bool ok, const std::string& error) {
    return nlohmann::json({{"method", "plaintext"}, {"ok", ok}, {"error", ok ? "" : capcut::sanitize_capcut_utf8(error)}});
}

nlohmann::json decrypt_attempt_json(const capcut::CapCutCryptoResult& res) {
    return nlohmann::json({
        {"method", "decrypt"},
        {"ok", res.ok},
        {"status", res.status},
        {"code", res.code},
        {"exitCode", res.exit_code},
        {"timedOut", res.timed_out},
        {"adapterLaunched", res.adapter_launched},
        {"tempDirCleaned", res.temp_dir_cleaned},
        {"adapter", res.adapter_info.empty() ? nlohmann::json(nullptr) : res.adapter_info},
        {"engine", res.engine_info.empty() ? nlohmann::json(nullptr) : res.engine_info},
        {"message", res.ok ? "" : capcut::sanitize_capcut_utf8(res.message)}
    });
}

void capture_crypto_fingerprints(SelectedDraft& selected, const capcut::CapCutCryptoResult& res) {
    if (selected.adapter_launched == false && res.adapter_launched) selected.adapter_launched = true;
    if (!res.adapter_info.empty()) selected.crypto_adapter_info = res.adapter_info;
    if (!res.engine_info.empty()) selected.crypto_engine_info = res.engine_info;
}

SelectedDraft select_draft_source_plaintext(const std::string& path) {
    const fs::path input = utf8_to_path(path);
    std::error_code ec;
    if (!fs::exists(input, ec)) {
        throw std::runtime_error("CapCut draft JSON not found: " + path_to_generic_utf8(input));
    }

    SelectedDraft selected;
    if (fs::is_directory(input, ec)) {
        const fs::path root = canonical_path(input);
        std::vector<std::string> failure_notes;
        const auto candidates = build_directory_candidates(root, failure_notes);

        for (const auto& entry : candidates) {
            nlohmann::json document;
            std::string error;
            std::error_code exists_ec;
            const bool exists = fs::is_regular_file(entry.path, exists_ec);
            const bool ok = capcut::read_supported_plaintext_draft(entry.path, document, &error);
            nlohmann::json attempts = nlohmann::json::array({plaintext_attempt_json(ok, error)});
            selected.candidate_attempts.push_back({
                {"candidate", entry.label}, {"exists", exists}, {"selected", ok}, {"attempts", std::move(attempts)}
            });
            if (ok) {
                selected.source_file = canonical_path(entry.path);
                selected.draft_root = root;
                selected.document = std::move(document);
                selected.main_file_name = candidate_main_file_name(entry.path);
                break;
            }
            failure_notes.push_back(entry.label + ": " + error);
        }
        if (selected.document.is_null()) {
            std::string detail;
            for (const auto& note : failure_notes) {
                if (!detail.empty()) detail += "; ";
                detail += note;
            }
            throw std::runtime_error(capcut::sanitize_capcut_utf8("No supported plaintext CapCut draft found in " + path_to_generic_utf8(root) +
                                     " (nested main timeline, draft_content.json and draft_info.json were checked): " + detail));
        }
    } else {
        selected.source_file = canonical_path(input);
        std::string error;
        const bool ok = capcut::read_supported_plaintext_draft(selected.source_file, selected.document, &error);
        selected.candidate_attempts.push_back({
            {"candidate", path_to_utf8(selected.source_file.filename())}, {"exists", true}, {"selected", ok},
            {"attempts", nlohmann::json::array({plaintext_attempt_json(ok, error)})}
        });
        if (!ok) {
            throw std::runtime_error(capcut::sanitize_capcut_utf8("CapCut draft is not a supported plaintext draft JSON: " +
                                     path_to_generic_utf8(selected.source_file) + " (" + error + ")"));
        }
        selected.main_file_name = candidate_main_file_name(selected.source_file);
        selected.draft_root = draft_root_from_source_file(selected.source_file);
    }

    nlohmann::json meta;
    if (capcut::read_plaintext_json_object(selected.draft_root / "draft_meta_info.json", meta)) {
        selected.meta_info = std::move(meta);
        selected.has_meta_info = true;
    }
    return selected;
}

SelectedDraft select_draft_source_encrypted(const std::string& path, const CapCutImportOptions& options, const std::string& mode) {
    const fs::path input = utf8_to_path(path);
    std::error_code ec;
    if (!fs::exists(input, ec)) {
        throw std::runtime_error("CapCut draft JSON not found: " + path_to_generic_utf8(input));
    }

    capcut::CapCutCryptoRequest crypto_req;
    crypto_req.mode = mode;
    crypto_req.engine_dir = options.engine_dir;
    crypto_req.adapter_path = options.adapter_path;
    crypto_req.timeout_ms = options.timeout_ms;

    SelectedDraft selected;
    std::vector<CandidateEntry> candidates;
    std::vector<std::string> notes;
    bool is_dir = fs::is_directory(input, ec);
    fs::path root;
    if (is_dir) {
        root = canonical_path(input);
        candidates = build_directory_candidates(root, notes);
    } else {
        const fs::path src = canonical_path(input);
        candidates.push_back({path_to_utf8(src.filename()), src, false});
    }

    std::string last_crypto_code;
    std::string last_crypto_message;

    auto try_candidate = [&](const CandidateEntry& entry, const fs::path& draft_root, SelectedDraft& out) -> bool {
        nlohmann::json doc;
        std::string plain_err;
        std::error_code exists_ec;
        const bool exists = fs::is_regular_file(entry.path, exists_ec);
        if (!exists) {
            out.candidate_attempts.push_back({
                {"candidate", entry.label}, {"exists", false}, {"selected", false}, {"attempts", nlohmann::json::array()}
            });
            return false;
        }

        nlohmann::json attempts = nlohmann::json::array();
        const bool plain_ok = capcut::read_supported_plaintext_draft(entry.path, doc, &plain_err);
        attempts.push_back(plaintext_attempt_json(plain_ok, plain_err));
        if (plain_ok) {
            if (out.decrypt_attempt_count > 0 && out.had_decrypt_failure) out.fell_back_to_plaintext = true;
            out.candidate_attempts.push_back({
                {"candidate", entry.label}, {"exists", true}, {"selected", true}, {"attempts", std::move(attempts)}
            });
            out.source_file = canonical_path(entry.path);
            out.draft_root = draft_root;
            out.document = std::move(doc);
            out.main_file_name = candidate_main_file_name(entry.path);
            out.document_decrypted = false;
            return true;
        }

        out.decrypt_attempt_count += 1;
        capcut::CapCutCryptoResult res = capcut::decrypt_capcut_file_isolated(entry.path, crypto_req);
        capture_crypto_fingerprints(out, res);
        bool draft_ok = res.ok && capcut::is_supported_plaintext_draft(res.document);
        nlohmann::json d_att = decrypt_attempt_json(res);
        std::string failure_code = res.code;
        std::string failure_msg = res.message;
        if (res.ok && !draft_ok) {
            d_att["ok"] = false;
            d_att["status"] = "decrypted_not_supported_draft";
            d_att["code"] = "CAPCUT_DECRYPTED_NOT_SUPPORTED_DRAFT";
            d_att["message"] = "decrypted JSON lacks draft tracks array or materials object";
            failure_code = "CAPCUT_DECRYPTED_NOT_SUPPORTED_DRAFT";
            failure_msg = d_att["message"].get<std::string>();
        }
        attempts.push_back(std::move(d_att));

        if (draft_ok) {
            out.candidate_attempts.push_back({
                {"candidate", entry.label}, {"exists", true}, {"selected", true}, {"attempts", std::move(attempts)}
            });
            out.source_file = canonical_path(entry.path);
            out.draft_root = draft_root;
            out.document = std::move(res.document);
            out.main_file_name = candidate_main_file_name(entry.path);
            out.document_decrypted = true;
            out.decrypted_files.push_back(entry.label);
            capture_crypto_fingerprints(out, res);
            return true;
        }

        last_crypto_code = capcut::sanitize_capcut_utf8(failure_code);
        last_crypto_message = capcut::sanitize_capcut_utf8(failure_msg);

        if (mode == "require") {
            out.candidate_attempts.push_back({
                {"candidate", entry.label}, {"exists", true}, {"selected", false}, {"attempts", std::move(attempts)}
            });
            throw std::runtime_error(capcut::sanitize_capcut_utf8(
                "ENCRYPTED_DRAFT_DECRYPT_REQUIRED_FAILED: candidate " + entry.label +
                " is not plaintext and required decryption failed [" + last_crypto_code + "]: " + last_crypto_message +
                (res.adapter_launched ? " (adapter process launched)" : " (adapter process not launched)")));
        }

        out.had_decrypt_failure = true;
        out.failed_decrypt_notes.push_back({
            {"kind", "candidate"}, {"candidate", entry.label}, {"code", last_crypto_code}, {"message", last_crypto_message}
        });
        out.candidate_attempts.push_back({
            {"candidate", entry.label}, {"exists", true}, {"selected", false}, {"attempts", std::move(attempts)}
        });
        return false;
    };

    if (is_dir) {
        for (const auto& entry : candidates) {
            if (try_candidate(entry, root, selected)) break;
        }
        if (selected.document.is_null()) {
            throw std::runtime_error(capcut::sanitize_capcut_utf8(
                "No supported CapCut draft could be imported in encryptedDraft mode '" + mode +
                "' for " + path_to_generic_utf8(root) +
                " (order: nested main timeline -> draft_content.json -> draft_info.json, plaintext then decrypt)" +
                (last_crypto_code.empty() ? "" : ("; last decrypt failure [" + last_crypto_code + "]: " + last_crypto_message)) +
                (notes.empty() ? "" : ("; " + notes.front()))));
        }
    } else {
        if (!try_candidate(candidates.front(), draft_root_from_source_file(canonical_path(input)), selected)) {
            throw std::runtime_error(capcut::sanitize_capcut_utf8(
                "No supported CapCut draft could be imported in encryptedDraft mode '" + mode +
                "' from direct file " + path_to_generic_utf8(canonical_path(input)) +
                (last_crypto_code.empty() ? std::string() : (" [" + last_crypto_code + "]: " + last_crypto_message))));
        }
    }

    const fs::path meta_path = selected.draft_root / "draft_meta_info.json";
    nlohmann::json meta;
    std::string meta_plain_error;
    if (capcut::read_plaintext_json_object(meta_path, meta, &meta_plain_error)) {
        selected.meta_info = std::move(meta);
        selected.has_meta_info = true;
        selected.candidate_attempts.push_back({
            {"candidate", "draft_meta_info.json"}, {"role", "sidecar"}, {"exists", true}, {"selected", true},
            {"attempts", nlohmann::json::array({plaintext_attempt_json(true, "")})}
        });
    } else if (fs::is_regular_file(meta_path, ec)) {
        selected.decrypt_attempt_count += 1;
        capcut::CapCutCryptoResult mres = capcut::decrypt_capcut_file_isolated(meta_path, crypto_req);
        capture_crypto_fingerprints(selected, mres);
        nlohmann::json m_attempts = nlohmann::json::array({
            plaintext_attempt_json(false, meta_plain_error),
            decrypt_attempt_json(mres)
        });
        if (mres.ok) {
            selected.meta_info = mres.document;
            selected.has_meta_info = true;
            selected.meta_decrypted = true;
            selected.decrypted_files.push_back("draft_meta_info.json");
            selected.candidate_attempts.push_back({
                {"candidate", "draft_meta_info.json"}, {"role", "sidecar"}, {"exists", true}, {"selected", true},
                {"attempts", std::move(m_attempts)}
            });
        } else {
            selected.meta_decrypt_failed = true;
            selected.meta_decrypt_error = "plaintext parse error: " + meta_plain_error +
                "; decrypt failed [" + mres.code + "]: " + mres.message;
            selected.meta_decrypt_error = capcut::sanitize_capcut_utf8(selected.meta_decrypt_error);
            selected.candidate_attempts.push_back({
                {"candidate", "draft_meta_info.json"}, {"role", "sidecar"}, {"exists", true}, {"selected", false},
                {"attempts", std::move(m_attempts)}
            });
        }
    }
    return selected;
}

class MaterialIndex {
public:
    explicit MaterialIndex(const nlohmann::json& materials) {
        if (!materials.is_object()) return;
        for (const auto& bucket : materials.items()) {
            if (!bucket.value().is_array()) continue;
            for (const auto& item : bucket.value()) {
                if (!item.is_object()) continue;
                const std::string id = string_field(item, "id");
                if (!id.empty()) by_kind_id_.emplace(std::make_pair(bucket.key(), id), &item);
            }
        }
    }

    const nlohmann::json* find(const std::string& kind, const std::string& id) const {
        if (id.empty()) return nullptr;
        auto it = by_kind_id_.find({kind, id});
        return it == by_kind_id_.end() ? nullptr : it->second;
    }

private:
    std::map<std::pair<std::string, std::string>, const nlohmann::json*> by_kind_id_;
};

struct MetaRegistry {
    std::unordered_map<std::string, std::vector<const nlohmann::json*>> by_id;
    std::unordered_map<std::string, std::vector<const nlohmann::json*>> by_raw_path;
    std::unordered_map<std::string, std::vector<const nlohmann::json*>> by_resolved_path;

    MetaRegistry(const nlohmann::json& meta, bool has_meta, const fs::path& draft_root) {
        if (!has_meta || !meta.is_object()) return;
        for (const auto& group : array_field_or_empty(meta, "draft_materials")) {
            if (!group.is_object()) continue;
            for (const auto& entry : array_field_or_empty(group, "value")) {
                if (!entry.is_object()) continue;
                const std::string id = string_field(entry, "id");
                const std::string file_path = string_field(entry, "file_Path");
                if (!id.empty()) by_id[id].push_back(&entry);
                if (!file_path.empty()) {
                    by_raw_path[file_path].push_back(&entry);
                    by_resolved_path[capcut::resolve_media_path(draft_root, file_path)].push_back(&entry);
                }
            }
        }
    }

    static bool file_exists(const std::string& path) {
        if (path.empty()) return false;
        std::error_code ec;
        return fs::exists(utf8_to_path(path), ec);
    }
};

struct MediaPathChoice {
    std::string path;
    std::string original_resolved;
};

MediaPathChoice choose_media_path(const fs::path& draft_root, const nlohmann::json& media, const MetaRegistry& registry) {
    const std::string raw = string_field(media, "path");
    const std::string original_resolved = raw.empty() ? std::string() : capcut::resolve_media_path(draft_root, raw);
    if (MetaRegistry::file_exists(original_resolved)) return {original_resolved, original_resolved};

    const std::string local_id = string_field(media, "local_material_id");
    std::string fallback_meta_path;
    if (!local_id.empty()) {
        auto it = registry.by_id.find(local_id);
        if (it != registry.by_id.end()) {
            for (const auto* entry : it->second) {
                const std::string file_path = string_field(*entry, "file_Path");
                if (file_path.empty()) continue;
                const std::string resolved = capcut::resolve_media_path(draft_root, file_path);
                if (fallback_meta_path.empty()) fallback_meta_path = resolved;
                if (MetaRegistry::file_exists(resolved)) return {resolved, original_resolved};
            }
        }
    }

    std::vector<const nlohmann::json*> path_candidates;
    std::set<const nlohmann::json*> seen_candidates;
    auto append_candidates = [&](auto it) {
        if (it != registry.by_raw_path.end()) {
            for (const auto* entry : it->second) {
                if (seen_candidates.insert(entry).second) path_candidates.push_back(entry);
            }
        }
    };
    auto append_resolved = [&](auto it) {
        if (it != registry.by_resolved_path.end()) {
            for (const auto* entry : it->second) {
                if (seen_candidates.insert(entry).second) path_candidates.push_back(entry);
            }
        }
    };
    if (!raw.empty()) append_candidates(registry.by_raw_path.find(raw));
    if (!original_resolved.empty()) append_resolved(registry.by_resolved_path.find(original_resolved));
    for (const auto* entry : path_candidates) {
        const std::string file_path = string_field(*entry, "file_Path");
        if (file_path.empty()) continue;
        const std::string resolved = capcut::resolve_media_path(draft_root, file_path);
        if (fallback_meta_path.empty()) fallback_meta_path = resolved;
        if (MetaRegistry::file_exists(resolved)) return {resolved, original_resolved};
    }

    const std::string diagnostic = !original_resolved.empty() ? original_resolved : fallback_meta_path;
    return {diagnostic, original_resolved};
}

CaptionStyle caption_style_from_material(const nlohmann::json& material) {
    CaptionStyle style;
    const double size = number_field(material, "font_size", style.size);
    if (size > 0.0 && std::isfinite(size)) style.size = std::clamp(size, 1.0, 500.0);
    if (material.contains("text_color")) {
        if (const auto color = capcut::parse_color(material.at("text_color"))) style.text_color = *color;
    }
    if (material.contains("border_color")) {
        if (const auto border = capcut::parse_color(material.at("border_color"))) style.outline_color = *border;
    }
    const double border_width = number_field(material, "border_width", 0.0);
    style.outline = border_width > 0.0;
    if (border_width > 0.0) style.outline_width = border_width;
    const std::string font = string_field(material, "font_name");
    if (!font.empty()) style.font_name = font;
    return style;
}

uint32_t utf16_text_boundaries(const std::string& text, std::vector<bool>& out_boundary) {
    uint32_t units = 0;
    std::vector<uint32_t> interior;
    for (size_t i = 0; i < text.size();) {
        const unsigned char lead = static_cast<unsigned char>(text[i]);
        uint32_t cp = lead;
        size_t width = 1;
        if ((lead & 0xE0u) == 0xC0u && i + 1 < text.size()) {
            cp = ((lead & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu); width = 2;
        } else if ((lead & 0xF0u) == 0xE0u && i + 2 < text.size()) {
            cp = ((lead & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(text[i + 2]) & 0x3Fu); width = 3;
        } else if ((lead & 0xF8u) == 0xF0u && i + 3 < text.size()) {
            cp = ((lead & 0x07u) << 18) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 12) |
                 ((static_cast<unsigned char>(text[i + 2]) & 0x3Fu) << 6) | (static_cast<unsigned char>(text[i + 3]) & 0x3Fu);
            width = 4;
        }
        if (cp > 0xFFFFu) interior.push_back(units + 1);
        units += cp > 0xFFFFu ? 2u : 1u;
        i += width;
    }
    out_boundary.assign(static_cast<size_t>(units) + 1, true);
    for (const uint32_t pos : interior) {
        if (pos < out_boundary.size()) out_boundary[pos] = false;
    }
    return units;
}

std::optional<RGBA> style_entry_color(const nlohmann::json& style) {
    const auto& fill = object_field_or_empty(style, "fill");
    const auto& content = object_field_or_empty(fill, "content");
    const auto& solid = object_field_or_empty(content, "solid");
    if (!solid.contains("color")) return std::nullopt;
    auto color = capcut::parse_color(solid.at("color"));
    if (color.has_value() && solid.contains("alpha") && solid.at("alpha").is_number()) {
        const double alpha = solid.at("alpha").get<double>();
        if (std::isfinite(alpha)) color->a = std::clamp(color->a * std::clamp(alpha, 0.0, 1.0), 0.0, 1.0);
    }
    return color;
}

std::optional<int> style_entry_font_weight(const nlohmann::json& style) {
    if (!style.is_object()) return std::nullopt;
    for (const char* key : {"font_weight", "fontWeight"}) {
        auto it = style.find(key);
        if (it != style.end() && it->is_number()) {
            const double w = it->get<double>();
            if (std::isfinite(w)) return static_cast<int>(std::lround(std::clamp(w, 100.0, 900.0)));
        }
    }
    auto bold_it = style.find("bold");
    if (bold_it != style.end() && bold_it->is_boolean()) return bold_it->get<bool>() ? 700 : 400;
    return std::nullopt;
}

std::optional<std::string> style_entry_font_name(const nlohmann::json& style) {
    for (const char* key : {"font_name", "fontName", "fontFamily"}) {
        const std::string v = string_field(style, key);
        if (!v.empty()) return v;
    }
    const auto& font = object_field_or_empty(style, "font");
    for (const char* key : {"family", "name"}) {
        const std::string v = string_field(font, key);
        if (!v.empty()) return v;
    }
    return std::nullopt; // font.path / font.id / font_path are file identifiers, never font family names.
}

bool style_entry_size(const nlohmann::json& style, double& out_size) {
    if (!style.is_object()) return false;
    auto it = style.find("size");
    if (it == style.end() || !it->is_number()) return false;
    const double v = it->get<double>();
    if (!std::isfinite(v) || v <= 0.0) return false;
    out_size = v;
    return true;
}

void apply_style_entry_to_base(const nlohmann::json& entry, CaptionStyle& base) {
    if (const auto color = style_entry_color(entry)) base.text_color = *color;
    double size = 0.0;
    if (style_entry_size(entry, size)) base.size = std::clamp(size, 1.0, 500.0);
    if (const auto fw = style_entry_font_weight(entry)) base.font_weight = *fw;
    if (const auto fn = style_entry_font_name(entry)) base.font_name = *fn;
}

std::vector<CaptionStyleRange> parse_caption_text_ranges(
    const nlohmann::json& parsed_content, const std::string& plain_text,
    CaptionStyle& base_style, double base_font_size,
    nlohmann::json& warnings, const std::string& segment_id, const std::string& material_id,
    size_t& out_mapped_ranges) {
    out_mapped_ranges = 0;
    std::vector<CaptionStyleRange> result;
    if (!parsed_content.is_object() || !parsed_content.contains("styles") ||
        !parsed_content.at("styles").is_array() || parsed_content.at("styles").empty()) {
        return result;
    }
    const auto& styles = parsed_content.at("styles");
    std::vector<bool> boundary;
    const uint32_t total_units = utf16_text_boundaries(plain_text, boundary);
    if (total_units == 0) return result;

    struct Candidate {
        uint32_t start = 0;
        uint32_t end = 0;
        const nlohmann::json* style = nullptr;
    };
    std::vector<Candidate> accepted;
    size_t rejected_count = 0;

    auto reject = [&](const std::string& reason, const nlohmann::json& range_j) {
        ++rejected_count;
        std::string shown;
        try { shown = range_j.is_null() ? "<missing>" : range_j.dump(); } catch (...) { shown = "<unprintable>"; }
        if (shown.size() > 120) shown = shown.substr(0, 120) + "...";
        capcut::append_warning(warnings, "invalid_text_range",
            "Text style range " + shown + " was not imported (" + reason +
                "); valid ranges continue to import and raw text/range remain in capcutSource.",
            segment_id, "text_range_styles", material_id, "warning", true);
    };

    for (size_t i = 0; i < styles.size(); ++i) {
        const auto& entry = styles.at(i);
        if (!entry.is_object()) {
            reject("style entry is not an object", nullptr);
            continue;
        }
        if (!entry.contains("range") || entry.at("range").is_null()) {
            reject("missing range [start,end)", nlohmann::json());
            continue;
        }
        const auto& rng = entry.at("range");
        if (!rng.is_array() || rng.size() < 2 || !rng.at(0).is_number() || !rng.at(1).is_number()) {
            reject("range must be [start,end] numbers in UTF-16 code units", rng);
            continue;
        }
        const double s_d = rng.at(0).get<double>();
        const double e_d = rng.at(1).get<double>();
        if (!std::isfinite(s_d) || !std::isfinite(e_d) || std::floor(s_d) != s_d || std::floor(e_d) != e_d) {
            reject("range offsets must be finite integers (UTF-16 code units, not bytes)", rng);
            continue;
        }
        if (s_d < 0.0) {
            reject("negative range start is not allowed", rng);
            continue;
        }
        if (e_d <= s_d) {
            reject("start >= end produces an empty or inverted range", rng);
            continue;
        }
        if (e_d > static_cast<double>(total_units)) {
            reject("range end exceeds UTF-16 text length " + std::to_string(total_units), rng);
            continue;
        }
        const uint32_t s = static_cast<uint32_t>(s_d);
        const uint32_t e = static_cast<uint32_t>(e_d);
        if (!boundary[s] || !boundary[e]) {
            reject("range boundary splits an emoji UTF-16 surrogate pair", rng);
            continue;
        }
        bool overlaps = false;
        std::string overlap_detail;
        for (const auto& acc : accepted) {
            if (s < acc.end && e > acc.start) {
                overlaps = true;
                overlap_detail = "range overlaps already accepted range [" + std::to_string(acc.start) + "," + std::to_string(acc.end) + ")";
                break;
            }
        }
        if (overlaps) {
            reject(overlap_detail, rng);
            continue;
        }
        accepted.push_back({s, e, &entry});
    }

    if (styles.size() == 1 && accepted.size() == 1 && rejected_count == 0 &&
        accepted[0].start == 0 && accepted[0].end == total_units) {
        apply_style_entry_to_base(*accepted[0].style, base_style);
        return result;
    }

    result.reserve(accepted.size());
    for (const auto& cand : accepted) {
        CaptionStyleRange r;
        r.start = cand.start;
        r.end = cand.end;
        r.color = style_entry_color(*cand.style);
        r.font_weight = style_entry_font_weight(*cand.style);
        r.font_name = style_entry_font_name(*cand.style);
        double size = 0.0;
        if (style_entry_size(*cand.style, size) && base_font_size > 0.0) {
            r.font_scale = std::clamp(size / base_font_size, 0.25, 4.0);
        }
        result.push_back(std::move(r));
    }
    out_mapped_ranges = result.size();
    return result;
}

bool finite_number_field(const nlohmann::json& object, const char* key, double& out) {
    if (!object.is_object()) return false;
    auto it = object.find(key);
    if (it == object.end() || !it->is_number()) return false;
    const double value = it->get<double>();
    if (!std::isfinite(value)) return false;
    out = value;
    return true;
}

bool read_control_point(const nlohmann::json& point, const char* key, std::array<double, 2>& out) {
    const auto& control = point.value(key, nlohmann::json::object());
    double x = 0.0, y = 0.0;
    if (!finite_number_field(control, "x", x) || !finite_number_field(control, "y", y)) return false;
    out = {x, y};
    return true;
}

bool non_empty_curve_value(const nlohmann::json& value) {
    if (value.is_null()) return false;
    if (value.is_string() || value.is_array() || value.is_object()) return !value.empty();
    return true;
}

struct RawKfPoint {
    double time_us = 0.0;
    double value = 0.0;
    std::string curve_type;
    bool has_lc = false;
    bool has_rc = false;
    std::array<double, 2> lc{0.0, 0.0};
    std::array<double, 2> rc{0.0, 0.0};
};

bool map_keyframe_group(const nlohmann::json& group, const std::string& segment_id,
                        const std::string& media_material_id, std::set<std::string>& mapped_group_properties,
                        Clip& clip, nlohmann::json& warnings) {
    const std::string property_type = string_field(group, "property_type");
    const bool is_uniform_scale = (property_type == "UNIFORM_SCALE");
    const capcut::KeyframePropMapping* mapping = capcut::find_keyframe_by_cc_type(property_type);
    if (!mapping && !is_uniform_scale) {
        const std::string shown = property_type.empty() ? "<missing>" : property_type;
        capcut::append_warning(warnings, "unverified_keyframe_property",
                               "Keyframe property was not imported because its mapping is unverified: " + shown,
                               segment_id, "common_keyframes", media_material_id);
        return false;
    }
    const std::string target_property = mapping ? std::string(mapping->dc_prop) : std::string("scale_x");
    const bool is_volume_db = mapping && mapping->is_volume_db;

    std::vector<RawKfPoint> raw_points;
    size_t skipped_points = 0;
    for (const auto& item : array_field_or_empty(group, "keyframe_list")) {
        double time_us = 0.0;
        if (!item.is_object() || !finite_number_field(item, "time_offset", time_us) || time_us < 0.0 ||
            !item.contains("values") || !item.at("values").is_array() || item.at("values").empty() ||
            !item.at("values").at(0).is_number()) {
            ++skipped_points;
            continue;
        }
        const double value = item.at("values").at(0).get<double>();
        if (!std::isfinite(value)) {
            ++skipped_points;
            continue;
        }
        RawKfPoint raw;
        raw.time_us = time_us;
        raw.value = value;
        raw.curve_type = string_field(item, "curveType");
        raw.has_lc = read_control_point(item, "left_control", raw.lc);
        raw.has_rc = read_control_point(item, "right_control", raw.rc);
        raw_points.push_back(std::move(raw));
    }

    std::stable_sort(raw_points.begin(), raw_points.end(), [](const RawKfPoint& a, const RawKfPoint& b) {
        return a.time_us < b.time_us;
    });
    std::vector<RawKfPoint> unique_points;
    for (const auto& point : raw_points) {
        if (!unique_points.empty() && point.time_us - unique_points.back().time_us <= 1e-6) {
            ++skipped_points;
            continue;
        }
        unique_points.push_back(point);
    }

    if (unique_points.empty()) {
        if (skipped_points > 0) {
            capcut::append_warning(warnings, "invalid_keyframe_points",
                                   "Skipped " + std::to_string(skipped_points) +
                                       " invalid, negative-time or duplicate keyframe points; raw keyframes remain in capcutSource.",
                                   segment_id, "common_keyframes", media_material_id);
        }
        capcut::append_warning(warnings, "unsupported_keyframes",
                               "No valid keyframe points could be imported for property: " + property_type,
                               segment_id, "common_keyframes", media_material_id);
        return false;
    }

    if (mapped_group_properties.count(target_property) > 0) {
        capcut::append_warning(warnings, "duplicate_keyframe_property",
                               "Duplicate keyframe property group rejected; first valid group kept for " + property_type +
                                   " (" + target_property + "); raw group preserved in capcutSource.",
                               segment_id, "common_keyframes", media_material_id);
        return false;
    }

    for (size_t i = 0; i + 1 < unique_points.size(); ++i) {
        const double dv = unique_points[i + 1].value - unique_points[i].value;
        if (!std::isfinite(dv)) {
            capcut::append_warning(warnings, "unsafe_keyframe_values",
                                   "Keyframe value span overflows finite difference for " + property_type +
                                       " (unsafe for linear/Bezier evaluation); group rejected and raw values preserved in capcutSource.",
                                   segment_id, "common_keyframes", media_material_id);
            return false;
        }
    }

    if (skipped_points > 0) {
        capcut::append_warning(warnings, "invalid_keyframe_points",
                               "Skipped " + std::to_string(skipped_points) +
                                   " invalid, negative-time or duplicate keyframe points; raw keyframes remain in capcutSource.",
                               segment_id, "common_keyframes", media_material_id);
    }

    std::vector<KeyframePoint> track(unique_points.size());
    for (size_t i = 0; i < unique_points.size(); ++i) {
        track[i].time = capcut::microseconds_to_seconds(unique_points[i].time_us);
        track[i].value = is_volume_db ? capcut::linear_volume_to_db(unique_points[i].value) : unique_points[i].value;
        track[i].easing = "linear";
    }

    size_t degraded_segments = 0;
    for (size_t i = 0; i + 1 < unique_points.size(); ++i) {
        KeyframePoint& k0 = track[i];
        KeyframePoint& k1 = track[i + 1];
        k0.handle_out.reset();
        k1.handle_in.reset();
        k0.easing = "linear";
        const auto& cur = unique_points[i];
        const auto& next = unique_points[i + 1];
        if (cur.curve_type == "Line") continue;
        if (is_volume_db || cur.curve_type != "FreeCurveInOut") {
            ++degraded_segments;
            continue;
        }
        const double dt_us = next.time_us - cur.time_us;
        const double dv = next.value - cur.value;
        if (dt_us <= 1e-6 || !std::isfinite(dv) || std::abs(dv) <= 1e-9 || !cur.has_rc || !next.has_lc) {
            ++degraded_segments;
            continue;
        }
        const std::array<double, 2> h_out{cur.rc[0] / dt_us, cur.rc[1] / dv};
        const std::array<double, 2> h_in{1.0 + next.lc[0] / dt_us, 1.0 + next.lc[1] / dv};
        if (!std::isfinite(h_out[0]) || !std::isfinite(h_out[1]) ||
            !std::isfinite(h_in[0]) || !std::isfinite(h_in[1]) ||
            !std::isfinite(dv * h_out[1]) || !std::isfinite(dv * h_in[1]) ||
            h_out[0] < 0.0 || h_out[0] > 1.0 || h_in[0] < 0.0 || h_in[0] > 1.0) {
            ++degraded_segments;
            continue;
        }
        k0.easing = "bezier";
        k0.handle_out = h_out;
        k1.handle_in = h_in;
    }
    if (degraded_segments > 0) {
        capcut::append_warning(warnings, "keyframe_curve_linear_fallback",
                               "Degraded " + std::to_string(degraded_segments) +
                                   " keyframe segment(s) to linear interpolation (dv≈0, invalid controls or unverified curveType); raw curve preserved in capcutSource.",
                               segment_id, "common_keyframes", media_material_id);
    }

    if (!clip.keyframes.has_value()) clip.keyframes = std::map<std::string, std::vector<KeyframePoint>>{};
    if (is_uniform_scale) {
        if (mapped_group_properties.count("scale_x") == 0) { (*clip.keyframes)["scale_x"] = track; mapped_group_properties.insert("scale_x"); }
        if (mapped_group_properties.count("scale_y") == 0) { (*clip.keyframes)["scale_y"] = track; mapped_group_properties.insert("scale_y"); }
    } else {
        (*clip.keyframes)[target_property] = std::move(track);
        mapped_group_properties.insert(target_property);
    }
    return true;
}

void inspect_segment_refs(const nlohmann::json& segment, const std::string& segment_id,
                          const MaterialIndex& materials, nlohmann::json& warnings,
                          std::set<std::tuple<std::string, std::string, std::string>>& emitted,
                          bool include_unmapped_media_refs,
                          const std::set<std::string>* skip_animation_refs = nullptr) {
    const std::string material_id = string_field(segment, "material_id");
    auto emit_once = [&](const std::string& code, const std::string& message, const std::string& feature, const std::string& mid) {
        if (emitted.emplace(code, segment_id, mid).second) {
            capcut::append_warning(warnings, code, message, segment_id, feature, mid);
        }
    };

    if (is_non_empty_array(segment, "keyframe_refs")) {
        emit_once("unsupported_keyframes", "keyframe_refs were not imported.", "common_keyframes", material_id);
    }
    if (include_unmapped_media_refs && is_non_empty_array(segment, "common_keyframes")) {
        emit_once("unsupported_keyframes", "Segment keyframes were not imported on this track type.", "common_keyframes", material_id);
    }

    for (const auto& ref : array_field_or_empty(segment, "extra_material_refs")) {
        if (!ref.is_string()) continue;
        const std::string ref_id = ref.get<std::string>();
        if (ref_id.empty()) continue;
        if (materials.find("video_effects", ref_id)) {
            emit_once("unsupported_effect", "A video effect was not imported.", "video_effects", ref_id);
        }
        if (materials.find("material_animations", ref_id)) {
            if (!skip_animation_refs || skip_animation_refs->count(ref_id) == 0) {
                emit_once("unsupported_animation", "An animation was not imported.", "material_animations", ref_id);
            }
        }
        if (include_unmapped_media_refs) {
            if (materials.find("transitions", ref_id)) {
                emit_once("unsupported_transition", "A transition was not imported.", "transitions", ref_id);
            }
            for (const char* mask_bucket : {"common_mask", "common_masks", "masks"}) {
                if (materials.find(mask_bucket, ref_id)) {
                    emit_once("unsupported_mask", "A mask was not imported.", mask_bucket, ref_id);
                    break;
                }
            }
            if (materials.find("audio_fades", ref_id)) {
                emit_once("unsupported_audio_fade", "An audio fade was not imported.", "audio_fades", ref_id);
            }
        }
    }
}

struct PendingTransition {
    size_t outgoing_index = 0;
    std::string source_track_id;
    std::string dc_track_id;
    TransitionKind kind = TransitionKind::Dissolve;
    double duration_sec = 0.0;
    std::string segment_id;
    std::string material_id;
};

struct PendingTrackEffect {
    std::string track_type;
    std::string track_id;
    nlohmann::json segment;
};

} // namespace

bool is_capcut_project_path(const std::string& path) {
    if (path.empty()) return false;
    const fs::path input = utf8_to_path(path);
    std::error_code ec;
    if (fs::is_directory(input, ec)) {
        if (fs::exists(input / "draft_content.json", ec) || fs::exists(input / "draft_info.json", ec)) return true;
        nlohmann::json pointer_json;
        if (capcut::read_plaintext_json_object(input / "Timelines" / "project.json", pointer_json)) {
            const std::string main_id = string_field(pointer_json, "main_timeline_id");
            if (safe_timeline_id(main_id)) {
                return fs::exists(input / "Timelines" / utf8_to_path(main_id) / "draft_content.json", ec);
            }
        }
        return false;
    }
    const auto filename = to_lower_ascii(path_to_utf8(input.filename()));
    if (filename.size() > 9 && filename.compare(filename.size() - 9, 9, ".json.txt") == 0) return true;
    return filename == "draft_content.json" || filename == "draft_info.json";
}

CapCutImportResult import_capcut_project(const std::string& path) {
    return import_capcut_project(path, CapCutImportOptions{});
}

CapCutImportResult import_capcut_project(const std::string& path, const CapCutImportOptions& options) {
    bool mode_valid = false;
    const std::string encrypted_mode = capcut::normalize_encrypted_draft_mode(options.encrypted_mode, &mode_valid);
    if (!mode_valid) {
        throw std::runtime_error("ENCRYPTED_DRAFT_MODE_INVALID: mode must be plaintext_only, auto or require (got '" +
                                 capcut::sanitize_capcut_utf8(options.encrypted_mode) + "')");
    }
    if (options.timeout_ms <= 0) {
        throw std::runtime_error("ENCRYPTED_DRAFT_OPTIONS_INVALID: timeoutMs must be a positive integer");
    }
    const SelectedDraft selected = encrypted_mode == "plaintext_only"
        ? select_draft_source_plaintext(path)
        : select_draft_source_encrypted(path, options, encrypted_mode);
    const nlohmann::json& root = selected.document;
    const fs::path& draft_root = selected.draft_root;

    CapCutImportResult result;
    result.document.version = 1;
    result.document.project = Project::make_default();
    auto& project = result.document.project;
    const auto& canvas = object_field_or_empty(root, "canvas_config");
    project.width = std::max(16, static_cast<int>(number_field(canvas, "width", project.width)));
    project.height = std::max(16, static_cast<int>(number_field(canvas, "height", project.height)));
    const double draft_fps = number_field(root, "fps", project.fps);
    project.fps = draft_fps > 0.0 ? draft_fps : 30.0;
    project.settings_locked = true;

    const MaterialIndex materials(root.at("materials"));
    const MetaRegistry registry(selected.meta_info, selected.has_meta_info, draft_root);

    nlohmann::json warnings = nlohmann::json::array();
    for (const auto& note : selected.failed_decrypt_notes) {
        if (note.value("kind", std::string()) != "candidate") continue;
        const std::string cand = note.value("candidate", std::string());
        const std::string fcode = note.value("code", std::string());
        const std::string fmsg = note.value("message", std::string());
        std::string wmsg = "Candidate " + cand + " was not plaintext and failed isolated decryption [" + fcode + "]: " + fmsg;
        if (selected.fell_back_to_plaintext && !selected.document_decrypted) {
            wmsg += "; import fell back to a plaintext candidate instead of the failed candidate (degraded source selection)";
        } else {
            wmsg += "; continued to a subsequent candidate";
        }
        capcut::append_warning(warnings, "encrypted_candidate_decrypt_failed", capcut::sanitize_capcut_utf8(wmsg),
                               "", "encrypted_draft");
    }
    if (!selected.meta_decrypt_error.empty()) {
        capcut::append_warning(warnings, "draft_meta_decrypt_failed",
            "draft_meta_info.json exists but could not be decrypted; sidecar registration was not applied: " + selected.meta_decrypt_error,
            "", "draft_meta_info");
    }
    nlohmann::json missing = nlohmann::json::array();
    nlohmann::json capcut_segments = nlohmann::json::array();
    nlohmann::json imported_segment_ids = nlohmann::json::array();
    std::set<std::string> imported_segment_id_set;
    nlohmann::json imported_segment_sources = nlohmann::json::array();
    std::map<std::string, size_t> video_tracks;
    std::map<std::string, size_t> audio_tracks;
    std::map<std::pair<std::string, std::string>, std::string> asset_ids_by_material;
    std::map<std::string, std::string> resolved_media_assets;
    std::set<std::string> missing_set;
    std::set<std::tuple<std::string, std::string, std::string>> emitted_ref_warnings;
    size_t next_video = 0;
    size_t next_audio = 0;
    size_t track_index = 0;
    bool caption_style_initialized = false;
    const std::string source_variant = capcut::variant_from_platform(root);
    std::vector<PendingTransition> pending_transitions;
    size_t mapped_audio_fades = 0;
    size_t mapped_text_ranges = 0;
    size_t mapped_text_cue_styles = 0;
    size_t mapped_effect_segments = 0;
    size_t mapped_filter_segments = 0;
    size_t mapped_effect_fx_attachments = 0;
    size_t mapped_filter_fx_attachments = 0;
    size_t mapped_text_animations = 0;
    size_t mapped_text_motion_cues = 0;
    nlohmann::json effect_mappings = nlohmann::json::array();
    nlohmann::json text_animation_mappings = nlohmann::json::array();
    std::vector<PendingTrackEffect> pending_track_effects;

    auto video_track = [&](const std::string& key) -> std::string {
        auto [it, inserted] = video_tracks.emplace(key, next_video);
        if (inserted) ++next_video;
        const size_t index = it->second;
        while (project.video_tracks.size() <= index) project.video_tracks.push_back(Track::make(TrackKind::Video));
        return project.video_tracks[index].id;
    };
    auto audio_track = [&](const std::string& key) -> std::string {
        auto [it, inserted] = audio_tracks.emplace(key, next_audio);
        if (inserted) ++next_audio;
        const size_t index = it->second;
        while (project.audio_tracks.size() <= index) project.audio_tracks.push_back(Track::make(TrackKind::Audio));
        return project.audio_tracks[index].id;
    };

    for (const auto& track : root.at("tracks")) {
        ++track_index;
        if (!track.is_object()) continue;
        const std::string type = to_lower_ascii(string_field(track, "type"));
        const std::string track_id = string_field(track, "id");
        const std::string track_key = track_id.empty() ? ("#anonymous_track_" + std::to_string(track_index)) : track_id;

        if (type == "effect" || type == "filter") {
            for (const auto& segment : array_field_or_empty(track, "segments")) {
                if (!segment.is_object()) continue;
                inspect_segment_refs(segment, string_field(segment, "id"), materials, warnings,
                                     emitted_ref_warnings, false);
                pending_track_effects.push_back({type, track_id, segment});
            }
            continue;
        }

        if (type != "video" && type != "audio" && type != "text") {
            for (const auto& segment : array_field_or_empty(track, "segments")) {
                if (segment.is_object()) {
                    inspect_segment_refs(segment, string_field(segment, "id"), materials, warnings, emitted_ref_warnings, true);
                }
            }
            capcut::append_warning(warnings, "unsupported_track", "Track type was not imported: " + type,
                                   track_id, type.empty() ? "track" : type);
            continue;
        }

        size_t seg_index = 0;
        for (const auto& segment : array_field_or_empty(track, "segments")) {
            const size_t seg_idx = seg_index++;
            const std::string seg_source_ptr = "/tracks/" + std::to_string(track_index - 1) + "/segments/" + std::to_string(seg_idx);
            if (!segment.is_object()) continue;
            const std::string segment_id = string_field(segment, "id");
            const std::string material_id = string_field(segment, "material_id");
            if (!bool_field(segment, "visible", true)) {
                inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, true);
                continue;
            }
            const auto& target = object_field_or_empty(segment, "target_timerange");
            const auto& source = object_field_or_empty(segment, "source_timerange");
            const double start = capcut::microseconds_to_seconds(number_field(target, "start", 0.0));
            const double duration = capcut::microseconds_to_seconds(number_field(target, "duration", 0.0));
            const double source_start = capcut::microseconds_to_seconds(number_field(source, "start", 0.0));
            if (duration <= 0.0) {
                capcut::append_warning(warnings, "invalid_segment_duration", "A zero-length segment was skipped.",
                                       segment_id, "segment_duration", material_id);
                inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, true);
                continue;
            }

            if (type == "text") {
                struct PlannedAnimContainer {
                    std::string ref_id;
                    std::vector<std::string> mapped_ids;
                    std::vector<std::string> unmapped_descs;
                    std::string timing_detail;
                    size_t mapped_count = 0;
                    bool invalid_or_empty = false;
                };
                std::vector<PlannedAnimContainer> planned_anim_containers;
                std::set<std::string> text_anim_refs_handled;
                std::vector<std::string> mapped_fade_container_ids;
                std::vector<std::string> mapped_fade_anim_ids;
                std::string mapped_motion_kind;
                if (source_variant == "cc" || source_variant == "lv") {
                    std::set<std::string> seen_anim_containers;
                    for (const auto& ref : array_field_or_empty(segment, "extra_material_refs")) {
                        if (!ref.is_string()) continue;
                        const std::string ref_id = ref.get<std::string>();
                        if (ref_id.empty()) continue;
                        const nlohmann::json* container = materials.find("material_animations", ref_id);
                        if (!container) continue;
                        text_anim_refs_handled.insert(ref_id);
                        if (!seen_anim_containers.insert(ref_id).second) continue;
                        PlannedAnimContainer plan;
                        plan.ref_id = ref_id;
                        const auto& anims = array_field_or_empty(*container, "animations");
                        if (!container->is_object() || anims.empty()) {
                            plan.invalid_or_empty = true;
                            planned_anim_containers.push_back(std::move(plan));
                            continue;
                        }
                        size_t entry_index = 0;
                        for (const auto& anim : anims) {
                            ++entry_index;
                            const std::string aid = string_field(anim, "id");
                            const std::string rid = string_field(anim, "resource_id");
                            const auto* reg = capcut::find_capcut_effect_registry_entry(
                                source_variant, capcut::kEffectCategoryTextAnimation, aid, rid);
                            if (reg && reg->status != "unverified" && anim.is_object()) {
                                if (mapped_motion_kind.empty()) mapped_motion_kind = reg->target_kind;
                                plan.mapped_ids.push_back(aid);
                                mapped_fade_anim_ids.push_back(aid);
                                ++plan.mapped_count;
                                if (!plan.timing_detail.empty()) plan.timing_detail += "; ";
                                plan.timing_detail += aid + " start=" + std::to_string(number_field(anim, "start", 0.0)) +
                                    "us duration=" + std::to_string(number_field(anim, "duration", 0.0)) + "us";
                            } else {
                                plan.unmapped_descs.push_back(aid.empty() ? ("index " + std::to_string(entry_index - 1)) : aid);
                            }
                        }
                        if (plan.mapped_count > 0) mapped_fade_container_ids.push_back(ref_id);
                        planned_anim_containers.push_back(std::move(plan));
                    }
                }
                const nlohmann::json* text = materials.find("texts", material_id);
                if (!text) {
                    inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, true);
                    capcut::append_warning(warnings, "missing_text_material", "Text material was not found: " + material_id,
                                           segment_id, "texts", material_id);
                    continue;
                }
                nlohmann::json parsed_content;
                const std::string content = text_from_material(*text, &parsed_content);
                if (content.empty()) {
                    inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, true);
                    capcut::append_warning(warnings, "empty_text", "An empty text segment was skipped.",
                                           segment_id, "plain_text", material_id);
                    continue;
                }
                inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, true,
                                     text_anim_refs_handled.empty() ? nullptr : &text_anim_refs_handled);
                CaptionStyle cue_style = caption_style_from_material(*text);
                const double material_base_font_size = cue_style.size;
                size_t segment_mapped_ranges = 0;
                std::vector<CaptionStyleRange> cue_ranges = parse_caption_text_ranges(
                    parsed_content, content, cue_style, material_base_font_size,
                    warnings, segment_id, material_id, segment_mapped_ranges);
                if (!caption_style_initialized) {
                    if (!project.captions.has_value()) project.captions = CaptionTrack{};
                    project.captions->style = cue_style;
                    caption_style_initialized = true;
                }
                CaptionOverride override;
                override.id = segment_id.empty() ? generate_uuid() : segment_id;
                override.time = start;
                override.end = start + duration;
                override.text = content;
                override.style = std::move(cue_style);
                override.style_ranges = std::move(cue_ranges);
                for (const auto& plan : planned_anim_containers) {
                    if (plan.invalid_or_empty) {
                        capcut::append_warning(warnings, "unsupported_animation",
                            "Animation container has no importable animations; raw animation preserved in capcutSource.",
                            segment_id, "material_animations", plan.ref_id);
                        continue;
                    }
                    for (const auto& desc : plan.unmapped_descs) {
                        capcut::append_warning(warnings, "unsupported_animation",
                            "Animation entry " + desc + " was not mapped (unverified ID or variant); raw animation preserved.",
                            segment_id, "material_animations", plan.ref_id);
                    }
                    if (plan.mapped_count > 0) {
                        mapped_text_animations += plan.mapped_count;
                        capcut::append_warning(warnings, "unverified_animation_timing",
                            "Mapped cc text Fade animation(s) to DirectCut fixed fade_up motion; source animation timing (" +
                                plan.timing_detail + ") differs from fixed fade_up duration/displacement and is approximate, not lossless.",
                            segment_id, "material_animations", plan.ref_id, "warning", true);
                    }
                }
                if (!mapped_motion_kind.empty() && override.style.has_value()) {
                    override.style->motion = mapped_motion_kind;
                    ++mapped_text_motion_cues;
                    override.extra_fields["capcutAnimations"] = {
                        {"containerMaterialIds", mapped_fade_container_ids},
                        {"animationIds", mapped_fade_anim_ids},
                        {"motion", mapped_motion_kind},
                        {"status", "approximate"}
                    };
                    text_animation_mappings.push_back({
                        {"segmentId", segment_id},
                        {"captionId", override.id.value_or("")},
                        {"containerMaterialIds", mapped_fade_container_ids},
                        {"animationIds", mapped_fade_anim_ids},
                        {"motion", mapped_motion_kind},
                        {"status", "approximate"}
                    });
                }
                mapped_text_ranges += segment_mapped_ranges;
                ++mapped_text_cue_styles;
                const std::string override_id = override.id.value_or("");
                project.captions->overrides.push_back(std::move(override));
                capcut_segments.push_back({
                    {"segmentId", segment_id},
                    {"trackId", track_id},
                    {"captionId", override_id},
                    {"materialId", material_id}
                });
                if (!segment_id.empty() && imported_segment_id_set.insert(segment_id).second) {
                    imported_segment_ids.push_back(segment_id);
                }
                imported_segment_sources.push_back({
                    {"key", segment_id.empty() ? seg_source_ptr : segment_id},
                    {"segmentId", segment_id},
                    {"sourcePointer", seg_source_ptr},
                    {"trackId", track_id},
                    {"kind", "text"},
                    {"captionId", override_id}
                });
                continue;
            }

            const char* material_kind = type == "audio" ? "audios" : "videos";
            const nlohmann::json* media = materials.find(material_kind, material_id);
            if (!media) {
                capcut::append_warning(warnings, "missing_material", "Media material was not found: " + material_id,
                                       segment_id, material_kind, material_id);
                inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, true);
                continue;
            }

            const MediaPathChoice path_choice = choose_media_path(draft_root, *media, registry);
            const std::pair<std::string, std::string> material_key{material_kind, string_field(*media, "id", material_id)};
            auto asset_it = asset_ids_by_material.find(material_key);
            std::string asset_id;
            if (asset_it != asset_ids_by_material.end()) {
                asset_id = asset_it->second;
            } else {
                MediaAsset asset;
                asset.id = string_field(*media, "id", material_id.empty() ? generate_uuid() : material_id);
                if (project.find_asset(asset.id)) asset.id += "_" + std::to_string(project.assets.size());
                asset.path = path_choice.path;
                std::string asset_name = string_field(*media, "material_name");
                if (asset_name.empty()) asset_name = string_field(*media, "name");
                if (asset_name.empty() && !asset.path.empty()) asset_name = path_to_utf8(utf8_to_path(asset.path).filename());
                if (asset_name.empty()) asset_name = material_id;
                asset.name = asset_name;
                const std::string media_type = to_lower_ascii(string_field(*media, "type"));
                const bool photo = media_type == "photo";
                asset.kind = type == "audio" ? MediaKind::Audio : (photo ? MediaKind::Image : MediaKind::Video);
                asset.duration = capcut::microseconds_to_seconds(number_field(*media, "duration", 0.0));
                asset.width = static_cast<int>(number_field(*media, "width", 0.0));
                asset.height = static_cast<int>(number_field(*media, "height", 0.0));
                asset.fps = project.fps;
                asset.has_audio = type == "audio" || media_type == "video";
                asset.extra_fields["capcutSource"] = {
                    {"materialKind", material_kind},
                    {"materialId", material_id},
                    {"localMaterialId", string_field(*media, "local_material_id")}
                };
                asset_id = asset.id;
                asset_ids_by_material.emplace(material_key, asset_id);
                project.assets.push_back(std::move(asset));
            }
            if (!path_choice.original_resolved.empty()) resolved_media_assets[path_choice.original_resolved] = asset_id;
            if (!path_choice.path.empty()) resolved_media_assets[path_choice.path] = asset_id;

            const MediaAsset* asset_ptr = project.find_asset(asset_id);
            const std::string asset_path = asset_ptr ? asset_ptr->path : path_choice.path;
            if (!MetaRegistry::file_exists(asset_path)) {
                if (missing_set.insert(asset_id).second) missing.push_back(asset_path.empty() ? asset_id : asset_path);
                capcut::append_warning(warnings, "missing_media", "Media file is missing: " + asset_path,
                                       segment_id, material_kind, material_id);
            }

            const std::string media_type = to_lower_ascii(string_field(*media, "type"));
            const bool photo = media_type == "photo";
            Clip clip;
            clip.id = segment_id.empty() ? generate_uuid() : segment_id;
            clip.track_id = type == "audio" ? audio_track(track_key) : video_track(track_key);
            clip.kind = type == "audio" ? ClipKind::Audio : (photo ? ClipKind::Image : ClipKind::Video);
            clip.asset_id = asset_id;
            clip.start = start;
            clip.duration = duration;
            clip.source_start = source_start;
            clip.speed = std::max(0.05, number_field(segment, "speed", 1.0));
            const double volume = number_field(segment, "volume", 1.0);
            clip.gain_db = volume <= 0.0 ? -91.0 : 20.0 * std::log10(volume);
            if (segment.contains("clip") && segment.at("clip").is_object()) {
                const auto& transform = segment.at("clip");
                const auto& scale = object_field_or_empty(transform, "scale");
                const auto& offset = object_field_or_empty(transform, "transform");
                const auto& flip = object_field_or_empty(transform, "flip");
                ClipTransform mapped;
                mapped.scale_x = number_field(scale, "x", 1.0);
                mapped.scale_y = number_field(scale, "y", 1.0);
                mapped.x = number_field(offset, "x", 0.0);
                mapped.y = number_field(offset, "y", 0.0);
                mapped.rotation = number_field(transform, "rotation", 0.0);
                mapped.flip_h = bool_field(flip, "horizontal", false);
                mapped.flip_v = bool_field(flip, "vertical", false);
                clip.transform = mapped;
                if (transform.contains("alpha")) {
                    double alpha = 0.0;
                    if (finite_number_field(transform, "alpha", alpha) && alpha >= 0.0 && alpha <= 1.0) {
                        KeyframePoint kp;
                        kp.time = 0.0;
                        kp.value = alpha;
                        kp.easing = "linear";
                        if (!clip.keyframes.has_value()) clip.keyframes = std::map<std::string, std::vector<KeyframePoint>>{};
                        (*clip.keyframes)["opacity"] = {kp};
                    } else {
                        capcut::append_warning(warnings, "invalid_opacity",
                                               "Segment clip.alpha must be a finite number in [0, 1]; alpha was not imported.",
                                               segment_id, "opacity", material_id);
                    }
                }
            }
            clip.extra_fields["capcutSource"] = {{"segmentId", segment_id}, {"trackId", track_id}};

            std::set<std::string> mapped_group_properties;
            for (const auto& group : array_field_or_empty(segment, "common_keyframes")) {
                if (group.is_object()) {
                    map_keyframe_group(group, segment_id, material_id, mapped_group_properties, clip, warnings);
                } else {
                    capcut::append_warning(warnings, "unsupported_keyframes", "Non-object keyframe group was not imported.",
                                           segment_id, "common_keyframes", material_id);
                }
            }

            std::set<std::string> handled_refs;
            bool applied_audio_fade = false;
            for (const auto& ref : array_field_or_empty(segment, "extra_material_refs")) {
                if (!ref.is_string()) continue;
                const std::string ref_id = ref.get<std::string>();
                if (ref_id.empty() || !handled_refs.insert(ref_id).second) continue;

                if (const nlohmann::json* transition = materials.find("transitions", ref_id)) {
                    double duration_us = 0.0;
                    const auto mapped_kind = capcut::find_transition_kind_for_capcut(source_variant, *transition);
                    if (mapped_kind.has_value() && finite_number_field(*transition, "duration", duration_us) &&
                        duration_us > 0.0 && std::isfinite(duration_us / 1000000.0)) {
                        PendingTransition pending;
                        pending.outgoing_index = project.clips.size();
                        pending.source_track_id = track_id;
                        pending.dc_track_id = clip.track_id;
                        pending.kind = *mapped_kind;
                        pending.duration_sec = capcut::microseconds_to_seconds(duration_us);
                        pending.segment_id = segment_id;
                        pending.material_id = ref_id;
                        pending_transitions.push_back(std::move(pending));
                    } else {
                        capcut::append_warning(warnings, "unsupported_transition",
                                               "Transition variant/effect ID is not verified for import or duration is invalid; raw transition preserved.",
                                               segment_id, "transitions", ref_id);
                    }
                }

                if (const nlohmann::json* mask = materials.find("common_mask", ref_id)) {
                    const auto parsed_shape = capcut::parse_capcut_common_mask_shape(*mask);
                    if (parsed_shape.has_value() && capcut::is_supported_common_mask_material(mask)) {
                        const auto& cfg = object_field_or_empty(*mask, "config");
                        double width = 0.5, height = 0.5, value = 0.0;
                        finite_number_field(cfg, "width", width);
                        finite_number_field(cfg, "height", height);
                        ClipMaskItem item;
                        item.id = string_field(*mask, "id", ref_id);
                        if (item.id.empty()) item.id = ref_id;
                        item.enabled = bool_field(segment, "enable_video_mask", true);
                        item.shape = *parsed_shape;
                        item.width = width > 0.0 ? width : 0.5;
                        item.height = height > 0.0 ? height : 0.5;
                        double cx = 0.0, cy = 0.0;
                        bool bad_center = (cfg.contains("centerX") && !finite_number_field(cfg, "centerX", cx)) ||
                            (cfg.contains("centerY") && !finite_number_field(cfg, "centerY", cy));
                        item.x = capcut::mask_center_x_from_capcut(cx);
                        item.y = capcut::mask_center_y_from_capcut(cy);
                        if (bad_center) {
                            capcut::append_warning(warnings, "unverified_mask_center",
                                                   "Mask centerX/centerY is invalid; center defaulted to (0.5, 0.5), raw config preserved.",
                                                   segment_id, "common_mask", ref_id);
                        }
                        if (finite_number_field(cfg, "rotation", value)) item.rotation = value;
                        if (finite_number_field(cfg, "feather", value)) item.feather = std::max(0.0, value);
                        if (finite_number_field(cfg, "roundCorner", value)) item.corners = std::max(0.0, value);
                        item.keep_outside = bool_field(cfg, "invert", false);
                        if (is_non_empty_array(*mask, "common_keyframes") || is_non_empty_array(*mask, "keyframes")) {
                            capcut::append_warning(warnings, "unverified_mask_keyframes",
                                                   "Mask geometry keyframes were not imported because their encoding is unverified.",
                                                   segment_id, "mask_geometry_keyframes", ref_id);
                        }
                        if (!clip.masks.has_value()) clip.masks = std::vector<ClipMaskItem>{};
                        clip.masks->push_back(std::move(item));
                    } else {
                        capcut::append_warning(warnings, "unsupported_mask",
                                               "Unsupported common_mask shape or invalid geometry; raw mask preserved.",
                                               segment_id, "common_mask", ref_id);
                    }
                }
                for (const char* other_mask_bucket : {"masks", "common_masks"}) {
                    if (materials.find(other_mask_bucket, ref_id)) {
                        capcut::append_warning(warnings, "unsupported_mask",
                                               "Mask bucket has no verified non-empty sample evidence and was not imported.",
                                               segment_id, other_mask_bucket, ref_id);
                        break;
                    }
                }

                if (const nlohmann::json* fade = materials.find("audio_fades", ref_id)) {
                    double in_us = 0.0, out_us = 0.0;
                    bool type_ok = true;
                    if (fade->contains("fade_type")) {
                        double fade_type = 0.0;
                        type_ok = finite_number_field(*fade, "fade_type", fade_type) && fade_type == 0.0;
                    }
                    const bool durations_ok = finite_number_field(*fade, "fade_in_duration", in_us) && in_us >= 0.0 &&
                        finite_number_field(*fade, "fade_out_duration", out_us) && out_us >= 0.0;
                    const double fade_in_sec = capcut::microseconds_to_seconds(in_us);
                    const double fade_out_sec = capcut::microseconds_to_seconds(out_us);
                    if (type_ok && durations_ok && fade_in_sec + fade_out_sec <= duration + 1e-6) {
                        if (applied_audio_fade) {
                            capcut::append_warning(warnings, "duplicate_audio_fade",
                                                   "Conflicting additional audio fade ignored; first valid audio fade on this segment was kept.",
                                                   segment_id, "audio_fades", ref_id);
                        } else {
                            clip.fade_in = fade_in_sec;
                            clip.fade_out = fade_out_sec;
                            clip.fade_in_curve = FadeCurve::Linear;
                            clip.fade_out_curve = FadeCurve::Linear;
                            applied_audio_fade = true;
                            ++mapped_audio_fades;
                        }
                    } else {
                        capcut::append_warning(warnings, "unsupported_audio_fade",
                                               "Audio fade duration or fade_type is invalid/unverified; raw fade preserved.",
                                               segment_id, "audio_fades", ref_id);
                    }
                }

                if (const nlohmann::json* speed = materials.find("speeds", ref_id)) {
                    bool mode_nonzero = false;
                    if (speed->contains("mode")) {
                        double mode = 0.0;
                        mode_nonzero = !finite_number_field(*speed, "mode", mode) || std::abs(mode) > 1e-9;
                    }
                    const bool has_curve = speed->contains("curve_speed") && non_empty_curve_value(speed->at("curve_speed"));
                    if (mode_nonzero || has_curve) {
                        capcut::append_warning(warnings, "unverified_speed_curve",
                                               "Speed curve or non-constant speed mode was not converted because point x-domain semantics are unverified; constant segment.speed and raw material preserved.",
                                               segment_id, "curve_speed", ref_id);
                    }
                }
            }
            inspect_segment_refs(segment, segment_id, materials, warnings, emitted_ref_warnings, false);
            capcut::import_segment_phase_b(segment, [&](const std::string& b, const std::string& id) {
                return materials.find(b, id);
            }, clip);
            const std::string imported_clip_id = clip.id;
            project.clips.push_back(std::move(clip));
            if (!segment_id.empty() && imported_segment_id_set.insert(segment_id).second) {
                imported_segment_ids.push_back(segment_id);
            }
            imported_segment_sources.push_back({
                {"key", segment_id.empty() ? seg_source_ptr : segment_id},
                {"segmentId", segment_id},
                {"sourcePointer", seg_source_ptr},
                {"trackId", track_id},
                {"kind", "media"},
                {"clipId", imported_clip_id}
            });
        }
    }

    if (!pending_transitions.empty()) {
        const capcut_fast::ClipSeamIndex seam_idx(project.clips);
        for (const auto& pending : pending_transitions) {
            if (pending.outgoing_index >= project.clips.size()) continue;
            const double seam = project.clips[pending.outgoing_index].end();
            const size_t best_index = seam_idx.find_seam_target(
                pending.dc_track_id, pending.source_track_id, pending.outgoing_index, seam, project.clips.size());
            if (best_index < project.clips.size() && !project.clips[best_index].transition_in.has_value()) {
                Transition transition;
                transition.kind = pending.kind;
                transition.duration = pending.duration_sec;
                project.clips[best_index].transition_in = std::move(transition);
            } else {
                capcut::append_warning(warnings, "unsupported_transition",
                                       "Dissolve transition has no contiguous next segment on the same source track (or target already has a transition); raw transition preserved.",
                                       pending.segment_id, "transitions", pending.material_id);
            }
        }
    }

    const capcut_fast::VisualClipIntervalIndex visual_interval_idx(project.clips);
    std::vector<size_t> effect_targets_buf;
    for (const auto& pending : pending_track_effects) {
        const auto& segment = pending.segment;
        const std::string segment_id = string_field(segment, "id");
        const std::string material_id = string_field(segment, "material_id");
        if (!bool_field(segment, "visible", true)) continue;

        const bool prefer_filter = pending.track_type == "filter";
        const char* primary_bucket = prefer_filter ? "effects" : "video_effects";
        const char* secondary_bucket = prefer_filter ? "video_effects" : "effects";
        const nlohmann::json* mat = materials.find(primary_bucket, material_id);
        std::string category = prefer_filter ? capcut::kEffectCategoryFilter : capcut::kEffectCategoryVideoEffect;
        const char* feature_key = prefer_filter ? "effects_filter" : "video_effects";
        if (!mat) {
            mat = materials.find(secondary_bucket, material_id);
            if (mat) {
                category = prefer_filter ? capcut::kEffectCategoryVideoEffect : capcut::kEffectCategoryFilter;
                feature_key = prefer_filter ? "video_effects" : "effects_filter";
            }
        }
        if (!mat || !mat->is_object()) {
            capcut::append_warning(warnings, "unsupported_effect",
                "Effect/filter track segment material was not found in video_effects/effects; raw segment preserved in capcutSource.",
                segment_id, feature_key, material_id);
            continue;
        }
        const std::string effect_id = string_field(*mat, "effect_id");
        const std::string resource_id = string_field(*mat, "resource_id");
        const auto* reg = capcut::find_capcut_effect_registry_entry(source_variant, category, effect_id, resource_id);
        if (!reg || reg->status == "unverified") {
            capcut::append_warning(warnings, "unsupported_effect",
                "Effect/filter effect_id, resource_id or source variant is not verified for import; raw segment/material preserved in capcutSource.",
                segment_id, feature_key, material_id);
            continue;
        }

        const auto& target = object_field_or_empty(segment, "target_timerange");
        double start_us = 0.0, dur_us = 0.0;
        double eff_start = 0.0, eff_dur = 0.0;
        bool time_ok = finite_number_field(target, "start", start_us) && start_us >= 0.0 &&
            finite_number_field(target, "duration", dur_us) && dur_us > 0.0;
        if (time_ok) {
            eff_start = start_us / 1000000.0;
            eff_dur = dur_us / 1000000.0;
            time_ok = std::isfinite(eff_start) && std::isfinite(eff_dur) && eff_dur > 0.0 &&
                std::isfinite(eff_start + eff_dur);
        }
        double apply_target_type = 0.0;
        const double expected_att = category == capcut::kEffectCategoryVideoEffect ? 2.0 : 0.0;
        const bool att_ok = finite_number_field(*mat, "apply_target_type", apply_target_type) &&
            apply_target_type == expected_att;
        if (!time_ok || !att_ok) {
            capcut::append_warning(warnings, "unverified_effect_scope",
                "Effect/filter target_timerange is invalid or apply_target_type does not match expected " +
                    std::to_string(static_cast<int>(expected_att)) + " scope; fx not applied and raw source preserved.",
                segment_id, feature_key, material_id);
            continue;
        }
        double value = 0.0;
        if (!finite_number_field(*mat, "value", value)) {
            capcut::append_warning(warnings, "invalid_effect_value",
                "Effect/filter value is missing or not a finite number; intensity cannot be determined and fx was not applied.",
                segment_id, feature_key, material_id);
            continue;
        }
        const double intensity = std::clamp(value, 0.0, 1.0);
        const double eff_end = eff_start + eff_dur;
        visual_interval_idx.query_overlaps(eff_start, eff_end, effect_targets_buf);
        const auto& targets = effect_targets_buf;
        if (category == capcut::kEffectCategoryVideoEffect) {
            if (targets.empty()) {
                capcut::append_warning(warnings, "unverified_effect_scope",
                    "Global video effect overlaps no visual media clips; fx was not applied and raw source preserved.",
                    segment_id, feature_key, material_id);
                continue;
            }
        } else if (targets.size() != 1) {
            capcut::append_warning(warnings, "unverified_effect_scope",
                "Filter apply_target_type=0 requires exactly one intersecting video/image clip, found " +
                    std::to_string(targets.size()) + "; fx was not applied and raw source preserved.",
                segment_id, feature_key, material_id);
            continue;
        }

        constexpr double kScopeRangeEpsSec = 1e-5;
        const std::string base_reason = "Approximate DirectCut built-in FX equivalent; not pixel-equivalent to proprietary CapCut shader/parameters.";
        const std::string extrap_note = " Source timerange only partially overlaps some target clip(s); ClipFxItem is clip-scoped and applies to each target clip's whole duration (time-window extrapolation).";
        const nlohmann::json source_timerange = {{"start", start_us}, {"duration", dur_us}};
        nlohmann::json target_clip_ids = nlohmann::json::array();
        nlohmann::json deduplicated_clip_ids = nlohmann::json::array();
        nlohmann::json target_clip_ranges = nlohmann::json::array();
        bool any_extrapolated = false;
        size_t added_attachments = 0;
        for (const size_t ci : targets) {
            Clip& clip = project.clips[ci];
            const double clip_start = clip.start;
            const double clip_end = clip.end();
            const bool extrapolated = (clip_start < eff_start - kScopeRangeEpsSec) || (clip_end > eff_end + kScopeRangeEpsSec);
            if (extrapolated) any_extrapolated = true;
            target_clip_ranges.push_back({
                {"clipId", clip.id},
                {"start", clip_start},
                {"end", clip_end},
                {"duration", clip.duration},
                {"durationExtrapolated", extrapolated}
            });
            const std::string fx_id = "capcut-" + material_id;
            if (!clip.fx_stack.has_value()) clip.fx_stack = std::vector<ClipFxItem>{};
            bool exists = false;
            for (const auto& existing : *clip.fx_stack) {
                if (existing.id == fx_id) { exists = true; break; }
            }
            if (!exists) {
                ClipFxItem fx;
                fx.id = fx_id;
                fx.kind = reg->target_kind;
                fx.enabled = true;
                fx.intensity = intensity;
                clip.fx_stack->push_back(std::move(fx));
                ++added_attachments;
                auto& cs = clip.extra_fields["capcutSource"];
                if (!cs.is_object()) cs = nlohmann::json::object();
                if (!cs.contains("appliedEffects") || !cs["appliedEffects"].is_array()) cs["appliedEffects"] = nlohmann::json::array();
                cs["appliedEffects"].push_back({
                    {"segmentId", segment_id},
                    {"materialId", material_id},
                    {"effectId", effect_id},
                    {"resourceId", resource_id},
                    {"kind", reg->target_kind},
                    {"status", reg->status},
                    {"sourceTimerange", source_timerange},
                    {"clipTimerange", {{"start", clip_start}, {"end", clip_end}, {"duration", clip.duration}}},
                    {"durationExtrapolated", extrapolated},
                    {"approximateReason", base_reason + (extrapolated ? extrap_note : std::string())}
                });
                target_clip_ids.push_back(clip.id);
            } else {
                deduplicated_clip_ids.push_back(clip.id);
            }
        }
        if (category == capcut::kEffectCategoryVideoEffect) {
            ++mapped_effect_segments;
            mapped_effect_fx_attachments += added_attachments;
        } else {
            ++mapped_filter_segments;
            mapped_filter_fx_attachments += added_attachments;
        }
        effect_mappings.push_back({
            {"segmentId", segment_id},
            {"trackId", pending.track_id},
            {"materialId", material_id},
            {"effectId", effect_id},
            {"resourceId", resource_id},
            {"kind", reg->target_kind},
            {"intensity", intensity},
            {"targetClipIds", target_clip_ids},
            {"deduplicatedClipIds", deduplicated_clip_ids},
            {"deduplicated", !deduplicated_clip_ids.empty()},
            {"sourceTimerange", source_timerange},
            {"targetClipRanges", target_clip_ranges},
            {"durationExtrapolated", any_extrapolated},
            {"status", reg->status},
            {"approximateReason", base_reason + (any_extrapolated ? extrap_note : std::string())}
        });
    }

    if (project.captions.has_value()) {
        std::sort(project.captions->overrides.begin(), project.captions->overrides.end(), [](const auto& a, const auto& b) {
            return a.time < b.time;
        });
        project.captions->extra_fields["capcutSegments"] = std::move(capcut_segments);
    }
    project.sanitize();

    std::string base_name = string_field(root, "name");
    if (base_name.empty()) base_name = path_to_utf8(draft_root.filename());
    if (base_name.empty()) base_name = "CapCut Import";
    result.title = base_name + ".dcut";

    const std::string source_file_string = path_to_generic_utf8(selected.source_file);
    capcut::SourcePathAssetContext path_asset_context;
    path_asset_context.resolved_path_assets = resolved_media_assets;
    for (const char* bucket_name : {"videos", "audios"}) {
        const auto bucket_it = root.at("materials").find(bucket_name);
        if (bucket_it == root.at("materials").end() || !bucket_it->is_array()) continue;
        const auto& items = *bucket_it;
        for (size_t i = 0; i < items.size(); ++i) {
            if (!items.at(i).is_object()) continue;
            const auto asset_it = asset_ids_by_material.find({bucket_name, string_field(items.at(i), "id")});
            if (asset_it != asset_ids_by_material.end()) {
                path_asset_context.owner_pointer_assets[
                    "/materials/" + std::string(bucket_name) + "/" + std::to_string(i)] = asset_it->second;
            }
        }
    }
    std::map<std::string, std::string> asset_by_local_material_id;
    for (const auto& asset : project.assets) {
        const auto src_it = asset.extra_fields.find("capcutSource");
        if (src_it == asset.extra_fields.end() || !src_it->is_object()) continue;
        const std::string local_id = string_field(*src_it, "localMaterialId");
        if (!local_id.empty() && !asset_by_local_material_id.count(local_id)) {
            asset_by_local_material_id[local_id] = asset.id;
        }
    }
    if (selected.has_meta_info) {
        const auto& groups = array_field_or_empty(selected.meta_info, "draft_materials");
        for (size_t g = 0; g < groups.size(); ++g) {
            const auto& values = array_field_or_empty(groups.at(g), "value");
            for (size_t i = 0; i < values.size(); ++i) {
                const std::string entry_id = string_field(values.at(i), "id");
                const auto local_it = asset_by_local_material_id.find(entry_id);
                if (!entry_id.empty() && local_it != asset_by_local_material_id.end()) {
                    path_asset_context.owner_pointer_assets[
                        "/draft_materials/" + std::to_string(g) + "/value/" + std::to_string(i)] = local_it->second;
                }
            }
        }
    }

    size_t raw_preserved_count = 0;
    nlohmann::json source_package = capcut::build_source_package(
        root, selected.has_meta_info ? &selected.meta_info : nullptr, draft_root, source_file_string,
        path_asset_context, &raw_preserved_count);
    source_package["importedSegmentIds"] = std::move(imported_segment_ids);
    source_package["importedSegmentSources"] = std::move(imported_segment_sources);
    source_package["draftRoot"] = path_to_generic_utf8(draft_root);
    source_package["sourceFileName"] = selected.main_file_name;

    nlohmann::json other_timelines = nlohmann::json::array();
    {
        nlohmann::json ptr_json = nlohmann::json::object();
        std::string main_tl_id;
        const bool read_ptr_ok = capcut::read_plaintext_json_object(draft_root / "Timelines" / "project.json", ptr_json);
        if (read_ptr_ok) {
            main_tl_id = string_field(ptr_json, "main_timeline_id");
        }
        source_package["timelinesProjectSnapshot"] = read_ptr_ok ? ptr_json : nlohmann::json(nullptr);
        if (main_tl_id.empty()) main_tl_id = string_field(root, "id");
        std::string selected_dir_id;
        if (to_lower_ascii(path_to_utf8(selected.source_file.parent_path().parent_path().filename())) == "timelines") {
            selected_dir_id = path_to_utf8(selected.source_file.parent_path().filename());
            if (main_tl_id.empty()) main_tl_id = selected_dir_id;
        }
        std::set<std::string> seen_other_ids;
        auto push_other = [&](const std::string& tid, const std::string& tname) {
            if (tid.empty() || tid == main_tl_id || (!selected_dir_id.empty() && tid == selected_dir_id)) return;
            if (!seen_other_ids.insert(tid).second) return;
            other_timelines.push_back({
                {"id", tid}, {"name", tname}, {"relativePath", "Timelines/" + tid + "/draft_content.json"}
            });
        };
        for (const auto& t : array_field_or_empty(ptr_json, "timelines")) {
            if (!t.is_object() || t.value("is_marked_delete", false)) continue;
            push_other(string_field(t, "id"), string_field(t, "name"));
        }
        std::error_code tec;
        const fs::path tl_dir = draft_root / "Timelines";
        if (fs::is_directory(tl_dir, tec)) {
            for (const auto& entry : fs::directory_iterator(tl_dir, tec)) {
                if (!entry.is_directory(tec)) continue;
                std::error_code fec;
                if (fs::is_regular_file(entry.path() / "draft_content.json", fec)) {
                    const std::string dir_id = path_to_utf8(entry.path().filename());
                    push_other(dir_id, dir_id);
                }
            }
        }
    }
    if (!other_timelines.empty()) {
        std::string names;
        for (const auto& t : other_timelines) {
            if (!names.empty()) names += ", ";
            const std::string nm = string_field(t, "name");
            names += nm.empty() ? string_field(t, "id") : nm;
        }
        capcut::append_warning(warnings, "other_timelines_not_imported",
            "Only the main timeline was imported; other timeline(s) are listed in otherTimelines and not imported: " + names,
            "", "timeline");
    }
    source_package["otherTimelines"] = other_timelines;
    source_package["sourceFileSha256"] = selected.document_decrypted
        ? std::string() : capcut::capcut_file_sha256_hex_uncached(selected.source_file);
    if (selected.has_meta_info && !selected.meta_decrypted) {
        fs::path meta_file = draft_root / "draft_meta_info.json";
        std::error_code mec;
        if (!fs::exists(meta_file, mec)) meta_file = selected.source_file.parent_path() / "draft_meta_info.json";
        source_package["metaSha256"] = capcut::capcut_file_sha256_hex_uncached(meta_file);
    } else {
        source_package["metaSha256"] = std::string();
    }

    const bool any_decrypted = selected.document_decrypted || selected.meta_decrypted;
    bool candidate_fallback = selected.fell_back_to_plaintext;
    {
        size_t selected_pos = selected.candidate_attempts.size();
        for (size_t i = 0; i < selected.candidate_attempts.size(); ++i) {
            const auto& ca = selected.candidate_attempts.at(i);
            if (ca.value("role", std::string()) == "sidecar") continue;
            if (ca.value("selected", false)) { selected_pos = i; break; }
        }
        for (size_t i = 0; i < selected_pos; ++i) {
            const auto& ca = selected.candidate_attempts.at(i);
            if (ca.value("role", std::string()) == "sidecar") continue;
            if (ca.value("exists", false) && !ca.value("selected", false)) candidate_fallback = true;
        }
    }
    const bool degraded_crypto = selected.had_decrypt_failure || selected.meta_decrypt_failed ||
        selected.fell_back_to_plaintext || !selected.meta_decrypt_error.empty();
    std::string crypto_status;
    std::string l0_status;
    std::string l1_status;
    if (encrypted_mode == "plaintext_only") {
        crypto_status = "not_run";
        l0_status = candidate_fallback ? "degraded" : "pass";
        l1_status = "not_run";
    } else {
        l0_status = (degraded_crypto || candidate_fallback) ? "degraded" : "pass";
        if (selected.document_decrypted && !degraded_crypto) crypto_status = "decrypted";
        else if (any_decrypted) crypto_status = "partial";
        else if (selected.decrypt_attempt_count > 0) crypto_status = "failed_fallback";
        else crypto_status = "not_needed";

        if (degraded_crypto) l1_status = "degraded";
        else if (any_decrypted) l1_status = "pass";
        else l1_status = "not_needed";
    }
    nlohmann::json decrypted_files = nlohmann::json::array();
    for (const auto& item : selected.decrypted_files) decrypted_files.push_back(item);
    nlohmann::json encryption_report = {
        {"mode", encrypted_mode},
        {"wasEncrypted", any_decrypted},
        {"documentWasEncrypted", selected.document_decrypted},
        {"metaWasEncrypted", selected.meta_decrypted},
        {"adapterLaunched", selected.adapter_launched},
        {"decryptAttemptCount", selected.decrypt_attempt_count},
        {"degraded", degraded_crypto},
        {"decryptedFiles", decrypted_files},
        {"cryptoStatus", crypto_status},
        {"l0", l0_status},
        {"l1", l1_status},
        {"l2", "unpaired"},
        {"l3", "unverified"},
        {"nativeReadback", "unverified"},
        {"adapter", selected.crypto_adapter_info.empty() ? nlohmann::json(nullptr) : selected.crypto_adapter_info},
        {"engine", selected.crypto_engine_info.empty() ? nlohmann::json(nullptr) : selected.crypto_engine_info}
    };
    source_package["wasEncrypted"] = any_decrypted;
    source_package["documentWasEncrypted"] = selected.document_decrypted;
    source_package["decryptedFiles"] = decrypted_files;
    source_package["cryptoStatus"] = encryption_report.at("cryptoStatus");
    source_package["encryption"] = encryption_report;

    result.report = {
        {"sourceFormat", "capcut_draft"},
        {"sourceFile", source_file_string},
        {"assetCount", project.assets.size()},
        {"clipCount", project.clips.size()},
        {"captionCount", project.captions.has_value() ? project.captions->overrides.size() : 0},
        {"missingAssets", std::move(missing)},
        {"warnings", std::move(warnings)},
        {"variant", source_package.at("variant")},
        {"appVersion", source_package.at("appVersion")},
        {"draftVersion", source_package.at("draftVersion")},
        {"draftNewVersion", source_package.at("draftNewVersion")},
        {"rawPreservedCount", raw_preserved_count},
        {"featureMatrix", capcut::feature_matrix()},
        {"encryption", encryption_report},
        {"candidateAttempts", selected.candidate_attempts},
        {"otherTimelines", other_timelines},
        {"nativeReadback", "unverified"}
    };
    result.report["degradedCount"] = result.report.at("warnings").size();
    size_t final_opacity_tracks = 0;
    size_t final_keyframe_tracks = 0;
    size_t final_keyframe_points = 0;
    size_t final_transitions = 0;
    size_t final_masks = 0;
    for (const auto& c : project.clips) {
        if (c.keyframes.has_value()) {
            for (const auto& kv : *c.keyframes) {
                if (kv.second.empty()) continue;
                ++final_keyframe_tracks;
                final_keyframe_points += kv.second.size();
                if (kv.first == "opacity") ++final_opacity_tracks;
            }
        }
        if (c.transition_in.has_value()) ++final_transitions;
        if (c.masks.has_value()) final_masks += c.masks->size();
    }
    result.report["mappedFeatureCounts"] = {
        {"opacity", final_opacity_tracks},
        {"keyframeTracks", final_keyframe_tracks},
        {"keyframePoints", final_keyframe_points},
        {"transitions", final_transitions},
        {"masks", final_masks},
        {"audioFades", mapped_audio_fades},
        {"textRangeStyles", mapped_text_ranges},
        {"textCueStyles", mapped_text_cue_styles},
        {"effects", mapped_effect_segments},
        {"filters", mapped_filter_segments},
        {"effectFxAttachments", mapped_effect_fx_attachments},
        {"filterFxAttachments", mapped_filter_fx_attachments},
        {"textAnimations", mapped_text_animations},
        {"textMotionCues", mapped_text_motion_cues}
    };
    result.report["effectMappings"] = std::move(effect_mappings);
    result.report["textAnimationMappings"] = std::move(text_animation_mappings);
    project.extra_fields["capcutSource"] = std::move(source_package);
    project.extra_fields["capcutImportReport"] = result.report;
    return result;
}

} // namespace directcut
