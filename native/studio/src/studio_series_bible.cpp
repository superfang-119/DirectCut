// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_series_bible.hpp"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <unordered_set>

#include "directcut/room_io.hpp"
#include "directstudio/studio_audit.hpp"
#include "directstudio/studio_features.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

std::string sanitize_bible_slug(const std::string& raw) {
    std::string out;
    for (unsigned char c : raw) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
            out.push_back(static_cast<char>(std::tolower(c)));
        } else if (c == ' ' || c == '.') {
            if (!out.empty() && out.back() != '-') out.push_back('-');
        }
    }
    while (!out.empty() && (out.back() == '-' || out.back() == '_')) out.pop_back();
    if (out.size() > 64) out.resize(64);
    return out;
}

std::string lower_sb(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    return s;
}

bool write_sb_atomic(const fs::path& dst, const std::string& content, std::string* err_out = nullptr) {
    std::error_code ec;
    if (dst.has_parent_path()) fs::create_directories(dst.parent_path(), ec);
    const fs::path tmp = directcut::utf8_to_path(directcut::path_to_utf8(dst) + ".tmp_" + directcut::generate_uuid().substr(0, 8));
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs.is_open()) {
            if (err_out) *err_out = "Cannot open Series Bible file for writing: " + directcut::path_to_utf8(dst);
            return false;
        }
        ofs.write(content.data(), static_cast<std::streamsize>(content.size()));
        ofs.flush();
        if (!ofs.good()) {
            if (err_out) *err_out = "Failed writing Series Bible file: " + directcut::path_to_utf8(dst);
            return false;
        }
    }
    fs::rename(tmp, dst, ec);
    if (ec) {
        fs::remove(dst, ec);
        ec.clear();
        fs::rename(tmp, dst, ec);
        if (ec) {
            fs::remove(tmp, ec);
            if (err_out) *err_out = "Failed renaming Series Bible temp file";
            return false;
        }
    }
    return true;
}

