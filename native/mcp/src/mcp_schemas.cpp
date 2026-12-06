#include "openeditroom/mcp_engine.hpp"

#include <algorithm>
#include <vector>

namespace openeditroom {

namespace {

nlohmann::json num_prop(const std::string& desc) {
    return {{"type", "number"}, {"description", desc}};
}

nlohmann::json int_prop(const std::string& desc) {
    return {{"type", "integer"}, {"description", desc}};
}

nlohmann::json str_prop(const std::string& desc) {
    return {{"type", "string"}, {"description", desc}};
}

nlohmann::json bool_prop(const std::string& desc) {
    return {{"type", "boolean"}, {"description", desc}};
}

nlohmann::json make_tool(
    const std::string& name,
    const std::string& title,
    const std::string& desc,
    nlohmann::json props = nlohmann::json::object(),
    std::vector<std::string> required = {},
    bool read_only = false
) {
    return {
        {"name", name},
        {"title", title},
        {"description", desc},
        {"inputSchema", {
            {"type", "object"},
            {"properties", std::move(props)},
            {"required", std::move(required)}
        }},
        {"annotations", {
            {"readOnlyHint", read_only},
            {"destructiveHint", false},
            {"openWorldHint", false}
        }}
    };
}

} // namespace

const std::string& McpEngine::instructions() {
    static const std::string kInstructions =
        "OpenEditroom is a cross-platform video editor (Editroom-compatible). Times are in seconds. "
        "Video tracks are V1, V2, ... (V1 is the bottom; higher tracks cover lower ones) and audio tracks are A1, A2, .... "
        "A video with sound is placed as a linked pair: moving, trimming or deleting either moves both. "
        "Placing, moving or trimming a clip, title or solid over another on the same track overwrites what's underneath. "
        "Start with get_project and list_media; analyze_media finds a clip's best moments or a song's beats; "
        "look_at_media shows you a clip or photo, and get_frame shows you the cut; search_media finds shots by what they show or what's said. "
        "After looking at a clip, save what you saw with note_media; list_media gives those notes back next time. "
        "Each edit can be undone with history. auto_edit builds a whole cut on its own, and export delivers it to a file.";
    return kInstructions;
}

nlohmann::json McpEngine::tool_definitions() {
    nlohmann::json arr = nlohmann::json::array();

    // 1..28 (matching Editroom MCPTools.definitions)
    arr.push_back(make_tool("get_project", "Get project",
        "The sequence (size, frame rate, length), tracks, and every clip with its id, track, times, source, grade, sound and transition.",
        nlohmann::json::object(), {}, true));

    arr.push_back(make_tool("list_media", "List media",
        "Everything in the library: id, name, kind (video, audio, image), length, size, frame rate, what it shows, whether people talk in it, and saved notes.",
        nlohmann::json::object(), {}, true));

    arr.push_back(make_tool("import_media", "Import media",
        "Adds files or folders to the library.",
        {{"paths", {{"type", "array"}, {"items", {{"type", "string"}}}, {"description", "Absolute paths of files or folders."}}}},
        {"paths"}));

    arr.push_back(make_tool("download_media", "Download media",
        "Downloads one music or sound file from a direct https URL and adds it to the library.",
        {
            {"url", str_prop("https link to the audio file itself.")},
            {"name", str_prop("What to call it, like the track and artist.")},
            {"source_page", str_prop("The page you found it on.")},
            {"licence", str_prop("What the licence says.")}
        },
        {"url", "source_page", "licence"}));

    arr.push_back(make_tool("analyze_media", "Analyze media",
        "For a video or photo: its best moments, scored for focus, exposure, color, faces and steadiness. For music: tempo, beats and bar starts. Local & cached.",
        {
            {"asset_id", str_prop("A library item's id.")},
            {"moment_length", num_prop("Length of moments to look for, in seconds (default 2).")}
        },
        {"asset_id"}, true));

    arr.push_back(make_tool("get_transcript", "Get transcript",
        "What's said in a video or sound file: sentences and pauses with file timestamps (and word times if requested).",
        {
            {"asset_id", str_prop("A library item's id.")},
            {"words", bool_prop("Also every word with its start and end (default false).")}
        },
        {"asset_id"}, true));

    arr.push_back(make_tool("look_at_media", "Look at media",
        "Shows you a library item: a photo, or timestamped frames from across a video in a grid.",
        {
            {"asset_id", str_prop("A library item's id.")},
            {"frames", int_prop("How many frames from across a video (default 6, at most 12).")},
            {"times", {{"type", "array"}, {"items", {{"type", "number"}}}, {"description", "Exact file timestamps in seconds (at most 12)."}}}
        },
        {"asset_id"}, true));

    arr.push_back(make_tool("note_media", "Note what's in media",
        "Saves what you saw in a library item locally so list_media returns it next time.",
        {
            {"asset_id", str_prop("A library item's id.")},
            {"notes", str_prop("Concise description with file timestamps.")}
        },
        {"asset_id", "notes"}));

    arr.push_back(make_tool("get_frame", "Get frame",
        "A picture of the cut at a time (default: playhead), 640 pixels on its longer side.",
        {{"time", num_prop("Seconds.")}}, {}, true));

    arr.push_back(make_tool("add_clip", "Add clip",
        "Places a library item onto the timeline. A video with sound brings its audio, linked.",
        {
            {"asset_id", str_prop("A library item's id.")},
            {"start", num_prop("Timeline start (default: end of track).")},
            {"track", str_prop("V1, V2... for video/image; A1, A2... for audio.")},
            {"source_start", num_prop("Where in the file to start (default 0).")},
            {"duration", num_prop("How long (default: rest of file; 5 for image).")}
        },
        {"asset_id"}));

    arr.push_back(make_tool("add_title", "Add title",
        "Adds a text title clip onto a free video track above V1.",
        {
            {"text", str_prop("The words.")},
            {"start", num_prop("Default 0.")},
            {"duration", num_prop("Default 3.")},
            {"track", str_prop("Video track (default: first free track above V1).")}
        },
        {"text"}));

    arr.push_back(make_tool("move_clip", "Move clip",
        "Moves a clip (and anything linked to it) in time, and optionally to another track of the same kind.",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"start", num_prop("New start.")},
            {"track", str_prop("Optional new track.")}
        },
        {"clip_id", "start"}));

    arr.push_back(make_tool("trim_clip", "Trim clip",
        "Moves a clip's start and/or end edge on the timeline (and its linked clip's).",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"start", num_prop("New start edge.")},
            {"end", num_prop("New end edge.")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("set_speed", "Set speed",
        "Changes playback speed of a clip and its linked sound (0.05..100).",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"speed", num_prop("0.05...100; 1 is normal.")}
        },
        {"clip_id", "speed"}));

    arr.push_back(make_tool("set_speed_ramp", "Set speed ramp",
        "Applies or removes a smooth speed ramp on a clip (and its linked sound).",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"speed", num_prop("Target speed from `from` to `to`, 0.05...100.")},
            {"from", num_prop("Seconds in the file where it reaches `speed`.")},
            {"to", num_prop("Seconds in the file where it starts easing back.")},
            {"ease", num_prop("Seconds of file each ease takes (default 0.4).")},
            {"around", num_prop("Speed before and after (default 1).")},
            {"remove", bool_prop("Remove the clip's ramp.")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("set_captions", "Set captions",
        "Adds, styles, edits or removes speech captions synced to captioned clips.",
        {
            {"clip_ids", {{"type", "array"}, {"items", {{"type", "string"}}}, {"description", "Clips to caption or un-caption."}}},
            {"remove", bool_prop("Remove captions instead.")},
            {"size", num_prop("Text size, 28...140 (default 64).")},
            {"position", num_prop("Vertical position 0.1..0.95 (default 0.78).")},
            {"highlight", bool_prop("Highlight active word (default true).")},
            {"hidden", bool_prop("Hide or show the caption track.")},
            {"edit", {{"type", "array"}, {"description", "Caption overrides by timeline time."}, {"items", {
                {"type", "object"},
                {"properties", {{"at", num_prop("Timeline seconds.")}, {"text", str_prop("Replacement text.")}}},
                {"required", nlohmann::json::array({"at", "text"})}
            }}}}
        }));

    arr.push_back(make_tool("split_clip", "Split clip",
        "Cuts a clip (and its linked clip) in two with the blade. Returns left and right pieces.",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"at", num_prop("Timeline time inside the clip.")}
        },
        {"clip_id", "at"}));

    arr.push_back(make_tool("delete_clips", "Delete clips",
        "Deletes clips and anything linked to them.",
        {
            {"clip_ids", {{"type", "array"}, {"items", {{"type", "string"}}}}},
            {"ripple", bool_prop("Close the gap left behind (default false).")}
        },
        {"clip_ids"}));

    arr.push_back(make_tool("set_grade", "Color",
        "Adjusts Color Grade (look, exposure, contrast, saturation, temperature, tint, tonal levels) for video/image clips.",
        {
            {"clip_ids", {{"type", "array"}, {"items", {{"type", "string"}}}}},
            {"look", str_prop("A look from list_looks, a .cube path, or \"none\".")},
            {"look_intensity", num_prop("0...1.")},
            {"exposure", num_prop("Stops, -2...2.")},
            {"contrast", num_prop("-50...50.")},
            {"saturation", num_prop("-100...100.")},
            {"temperature", num_prop("-50...50.")},
            {"tint", num_prop("-50...50.")},
            {"shadows_level", num_prop("-100...100.")},
            {"midtones_level", num_prop("-100...100.")},
            {"highlights_level", num_prop("-100...100.")},
            {"enabled", bool_prop("false disables grade without losing settings.")}
        },
        {"clip_ids"}));

    arr.push_back(make_tool("list_looks", "List looks",
        "The built-in looks for set_grade.", nlohmann::json::object(), {}, true));

    arr.push_back(make_tool("set_audio", "Set level and fades",
        "Sets a clip's gain_db (-60..12) and fade_in / fade_out durations.",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"gain_db", num_prop("Sound level in dB, -60...12.")},
            {"fade_in", num_prop("Seconds.")},
            {"fade_out", num_prop("Seconds.")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("set_transition", "Set transition",
        "Sets a transition into a clip from the touching clip before it on the same track.",
        {
            {"clip_id", str_prop("The later clip's id.")},
            {"kind", {{"type", "string"}, {"enum", {"dissolve", "dipToBlack", "wipe", "none"}}}},
            {"duration", num_prop("Seconds (default 0.5).")}
        },
        {"clip_id", "kind"}));

    arr.push_back(make_tool("add_track", "Add track",
        "Adds an empty video or audio track on top of existing ones.",
        {{"kind", {{"type", "string"}, {"enum", {"video", "audio"}}}}},
        {"kind"}));

    arr.push_back(make_tool("set_sequence", "Set sequence",
        "Sets the sequence width, height, fps and HDR flag.",
        {
            {"width", int_prop("Frame width (16..8192).")},
            {"height", int_prop("Frame height (16..8192).")},
            {"fps", num_prop("Standard frame rate (23.976..120).")},
            {"hdr", bool_prop("true for HDR (HLG), false for SDR.")}
        }));

    arr.push_back(make_tool("playback", "Playback",
        "Play, pause or seek the playhead.",
        {
            {"action", {{"type", "string"}, {"enum", {"play", "pause", "seek"}}}},
            {"time", num_prop("For seek.")}
        },
        {"action"}));

    arr.push_back(make_tool("history", "Undo or redo",
        "Undoes or redoes the last edit step.",
        {{"action", {{"type", "string"}, {"enum", {"undo", "redo"}}}}},
        {"action"}));

    arr.push_back(make_tool("auto_edit", "Auto edit",
        "Builds a whole cut automatically from library media: best moments, exposure matched, cut to song beats if present."));

    arr.push_back(make_tool("save_project", "Save project",
        "Saves the project to its existing .room file path."));

    // 29..44 (matching Editroom MCPTools.moreDefinitions)
    arr.push_back(make_tool("export", "Export",
        "Exports the cut to MP4 or WAV.",
        {
            {"name", str_prop("Output filename without extension.")},
            {"format", {{"type", "string"}, {"enum", {"video", "audio"}}}},
            {"shape", {{"type", "string"}, {"enum", {"original", "vertical", "square", "portrait"}}}},
            {"height", int_prop("Output height or short side (144..4320).")},
            {"codec", {{"type", "string"}, {"enum", {"h264", "hevc"}}}},
            {"quality", {{"type", "string"}, {"enum", {"high", "web"}}}},
            {"include_audio", bool_prop("Default true.")},
            {"loudness", num_prop("Target LUFS (-40..-5, e.g. -14).")},
            {"range_only", bool_prop("Export only the in/out range.")},
            {"reframe_x", num_prop("Crop focus X 0..1 (default 0.5).")},
            {"reframe_y", num_prop("Crop focus Y 0..1 (default 0.5).")},
            {"wait", bool_prop("Wait until export finishes.")}
        }));

    arr.push_back(make_tool("export_status", "Export status",
        "Lists recent and running export jobs with status and output file.",
        nlohmann::json::object(), {}, true));

    arr.push_back(make_tool("search_media", "Search media",
        "Finds library items by what they show (scene tags/notes) and/or what is said in them (transcripts).",
        {
            {"shows", str_prop("Words describing what is shown; every word must match.")},
            {"said", str_prop("Words spoken in order.")}
        },
        {}, true));

    arr.push_back(make_tool("set_marker", "Set marker",
        "Adds a marker on the timeline or updates an existing marker by marker_id.",
        {
            {"marker_id", str_prop("Existing marker id to update.")},
            {"time", num_prop("Timeline seconds (required for new marker).")},
            {"name", str_prop("Marker label.")},
            {"color", {{"type", "string"}, {"enum", {"white", "yellow", "green", "blue", "purple", "red"}}}}
        }));

    arr.push_back(make_tool("delete_markers", "Delete markers",
        "Removes specified markers or all markers.",
        {
            {"marker_ids", {{"type", "array"}, {"items", {{"type", "string"}}}}},
            {"all", bool_prop("Remove every marker.")}
        }));

    arr.push_back(make_tool("set_in_out", "Set in and out",
        "Sets or clears the timeline in/out playback and export range.",
        {
            {"in", num_prop("Timeline seconds.")},
            {"out", num_prop("Timeline seconds.")},
            {"clear", bool_prop("Clear the range.")}
        }));

    arr.push_back(make_tool("set_effects", "Hue/saturation, levels, mask, green screen and voice isolation",
        "Configures or removes hue_saturation, levels, mask, green_screen and voice_isolation effects.",
        {
            {"clip_id", str_prop("Clip id.")},
            {"hue_saturation", {{"type", "object"}}},
            {"levels", {{"type", "object"}}},
            {"mask", {{"type", "object"}}},
            {"green_screen", {{"type", "object"}}},
            {"voice_isolation", {{"type", "object"}}}
        },
        {"clip_id"}));

    arr.push_back(make_tool("set_transform", "Position, scale and zoom",
        "Moves, scales and animates zoom / pan / tilt on a video, image or solid clip.",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"scale", num_prop("Scale factor (0.05..10).")},
            {"x", num_prop("Horizontal offset.")},
            {"y", num_prop("Vertical offset.")},
            {"focus_x", num_prop("Focus point X (0..1).")},
            {"focus_y", num_prop("Focus point Y (0..1).")},
            {"zoom", {{"type", "string"}, {"enum", {"in", "in_out", "out", "off"}}}},
            {"zoom_from", num_prop("Start scale for animated zoom.")},
            {"zoom_seconds", num_prop("Duration of zoom move.")},
            {"zoom_start", num_prop("Start offset inside clip.")},
            {"zoom_smooth", bool_prop("Smooth eased zoom.")},
            {"x_move", {{"type", "string"}, {"enum", {"in", "in_out", "out", "off"}}}},
            {"x_from", num_prop("Starting X offset.")},
            {"from_focus_x", num_prop("Starting focus X (0..1).")},
            {"x_seconds", num_prop("Duration of X move.")},
            {"x_start", num_prop("Start offset inside clip.")},
            {"x_smooth", bool_prop("Smooth eased X move.")},
            {"y_move", {{"type", "string"}, {"enum", {"in", "in_out", "out", "off"}}}},
            {"y_from", num_prop("Starting Y offset.")},
            {"from_focus_y", num_prop("Starting focus Y (0..1).")},
            {"y_seconds", num_prop("Duration of Y move.")},
            {"y_start", num_prop("Start offset inside clip.")},
            {"y_smooth", bool_prop("Smooth eased Y move.")},
            {"reset", bool_prop("Reset to identity transform.")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("set_title_style", "Title style",
        "Changes a title clip's text, font, size, color, position, outline and shadow.",
        {
            {"clip_id", str_prop("A title clip's id.")},
            {"text", str_prop("Title words.")},
            {"font", str_prop("Font family name or \"System\".")},
            {"size", num_prop("Font size (12..600).")},
            {"bold", bool_prop("Bold weight.")},
            {"color", str_prop("Hex color, e.g. #FFFFFF.")},
            {"x", num_prop("Horizontal centre 0..1.")},
            {"y", num_prop("Vertical centre 0..1.")},
            {"outline", bool_prop("Outline on/off.")},
            {"outline_color", str_prop("Hex color.")},
            {"outline_width", num_prop("Outline width 1..40.")},
            {"shadow", bool_prop("Drop shadow on/off.")},
            {"shadow_color", str_prop("Hex color.")},
            {"shadow_opacity", num_prop("Opacity 0..1.")},
            {"shadow_blur", num_prop("Blur 0..60.")},
            {"shadow_distance", num_prop("Distance 0..60.")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("freeze_frame", "Freeze frame",
        "Splits a video clip at `at`, inserts a held freeze frame, and shifts downstream clips right.",
        {
            {"clip_id", str_prop("A video clip's id.")},
            {"at", num_prop("Timeline time inside clip (default: middle).")},
            {"seconds", num_prop("Hold duration in seconds (default 2).")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("reverse_clip", "Reverse",
        "Toggles reverse playback on a clip and its linked sound.",
        {{"clip_id", str_prop("A clip's id.")}},
        {"clip_id"}));

    arr.push_back(make_tool("detach_audio", "Detach audio",
        "Unlinks a video clip from its linked audio clip.",
        {{"clip_id", str_prop("Video or linked audio clip id.")}},
        {"clip_id"}));

    arr.push_back(make_tool("duplicate_clip", "Duplicate clip",
        "Copies a clip (and linked clip) to another timeline time.",
        {
            {"clip_id", str_prop("A clip's id.")},
            {"start", num_prop("Destination start time (default: right after clip).")}
        },
        {"clip_id"}));

    arr.push_back(make_tool("set_track", "Set track",
        "Updates a track's hidden, muted, solo, locked or gain_db settings.",
        {
            {"track", str_prop("V1, V2... or A1, A2...")},
            {"hidden", bool_prop("Video tracks.")},
            {"muted", bool_prop("Audio tracks.")},
            {"solo", bool_prop("Audio tracks.")},
            {"locked", bool_prop("Lock/unlock track.")},
            {"gain_db", num_prop("Audio track gain -60..12.")},
            {"duck_under", str_prop("Audio track to duck under (e.g. A1), or \"none\" to clear.")},
            {"duck_db", num_prop("Ducking reduction in dB (-40..0, default -12).")}
        },
        {"track"}));

    arr.push_back(make_tool("add_solid", "Add solid",
        "Adds a solid color clip (background, flash or color card).",
        {
            {"color", str_prop("Hex color like #000000.")},
            {"start", num_prop("Default 0.")},
            {"duration", num_prop("Default 3.")},
            {"track", str_prop("Video track (default: first free track).")}
        }));

    arr.push_back(make_tool("set_solid_color", "Solid color",
        "Changes a solid clip's color.",
        {
            {"clip_id", str_prop("A solid clip's id.")},
            {"color", str_prop("Hex color like #1A1A1A.")}
        },
        {"clip_id", "color"}));

    return arr;
}

nlohmann::json McpEngine::jsonrpc_error(const nlohmann::json& id, int code, const std::string& message) {
    return {
        {"jsonrpc", "2.0"},
        {"id", id.is_null() ? nlohmann::json(nullptr) : id},
        {"error", {{"code", code}, {"message", message}}}
    };
}

nlohmann::json McpEngine::tool_failure(const std::string& message) {
    return {
        {"content", nlohmann::json::array({{{"type", "text"}, {"text", message}}})},
        {"isError", true}
    };
}

bool McpEngine::opens_editor(const std::string& method) {
    return method == "tools/call";
}

std::optional<nlohmann::json> McpEngine::handle_handshake(const nlohmann::json& req) {
    static const std::vector<std::string> kVersions = {"2025-06-18", "2025-03-26", "2024-11-05"};
    const nlohmann::json id = req.contains("id") ? req["id"] : nlohmann::json(nullptr);
    const std::string method = req.value("method", "");
    const nlohmann::json params = (req.contains("params") && req["params"].is_object())
        ? req["params"] : nlohmann::json::object();

    auto ok = [&](nlohmann::json result) -> nlohmann::json {
        return {{"jsonrpc", "2.0"}, {"id", id}, {"result", std::move(result)}};
    };

    if (method == "initialize") {
        const std::string asked = params.value("protocolVersion", kVersions[0]);
        const bool supported = std::find(kVersions.begin(), kVersions.end(), asked) != kVersions.end();
        return ok({
            {"protocolVersion", supported ? asked : kVersions[0]},
            {"capabilities", {{"tools", {{"listChanged", false}}}}},
            {"serverInfo", {{"name", "openeditroom"}, {"title", "OpenEditroom"}, {"version", "0.3.0"}}},
            {"instructions", instructions()}
        });
    }
    if (method == "ping") return ok(nlohmann::json::object());
    if (method == "tools/list") return ok({{"tools", tool_definitions()}});
    if (method == "resources/list") return ok({{"resources", nlohmann::json::array()}});
    if (method == "resources/templates/list") return ok({{"resourceTemplates", nlohmann::json::array()}});
    if (method == "prompts/list") return ok({{"prompts", nlohmann::json::array()}});
    return std::nullopt;
}

} // namespace openeditroom
