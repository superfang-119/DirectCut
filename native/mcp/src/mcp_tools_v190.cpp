#include "mcp_internal.hpp"

#include <atomic>
#include <chrono>
#include <ctime>
#include <iomanip>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

std::string utc_now_iso_v190() {
    const auto now_t = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
    std::tm utc_tm{};
#ifdef _WIN32
    gmtime_s(&utc_tm, &now_t);
#else
    gmtime_r(&now_t, &utc_tm);
#endif
    char buf[32]{};
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &utc_tm);
    return std::string(buf);
}

std::string fnv1a64_hex_str(const std::string& s) {
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : s) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ULL;
    }
    std::ostringstream oss;
    oss << std::hex << std::setfill('0') << std::setw(16) << h;
    return oss.str();
}

// Byte-for-byte compatible with desktop TS `computeProjectVersionKey()` in shared/versionStoreHelpers.ts.
std::string sanitize_project_key(const std::string& raw_in, const std::string& file_path, const std::string& title) {
    const std::string raw = trim_str(raw_in);
    auto is_simple_explicit_key = [](const std::string& s) -> bool {
        if (s.size() < 3 || s.size() > 64) return false;
        if (s.find("..") != std::string::npos) return false;
        for (unsigned char ch : s) {
            if (!(std::isalnum(ch) || ch == '.' || ch == '_' || ch == '-')) return false;
        }
        return true;
    };
    if (!raw.empty() && is_simple_explicit_key(raw)) {
        return raw;
    }

    std::string basis = !raw.empty() ? raw : (!trim_str(file_path).empty() ? trim_str(file_path) : trim_str(title));
    if (basis.empty()) basis = "Untitled";

    std::string norm;
    norm.reserve(basis.size());
    for (char ch : basis) {
        if (ch == '\\') {
            norm.push_back('/');
        } else if (static_cast<unsigned char>(ch) < 0x80) {
            norm.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
        } else {
            norm.push_back(ch);
        }
    }

    std::string tail = norm;
    if (const auto slash = norm.rfind('/'); slash != std::string::npos) {
        tail = norm.substr(slash + 1);
    }
    if (tail.empty()) tail = "project";

    for (const char* ext : {".room", ".dcut", ".cutplay"}) {
        const size_t elen = std::strlen(ext);
        if (tail.size() > elen && tail.compare(tail.size() - elen, elen, ext) == 0) {
            tail.erase(tail.size() - elen);
            break;
        }
    }

    std::string slug;
    bool prev_underscore = false;
    for (unsigned char ch : tail) {
        if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-') {
            slug.push_back(static_cast<char>(ch));
            prev_underscore = false;
        } else if (!prev_underscore) {
            slug.push_back('_');
            prev_underscore = true;
        }
    }
    while (!slug.empty() && slug.front() == '_') slug.erase(slug.begin());
    while (!slug.empty() && slug.back() == '_') slug.pop_back();
    if (slug.size() > 24) slug.resize(24);
    if (slug.empty()) slug = "project";

    return slug + "_" + fnv1a64_hex_str(norm);
}

bool is_safe_snapshot_filename(const std::string& fname) {
    if (fname.empty() || fname.size() > 128) return false;
    if (fname.find('/') != std::string::npos || fname.find('\\') != std::string::npos ||
        fname.find("..") != std::string::npos || fname.find(':') != std::string::npos) {
        return false;
    }
    for (unsigned char ch : fname) {
        if (ch < 0x20 || ch == 0x7F) return false;
    }
    const std::string low = to_lower(fname);
    const bool ok_ext = (low.size() > 5 && low.substr(low.size() - 5) == ".room") ||
                        (low.size() > 5 && low.substr(low.size() - 5) == ".dcut");
    return ok_ext && fname.front() != '.';
}

bool atomic_write_text_file(const fs::path& dst, const std::string& payload) {
    std::error_code ec;
    if (dst.has_parent_path()) fs::create_directories(dst.parent_path(), ec);
    static std::atomic<uint64_t> seq{0};
    fs::path tmp = dst;
    tmp += ".tmp." + std::to_string(seq.fetch_add(1, std::memory_order_relaxed));
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs) return false;
        ofs.write(payload.data(), static_cast<std::streamsize>(payload.size()));
        ofs.flush();
        if (!ofs.good()) {
            ofs.close();
            fs::remove(tmp, ec);
            return false;
        }
    }
    fs::remove(dst, ec);
    ec.clear();
    fs::rename(tmp, dst, ec);
    if (ec) {
        fs::copy_file(tmp, dst, fs::copy_options::overwrite_existing, ec);
        fs::remove(tmp, ec);
        return !ec;
    }
    return true;
}