std::string read_sb_file(const fs::path& p) {
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs.is_open()) return {};
    return std::string((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
}

fs::path series_dir(const std::string& workspace_dir) {
    return directcut::utf8_to_path(workspace_dir) / "series";
}

std::string append_unique_fragment(const std::string& base, const std::string& frag) {
    if (frag.empty()) return base;
    if (base.empty()) return frag;
    if (base.find(frag) != std::string::npos) return base;
    return base + "; " + frag;
}

nlohmann::json wardrobe_to_json(const SeriesWardrobeVariant& w) {
    return {
        {"id", w.id},
        {"label", w.label},
        {"filePath", w.file_path},
        {"promptFragment", w.prompt_fragment},
        {"isDefault", w.is_default}
    };
}

SeriesWardrobeVariant wardrobe_from_json(const nlohmann::json& j) {
    SeriesWardrobeVariant w;
    if (!j.is_object()) return w;
    w.id = sanitize_bible_slug(j.value("id", ""));
    if (w.id.empty()) w.id = "wd-" + directcut::generate_uuid().substr(0, 6);
    w.label = j.value("label", w.id);
    w.file_path = j.value("filePath", j.value("file_path", ""));
    w.prompt_fragment = j.value("promptFragment", j.value("prompt_fragment", ""));
    w.is_default = j.value("isDefault", j.value("is_default", false));
    return w;
}

nlohmann::json voice_to_json(const SeriesVoiceProfile& v) {
    return {
        {"engine", v.engine},
        {"speakerRefAudio", v.speaker_ref_audio},
        {"voiceId", v.voice_id},
        {"toneNotes", v.tone_notes},
        {"speed", v.speed},
        {"voiceDescription", v.voice_description},
        {"medianF0Hz", v.median_f0_hz},
        {"sampleRate", v.sample_rate},
        {"emoPresets", v.emo_presets.is_object() ? v.emo_presets : nlohmann::json::object()}
    };
}

SeriesVoiceProfile voice_from_json(const nlohmann::json& j) {
    SeriesVoiceProfile v;
    if (!j.is_object()) return v;
    v.engine = j.value("engine", "indextts");
    v.speaker_ref_audio = j.value("speakerRefAudio", j.value("speaker_ref_audio", ""));
    v.voice_id = j.value("voiceId", j.value("voice_id", ""));
    v.tone_notes = j.value("toneNotes", j.value("tone_notes", ""));
    v.speed = std::clamp(j.value("speed", 1.0), 0.5, 2.0);
    v.voice_description = j.value("voiceDescription", j.value("voice_description", ""));
    v.median_f0_hz = std::max(0.0, j.value("medianF0Hz", j.value("median_f0_hz", 0.0)));
    v.sample_rate = std::max(8000, j.value("sampleRate", j.value("sample_rate", 48000)));
    if (j.contains("emoPresets") && j.at("emoPresets").is_object()) {
        v.emo_presets = j.at("emoPresets");
    } else if (j.contains("emo_presets") && j.at("emo_presets").is_object()) {
        v.emo_presets = j.at("emo_presets");
    } else {
        v.emo_presets = nlohmann::json::object();
    }
    return v;
}

nlohmann::json turnaround_to_json(const SeriesTurnaroundSheet& t) {
    return {
        {"frontPath", t.front_path},
        {"threeQuarterPath", t.three_quarter_path},
        {"backPath", t.back_path},
        {"neutralExpressionInsetPath", t.neutral_expression_inset_path},
        {"background", t.background}
    };
}

SeriesTurnaroundSheet turnaround_from_json(const nlohmann::json& j) {
    SeriesTurnaroundSheet t;
    if (!j.is_object()) return t;
    t.front_path = j.value("frontPath", "");
    t.three_quarter_path = j.value("threeQuarterPath", "");
    t.back_path = j.value("backPath", "");
    t.neutral_expression_inset_path = j.value("neutralExpressionInsetPath", "");
    t.background = j.value("background", "neutral_studio");
    return t;
}

nlohmann::json reference_asset_to_json(const SeriesReferenceAsset& ref) {
    return {
        {"role", ref.role},
        {"view", ref.view},
        {"path", ref.file_path},
        {"wardrobeId", ref.wardrobe_id},
        {"sha256", ref.sha256},
        {"stale", ref.stale}
    };
}

SeriesReferenceAsset reference_asset_from_json(const nlohmann::json& j) {
    SeriesReferenceAsset ref;
    ref.role = j.value("role", "");
    ref.view = j.value("view", "");
    ref.file_path = j.value("path", j.value("filePath", ""));
    ref.wardrobe_id = j.value("wardrobeId", "");
    ref.sha256 = j.value("sha256", "");
    ref.stale = j.value("stale", false);
    return ref;
}

nlohmann::json char_to_json(const SeriesCharacterEntry& c) {
    nlohmann::json warr = nlohmann::json::array();
    for (const auto& w : c.wardrobes) warr.push_back(wardrobe_to_json(w));
    nlohmann::json refs = nlohmann::json::array();
    for (const auto& ref : c.reference_assets) refs.push_back(reference_asset_to_json(ref));
    return {
        {"id", c.id},
        {"name", c.name},
        {"masterImagePath", c.master_image_path},
        {"refmodPath", c.refmod_path},
        {"basePrompt", c.base_prompt},
        {"wardrobes", std::move(warr)},
        {"voiceProfile", voice_to_json(c.voice_profile)},
        {"tags", c.tags},
        {"appearanceInvariants", c.appearance_invariants},
        {"turnaround", turnaround_to_json(c.turnaround)},
        {"consistencyLock", c.consistency_lock},
        {"referenceSetRevision", c.reference_set_revision},
        {"masterApproved", c.master_approved},
        {"referenceAssets", std::move(refs)}
    };
}

SeriesCharacterEntry char_from_json(const nlohmann::json& j) {
    SeriesCharacterEntry c;
    if (!j.is_object()) return c;
    c.id = sanitize_bible_slug(j.value("id", ""));
    if (c.id.empty()) c.id = "chr-" + directcut::generate_uuid().substr(0, 6);
    c.name = j.value("name", c.id);
    c.master_image_path = j.value("masterImagePath", j.value("master_image_path", ""));
    c.refmod_path = j.value("refmodPath", j.value("refmod_path", ""));
    c.base_prompt = j.value("basePrompt", j.value("base_prompt", ""));
    if (j.contains("wardrobes") && j.at("wardrobes").is_array()) {
        for (const auto& wj : j.at("wardrobes")) {
            c.wardrobes.push_back(wardrobe_from_json(wj));
        }
    }
    if (j.contains("voiceProfile") && j.at("voiceProfile").is_object()) {
        c.voice_profile = voice_from_json(j.at("voiceProfile"));
    } else if (j.contains("voice_profile") && j.at("voice_profile").is_object()) {
        c.voice_profile = voice_from_json(j.at("voice_profile"));
    }
    if (j.contains("tags") && j.at("tags").is_array()) {
        for (const auto& t : j.at("tags")) {
            if (t.is_string()) c.tags.push_back(t.get<std::string>());
        }
    }
    if (j.contains("appearanceInvariants") && j.at("appearanceInvariants").is_array()) {
        for (const auto& invariant : j.at("appearanceInvariants")) {
            if (invariant.is_string()) c.appearance_invariants.push_back(invariant.get<std::string>());
        }
    }
    if (j.contains("turnaround")) c.turnaround = turnaround_from_json(j.at("turnaround"));
    c.consistency_lock = j.value("consistencyLock", false);
    c.reference_set_revision = std::max<int64_t>(0, j.value("referenceSetRevision", int64_t{0}));
    c.master_approved = j.value("masterApproved", false);
    if (j.contains("referenceAssets") && j.at("referenceAssets").is_array()) {
        std::unordered_set<std::string> seen;
        for (const auto& item : j.at("referenceAssets")) {
            if (!item.is_object()) continue;
            auto ref = reference_asset_from_json(item);
            if (ref.file_path.empty()) continue;
            const std::string key = ref.role + "\n" + ref.view + "\n" + ref.wardrobe_id + "\n" + ref.file_path;
            if (seen.insert(key).second) c.reference_assets.push_back(std::move(ref));
        }
    }
    return c;
}

nlohmann::json anchor_to_json(const SeriesAnchorEntry& a) {
    return {
        {"id", a.id},
        {"kind", a.kind},
        {"name", a.name},
        {"filePath", a.file_path},
        {"prompt", a.prompt},
        {"tags", a.tags}
    };
}

SeriesAnchorEntry anchor_from_json(const nlohmann::json& j, const std::string& default_kind) {
    SeriesAnchorEntry a;
    if (!j.is_object()) return a;
    a.id = sanitize_bible_slug(j.value("id", ""));
    if (a.id.empty()) a.id = (default_kind == "prop" ? "prp-" : "scn-") + directcut::generate_uuid().substr(0, 6);
    a.kind = lower_sb(j.value("kind", default_kind));
    if (a.kind != "prop") a.kind = "scene";
    a.name = j.value("name", a.id);
    a.file_path = j.value("filePath", j.value("file_path", ""));
    a.prompt = j.value("prompt", "");
    if (j.contains("tags") && j.at("tags").is_array()) {
        for (const auto& t : j.at("tags")) {
            if (t.is_string()) a.tags.push_back(t.get<std::string>());
        }
    }
    return a;
}

const SeriesWardrobeVariant* pick_wardrobe(
    const SeriesCharacterEntry& ch,
    const std::string& override_id) {
    if (ch.wardrobes.empty()) return nullptr;
    if (!override_id.empty()) {
        for (const auto& w : ch.wardrobes) {
            if (lower_sb(w.id) == lower_sb(override_id)) return &w;
        }
    }
    for (const auto& w : ch.wardrobes) {
        if (w.is_default) return &w;
    }
    return &ch.wardrobes.front();
}

} // namespace

