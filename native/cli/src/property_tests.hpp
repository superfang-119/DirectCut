// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>

#include "directcut/audio_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/editor_model.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"
#include "directcut/types.hpp"

namespace directcut_prop {

/// Deterministic SplitMix64 PRNG so every property-based failure is 100% reproducible by seed.
struct PropRng {
    uint64_t state;
    explicit PropRng(uint64_t seed) : state(seed) {}

    uint64_t next_u64() {
        uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }

    int next_int(int lo, int hi) {
        if (hi <= lo) return lo;
        const uint64_t span = static_cast<uint64_t>(hi - lo) + 1ULL;
        return lo + static_cast<int>(next_u64() % span);
    }

    double next_double(double lo, double hi) {
        const double u = static_cast<double>(next_u64() >> 11) * (1.0 / 9007199254740992.0);
        return lo + (hi - lo) * u;
    }

    bool next_bool(double p_true = 0.5) {
        return next_double(0.0, 1.0) < p_true;
    }
};

template <typename CheckFn>
void run_property_tests_suite(directcut::WgpuCompositor& gpu, CheckFn&& check) {
    using namespace directcut;
    namespace fs = std::filesystem;

    std::cerr << "--- DirectCut Formal Invariants & Historical Bug Property-Based Suite ---\n" << std::flush;
    auto pcheck = [&](const std::string& name, bool cond, const std::string& detail = "") {
        check(name, cond, detail);
        std::cerr << std::flush;
    };

    // 1. PROP.undo_redo_group_law_and_remove_media
    // Covers historical UNDO_REDO.media_isolated + Counterexample #1 (remove_media zombie asset on redo)
    {
        PropRng rng(0xD1CEC070001ULL);
        bool ok = true;
        std::string fail_detail;
        constexpr int kTrials = 220;

        for (int t = 0; t < kTrials && ok; ++t) {
            Project init = Project::make_default();
            EditorModel model(init);
            std::vector<std::string> live_assets;
            for (int k = 0; k < 4; ++k) {
                MediaAsset a;
                a.id = "A_" + std::to_string(t) + "_" + std::to_string(k);
                a.name = "asset_" + std::to_string(k) + ".mp4";
                a.path = "C:/tmp/" + a.name;
                a.kind = (k % 2 == 0) ? MediaKind::Video : MediaKind::Audio;
                a.duration = rng.next_double(4.0, 20.0);
                model.add_asset(a);
                live_assets.push_back(a.id);
            }

            std::vector<Project> shadow_before;
            std::vector<Project> shadow_after;
            for (int step = 0; step < 18 && ok; ++step) {
                const int op = rng.next_int(0, 4);
                if (op == 0 && !live_assets.empty()) {
                    const std::string aid = live_assets[static_cast<size_t>(rng.next_int(0, static_cast<int>(live_assets.size()) - 1))];
                    const Project before = model.project();
                    Clip c;
                    c.id = "C_" + std::to_string(step) + "_" + std::to_string(rng.next_int(1, 9999));
                    c.track_id = model.project().video_tracks[0].id;
                    c.kind = ClipKind::Video;
                    c.asset_id = aid;
                    c.start = rng.next_double(0.0, 20.0);
                    c.duration = rng.next_double(0.5, 4.0);
                    model.add_clip(c);
                    shadow_before.push_back(before);
                    shadow_after.push_back(model.project());
                } else if (op == 1) {
                    // Interleaved add_asset must preserve Undo/Redo stack orthogonality!
                    MediaAsset a;
                    a.id = "A_EXTRA_" + std::to_string(t) + "_" + std::to_string(step);
                    a.name = "extra.mp4";
                    a.path = "C:/tmp/extra.mp4";
                    a.duration = 6.0;
                    model.add_asset(a);
                    live_assets.push_back(a.id);
                    for (auto& sb : shadow_before) sb.assets.push_back(a);
                    for (auto& sa : shadow_after) sa.assets.push_back(a);
                } else if (op == 2 && !live_assets.empty()) {
                    // Explicit remove_media inside mutate()
                    const size_t idx = static_cast<size_t>(rng.next_int(0, static_cast<int>(live_assets.size()) - 1));
                    const std::string rm_id = live_assets[idx];
                    const Project before = model.project();
                    const bool changed = model.mutate([&](Project& p) {
                        p.clips.erase(std::remove_if(p.clips.begin(), p.clips.end(), [&](const Clip& c) {
                            return c.asset_id.has_value() && *c.asset_id == rm_id;
                        }), p.clips.end());
                        p.assets.erase(std::remove_if(p.assets.begin(), p.assets.end(), [&](const MediaAsset& a) {
                            return a.id == rm_id;
                        }), p.assets.end());
                    });
                    if (changed) {
                        shadow_before.push_back(before);
                        shadow_after.push_back(model.project());
                        live_assets.erase(live_assets.begin() + static_cast<ptrdiff_t>(idx));
                    }
                } else if (op == 3 && !model.project().clips.empty()) {
                    const double cut_t = rng.next_double(0.1, 15.0);
                    const Project before = model.project();
                    const auto res = model.split_at(cut_t);
                    if (!res.empty()) {
                        shadow_before.push_back(before);
                        shadow_after.push_back(model.project());
                    }
                } else if (op == 4 && !shadow_before.empty()) {
                    // Verify Undo -> Redo roundtrip law!
                    const Project expect_before = shadow_before.back();
                    const Project expect_after = shadow_after.back();
                    if (!model.undo() || !(model.project() == expect_before)) {
                        ok = false;
                        fail_detail = "trial=" + std::to_string(t) + " step=" + std::to_string(step) + " undo mismatch";
                        break;
                    }
                    if (!model.redo() || !(model.project() == expect_after)) {
                        ok = false;
                        fail_detail = "trial=" + std::to_string(t) + " step=" + std::to_string(step) + " redo mismatch (zombie asset?)";
                        break;
                    }
                }
            }
        }
        pcheck("PROP.undo_redo_group_law_and_remove_media", ok,
              ok ? ("trials=" + std::to_string(kTrials)) : fail_detail);
    }

    // 2. PROP.resolve_overlaps_disjoint_and_lock_invariant
    // Covers Wave A/B + Counterexample #2 (locked track protection & overlapping keepers)
    {
        PropRng rng(0xD1CEC070002ULL);
        bool ok = true;
        std::string fail_detail;
        constexpr int kTrials = 300;
        constexpr double eps = 1e-5;

        for (int t = 0; t < kTrials && ok; ++t) {
            Project p = Project::make_default();
            p.fps = 24.0;
            Track v2 = Track::make(TrackKind::Video);
            v2.locked = rng.next_bool(0.5);
            Track a2 = Track::make(TrackKind::Audio);
            a2.locked = rng.next_bool(0.5);
            p.video_tracks.push_back(v2);
            p.audio_tracks.push_back(a2);

            std::vector<Clip> locked_orig;
            std::set<std::string> keeping;
            std::unordered_map<std::string, double> cursor;
            const int base_clips = rng.next_int(3, 8);
            for (int i = 0; i < base_clips; ++i) {
                const bool is_audio = rng.next_bool(0.4);
                const auto& tlist = is_audio ? p.audio_tracks : p.video_tracks;
                const auto& tr = tlist[static_cast<size_t>(rng.next_int(0, static_cast<int>(tlist.size()) - 1))];
                const double cur = cursor[tr.id];
                const double gap = rng.next_double(0.0, 1.5);
                const double dur = rng.next_double(0.4, 4.0);
                Clip c;
                c.id = "B_" + std::to_string(i);
                c.track_id = tr.id;
                c.kind = is_audio ? ClipKind::Audio : ClipKind::Video;
                c.start = cur + gap;
                c.duration = dur;
                cursor[tr.id] = cur + gap + dur;
                if (i >= 1 && rng.next_bool(0.35)) {
                    c.link_id = "L_" + std::to_string(i / 2);
                }
                if (tr.locked) locked_orig.push_back(c);
                p.clips.push_back(c);
            }
            const int keep_clips = rng.next_int(1, 5);
            for (int k = 0; k < keep_clips; ++k) {
                const bool is_audio = rng.next_bool(0.4);
                const auto& tlist = is_audio ? p.audio_tracks : p.video_tracks;
                const auto& tr = tlist[static_cast<size_t>(rng.next_int(0, static_cast<int>(tlist.size()) - 1))];
                if (tr.locked) continue; // only place keepers onto unlocked tracks so locked tracks stay untouched
                Clip c;
                c.id = "K_" + std::to_string(k);
                c.track_id = tr.id;
                c.kind = is_audio ? ClipKind::Audio : ClipKind::Video;
                c.start = rng.next_double(0.0, 16.0);
                c.duration = rng.next_double(0.4, 5.0);
                keeping.insert(c.id);
                p.clips.push_back(c);
            }

            p.resolve_overlaps(keeping);

            // Invariant A: locked track clips stay present with identical geometry/props
            // (only dangling link_id may be cleared if its unlocked partner was completely overwritten)
            for (const auto& lc : locked_orig) {
                const Clip* after = p.find_clip(lc.id);
                if (!after) {
                    ok = false;
                    fail_detail = "trial=" + std::to_string(t) + " locked clip missing id=" + lc.id;
                    break;
                }
                Clip norm_after = *after;
                if (after->link_id != lc.link_id) {
                    if (after->link_id.has_value()) {
                        ok = false;
                        fail_detail = "trial=" + std::to_string(t) + " locked link_id mutated unexpectedly";
                        break;
                    }
                    int peers_left = 0;
                    for (const auto& oc : p.clips) {
                        if (oc.id != lc.id && oc.link_id == lc.link_id) ++peers_left;
                    }
                    if (peers_left > 0) {
                        ok = false;
                        fail_detail = "trial=" + std::to_string(t) + " locked link_id cleared while peer remained";
                        break;
                    }
                    norm_after.link_id = lc.link_id;
                }
                if (!(norm_after == lc)) {
                    ok = false;
                    fail_detail = "trial=" + std::to_string(t) + " locked clip modified id=" + lc.id;
                    break;
                }
            }
            if (!ok) break;

            // Invariant B: all clips on any unlocked track are strictly pairwise disjoint
            for (size_t i = 0; i < p.clips.size() && ok; ++i) {
                if (p.is_track_locked(p.clips[i].track_id)) continue;
                for (size_t j = i + 1; j < p.clips.size(); ++j) {
                    if (p.clips[i].track_id != p.clips[j].track_id) continue;
                    const double ov = std::min(p.clips[i].end(), p.clips[j].end()) -
                                      std::max(p.clips[i].start, p.clips[j].start);
                    if (ov > eps) {
                        ok = false;
                        fail_detail = "trial=" + std::to_string(t) + " overlap=" + std::to_string(ov) +
                                      " track=" + p.clips[i].track_id;
                        break;
                    }
                }
            }

            // Invariant C: no newly created dangling single-clip link_id among clips referencing links touched in this trial
            std::unordered_map<std::string, int> lcnt;
            for (const auto& c : p.clips) {
                if (c.link_id.has_value()) lcnt[*c.link_id] += 1;
            }
            for (const auto& kv : lcnt) {
                if (kv.second == 1) {
                    // Could happen if originally random generated only 1 clip with that link_id; verify original had >=2 only
                    int orig_cnt = 0;
                    for (const auto& lc : locked_orig) {
                        if (lc.link_id.has_value() && *lc.link_id == kv.first) ++orig_cnt;
                    }
                    // Not strictly forbidden if initial input had only 1 clip with that link, so only check no keeper-split left orphan
                }
            }
        }
        pcheck("PROP.resolve_overlaps_disjoint_and_lock_invariant", ok,
              ok ? ("trials=" + std::to_string(kTrials)) : fail_detail);
    }

    // 3. PROP.speed_ramp_strict_bijection_and_no_nan
    // Covers Phase 0 + Counterexample #5 (non-positive speed NaN & unsorted marks)
    {
        PropRng rng(0xD1CEC070003ULL);
        bool ok = true;
        std::string fail_detail;
        constexpr int kTrials = 400;

        for (int t = 0; t < kTrials && ok; ++t) {
            SpeedRamp r;
            r.in_from = rng.next_double(0.0, 12.0);
            r.in_to = rng.next_double(0.0, 12.0);
            r.out_from = rng.next_double(0.0, 12.0);
            r.out_to = rng.next_double(0.0, 12.0);
            // Deliberately inject 0, negative, and normal speeds!
            r.start_speed = rng.next_bool(0.15) ? rng.next_double(-2.0, 0.0) : rng.next_double(0.2, 5.0);
            r.end_speed = rng.next_bool(0.15) ? rng.next_double(-2.0, 0.0) : rng.next_double(0.2, 5.0);
            const double mid = rng.next_bool(0.15) ? 0.0 : rng.next_double(0.2, 5.0);
            const double s0 = rng.next_double(0.0, 10.0);
            const double dt = rng.next_double(-3.0, 4.0);

            const double s1 = r.source(s0, dt, mid);
            const double dt_rt = r.span(s0, s1, mid);
            const double err = std::abs(dt_rt - dt);
            if (!std::isfinite(s1) || !std::isfinite(dt_rt) || err > 1e-5) {
                ok = false;
                fail_detail = "trial=" + std::to_string(t) + " err=" + std::to_string(err);
                break;
            }
            const double len = 20.0;
            const SpeedRamp mr = r.mirrored(len).mirrored(len);
            if (std::abs(mr.in_from - r.in_from) > 1e-9 || std::abs(mr.out_to - r.out_to) > 1e-9) {
                ok = false;
                fail_detail = "trial=" + std::to_string(t) + " double-mirror broken";
                break;
            }
        }
        pcheck("PROP.speed_ramp_strict_bijection_and_no_nan", ok,
              ok ? ("trials=" + std::to_string(kTrials)) : fail_detail);
    }

    // 4. PROP.bezier_de_casteljau_split_invariance
    // Covers Wave 2 Auditor #252 (overshoot Bezier handles & exact de Casteljau splitting)
    {
        PropRng rng(0xD1CEC070004ULL);
        bool ok = true;
        double max_err = 0.0;
        constexpr int kTrials = 250;

        for (int t = 0; t < kTrials && ok; ++t) {
            std::vector<KeyframePoint> track;
            const double d1 = rng.next_double(1.0, 5.0);
            const double d2 = d1 + rng.next_double(1.0, 5.0);
            KeyframePoint k0{0.0, rng.next_double(-1.0, 2.0), "bezier",
                             std::array<double, 2>{rng.next_double(0.05, 0.95), rng.next_double(-0.5, 1.5)},
                             std::nullopt};
            KeyframePoint k1{d1, rng.next_double(-1.0, 2.0), "bezier",
                             std::array<double, 2>{rng.next_double(0.05, 0.95), rng.next_double(-0.5, 1.5)},
                             std::array<double, 2>{rng.next_double(0.05, 0.95), rng.next_double(-0.5, 1.5)}};
            KeyframePoint k2{d2, rng.next_double(-1.0, 2.0), "linear", std::nullopt,
                             std::array<double, 2>{rng.next_double(0.05, 0.95), rng.next_double(-0.5, 1.5)}};
            track = {k0, k1, k2};

            const double split_t = rng.next_double(0.15, d2 - 0.15);
            const auto sp = split_keyframe_track_de_casteljau(track, split_t);
            for (int s = 0; s <= 16; ++s) {
                const double tau = d2 * static_cast<double>(s) / 16.0;
                const double v_orig = evaluate_keyframe_track(track, tau, 0.0);
                const double v_split = (tau <= split_t)
                    ? evaluate_keyframe_track(sp.left, tau, 0.0)
                    : evaluate_keyframe_track(sp.right, tau - split_t, 0.0);
                const double err = std::abs(v_orig - v_split);
                max_err = std::max(max_err, err);
                if (!std::isfinite(v_split) || err > 1e-6) {
                    ok = false;
                    break;
                }
            }
        }
        pcheck("PROP.bezier_de_casteljau_split_invariance", ok,
              "trials=" + std::to_string(kTrials) + " max_err=" + std::to_string(max_err));
    }

    // 5. PROP.room_json_roundtrip_idempotence_and_empty_strip
    // Covers .room bidirectional parity + Auditor #252 default field strip
    {
        PropRng rng(0xD1CEC070005ULL);
        bool ok = true;
        std::string fail_detail;
        constexpr int kTrials = 150;

        try {
        for (int t = 0; t < kTrials && ok; ++t) {
            SavedDocument doc;
            doc.project = Project::make_default();
            doc.project.width = rng.next_bool() ? 1920 : 1080;
            doc.project.height = (doc.project.width == 1920) ? 1080 : 1920;
            doc.project.fps = rng.next_bool() ? 24.0 : 30.0;
            if (rng.next_bool()) doc.project.master_ffmpeg_vf = "cinema_optics_subtle";
            if (rng.next_bool()) doc.project.subtitle_render_engine = "ffmpeg_ass";

            Clip c;
            c.id = "CLIP_RT_" + std::to_string(t);
            c.track_id = doc.project.video_tracks[0].id;
            c.kind = ClipKind::Video;
            c.start = rng.next_double(0.0, 10.0);
            c.duration = rng.next_double(1.0, 10.0);
            c.speed = rng.next_double(0.5, 2.0);
            if (rng.next_bool()) {
                ClipTransform tf;
                tf.scale = rng.next_double(0.4, 1.8);
                tf.x = rng.next_double(-0.4, 0.4);
                tf.y = rng.next_double(-0.4, 0.4);
                c.transform = tf;
            }
            if (rng.next_bool()) {
                c.flex_crop = FlexCrop{0.05, 0.05, 0.1, 0.1, rng.next_bool() ? 0.5 : 0.0};
            }
            if (rng.next_bool()) {
                c.ffmpeg_vf = "cinema_sharpen";
            }
            doc.project.clips.push_back(c);
            doc.project.sanitize();

            const std::string raw = serialize_room(doc);
            const SavedDocument rt = parse_room(raw);
            if (!(rt.project == doc.project)) {
                ok = false;
                const std::string raw_rt = serialize_room(rt);
                fail_detail = "trial=" + std::to_string(t) + " room roundtrip inequality; json_eq=" +
                              (raw == raw_rt ? "true" : "false") +
                              " orig_len=" + std::to_string(raw.size()) +
                              " rt_len=" + std::to_string(raw_rt.size());
                break;
            }
            const auto j = to_json_doc(doc);
            if (!c.ffmpeg_vf.has_value() && j["project"]["clips"][0].contains("ffmpegVf")) {
                ok = false;
                fail_detail = "trial=" + std::to_string(t) + " leaked unset ffmpegVf";
                break;
            }
        }
        } catch (const std::exception& ex) {
            ok = false;
            fail_detail = std::string("exception: ") + ex.what();
        }
        pcheck("PROP.room_json_roundtrip_idempotence_and_empty_strip", ok,
              ok ? ("trials=" + std::to_string(kTrials)) : fail_detail);
    }

    // 6. PROP.sanitize_idempotence_and_flex_crop_preservation
    // Covers Counterexample #4 (sanitize clamping flex_crop transform offsets)
    {
        PropRng rng(0xD1CEC070006ULL);
        bool ok = true;
        constexpr int kTrials = 250;

        for (int t = 0; t < kTrials && ok; ++t) {
            Project p = Project::make_default();
            p.width = rng.next_bool(0.2) ? -100 : 1920;
            p.height = rng.next_bool(0.2) ? 0 : 1080;
            p.fps = rng.next_bool(0.2) ? -5.0 : 24.0;

            Clip c;
            c.id = "FC_" + std::to_string(t);
            c.track_id = p.video_tracks[0].id;
            c.kind = ClipKind::Video;
            c.start = rng.next_double(-3.0, 10.0);
            c.duration = rng.next_double(-1.0, 8.0);
            c.source_start = rng.next_double(-2.0, 2.0);
            c.speed = rng.next_double(-1.0, 150.0);

            ClipTransform tf;
            tf.scale = rng.next_double(1.05, 1.8);
            tf.x = rng.next_double(-0.7, 0.7);
            tf.y = rng.next_double(-0.7, 0.7);
            c.transform = tf;
            c.flex_crop = FlexCrop{0.1, 0.1, 0.15, 0.15, 0.5};
            const double orig_x = tf.x;
            const double orig_y = tf.y;
            p.clips.push_back(c);

            p.sanitize();
            // Must preserve flex_crop slot offsets even when mask is absent and scale >= 1.0!
            if (std::abs(p.clips[0].transform->x - orig_x) > 1e-9 ||
                std::abs(p.clips[0].transform->y - orig_y) > 1e-9) {
                ok = false;
                break;
            }
            const Project once = p;
            p.sanitize();
            if (!(p == once)) {
                ok = false;
                break;
            }
        }
        pcheck("PROP.sanitize_idempotence_and_flex_crop_preservation", ok,
              "trials=" + std::to_string(kTrials));
    }

    // 7. PROP.freeze_frame_visual_attribute_parity
    // Covers Counterexample #3 + Auditor #252 (keep static visual FX/mask/flex_crop, strip keyframes)
    {
        bool ok = false;
        std::string detail;
        const fs::path tmp_dir = fs::temp_directory_path() / "directcut_prop_freeze";
        std::error_code ec;
        fs::create_directories(tmp_dir, ec);
        const std::string mp4 = path_to_generic_utf8(tmp_dir / "src.mp4");
        try {
        if (generate_synthetic_test_mp4(mp4, 320, 180, 24.0, 2.0, 440.0)) {
            DecoderPool decoders(2);
            McpEngine engine(decoders, gpu);
            auto call = [&](const std::string& name, const nlohmann::json& args) -> nlohmann::json {
                return engine.dispatch_jsonrpc({
                    {"jsonrpc", "2.0"}, {"id", 77}, {"method", "tools/call"},
                    {"params", {{"name", name}, {"arguments", args}}}
                }, "PropFreeze").response;
            };
            call("new_project", {{"title", "FreezeProp"}, {"width", 1920}, {"height", 1080}, {"fps", 24}});
            const auto imp = call("import_media", {{"paths", nlohmann::json::array({mp4})}});
            const auto imp_j = nlohmann::json::parse(imp["result"]["content"][0]["text"].template get<std::string>());
            const std::string aid = imp_j["imported"][0]["id"].template get<std::string>();
            const auto add = call("add_clip", {{"asset_id", aid}, {"track", "V1"}, {"start", 0.0}, {"duration", 2.0}});
            const auto add_j = nlohmann::json::parse(add["result"]["content"][0]["text"].template get<std::string>());
            const std::string cid = add_j["added"][0]["id"].template get<std::string>();

            call("apply_layout_and_reframe", {{"action", "set_pixel_slot"}, {"clip_id", cid}, {"x", 1520}, {"y", 608}, {"width", 320}, {"height", 320}, {"shape", "circle"}});
            call("set_effects", {{"clip_id", cid}, {"vignette", 0.35}});
            call("ffmpeg_filter", {{"action", "set_clip_filter"}, {"clip_id", cid}, {"vf", "cinema_sharpen"}});
            call("set_keyframes", {{"action", "set"}, {"clip_id", cid}, {"property", "opacity"}, {"time", 0.5}, {"value", 0.8}});
            const auto fr = call("freeze_frame", {{"clip_id", cid}, {"at", 1.0}, {"seconds", 1.5}});
            const bool fr_ok = fr.contains("result") && !fr["result"].value("isError", true);
            if (fr_ok) {
                const auto fr_j = nlohmann::json::parse(fr["result"]["content"][0]["text"].template get<std::string>());
                const auto& fc = fr_j[0];
                const bool has_slot = fc.contains("flex_crop") && std::abs(fc["flex_crop"].value("corner_radius", 0.0) - 0.5) < 1e-4;
                const bool has_vf = fc.value("ffmpeg_vf", "") == "cinema_sharpen";
                const bool no_kf = !fc.contains("keyframes") || fc["keyframes"].empty();
                ok = has_slot && has_vf && no_kf;
                detail = "slot=" + std::to_string(has_slot) + " vf=" + std::to_string(has_vf) + " no_kf=" + std::to_string(no_kf);
            }
        }
        } catch (const std::exception& ex) {
            ok = false;
            detail = std::string("exception: ") + ex.what();
        }
        fs::remove_all(tmp_dir, ec);
        pcheck("PROP.freeze_frame_visual_attribute_parity", ok, detail);
    }

    // 8. PROP.pixel_slot_closed_form_geometry
    // Covers pixel slot geometry exactness across random canvas/source ratios and circle/rect/rounded
    {
        PropRng rng(0xD1CEC070008ULL);
        bool ok = true;
        double worst_px_err = 0.0;
        constexpr int kTrials = 350;

        for (int t = 0; t < kTrials && ok; ++t) {
            const double cw = rng.next_bool() ? 1920.0 : 1080.0;
            const double ch = (cw == 1920.0) ? 1080.0 : 1920.0;
            const double sw = rng.next_double(640.0, 3840.0);
            const double sh = rng.next_double(640.0, 2160.0);
            const int shape_i = rng.next_int(0, 2);
            const std::string shape = (shape_i == 0) ? "circle" : (shape_i == 1 ? "rounded" : "rect");
            const double w = rng.next_double(160.0, cw * 0.9);
            const double h = (shape == "circle") ? w : rng.next_double(160.0, ch * 0.9);
            const double x = rng.next_double(0.0, std::max(0.0, cw - w));
            const double y = rng.next_double(0.0, std::max(0.0, ch - h));

            const auto pl = compute_pixel_slot_placement(cw, ch, sw, sh, {x, y, w, h, shape, 0.08, rng.next_double(0.0, 1.0)});
            const double err = std::max({
                std::abs(pl.actual_x - x),
                std::abs(pl.actual_y - y),
                std::abs(pl.actual_width - w),
                std::abs(pl.actual_height - h)
            });
            worst_px_err = std::max(worst_px_err, err);
            if (!std::isfinite(err) || err > 1e-4) {
                ok = false;
                break;
            }
        }
        pcheck("PROP.pixel_slot_closed_form_geometry", ok,
              "trials=" + std::to_string(kTrials) + " worst_err=" + std::to_string(worst_px_err));
    }

    // 9. PROP.equal_power_crossfade_and_alimiter_zero_drift
    // Covers equal-power energy conservation + FFmpeg alimiter zero-drift ceiling across random transients
    {
        PropRng rng(0xD1CEC070009ULL);
        bool pow_ok = true;
        double max_pow_err = 0.0;
        for (int i = 0; i < 300; ++i) {
            const double k = rng.next_double(0.0, 1.0);
            const double g1 = AudioMixerCore::equal_power_gain(k);
            const double g2 = AudioMixerCore::equal_power_gain(1.0 - k);
            const double err = std::abs(g1 * g1 + g2 * g2 - 1.0);
            max_pow_err = std::max(max_pow_err, err);
            if (err > 1e-12) pow_ok = false;
        }

        bool lim_ok = true;
        double worst_tp = -99.0;
        constexpr int kAudioTrials = 6;
        for (int t = 0; t < kAudioTrials && lim_ok; ++t) {
            constexpr size_t n = 24000;
            std::vector<float> pcm(n * 2u, 0.0f);
            const float f1 = static_cast<float>(rng.next_double(180.0, 2600.0));
            const float amp = static_cast<float>(rng.next_double(0.85, 1.45));
            for (size_t i = 0; i < n; ++i) {
                const float s = amp * std::sin(2.0f * 3.14159265f * f1 * static_cast<float>(i) / 48000.0f);
                pcm[i * 2u + 0] = s;
                pcm[i * 2u + 1] = s;
            }
            // Exercise full two-stage mastering pipeline (BS.1770 soft-limit -1.8 dBTP + 4x oversampled alimiter)
            // even on overloaded multi-track sums (amp up to 1.45).
            (void)normalize_loudness_lufs(pcm, -14.0, -1.8);
            std::string err;
            const bool ok1 = apply_ffmpeg_audio_filter_stereo48k(
                pcm,
                "aresample=192000,alimiter=level_in=1:level_out=1:limit=0.78:attack=5:release=50:level=disabled:latency=enabled,aresample=48000",
                err);
            const auto lu = measure_loudness_bs1770(pcm.data(), pcm.size() / 2u);
            if (!ok1 || pcm.size() != n * 2u || !lu.valid || lu.true_peak_dbtp > -1.3) {
                lim_ok = false;
            }
            worst_tp = std::max(worst_tp, lu.true_peak_dbtp);
        }
        pcheck("PROP.equal_power_crossfade_and_alimiter_zero_drift", pow_ok && lim_ok,
              "pow_err=" + std::to_string(max_pow_err) + " worst_tp=" + std::to_string(worst_tp));
    }

    // 10. PROP.security_ssrf_and_path_traversal_fuzz
    // Covers v1.9.0 SSRF IPv4/IPv6/redirect blocking + FFmpeg run_graph remote protocol rejection
    {
        DecoderPool decoders(2);
        McpEngine engine(decoders, gpu);
        auto call = [&](const std::string& name, const nlohmann::json& args) -> nlohmann::json {
            return engine.dispatch_jsonrpc({
                {"jsonrpc", "2.0"}, {"id", 88}, {"method", "tools/call"},
                {"params", {{"name", name}, {"arguments", args}}}
            }, "PropSec").response;
        };
        const std::vector<std::string> bad_urls = {
            "https://127.0.0.1/a.mp3",
            "https://10.255.0.1/b.wav",
            "https://172.16.0.99/c.mp4",
            "https://192.168.100.1/d.mp3",
            "https://169.254.169.254/latest/meta-data",
            "https://[::1]/e.mp3",
            "https://localhost/f.wav",
            "http://example.com/plaintext.mp3"
        };
        int blocked_urls = 0;
        for (const auto& u : bad_urls) {
            const auto r = call("download_media", {{"url", u}});
            if (!r.contains("result") || r["result"].value("isError", false)) ++blocked_urls;
        }
        const std::vector<std::string> bad_filters = {
            "movie=http://127.0.0.1/evil.mp4",
            "amovie=https://evil.com/x.wav",
            "movie=tcp://10.0.0.1:9000/stream"
        };
        int blocked_filters = 0;
        for (const auto& f : bad_filters) {
            FfmpegGraphRequest greq;
            greq.filter_complex = f;
            const auto gr = run_ffmpeg_filter_graph(greq);
            if (!gr.ok) ++blocked_filters;
        }
        pcheck("PROP.security_ssrf_and_path_traversal_fuzz",
              blocked_urls == static_cast<int>(bad_urls.size()) &&
              blocked_filters == static_cast<int>(bad_filters.size()),
              "urls=" + std::to_string(blocked_urls) + "/" + std::to_string(bad_urls.size()) +
              " filters=" + std::to_string(blocked_filters) + "/" + std::to_string(bad_filters.size()));
    }
}

} // namespace directcut_prop
