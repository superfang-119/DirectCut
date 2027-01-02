// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <filesystem>
#include <fstream>
#include <functional>
#include <optional>
#include <string>

#include "directcut/capcut_common.hpp"
#include "directcut/capcut_import.hpp"
#include "directcut/room_io.hpp"
#include "directcut/str_util.hpp"
#include "directcut/types.hpp"

namespace directcut_capcut_safety {

using CheckFn = std::function<void(const std::string&, bool, const std::string&)>;

inline void run_capcut_safety_tests(const CheckFn& check) {
    namespace fs = std::filesystem;
    using namespace directcut;

    // 1) Regression for capcut_common.cpp C4130 fix:
    //    `target_name == "metaInfo"` must compare string content, not pointer identity,
    //    so metaInfo uses `file_Path` (not `path`) as its primary owner-bound key.
    {
        const fs::path draft_root = fs::temp_directory_path() / ("dc_capcut_meta_key_" + generate_uuid().substr(0, 8));
        const std::string meta_primary_path = (draft_root / "media" / "meta_primary.mp4").generic_string();
        const std::string meta_secondary_path = (draft_root / "media" / "meta_secondary.mp4").generic_string();
        const std::string doc_video_path = (draft_root / "media" / "doc_video.mp4").generic_string();

        const nlohmann::json doc = {
            {"id", "doc-meta-cmp-test"},
            {"materials", {{"videos", nlohmann::json::array({{{"id", "v-1"}, {"path", doc_video_path}}})}}},
            {"tracks", nlohmann::json::array()}
        };
        const nlohmann::json meta_info = {
            {"draft_materials", nlohmann::json::array({
                {{"type", 0}, {"value", nlohmann::json::array({
                    {{"id", "m-1"}, {"file_Path", meta_primary_path}, {"path", meta_secondary_path}}
                })}}
            })}
        };

        capcut::SourcePathAssetContext ctx;
        ctx.owner_pointer_assets["/draft_materials/0/value/0"] = "asset-meta-owner";
        ctx.owner_pointer_assets["/materials/videos/0"] = "asset-doc-owner";

        const nlohmann::json pkg = capcut::build_source_package(
            doc, &meta_info, draft_root, "draft_content.json", ctx);

        std::string primary_token;
        std::string secondary_token;
        std::string doc_token;
        if (pkg.contains("metaInfo") && pkg["metaInfo"].is_object()) {
            const auto& entry = pkg["metaInfo"]["draft_materials"][0]["value"][0];
            primary_token = entry.value("file_Path", "");
            secondary_token = entry.value("path", "");
        }
        if (pkg.contains("document") && pkg["document"].is_object()) {
            doc_token = pkg["document"]["materials"]["videos"][0].value("path", "");
        }
        const auto& pmap = pkg.at("pathMap");
        const std::string primary_asset =
            pmap.contains(primary_token) ? pmap.at(primary_token).value("assetId", "") : "";
        const std::string secondary_asset =
            pmap.contains(secondary_token) ? pmap.at(secondary_token).value("assetId", "") : "";
        const std::string doc_asset =
            pmap.contains(doc_token) ? pmap.at(doc_token).value("assetId", "") : "";

        check("CAPCUT.meta_info_primary_key_content_compare",
              !primary_token.empty() && !secondary_token.empty() && !doc_token.empty() &&
              primary_asset == "asset-meta-owner" && secondary_asset.empty() &&
              doc_asset == "asset-doc-owner",
              "primary=" + primary_asset + " secondary=" + secondary_asset + " doc=" + doc_asset);
    }

    // 2) Regression for capcut_export.cpp L1893 lifetime fix:
    //    Exercise the legacy fallback branch (no importedSegmentRecords / importedSegmentIds)
    //    with both empty captions (`std::nullopt`) and populated `captions->extra_fields["capcutSegments"]`.
    {
        std::error_code ec;
        const fs::path base_dir = fs::temp_directory_path() / ("dc_capcut_cap_life_" + generate_uuid().substr(0, 8));
        const fs::path src_dir = base_dir / "src_draft";
        const fs::path out_empty_dir = base_dir / "out_empty_captions";
        const fs::path out_legacy_dir = base_dir / "out_legacy_captions";
        fs::create_directories(src_dir, ec);

        const fs::path media_file = src_dir / "clip.mp4";
        {
            std::ofstream mf(media_file, std::ios::binary);
            mf << "placeholder";
        }

        const nlohmann::json src_draft = {
            {"id", "cap-life-draft"},
            {"fps", 30.0},
            {"duration", 3000000},
            {"canvas_config", {{"width", 1920}, {"height", 1080}, {"ratio", "16:9"}}},
            {"platform", {{"os", "windows"}, {"app_id", 3704}, {"app_version", "5.9.0"}}},
            {"materials", {
                {"videos", nlohmann::json::array({{
                    {"id", "vid-mat-1"},
                    {"type", "video"},
                    {"path", path_to_generic_utf8(media_file)},
                    {"duration", 3000000},
                    {"width", 1920},
                    {"height", 1080}
                }})},
                {"texts", nlohmann::json::array({{
                    {"id", "txt-mat-1"},
                    {"type", "subtitle"},
                    {"content", "{\"text\":\"Legacy caption line\",\"styles\":[]}"}
                }})},
                {"audios", nlohmann::json::array()}
            }},
            {"tracks", nlohmann::json::array({
                {
                    {"id", "trk-v1"},
                    {"type", "video"},
                    {"segments", nlohmann::json::array({{
                        {"id", "seg-v1"},
                        {"material_id", "vid-mat-1"},
                        {"visible", true},
                        {"source_timerange", {{"start", 0}, {"duration", 3000000}}},
                        {"target_timerange", {{"start", 0}, {"duration", 3000000}}}
                    }})}
                },
                {
                    {"id", "trk-t1"},
                    {"type", "text"},
                    {"segments", nlohmann::json::array({{
                        {"id", "seg-cap-legacy-1"},
                        {"material_id", "txt-mat-1"},
                        {"visible", true},
                        {"target_timerange", {{"start", 0}, {"duration", 1500000}}}
                    }})}
                }
            })}
        };

        {
            std::ofstream df(src_dir / "draft_content.json", std::ios::binary);
            df << src_draft.dump(2);
        }

        const auto imp = import_capcut_project(path_to_generic_utf8(src_dir));
        auto strip_modern_import_ledger = [](Project& proj) {
            if (proj.extra_fields.is_object() && proj.extra_fields.contains("capcutSourcePackage") &&
                proj.extra_fields["capcutSourcePackage"].is_object()) {
                auto& pkg = proj.extra_fields["capcutSourcePackage"];
                pkg.erase("importedSegmentRecords");
                pkg.erase("importedSegmentIds");
            }
        };

        // Case A: empty captions (`std::nullopt`) on legacy fallback path
        Project p_empty = imp.document.project;
        strip_modern_import_ledger(p_empty);
        p_empty.captions = std::nullopt;
        CapCutExportOptions opts_empty;
        opts_empty.output_path = path_to_generic_utf8(out_empty_dir);
        opts_empty.verify_roundtrip = false;
        const auto ex_empty = export_capcut_project(p_empty, opts_empty);

        // Case B: populated captions with `extra_fields["capcutSegments"]` on legacy fallback path
        Project p_legacy = imp.document.project;
        strip_modern_import_ledger(p_legacy);
        if (!p_legacy.captions.has_value()) {
            p_legacy.captions.emplace();
        }
        p_legacy.captions->extra_fields["capcutSegments"] = nlohmann::json::array({
            {{"segmentId", "seg-cap-legacy-1"}},
            {{"segmentId", "seg-cap-legacy-2"}}
        });
        CapCutExportOptions opts_legacy;
        opts_legacy.output_path = path_to_generic_utf8(out_legacy_dir);
        opts_legacy.verify_roundtrip = false;
        const auto ex_legacy = export_capcut_project(p_legacy, opts_legacy);

        const bool files_exist =
            fs::exists(out_empty_dir / "draft_content.json") &&
            fs::exists(out_legacy_dir / "draft_content.json");

        check("CAPCUT.export_empty_captions_and_legacy_segments_lifetime",
              ex_empty.ok && ex_legacy.ok && files_exist,
              "empty_ok=" + std::to_string(ex_empty.ok) + " (" + ex_empty.error + ") " +
              "legacy_ok=" + std::to_string(ex_legacy.ok) + " (" + ex_legacy.error + ")");

        fs::remove_all(base_dir, ec);
    }

    // 3. Regression: linked/detached audio clip referencing a video asset with has_audio=true must
    // export cleanly as `extract_music` with linked video muted (no double audio), while silent
    // video / image->audio and audio->video bindings stay rejected as CAPCUT_CLIP_ASSET_KIND_MISMATCH.
    {
        const fs::path base_dir = fs::temp_directory_path() / ("directcut_capcut_linked_av_" + generate_uuid().substr(0, 8));
        const fs::path out_lv = base_dir / "out_lv";
        const fs::path out_cc = base_dir / "out_cc";
        std::error_code ec;
        fs::create_directories(base_dir, ec);

        Project p;
        p.export_name = "LinkedAVCapCut";
        p.width = 1920; p.height = 1080; p.fps = 30.0;
        MediaAsset av;
        av.id = "asset-av-1";
        av.name = "av_clip.mp4";
        av.path = path_to_generic_utf8(base_dir / "av_clip.mp4");
        av.kind = MediaKind::Video;
        av.has_audio = true;
        av.duration = 4.0; av.width = 1920; av.height = 1080;
        p.assets.push_back(av);

        Clip v;
        v.id = "clip-v1"; v.kind = ClipKind::Video; v.track_id = "V1"; v.asset_id = av.id;
        v.link_id = "lnk-1"; v.start = 0.0; v.duration = 2.0; v.source_start = 0.0; v.gain_db = 0.0;
        Clip a;
        a.id = "clip-a1"; a.kind = ClipKind::Audio; a.track_id = "A1"; a.asset_id = av.id;
        a.link_id = "lnk-1"; a.start = 0.0; a.duration = 2.0; a.source_start = 0.0; a.gain_db = -3.0;
        a.fade_in = 0.25; a.fade_out = 0.35;
        Clip detached;
        detached.id = "clip-a2"; detached.kind = ClipKind::Audio; detached.track_id = "A1"; detached.asset_id = av.id;
        detached.start = 2.0; detached.duration = 1.5; detached.source_start = 0.5; detached.gain_db = -6.0;
        p.clips = {v, a, detached};

        CapCutExportOptions o_lv; o_lv.output_path = path_to_generic_utf8(out_lv); o_lv.target_variant = "lv"; o_lv.verify_roundtrip = true;
        CapCutExportOptions o_cc; o_cc.output_path = path_to_generic_utf8(out_cc); o_cc.target_variant = "cc"; o_cc.verify_roundtrip = true;
        const auto r_lv = export_capcut_project(p, o_lv);
        const auto r_cc = export_capcut_project(p, o_cc);

        bool muted_v = false, extract_mat = false;
        if (r_lv.ok && fs::exists(out_lv / "draft_content.json")) {
            std::ifstream ifs(out_lv / "draft_content.json", std::ios::binary);
            nlohmann::json d = nlohmann::json::parse(ifs);
            for (const auto& m : d.value("materials", nlohmann::json::object()).value("audios", nlohmann::json::array())) {
                if (m.value("type", std::string()) == "extract_music" && m.value("path", std::string()) == av.path) extract_mat = true;
            }
            for (const auto& t : d.value("tracks", nlohmann::json::array())) {
                if (t.value("type", std::string()) == "video") {
                    for (const auto& s : t.value("segments", nlohmann::json::array())) {
                        if (s.value("volume", 1.0) == 0.0) muted_v = true;
                    }
                }
            }
        }

        // Negative guard: silent video bound to Audio clip must still be rejected.
        Project p_bad = p;
        p_bad.assets[0].has_audio = false;
        CapCutExportOptions o_bad; o_bad.output_path = path_to_generic_utf8(base_dir / "out_bad"); o_bad.target_variant = "cc";
        const auto r_bad = export_capcut_project(p_bad, o_bad);
        const bool silent_rejected = !r_bad.ok && r_bad.error.find("CAPCUT_CLIP_ASSET_KIND_MISMATCH") != std::string::npos;

        check("CAPCUT.linked_av_video_audio_export_and_mismatch_guard",
              r_lv.ok && r_cc.ok && muted_v && extract_mat && silent_rejected,
              "lv=" + std::to_string(r_lv.ok) + "(" + r_lv.error + ") cc=" + std::to_string(r_cc.ok) +
              " mutedV=" + std::to_string(muted_v) + " extractMat=" + std::to_string(extract_mat) +
              " silentRej=" + std::to_string(silent_rejected));

        fs::remove_all(base_dir, ec);
    }
}

} // namespace directcut_capcut_safety