nlohmann::json compile_character_consistency_lock(const SeriesCharacterEntry& character) {
    nlohmann::json errors = nlohmann::json::array();
    std::unordered_set<std::string> unique_invariants;
    std::string invariant_prompt;
    for (const auto& raw : character.appearance_invariants) {
        const auto begin = raw.find_first_not_of(" \t\r\n");
        if (begin == std::string::npos) continue;
        const auto end = raw.find_last_not_of(" \t\r\n");
        const std::string invariant = raw.substr(begin, end - begin + 1);
        if (!unique_invariants.insert(invariant).second) continue;
        if (!invariant_prompt.empty()) invariant_prompt += ", ";
        invariant_prompt += invariant;
    }
    if (unique_invariants.size() != 3) errors.push_back("exactly_three_appearance_invariants_required");
    const nlohmann::json reference_paths = nlohmann::json::array({
        character.turnaround.front_path,
        character.turnaround.three_quarter_path,
        character.turnaround.back_path,
        character.turnaround.neutral_expression_inset_path
    });
    for (const auto& path_json : reference_paths) {
        const std::string path = path_json.get<std::string>();
        std::error_code ec;
        if (path.empty() || !fs::exists(directcut::utf8_to_path(path), ec)) errors.push_back("missing_turnaround_file:" + path);
    }
    std::string identity_prompt = character.base_prompt;
    identity_prompt = append_unique_fragment(identity_prompt, "Appearance invariants: " + invariant_prompt);
    std::string turnaround_prompt = append_unique_fragment(
        identity_prompt,
        "Neutral studio background; identical identity, wardrobe, proportions and color palette across front, three-quarter, back and neutral-expression inset views");

    nlohmann::json reference_assets = nlohmann::json::array();
    if (character.reference_assets.empty()) {
        const std::vector<std::pair<std::string, std::string>> views = {
            {"full_body", "front"}, {"full_body", "three_quarter"},
            {"full_body", "back"}, {"identity_face", "neutral_expression"}
        };
        for (size_t i = 0; i < views.size(); ++i) {
            if (reference_paths[i].get<std::string>().empty()) continue;
            reference_assets.push_back({
                {"role", views[i].first}, {"view", views[i].second},
                {"path", reference_paths[i]}, {"wardrobeId", ""}, {"sha256", ""}, {"stale", false}
            });
        }
    } else {
        for (const auto& ref : character.reference_assets) reference_assets.push_back(reference_asset_to_json(ref));
    }
    return {
        {"ok", errors.empty()},
        {"errors", std::move(errors)},
        {"prompt", turnaround_prompt},
        {"identityPrompt", identity_prompt},
        {"referencePaths", std::move(reference_paths)},
        {"referenceAssets", std::move(reference_assets)},
        {"referenceSetRevision", character.reference_set_revision},
        {"masterApproved", character.master_approved},
        {"appearanceInvariants", character.appearance_invariants},
        {"voiceProfile", voice_to_json(character.voice_profile)},
        {"background", character.turnaround.background}
    };
}

bool update_character_reference_set(
    SeriesCharacterEntry& current,
    SeriesCharacterEntry next,
    std::string* err_out) {
    if (next.reference_assets.empty()) {
        const std::vector<std::pair<std::string, std::string>> views = {
            {"full_body", "front"}, {"full_body", "three_quarter"},
            {"full_body", "back"}, {"identity_face", "neutral_expression"}
        };
        const std::vector<std::string> paths = {
            next.turnaround.front_path, next.turnaround.three_quarter_path,
            next.turnaround.back_path, next.turnaround.neutral_expression_inset_path
        };
        for (size_t i = 0; i < views.size(); ++i) {
            if (paths[i].empty()) continue;
            next.reference_assets.push_back(SeriesReferenceAsset{views[i].first, views[i].second, paths[i], "", "", false});
        }
    }

    const bool master_changed = next.master_image_path != current.master_image_path;
    if (master_changed) {
        next.reference_set_revision = current.reference_set_revision + 1;
        next.master_approved = false;
        for (auto& ref : next.reference_assets) ref.stale = true;
    } else {
        next.reference_set_revision = current.reference_set_revision;
    }

    if (next.master_approved) {
        if (next.master_image_path.empty()) {
            if (err_out) *err_out = "missing_master";
            return false;
        }
        const auto compiled = compile_character_consistency_lock(next);
        if (!compiled.value("ok", false)) {
            if (err_out) *err_out = compiled["errors"].dump();
            return false;
        }
        const std::vector<std::string> required_views = {"front", "three_quarter", "back", "neutral_expression"};
        for (const auto& view : required_views) {
            const auto found = std::find_if(next.reference_assets.begin(), next.reference_assets.end(), [&](const auto& ref) {
                return ref.view == view && !ref.file_path.empty();
            });
            if (found == next.reference_assets.end()) {
                if (err_out) *err_out = "missing_reference_view:" + view;
                return false;
            }
        }
        if (std::any_of(next.reference_assets.begin(), next.reference_assets.end(), [](const auto& ref) { return ref.stale; })) {
            if (err_out) *err_out = "stale_reference_set";
            return false;
        }
        next.reference_set_revision = std::max<int64_t>(1, next.reference_set_revision);
    }

    for (auto& ref : next.reference_assets) {
        if (!ref.file_path.empty()) ref.sha256 = sha256_file_hex(ref.file_path);
    }
    current = std::move(next);
    return true;
}