void blit_rgba_fit(
    std::vector<uint8_t>& canvas,
    uint32_t canvas_w,
    uint32_t canvas_h,
    uint32_t cell_x,
    uint32_t cell_y,
    uint32_t cell_w,
    uint32_t cell_h,
    const uint8_t* src,
    uint32_t src_w,
    uint32_t src_h
) {
    if (!src || src_w == 0 || src_h == 0 || cell_w == 0 || cell_h == 0) return;
    const double scale = std::min(static_cast<double>(cell_w) / src_w, static_cast<double>(cell_h) / src_h);
    const uint32_t dw = std::max<uint32_t>(1, static_cast<uint32_t>(std::lround(src_w * scale)));
    const uint32_t dh = std::max<uint32_t>(1, static_cast<uint32_t>(std::lround(src_h * scale)));
    const uint32_t ox = cell_x + (cell_w - dw) / 2u;
    const uint32_t oy = cell_y + (cell_h - dh) / 2u;

    for (uint32_t y = 0; y < dh; ++y) {
        const uint32_t dy = oy + y;
        if (dy >= canvas_h) continue;
        const uint32_t sy = std::min(src_h - 1u, static_cast<uint32_t>(static_cast<uint64_t>(y) * src_h / dh));
        for (uint32_t x = 0; x < dw; ++x) {
            const uint32_t dx = ox + x;
            if (dx >= canvas_w) continue;
            const uint32_t sx = std::min(src_w - 1u, static_cast<uint32_t>(static_cast<uint64_t>(x) * src_w / dw));
            const size_t si = (static_cast<size_t>(sy) * src_w + sx) * 4u;
            const size_t di = (static_cast<size_t>(dy) * canvas_w + dx) * 4u;
            canvas[di + 0] = src[si + 0];
            canvas[di + 1] = src[si + 1];
            canvas[di + 2] = src[si + 2];
            canvas[di + 3] = 255;
        }
    }
}

nlohmann::json cut_ranges_to_json(const std::vector<ClipCutRange>& ranges) {
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& r : ranges) {
        arr.push_back({
            {"clip_id", r.clip_id},
            {"start", round3(r.timeline_start)},
            {"end", round3(r.timeline_end)},
            {"duration", round3(std::max(0.0, r.timeline_end - r.timeline_start))},
            {"reason", r.reason}
        });
    }
    return arr;
}

} // namespace