nlohmann::json to_json(const SeriesAssetBible& b) {
    nlohmann::json chars = nlohmann::json::array();
    nlohmann::json scenes = nlohmann::json::array();
    nlohmann::json props = nlohmann::json::array();
    for (const auto& c : b.characters) chars.push_back(char_to_json(c));
    for (const auto& s : b.scenes) scenes.push_back(anchor_to_json(s));
    for (const auto& p : b.props) props.push_back(anchor_to_json(p));
    return {
        {"format", "directcut-series-bible/v1"},
        {"id", b.id},
        {"title", b.title},
        {"genre", b.genre},
        {"aspectRatio", b.aspect_ratio},
        {"visualStyleLock", b.visual_style_lock},
        {"revision", b.revision},
        {"characters", std::move(chars)},
        {"scenes", std::move(scenes)},
        {"props", std::move(props)},
        {"createdAt", b.created_at},
        {"updatedAt", b.updated_at}
    };
}

SeriesAssetBible series_bible_from_json(const nlohmann::json& j) {
    SeriesAssetBible b;
    if (!j.is_object()) return b;
    b.id = sanitize_bible_slug(j.value("id", j.value("bibleId", "")));
    b.title = j.value("title", b.id.empty() ? "Series Bible" : b.id);
    b.genre = j.value("genre", "");
    b.aspect_ratio = j.value("aspectRatio", j.value("aspect_ratio", "9:16"));
    b.visual_style_lock = j.value("visualStyleLock", j.value("visual_style_lock", ""));
    b.revision = std::max<int64_t>(1, j.value("revision", int64_t(1)));
    if (j.contains("characters") && j.at("characters").is_array()) {
        for (const auto& cj : j.at("characters")) b.characters.push_back(char_from_json(cj));
    }
    if (j.contains("scenes") && j.at("scenes").is_array()) {
        for (const auto& sj : j.at("scenes")) b.scenes.push_back(anchor_from_json(sj, "scene"));
    }
    if (j.contains("props") && j.at("props").is_array()) {
        for (const auto& pj : j.at("props")) b.props.push_back(anchor_from_json(pj, "prop"));
    }
    b.created_at = j.value("createdAt", "");
    b.updated_at = j.value("updatedAt", "");
    return b;
}

std::vector<SeriesAssetBible> list_series_bibles(const std::string& workspace_dir) {
    std::vector<SeriesAssetBible> out;
    if (workspace_dir.empty()) return out;
    const fs::path dir = series_dir(workspace_dir);
    std::error_code ec;
    if (!fs::exists(dir, ec)) return out;
    for (const auto& entry : fs::directory_iterator(dir, ec)) {
        if (!entry.is_regular_file(ec)) continue;
        const std::string fname = directcut::path_to_utf8(entry.path().filename());
        if (fname.size() < 16 || fname.compare(fname.size() - 16, 16, ".dcut-bible.json") != 0) continue;
        const std::string raw = read_sb_file(entry.path());
        if (raw.empty()) continue;
        try {
            const nlohmann::json j = nlohmann::json::parse(raw);
            SeriesAssetBible b = series_bible_from_json(j);
            if (!b.id.empty()) out.push_back(std::move(b));
        } catch (...) {
        }
    }
    std::sort(out.begin(), out.end(), [](const SeriesAssetBible& a, const SeriesAssetBible& b) {
        return a.updated_at > b.updated_at;
    });
    return out;
}

std::optional<SeriesAssetBible> load_series_bible(
    const std::string& workspace_dir,
    const std::string& bible_id,
    std::string* out_file_path,
    std::string* err_out) {
    const std::string slug = sanitize_bible_slug(bible_id);
    if (workspace_dir.empty() || slug.empty()) {
        if (err_out) *err_out = "Invalid workspaceDir or bibleId";
        return std::nullopt;
    }
    const fs::path fp = series_dir(workspace_dir) / (slug + ".dcut-bible.json");
    std::error_code ec;
    if (!fs::exists(fp, ec)) {
        if (err_out) *err_out = "Series Bible not found: " + slug;
        return std::nullopt;
    }
    const std::string raw = read_sb_file(fp);
    try {
        const nlohmann::json j = nlohmann::json::parse(raw);
        if (out_file_path) *out_file_path = directcut::path_to_utf8(fp);
        return series_bible_from_json(j);
    } catch (const std::exception& e) {
        if (err_out) *err_out = std::string("Invalid Series Bible JSON: ") + e.what();
        return std::nullopt;
    }
}

std::optional<SeriesAssetBible> save_series_bible(
    const std::string& workspace_dir,
    SeriesAssetBible bible,
    bool bump_revision,
    std::string* out_file_path,
    std::string* err_out) {
    if (workspace_dir.empty()) {
        if (err_out) *err_out = "workspaceDir is empty";
        return std::nullopt;
    }
    bible.id = sanitize_bible_slug(bible.id.empty() ? bible.title : bible.id);
    if (bible.id.empty()) bible.id = "series-" + directcut::generate_uuid().substr(0, 8);
    if (bible.title.empty()) bible.title = bible.id;

    const fs::path fp = series_dir(workspace_dir) / (bible.id + ".dcut-bible.json");
    const std::string now = current_iso8601_utc();
    std::error_code ec;
    if (fs::exists(fp, ec)) {
        try {
            const nlohmann::json prev_j = nlohmann::json::parse(read_sb_file(fp));
            const int64_t prev_rev = prev_j.value("revision", int64_t(1));
            if (bible.created_at.empty()) bible.created_at = prev_j.value("createdAt", now);
            bible.revision = bump_revision ? (prev_rev + 1) : std::max(bible.revision, prev_rev);
        } catch (...) {
            if (bible.revision < 1) bible.revision = 1;
        }
    } else {
        if (bible.created_at.empty()) bible.created_at = now;
        if (bible.revision < 1) bible.revision = 1;
    }
    bible.updated_at = now;

    if (!write_sb_atomic(fp, to_json(bible).dump(2) + "\n", err_out)) {
        return std::nullopt;
    }
    if (out_file_path) *out_file_path = directcut::path_to_utf8(fp);
    return bible;
}

bool delete_series_bible(
    const std::string& workspace_dir,
    const std::string& bible_id,
    std::string* err_out) {
    std::string fpath;
    if (!load_series_bible(workspace_dir, bible_id, &fpath, err_out).has_value()) return false;
    std::error_code ec;
    if (!fs::remove(directcut::utf8_to_path(fpath), ec)) {
        if (err_out) *err_out = "Failed removing Series Bible: " + fpath;
        return false;
    }
    return true;
}

std::optional<SeriesAssetBible> promote_project_to_series_bible(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const nlohmann::json& overrides,
    std::string* out_file_path,
    std::string* err_out) {
    SeriesAssetBible b;
    b.id = sanitize_bible_slug(overrides.value("bibleId", proj.name));
    if (b.id.empty()) b.id = "series-" + directcut::generate_uuid().substr(0, 8);
    b.title = overrides.value("title", proj.name + " · Series Bible");
    b.genre = overrides.value("genre", "");
    b.aspect_ratio = overrides.value("aspectRatio", proj.target_height > proj.target_width ? "9:16" : "16:9");
    b.visual_style_lock = overrides.value("visualStyleLock", "");

    for (const auto& a : proj.assets) {
        const std::string ent_id = a.extra_fields.is_object() && a.extra_fields.contains("bibleEntityId")
            ? sanitize_bible_slug(a.extra_fields.value("bibleEntityId", ""))
            : sanitize_bible_slug(a.name);
        const std::string safe_id = ent_id.empty() ? ("ent-" + directcut::generate_uuid().substr(0, 6)) : ent_id;
        if (a.kind == AssetKind::Character) {
            SeriesCharacterEntry c;
            c.id = safe_id;
            c.name = a.name;
            c.master_image_path = a.file_path;
            c.refmod_path = a.refmod_path.value_or("");
            c.base_prompt = a.prompt;
            c.tags = a.tags;
            c.reference_set_revision = std::max<int64_t>(0, a.extra_fields.value("referenceSetRevision", int64_t{0}));
            c.master_approved = a.extra_fields.value("masterApproved", false);
            if (a.extra_fields.contains("referenceAssets") && a.extra_fields.at("referenceAssets").is_array()) {
                for (const auto& item : a.extra_fields.at("referenceAssets")) {
                    if (item.is_object()) c.reference_assets.push_back(reference_asset_from_json(item));
                }
            }
            SeriesWardrobeVariant def_wd;
            def_wd.id = "default";
            def_wd.label = "Default Look";
            def_wd.file_path = a.file_path;
            def_wd.prompt_fragment = a.prompt;
            def_wd.is_default = true;
            c.wardrobes.push_back(std::move(def_wd));
            b.characters.push_back(std::move(c));
        } else if (a.kind == AssetKind::Scene) {
            b.scenes.push_back(SeriesAnchorEntry{safe_id, "scene", a.name, a.file_path, a.prompt, a.tags});
        } else if (a.kind == AssetKind::Prop) {
            b.props.push_back(SeriesAnchorEntry{safe_id, "prop", a.name, a.file_path, a.prompt, a.tags});
        }
    }
    return save_series_bible(workspace_dir, std::move(b), true, out_file_path, err_out);
}