std::optional<nlohmann::json> McpEngine::dispatch_v190_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    (void)client_name;
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();

    auto not_in_draft = [&]() {
        if (draft) throw ToolError(name + " isn't available while making a Magic edit.");
    };

    auto mutate = [&](const std::function<void(Project&)>& fn) -> bool {
        const bool changed = active.mutate(fn);
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };

    // ---- 73. script_edit ----
    if (name == "script_edit") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "read" && action != "plan" && action != "apply") {
            throw ToolError("action is read, plan or apply.");
        }

        if (action == "read") {
            const auto rd = build_timeline_script_read(p);
            nlohmann::json clips_j = nlohmann::json::array();
            for (const auto& cb : rd.clips) {
                clips_j.push_back({
                    {"tag", "[c" + std::to_string(cb.clip_num) + "]"},
                    {"clip_num", cb.clip_num},
                    {"clip_id", cb.clip_id},
                    {"linked_clip_ids", cb.linked_clip_ids},
                    {"asset_id", cb.asset_id},
                    {"name", cb.name},
                    {"track", cb.track_name},
                    {"has_transcript", cb.has_transcript}
                });
            }
            nlohmann::json sents_j = nlohmann::json::array();
            nlohmann::json fingerprints = nlohmann::json::object();
            for (const auto& sb : rd.sentences) {
                const std::string stag = "s" + std::to_string(sb.sentence_num);
                fingerprints[stag] = sb.word_fingerprint;
                sents_j.push_back({
                    {"tag", "[" + stag + "]"},
                    {"sentence_num", sb.sentence_num},
                    {"clip_num", sb.clip_num},
                    {"clip_id", sb.clip_id},
                    {"speaker", sb.speaker},
                    {"text", sb.text},
                    {"word_count", sb.words.size()},
                    {"word_fingerprint", sb.word_fingerprint}
                });
            }
            return json_content({
                {"action", "read"},
                {"script_stamp", rd.script_stamp},
                {"markdown", rd.markdown},
                {"clip_count", rd.clips.size()},
                {"sentence_count", rd.sentences.size()},
                {"silence_count", rd.silences.size()},
                {"word_fingerprints", fingerprints},
                {"clips", clips_j},
                {"sentences", sents_j}
            });
        }

        const std::string md = args.value("markdown", "");
        if (trim_str(md).empty()) {
            throw ToolError("markdown is required for script_edit(" + action + ").");
        }
        const std::string stamp = args.value("script_stamp", "");
        const double cut_pad = std::clamp(opt_num(args, "cut_pad_sec").value_or(0.04), 0.0, 0.25);

        const auto plan = plan_timeline_script_edit(p, md, stamp, cut_pad);
        if (!plan.ok) {
            throw ToolError(plan.error);
        }

        nlohmann::json ops_j = nlohmann::json::array();
        for (const auto& op : plan.operations) {
            ops_j.push_back({
                {"kind", op.kind},
                {"target", op.target},
                {"start", round3(op.start)},
                {"end", round3(op.end)},
                {"removed_sec", round3(op.removed_sec)},
                {"detail", op.detail}
            });
        }

        if (action == "plan") {
            return json_content({
                {"action", "plan"},
                {"ok", true},
                {"script_stamp", plan.current_stamp},
                {"reordered", plan.reordered},
                {"kept_clip_order", plan.kept_clip_order},
                {"removed_clips", plan.removed_clips},
                {"removed_sentences", plan.removed_sentences},
                {"removed_words", plan.removed_words},
                {"removed_silences", plan.removed_silences},
                {"estimated_removed_sec", round3(plan.estimated_removed_sec)},
                {"operations", ops_j},
                {"cut_ranges", cut_ranges_to_json(plan.cut_ranges)},
                {"summary", plan.summary}
            });
        }

        // action == "apply" (single atomic Undo step cutting both Video + linked Audio tracks)
        LinkedCutResult applied{};
        const double before_dur = p.duration();
        mutate([&](Project& q) {
            applied = apply_timeline_script_edit(q, plan);
        });
        const auto after_read = build_timeline_script_read(active.project());
        return json_content({
            {"action", "apply"},
            {"ok", true},
            {"previous_stamp", plan.current_stamp},
            {"new_script_stamp", after_read.script_stamp},
            {"reordered", plan.reordered},
            {"segments_cut", applied.segments_cut},
            {"clips_modified", applied.clips_modified},
            {"removed_seconds", round3(applied.removed_seconds)},
            {"duration_before", round3(before_dur)},
            {"duration_after", round3(active.project().duration())},
            {"operations", ops_j},
            {"summary", plan.summary}
        });
    }

    // ---- 74. transcript_edit ----
    if (name == "transcript_edit") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "get_words" && action != "delete_words" &&
            action != "clean_fillers" && action != "compress_silences") {
            throw ToolError("action is get_words, delete_words, clean_fillers or compress_silences.");
        }

        std::string clip_filter;
        if (args.contains("clip_id") && args["clip_id"].is_string() && !trim_str(args["clip_id"].get<std::string>()).empty()) {
            const auto& c = find_clip_arg(args, p);
            clip_filter = c.id;
        }

        if (action == "get_words") {
            const auto words = extract_timeline_words(p, clip_filter);
            nlohmann::json arr = nlohmann::json::array();
            int filler_cnt = 0;
            for (const auto& w : words) {
                if (w.is_filler) ++filler_cnt;
                nlohmann::json item = {
                    {"word_id", w.word_id},
                    {"clip_id", w.clip_id},
                    {"linked_clip_ids", w.linked_clip_ids},
                    {"asset_id", w.asset_id},
                    {"text", w.text},
                    {"source_start", round3(w.source_start)},
                    {"source_end", round3(w.source_end)},
                    {"timeline_start", round3(w.timeline_start)},
                    {"timeline_end", round3(w.timeline_end)},
                    {"is_filler", w.is_filler},
                    {"gap_after_sec", round3(w.gap_after_sec)}
                };
                if (w.speaker.has_value() && !w.speaker->empty()) item["speaker"] = *w.speaker;
                arr.push_back(std::move(item));
            }
            return json_content({
                {"action", "get_words"},
                {"clip_id", clip_filter},
                {"word_count", words.size()},
                {"filler_count", filler_cnt},
                {"words", arr}
            });
        }

        const double cut_pad = std::clamp(opt_num(args, "cut_pad_sec").value_or(0.04), 0.0, 0.25);
        const bool dry_run = args.value("dry_run", false);

        if (action == "delete_words") {
            if (!args.contains("word_ids") || !args["word_ids"].is_array() || args["word_ids"].empty()) {
                throw ToolError("word_ids array is required for transcript_edit(delete_words).");
            }
            std::vector<std::string> wids;
            for (const auto& v : args["word_ids"]) {
                if (v.is_string() && !trim_str(v.get<std::string>()).empty()) {
                    wids.push_back(trim_str(v.get<std::string>()));
                }
            }
            if (wids.empty()) throw ToolError("word_ids array must contain at least one valid word_id.");

            TranscriptEditResult res;
            const double before_dur = p.duration();
            if (dry_run) {
                Project copy = p;
                res = delete_timeline_words(copy, wids, clip_filter, cut_pad, true);
            } else {
                mutate([&](Project& q) {
                    res = delete_timeline_words(q, wids, clip_filter, cut_pad, false);
                });
            }
            return json_content({
                {"action", "delete_words"},
                {"ok", res.ok},
                {"dry_run", dry_run},
                {"words_targeted", res.words_targeted},
                {"matched_word_ids", res.matched_word_ids},
                {"segments_cut", res.segments_cut},
                {"clips_modified", res.clips_modified},
                {"removed_seconds", round3(res.removed_seconds)},
                {"duration_before", round3(before_dur)},
                {"duration_after", round3(active.project().duration())},
                {"cut_ranges", cut_ranges_to_json(res.cut_ranges)}
            });
        }

        if (action == "clean_fillers") {
            std::vector<std::string> langs;
            if (args.contains("languages") && args["languages"].is_array()) {
                for (const auto& lv : args["languages"]) {
                    if (lv.is_string()) langs.push_back(lv.get<std::string>());
                }
            } else if (args.contains("languages") && args["languages"].is_string()) {
                langs.push_back(args["languages"].get<std::string>());
            }
            const auto all_words = extract_timeline_words(p, clip_filter);
            const auto filler_ids = detect_filler_word_ids(all_words, langs);

            TranscriptEditResult res;
            res.action = "clean_fillers";
            res.dry_run = dry_run;
            const double before_dur = p.duration();
            if (!filler_ids.empty()) {
                if (dry_run) {
                    Project copy = p;
                    res = delete_timeline_words(copy, filler_ids, clip_filter, cut_pad, true);
                } else {
                    mutate([&](Project& q) {
                        res = delete_timeline_words(q, filler_ids, clip_filter, cut_pad, false);
                    });
                }
                res.action = "clean_fillers";
            }
            return json_content({
                {"action", "clean_fillers"},
                {"ok", true},
                {"dry_run", dry_run},
                {"fillers_found", filler_ids.size()},
                {"matched_word_ids", filler_ids},
                {"segments_cut", res.segments_cut},
                {"clips_modified", res.clips_modified},
                {"removed_seconds", round3(res.removed_seconds)},
                {"duration_before", round3(before_dur)},
                {"duration_after", round3(active.project().duration())},
                {"cut_ranges", cut_ranges_to_json(res.cut_ranges)}
            });
        }

        // action == "compress_silences"
        const std::string mode = to_lower(trim_str(args.value("mode", "natural")));
        if (mode != "tight" && mode != "natural" && mode != "broadcast" && mode != "custom") {
            throw ToolError("mode is tight, natural, broadcast or custom.");
        }
        const auto max_p = opt_num(args, "max_pause_sec");
        const auto min_p = opt_num(args, "min_pause_sec");
        TranscriptEditResult res;
        const double before_dur = p.duration();
        if (dry_run) {
            Project copy = p;
            res = compress_timeline_silences(copy, clip_filter, mode, max_p, min_p, cut_pad, true);
        } else {
            mutate([&](Project& q) {
                res = compress_timeline_silences(q, clip_filter, mode, max_p, min_p, cut_pad, false);
            });
        }
        return json_content({
            {"action", "compress_silences"},
            {"ok", res.ok},
            {"dry_run", dry_run},
            {"mode", res.mode},
            {"vad_backend", res.vad_backend},
            {"segments_cut", res.segments_cut},
            {"clips_modified", res.clips_modified},
            {"removed_seconds", round3(res.removed_seconds)},
            {"duration_before", round3(before_dur)},
            {"duration_after", round3(active.project().duration())},
            {"cut_ranges", cut_ranges_to_json(res.cut_ranges)}
        });
    }

    // ---- 75. verify_export_qa ----
    if (name == "verify_export_qa") {
        ExportQaOptions qopts;
        qopts.path = trim_str(args.value("path", ""));
        if (qopts.path.empty()) throw ToolError("path is required for verify_export_qa.");
        if (args.contains("expected_width") && args["expected_width"].is_number_integer()) {
            qopts.expected_width = args["expected_width"].get<int>();
        }
        if (args.contains("expected_height") && args["expected_height"].is_number_integer()) {
            qopts.expected_height = args["expected_height"].get<int>();
        }
        if (auto ef = opt_num(args, "expected_fps")) qopts.expected_fps = *ef;
        if (auto tl = opt_num(args, "target_lufs")) qopts.target_lufs = *tl;
        if (args.contains("cut_times") && args["cut_times"].is_array()) {
            for (const auto& tv : args["cut_times"]) {
                if (tv.is_number()) qopts.cut_times.push_back(tv.get<double>());
            }
        }
        qopts.include_cut_contact_sheet = args.value("include_cut_contact_sheet", false);

        const auto rep = verify_export_qa_file(qopts);
        if (!rep.ok) throw ToolError(rep.error);

        auto segs_json = [](const std::vector<ExportQaSegment>& segs) {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& s : segs) {
                arr.push_back({{"start", round3(s.start)}, {"end", round3(s.end)}, {"duration", round3(s.duration)}});
            }
            return arr;
        };
        nlohmann::json issues_j = nlohmann::json::array();
        for (const auto& iss : rep.issues) {
            nlohmann::json ij = {{"severity", iss.severity}, {"code", iss.code}, {"message", iss.message}};
            if (iss.time_sec >= 0.0) ij["time"] = round3(iss.time_sec);
            issues_j.push_back(std::move(ij));
        }

        nlohmann::json out = {
            {"ok", true},
            {"passed", rep.passed},
            {"score", rep.score},
            {"path", rep.path},
            {"metrics", {
                {"file_bytes", rep.file_bytes},
                {"width", rep.width},
                {"height", rep.height},
                {"fps", round3(rep.fps)},
                {"duration_sec", round3(rep.duration_sec)},
                {"video_codec", rep.video_codec},
                {"audio_codec", rep.audio_codec},
                {"has_video", rep.has_video},
                {"has_audio", rep.has_audio},
                {"sampled_frames", rep.sampled_frames},
                {"black_frames", rep.black_frames},
                {"edge_safe_violations", rep.edge_safe_violations},
                {"black_segments", segs_json(rep.black_segments)},
                {"freeze_segments", segs_json(rep.freeze_segments)},
                {"silent_segments", segs_json(rep.silent_segments)},
                {"integrated_lufs", rep.integrated_lufs.has_value() ? nlohmann::json(std::round(*rep.integrated_lufs * 100.0) / 100.0) : nlohmann::json(nullptr)},
                {"true_peak_dbtp", rep.true_peak_dbtp.has_value() ? nlohmann::json(std::round(*rep.true_peak_dbtp * 100.0) / 100.0) : nlohmann::json(nullptr)},
                {"clipping_detected", rep.clipping_detected}
            }},
            {"issues", issues_j}
        };

        if (qopts.include_cut_contact_sheet && !rep.cut_pairs.empty()) {
            constexpr uint32_t kGap = 4;
            const uint32_t cell_w = std::max<uint32_t>(160, rep.cut_pairs[0].before_frame.width);
            const uint32_t cell_h = std::max<uint32_t>(90, rep.cut_pairs[0].before_frame.height);
            const uint32_t rows = static_cast<uint32_t>(rep.cut_pairs.size());
            const uint32_t sheet_w = ((2u * cell_w + kGap) / 2u) * 2u;
            const uint32_t sheet_h = ((rows * cell_h + (rows > 0 ? (rows - 1u) * kGap : 0u)) / 2u) * 2u;
            std::vector<uint8_t> canvas(static_cast<size_t>(sheet_w) * sheet_h * 4u, 22);
            for (size_t i = 3; i < canvas.size(); i += 4) canvas[i] = 255;

            for (uint32_t r = 0; r < rows; ++r) {
                const auto& pair = rep.cut_pairs[r];
                const uint32_t cy = r * (cell_h + kGap);
                blit_rgba_fit(canvas, sheet_w, sheet_h, 0, cy, cell_w, cell_h,
                              pair.before_frame.rgba.data(), pair.before_frame.width, pair.before_frame.height);
                blit_rgba_fit(canvas, sheet_w, sheet_h, cell_w + kGap, cy, cell_w, cell_h,
                              pair.after_frame.rgba.data(), pair.after_frame.width, pair.after_frame.height);
                std::ostringstream l1, l2;
                l1 << "[C" << (r + 1) << "-] " << std::fixed << std::setprecision(2) << pair.before_time << "s";
                l2 << "[C" << (r + 1) << "+] " << std::fixed << std::setprecision(2) << pair.after_time << "s";
                draw_badge_label_rgba(canvas, sheet_w, sheet_h, 4, cy + 4, l1.str());
                draw_badge_label_rgba(canvas, sheet_w, sheet_h, cell_w + kGap + 4, cy + 4, l2.str());
            }
            const auto jpeg = encode_rgba_to_jpeg(canvas.data(), sheet_w, sheet_h, 5);
            if (!jpeg.empty()) {
                out["cut_contact_sheet"] = {{"width", sheet_w}, {"height", sheet_h}, {"pairs", rows}};
                return nlohmann::json::array({
                    {{"type", "image"}, {"data", base64_encode(jpeg.data(), jpeg.size())}, {"mimeType", "image/jpeg"}},
                    {{"type", "text"}, {"text", out.dump(2)}}
                });
            }
        }
        return json_content(out);
    }

    // ---- 76. view_contact_sheet ----
    if (name == "view_contact_sheet") {
        const std::string source = to_lower(trim_str(args.value("source", "timeline")));
        if (source != "timeline" && source != "asset") {
            throw ToolError("source is timeline or asset.");
        }
        const int count = std::clamp(args.value("count", 6), 1, 12);
        const int cols_req = std::clamp(args.value("cols", 3), 1, 6);
        const uint32_t tile_w = std::clamp<uint32_t>(static_cast<uint32_t>(args.value("tile_width", 320)), 120u, 640u);

        double total_dur = 0.0;
        double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
        const MediaAsset* target_asset = nullptr;
        if (source == "asset") {
            target_asset = &find_asset_arg(args, p);
            if (target_asset->kind == MediaKind::Audio) {
                throw ToolError(target_asset->name + " is audio-only and cannot be rendered to a contact sheet.");
            }
            total_dur = std::max(0.0, target_asset->duration);
            if (target_asset->width > 0 && target_asset->height > 0) {
                aspect = static_cast<double>(target_asset->width) / static_cast<double>(target_asset->height);
            }
        } else {
            total_dur = std::max(0.0, p.duration());
        }

        const double range_start = std::clamp(opt_num(args, "start").value_or(0.0), 0.0, std::max(0.0, total_dur));
        const double range_end = std::clamp(opt_num(args, "end").value_or(total_dur), range_start, std::max(range_start, total_dur));
        const double span = std::max(0.0, range_end - range_start);

        std::vector<double> sample_times;
        sample_times.reserve(static_cast<size_t>(count));
        if (count == 1 || span < 1e-4) {
            sample_times.push_back(range_start + span * 0.5);
        } else {
            for (int i = 0; i < count; ++i) {
                const double u = static_cast<double>(i) / static_cast<double>(count - 1);
                double t = range_start + span * u;
                if (i == count - 1 && total_dur > 0.08) t = std::min(t, total_dur - 0.04);
                sample_times.push_back(std::max(0.0, t));
            }
        }

        const uint32_t tile_w_even = std::max<uint32_t>(120u, (tile_w / 2u) * 2u);
        const uint32_t tile_h_even = std::max<uint32_t>(68u, (static_cast<uint32_t>(std::lround(tile_w_even / std::max(0.25, aspect))) / 2u) * 2u);
        const uint32_t cols = std::min<uint32_t>(static_cast<uint32_t>(cols_req), static_cast<uint32_t>(sample_times.size()));
        const uint32_t rows = (static_cast<uint32_t>(sample_times.size()) + cols - 1u) / cols;
        constexpr uint32_t kGap = 4;

        const uint32_t sheet_w = ((cols * tile_w_even + (cols - 1u) * kGap) / 2u) * 2u;
        const uint32_t sheet_h = ((rows * tile_h_even + (rows - 1u) * kGap) / 2u) * 2u;
        std::vector<uint8_t> canvas(static_cast<size_t>(sheet_w) * sheet_h * 4u, 22);
        for (size_t i = 3; i < canvas.size(); i += 4) canvas[i] = 255;

        nlohmann::json tiles_j = nlohmann::json::array();
        for (size_t i = 0; i < sample_times.size(); ++i) {
            const double t = sample_times[i];
            const uint32_t cx = static_cast<uint32_t>(i % cols) * (tile_w_even + kGap);
            const uint32_t cy = static_cast<uint32_t>(i / cols) * (tile_h_even + kGap);

            if (source == "asset" && target_asset) {
                VideoFrameRGBA f;
                const std::string src_path = target_asset->playable_path.value_or(target_asset->path);
                if (decoders_.decode_frame(src_path, target_asset->kind == MediaKind::Image ? 0.0 : t, std::max(tile_w_even, tile_h_even), f)) {
                    blit_rgba_fit(canvas, sheet_w, sheet_h, cx, cy, tile_w_even, tile_h_even, f.rgba.data(), f.width, f.height);
                }
            } else {
                const auto rgba = render_project_frame(p, t, tile_w_even, tile_h_even, decoders_, gpu_);
                if (rgba.size() >= static_cast<size_t>(tile_w_even) * tile_h_even * 4u) {
                    blit_rgba_fit(canvas, sheet_w, sheet_h, cx, cy, tile_w_even, tile_h_even, rgba.data(), tile_w_even, tile_h_even);
                }
            }

            std::ostringstream lbl;
            lbl << "[" << (i + 1) << "] " << std::fixed << std::setprecision(2) << t << "s";
            draw_badge_label_rgba(canvas, sheet_w, sheet_h, cx + 4, cy + 4, lbl.str());
            tiles_j.push_back({
                {"index", i + 1},
                {"label", lbl.str()},
                {"time", round3(t)}
            });
        }

        const auto jpeg = encode_rgba_to_jpeg(canvas.data(), sheet_w, sheet_h, 5);
        if (jpeg.empty()) throw ToolError("Failed to encode contact sheet JPEG.");

        nlohmann::json meta_out = {
            {"source", source},
            {"width", sheet_w},
            {"height", sheet_h},
            {"cols", cols},
            {"rows", rows},
            {"tile_width", tile_w_even},
            {"tile_height", tile_h_even},
            {"count", sample_times.size()},
            {"range_start", round3(range_start)},
            {"range_end", round3(range_end)},
            {"tiles", tiles_j}
        };
        if (target_asset) {
            meta_out["asset_id"] = target_asset->id;
            meta_out["asset_name"] = target_asset->name;
        }
        return nlohmann::json::array({
            {{"type", "image"}, {"data", base64_encode(jpeg.data(), jpeg.size())}, {"mimeType", "image/jpeg"}},
            {{"type", "text"}, {"text", meta_out.dump(2)}}
        });
    }

    // ---- 77. manage_versions ----
    if (name == "manage_versions") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "save" && action != "restore" && action != "delete") {
            throw ToolError("action is list, save, restore or delete.");
        }

        const std::string proj_key = sanitize_project_key(args.value("project_key", ""), project_file_path_, project_title_);
        const fs::path ver_dir = utf8_to_path(ai_cache_root()) / "Versions" / utf8_to_path(proj_key);
        const fs::path idx_path = ver_dir / "index.json";
        constexpr size_t kMaxAutoVersions = 30;

        auto load_index = [&]() -> nlohmann::json {
            std::error_code ec;
            nlohmann::json idx = {{"version", 1}, {"projectKey", proj_key}, {"entries", nlohmann::json::array()}};
            if (!fs::exists(idx_path, ec)) return idx;
            try {
                std::ifstream ifs(idx_path, std::ios::binary);
                nlohmann::json parsed = nlohmann::json::parse(ifs);
                if (parsed.is_object() && parsed.contains("entries") && parsed["entries"].is_array()) {
                    nlohmann::json live = nlohmann::json::array();
                    for (const auto& e : parsed["entries"]) {
                        if (!e.is_object()) continue;
                        const std::string fname = e.value("file", "");
                        if (is_safe_snapshot_filename(fname) && fs::exists(ver_dir / utf8_to_path(fname), ec)) {
                            live.push_back(e);
                        }
                    }
                    idx["entries"] = std::move(live);
                }
            } catch (...) {}
            return idx;
        };

        auto save_index = [&](const nlohmann::json& idx) -> bool {
            return atomic_write_text_file(idx_path, idx.dump(2) + "\n");
        };

        auto count_kinds = [](const nlohmann::json& entries) -> std::pair<size_t, size_t> {
            size_t m = 0, a = 0;
            for (const auto& e : entries) {
                if (e.value("kind", "auto") == "manual") ++m;
                else ++a;
            }
            return {m, a};
        };

        if (action == "list") {
            const auto idx = load_index();
            const auto [mc, ac] = count_kinds(idx["entries"]);
            return json_content({
                {"action", "list"},
                {"project_key", proj_key},
                {"versions_dir", path_to_generic_utf8(ver_dir)},
                {"total", idx["entries"].size()},
                {"manual_count", mc},
                {"auto_count", ac},
                {"auto_limit", kMaxAutoVersions},
                {"entries", idx["entries"]},
                {"versions", idx["entries"]}
            });
        }

        // Write operations are blocked inside Draft sandbox sessions.
        not_in_draft();

        auto save_snapshot = [&](const std::string& snap_name, const std::string& kind_in, bool force_new_manual) -> std::pair<nlohmann::json, bool> {
            std::error_code ec;
            fs::create_directories(ver_dir, ec);
            auto idx = load_index();
            auto& entries = idx["entries"];

            SavedDocument doc;
            doc.version = 1;
            doc.project = active.project();
            const std::string payload = serialize_room(doc);
            const std::string sha = compute_bytes_sha256_hex(reinterpret_cast<const uint8_t*>(payload.data()), payload.size());
            const std::string kind = (kind_in == "manual") ? "manual" : "auto";

            // Content deduplication by SHA-256:
            // - For `auto`: deduplicate against the newest entry (or any auto entry) with identical content.
            // - For `manual`: deduplicate only if the newest entry has identical SHA-256, kind=="manual", and identical name.
            if (!entries.empty()) {
                if (kind == "auto") {
                    for (const auto& e : entries) {
                        if (e.value("sha256", "") == sha) {
                            return {e, true};
                        }
                    }
                } else if (!force_new_manual) {
                    const auto& top = entries[0];
                    if (top.value("sha256", "") == sha && top.value("kind", "") == "manual" && top.value("name", "") == snap_name) {
                        return {top, true};
                    }
                }
            }

            const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::system_clock::now().time_since_epoch()).count();
            const std::string vid = "v_" + std::to_string(ms) + "_" + to_lower(generate_uuid().substr(0, 6));
            const std::string fname = vid + ".room";
            if (!atomic_write_text_file(ver_dir / utf8_to_path(fname), payload)) {
                throw ToolError("Failed to write version snapshot to disk.");
            }

            nlohmann::json entry = {
                {"id", vid},
                {"name", snap_name.empty() ? (kind == "manual" ? "Manual Snapshot" : "Auto Milestone") : snap_name},
                {"kind", kind},
                {"createdAt", utc_now_iso_v190()},
                {"sha256", sha},
                {"bytes", payload.size()},
                {"clipCount", active.project().clips.size()},
                {"duration", round3(active.project().duration())},
                {"file", fname}
            };

            nlohmann::json next_entries = nlohmann::json::array();
            next_entries.push_back(entry);
            size_t auto_seen = (kind == "auto") ? 1u : 0u;
            for (const auto& old_e : entries) {
                const std::string okind = old_e.value("kind", "auto");
                if (okind == "auto") {
                    if (auto_seen >= kMaxAutoVersions) {
                        const std::string old_f = old_e.value("file", "");
                        if (is_safe_snapshot_filename(old_f)) fs::remove(ver_dir / utf8_to_path(old_f), ec);
                        continue;
                    }
                    ++auto_seen;
                }
                next_entries.push_back(old_e);
            }
            idx["entries"] = std::move(next_entries);
            save_index(idx);
            return {entry, false};
        };

        if (action == "save") {
            const std::string kind = to_lower(trim_str(args.value("kind", "manual")));
            if (kind != "manual" && kind != "auto") throw ToolError("kind is manual or auto.");
            const std::string sname = trim_str(args.value("name", ""));
            const auto [entry, dedup] = save_snapshot(sname, kind, false);
            const auto idx = load_index();
            const auto [mc, ac] = count_kinds(idx["entries"]);
            return json_content({
                {"action", "save"},
                {"ok", true},
                {"project_key", proj_key},
                {"deduplicated", dedup},
                {"entry", entry},
                {"snapshot", entry},
                {"total", idx["entries"].size()},
                {"manual_count", mc},
                {"auto_count", ac}
            });
        }

        const std::string target_id = trim_str(args.value("version_id", ""));
        if (target_id.empty()) throw ToolError("version_id is required for manage_versions(" + action + ").");

        if (action == "restore") {
            const auto idx = load_index();
            nlohmann::json target_entry;
            for (const auto& e : idx["entries"]) {
                if (e.value("id", "") == target_id) { target_entry = e; break; }
            }
            if (!target_entry.is_object()) throw ToolError("Version snapshot not found: " + target_id);
            const std::string target_fname = target_entry.value("file", "");
            if (!is_safe_snapshot_filename(target_fname)) throw ToolError("Rejected unsafe snapshot filename.");
            const fs::path target_file = ver_dir / utf8_to_path(target_fname);
            std::error_code ec;
            if (!fs::exists(target_file, ec)) throw ToolError("Version snapshot file missing on disk: " + target_id);

            // Auto-save pre-restore safety backup before mutating the live project.
            const std::string backup_name = "Before restore: " + target_entry.value("name", target_id);
            const auto [backup_entry, backup_dedup] = save_snapshot(backup_name, "auto", false);
            (void)backup_dedup;

            SavedDocument restored_doc = load_room_file(path_to_generic_utf8(target_file));
            mutate([&](Project& q) {
                q = restored_doc.project;
            });
            playhead_ = std::clamp(playhead_, 0.0, active.project().duration());
            return json_content({
                {"action", "restore"},
                {"ok", true},
                {"project_key", proj_key},
                {"restored_version_id", target_id},
                {"backup_version_id", backup_entry.value("id", "")},
                {"clip_count", active.project().clips.size()},
                {"duration", round3(active.project().duration())}
            });
        }

        // action == "delete"
        auto idx = load_index();
        nlohmann::json kept = nlohmann::json::array();
        bool deleted = false;
        std::error_code ec;
        for (const auto& e : idx["entries"]) {
            if (e.value("id", "") == target_id) {
                const std::string fname = e.value("file", "");
                if (is_safe_snapshot_filename(fname)) fs::remove(ver_dir / utf8_to_path(fname), ec);
                deleted = true;
            } else {
                kept.push_back(e);
            }
        }
        if (!deleted) throw ToolError("Version snapshot not found: " + target_id);
        idx["entries"] = std::move(kept);
        save_index(idx);
        return json_content({
            {"action", "delete"},
            {"ok", true},
            {"project_key", proj_key},
            {"deleted_version_id", target_id},
            {"deleted_id", target_id},
            {"remaining", idx["entries"].size()}
        });
    }

    return std::nullopt;
}

} // namespace directcut