nlohmann::json mount_series_bible_to_project(
    StudioProject& proj,
    const SeriesAssetBible& bible,
    const std::map<std::string, std::string>& wardrobe_overrides,
    bool apply_style_lock) {
    nlohmann::json added = nlohmann::json::array();
    nlohmann::json updated = nlohmann::json::array();
    nlohmann::json consistency_findings = nlohmann::json::array();
    std::unordered_set<std::string> touched_asset_ids;

    auto find_asset_by_entity = [&](const std::string& ent_id) -> StudioAsset* {
        for (auto& a : proj.assets) {
            if (a.extra_fields.is_object() &&
                lower_sb(a.extra_fields.value("bibleEntityId", "")) == lower_sb(ent_id) &&
                a.extra_fields.value("referenceRole", "").empty()) {
                return &a;
            }
        }
        return nullptr;
    };

    for (const auto& ch : bible.characters) {
        std::string w_ov;
        if (auto it = wardrobe_overrides.find(ch.id); it != wardrobe_overrides.end()) {
            w_ov = it->second;
        }
        const SeriesWardrobeVariant* wd = pick_wardrobe(ch, w_ov);
        const std::string chosen_img = (wd && !wd->file_path.empty()) ? wd->file_path : ch.master_image_path;
        std::string prompt = ch.base_prompt;
        if (wd && !wd->prompt_fragment.empty()) {
            prompt = append_unique_fragment(prompt, wd->prompt_fragment);
        }
        if (apply_style_lock && !bible.visual_style_lock.empty()) {
            prompt = append_unique_fragment(prompt, bible.visual_style_lock);
        }
        const auto compiled_lock = compile_character_consistency_lock(ch);
        if (ch.consistency_lock && !compiled_lock.value("ok", false)) {
            consistency_findings.push_back({{"characterId", ch.id}, {"code", "invalid_consistency_lock"}, {"errors", compiled_lock["errors"]}});
        }

        StudioAsset* existing = find_asset_by_entity(ch.id);
        std::string main_asset_id;
        if (!existing) {
            StudioAsset a;
            a.id = directcut::generate_uuid();
            a.kind = AssetKind::Character;
            a.name = ch.name;
            a.file_path = chosen_img;
            if (!ch.refmod_path.empty()) a.refmod_path = ch.refmod_path;
            a.prompt = prompt;
            a.tags = ch.tags;
            a.tags.push_back("bible:" + bible.id);
            a.extra_fields = {
                {"bibleId", bible.id},
                {"bibleEntityId", ch.id},
                {"bibleRevision", bible.revision},
                {"wardrobeId", wd ? wd->id : ""},
                {"wardrobePrompt", wd ? wd->prompt_fragment : ""},
                {"voiceProfile", voice_to_json(ch.voice_profile)},
                {"appearanceInvariants", ch.appearance_invariants},
                {"turnaround", turnaround_to_json(ch.turnaround)},
                {"consistencyLock", ch.consistency_lock},
                {"referenceSetRevision", ch.reference_set_revision},
                {"masterApproved", ch.master_approved},
                {"referenceAssets", compiled_lock["referenceAssets"]},
                {"characterConsistencyLock", compiled_lock}
            };
            main_asset_id = a.id;
            touched_asset_ids.insert(a.id);
            added.push_back({{"assetId", a.id}, {"bibleEntityId", ch.id}, {"name", a.name}, {"wardrobeId", wd ? wd->id : ""}});
            proj.assets.push_back(std::move(a));
        } else {
            existing->name = ch.name;
            if (!chosen_img.empty()) existing->file_path = chosen_img;
            if (!ch.refmod_path.empty()) existing->refmod_path = ch.refmod_path;
            existing->prompt = prompt;
            if (!existing->extra_fields.is_object()) existing->extra_fields = nlohmann::json::object();
            existing->extra_fields["bibleId"] = bible.id;
            existing->extra_fields["bibleEntityId"] = ch.id;
            existing->extra_fields["bibleRevision"] = bible.revision;
            existing->extra_fields["wardrobeId"] = wd ? wd->id : "";
            existing->extra_fields["wardrobePrompt"] = wd ? wd->prompt_fragment : "";
            existing->extra_fields["voiceProfile"] = voice_to_json(ch.voice_profile);
            existing->extra_fields["appearanceInvariants"] = ch.appearance_invariants;
            existing->extra_fields["turnaround"] = turnaround_to_json(ch.turnaround);
            existing->extra_fields["consistencyLock"] = ch.consistency_lock;
            existing->extra_fields["referenceSetRevision"] = ch.reference_set_revision;
            existing->extra_fields["masterApproved"] = ch.master_approved;
            existing->extra_fields["referenceAssets"] = compiled_lock["referenceAssets"];
            existing->extra_fields["characterConsistencyLock"] = compiled_lock;
            main_asset_id = existing->id;
            touched_asset_ids.insert(existing->id);
            updated.push_back({{"assetId", existing->id}, {"bibleEntityId", ch.id}, {"name", existing->name}, {"wardrobeId", wd ? wd->id : ""}});
        }

        if (ch.master_approved && !ch.reference_assets.empty()) {
            for (const auto& ref : ch.reference_assets) {
                const std::string wardrobe_id = !ref.wardrobe_id.empty() ? ref.wardrobe_id : (wd ? wd->id : "");
                StudioAsset* ref_asset = nullptr;
                for (auto& candidate : proj.assets) {
                    if (!candidate.extra_fields.is_object()) continue;
                    if (candidate.extra_fields.value("bibleEntityId", "") == ch.id &&
                        candidate.extra_fields.value("referenceRole", "") == ref.role &&
                        candidate.extra_fields.value("referenceView", "") == ref.view &&
                        candidate.extra_fields.value("referenceWardrobeId", "") == wardrobe_id) {
                        ref_asset = &candidate;
                        break;
                    }
                }
                if (!ref_asset) {
                    StudioAsset created;
                    created.id = directcut::generate_uuid();
                    created.kind = AssetKind::Character;
                    created.name = ch.name + " · " + ref.view;
                    created.file_path = ref.file_path;
                    created.prompt = compiled_lock.value("identityPrompt", ch.base_prompt);
                    created.tags = ch.tags;
                    created.tags.push_back("bible:" + bible.id);
                    created.tags.push_back("character-reference");
                    created.extra_fields = {
                        {"bibleId", bible.id}, {"bibleEntityId", ch.id}, {"bibleRevision", bible.revision},
                        {"parentAssetId", main_asset_id}, {"referenceRole", ref.role}, {"referenceView", ref.view},
                        {"referenceWardrobeId", wardrobe_id}, {"referenceSetRevision", ch.reference_set_revision},
                        {"masterApproved", ch.master_approved}, {"stale", ref.stale}, {"sha256", ref.sha256}
                    };
                    touched_asset_ids.insert(created.id);
                    added.push_back({{"assetId", created.id}, {"bibleEntityId", ch.id}, {"name", created.name},
                                     {"referenceRole", ref.role}, {"wardrobeId", wardrobe_id}});
                    proj.assets.push_back(std::move(created));
                } else {
                    ref_asset->file_path = ref.file_path;
                    ref_asset->prompt = compiled_lock.value("identityPrompt", ch.base_prompt);
                    ref_asset->extra_fields["bibleRevision"] = bible.revision;
                    ref_asset->extra_fields["parentAssetId"] = main_asset_id;
                    ref_asset->extra_fields["referenceSetRevision"] = ch.reference_set_revision;
                    ref_asset->extra_fields["masterApproved"] = ch.master_approved;
                    ref_asset->extra_fields["stale"] = ref.stale;
                    ref_asset->extra_fields["sha256"] = ref.sha256;
                    touched_asset_ids.insert(ref_asset->id);
                }
            }
        }
    }

    auto mount_anchor_list = [&](const std::vector<SeriesAnchorEntry>& list, AssetKind ak) {
        for (const auto& entry : list) {
            std::string prompt = entry.prompt;
            if (apply_style_lock && !bible.visual_style_lock.empty()) {
                prompt = append_unique_fragment(prompt, bible.visual_style_lock);
            }
            StudioAsset* existing = find_asset_by_entity(entry.id);
            if (!existing) {
                StudioAsset a;
                a.id = directcut::generate_uuid();
                a.kind = ak;
                a.name = entry.name;
                a.file_path = entry.file_path;
                a.prompt = prompt;
                a.tags = entry.tags;
                a.tags.push_back("bible:" + bible.id);
                a.extra_fields = {
                    {"bibleId", bible.id},
                    {"bibleEntityId", entry.id},
                    {"bibleRevision", bible.revision}
                };
                touched_asset_ids.insert(a.id);
                added.push_back({{"assetId", a.id}, {"bibleEntityId", entry.id}, {"name", a.name}});
                proj.assets.push_back(std::move(a));
            } else {
                existing->name = entry.name;
                if (!entry.file_path.empty()) existing->file_path = entry.file_path;
                existing->prompt = prompt;
                if (!existing->extra_fields.is_object()) existing->extra_fields = nlohmann::json::object();
                existing->extra_fields["bibleId"] = bible.id;
                existing->extra_fields["bibleEntityId"] = entry.id;
                existing->extra_fields["bibleRevision"] = bible.revision;
                touched_asset_ids.insert(existing->id);
                updated.push_back({{"assetId", existing->id}, {"bibleEntityId", entry.id}, {"name", existing->name}});
            }
        }
    };

    mount_anchor_list(bible.scenes, AssetKind::Scene);
    mount_anchor_list(bible.props, AssetKind::Prop);

    nlohmann::json stale_shots = nlohmann::json::array();
    if (!updated.empty()) {
        for (auto& s : proj.shots) {
            bool refs_touched = false;
            for (const auto& r : s.refs) {
                if (touched_asset_ids.count(r.asset_id) > 0) {
                    refs_touched = true;
                    break;
                }
            }
            if (refs_touched) {
                if (!s.extra_fields.is_object()) s.extra_fields = nlohmann::json::object();
                s.extra_fields["bibleStale"] = true;
                s.extra_fields["bibleSyncedRevision"] = bible.revision;
                stale_shots.push_back(s.id);
            }
        }
    }

    if (!proj.extra_fields.is_object()) proj.extra_fields = nlohmann::json::object();
    proj.extra_fields["seriesBible"] = {
        {"bibleId", bible.id},
        {"title", bible.title},
        {"revision", bible.revision},
        {"visualStyleLock", apply_style_lock ? bible.visual_style_lock : ""},
        {"syncedAt", current_iso8601_utc()}
    };
    proj.sanitize();

    return {
        {"ok", true},
        {"bibleId", bible.id},
        {"bibleRevision", bible.revision},
        {"addedCount", added.size()},
        {"updatedCount", updated.size()},
        {"staleShotCount", stale_shots.size()},
        {"added", std::move(added)},
        {"updated", std::move(updated)},
        {"staleShotIds", std::move(stale_shots)},
        {"consistencyFindings", std::move(consistency_findings)}
    };
}

nlohmann::json check_project_series_bible_sync(
    const std::string& workspace_dir,
    const StudioProject& proj) {
    if (!proj.extra_fields.is_object() || !proj.extra_fields.contains("seriesBible")) {
        return {
            {"ok", true},
            {"mounted", false},
            {"inSync", true},
            {"outdatedEntities", nlohmann::json::array()}
        };
    }
    const auto& sb_meta = proj.extra_fields.at("seriesBible");
    const std::string bible_id = sb_meta.value("bibleId", "");
    const int64_t mounted_rev = sb_meta.value("revision", int64_t(0));
    std::string err;
    auto bible_opt = load_series_bible(workspace_dir, bible_id, nullptr, &err);
    if (!bible_opt.has_value()) {
        return {
            {"ok", true},
            {"mounted", true},
            {"bibleId", bible_id},
            {"mountedRevision", mounted_rev},
            {"latestRevision", 0},
            {"inSync", false},
            {"warning", err}
        };
    }
    const SeriesAssetBible& b = *bible_opt;
    nlohmann::json outdated = nlohmann::json::array();
    for (const auto& a : proj.assets) {
        if (a.extra_fields.is_object() && a.extra_fields.value("bibleId", "") == b.id) {
            const int64_t rev = a.extra_fields.value("bibleRevision", int64_t(0));
            if (rev < b.revision) {
                outdated.push_back({
                    {"assetId", a.id},
                    {"bibleEntityId", a.extra_fields.value("bibleEntityId", "")},
                    {"name", a.name},
                    {"mountedRevision", rev},
                    {"latestRevision", b.revision}
                });
            }
        }
    }
    const bool in_sync = (mounted_rev >= b.revision) && outdated.empty();
    return {
        {"ok", true},
        {"mounted", true},
        {"bibleId", b.id},
        {"title", b.title},
        {"mountedRevision", mounted_rev},
        {"latestRevision", b.revision},
        {"inSync", in_sync},
        {"outdatedCount", outdated.size()},
        {"outdatedEntities", std::move(outdated)}
    };
}

nlohmann::json export_series_bible_bundle(
    const std::string& workspace_dir,
    const SeriesAssetBible& bible,
    const std::string& output_path,
    std::string* err_out) {
    fs::path out_dir;
    if (!output_path.empty()) {
        const fs::path p = directcut::utf8_to_path(output_path);
        out_dir = (p.extension() == ".json") ? p.parent_path() : p;
    } else {
        out_dir = series_dir(workspace_dir) / "exports" / bible.id;
    }
    std::error_code ec;
    fs::create_directories(out_dir, ec);

    const fs::path json_path = (output_path.size() > 5 && output_path.substr(output_path.size() - 5) == ".json")
        ? directcut::utf8_to_path(output_path)
        : (out_dir / (bible.id + ".dcut-bible.json"));
    const fs::path md_path = out_dir / "SERIES_BIBLE.md";

    const nlohmann::json doc = to_json(bible);
    if (!write_sb_atomic(json_path, doc.dump(2) + "\n", err_out)) {
        return {};
    }

    std::ostringstream md;
    md << "# " << bible.title << " (Series Bible)\n\n";
    md << "- **Bible ID**: `" << bible.id << "`\n";
    md << "- **Revision**: `v" << bible.revision << "`\n";
    if (!bible.genre.empty()) md << "- **Genre**: " << bible.genre << "\n";
    md << "- **Aspect Ratio**: " << bible.aspect_ratio << "\n";
    if (!bible.visual_style_lock.empty()) {
        md << "\n## Visual Style Lock\n\n> " << bible.visual_style_lock << "\n";
    }
    md << "\n## Characters (" << bible.characters.size() << ")\n\n";
    for (const auto& c : bible.characters) {
        md << "### " << c.name << " (`" << c.id << "`)\n";
        if (!c.base_prompt.empty()) md << "- Base prompt: " << c.base_prompt << "\n";
        if (!c.voice_profile.voice_id.empty() || !c.voice_profile.speaker_ref_audio.empty() || !c.voice_profile.voice_description.empty()) {
            md << "- Voice profile: `" << c.voice_profile.engine << "`";
            if (!c.voice_profile.voice_id.empty()) md << " / voice `" << c.voice_profile.voice_id << "`";
            if (c.voice_profile.median_f0_hz > 0.0) md << " / F0 `" << c.voice_profile.median_f0_hz << " Hz`";
            if (!c.voice_profile.tone_notes.empty()) md << " (" << c.voice_profile.tone_notes << ")";
            md << "\n";
        }
        if (!c.wardrobes.empty()) {
            md << "- Wardrobes:\n";
            for (const auto& w : c.wardrobes) {
                md << "  - **" << w.label << "** (`" << w.id << "`)" << (w.is_default ? " [default]" : "")
                   << (w.prompt_fragment.empty() ? "" : (": " + w.prompt_fragment)) << "\n";
            }
        }
        md << "\n";
    }
    md << "## Scenes (" << bible.scenes.size() << ")\n\n";
    for (const auto& s : bible.scenes) {
        md << "- **" << s.name << "** (`" << s.id << "`): " << s.prompt << "\n";
    }
    md << "\n## Props (" << bible.props.size() << ")\n\n";
    for (const auto& p : bible.props) {
        md << "- **" << p.name << "** (`" << p.id << "`): " << p.prompt << "\n";
    }

    if (!write_sb_atomic(md_path, md.str(), err_out)) {
        return {};
    }
    return {
        {"ok", true},
        {"bibleId", bible.id},
        {"revision", bible.revision},
        {"jsonPath", directcut::path_to_utf8(json_path)},
        {"markdownPath", directcut::path_to_utf8(md_path)},
        {"bundle", doc}
    };
}

std::optional<SeriesAssetBible> import_series_bible_bundle(
    const std::string& workspace_dir,
    const nlohmann::json& bundle,
    std::string* out_file_path,
    std::string* err_out) {
    if (!bundle.is_object()) {
        if (err_out) *err_out = "bundleJson must be a JSON object";
        return std::nullopt;
    }
    SeriesAssetBible b = series_bible_from_json(bundle);
    if (b.title.empty()) {
        if (err_out) *err_out = "Invalid Series Bible bundle: missing title";
        return std::nullopt;
    }
    return save_series_bible(workspace_dir, std::move(b), true, out_file_path, err_out);
}

} // namespace directstudio
