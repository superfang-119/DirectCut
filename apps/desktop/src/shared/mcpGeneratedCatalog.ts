// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
//
// AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
// Source of Truth: schemas/mcp-tools.ssot.json
// Regenerate via:  node scripts/codegen-mcp-schema.mjs --write

/**
 * DirectCut SSOT MCP Tool Catalog (Zero-Drift Generated Metadata).
 * Zero Electron/DOM/runtime dependencies so Node 22 `--experimental-strip-types`,
 * Vite, and TypeScript (`strict: true`) all load cleanly.
 */

export const MCP_SSOT_VERSION = '3.1.0' as const
export const MCP_SSOT_TOOL_COUNT = 154 as const
export const MCP_SSOT_GROUP_COUNT = 5 as const
export const MCP_SSOT_ALIAS_COUNT = 14 as const
export const MCP_SSOT_SHA256 = 'ede4ce911d66ad416b40af40b3f0ee0716c8b1b737d332a08d8016ade74f48fb' as const

export const MCP_TOOL_CATEGORIES = [
  'project',
  'media',
  'timeline',
  'titles_captions',
  'color',
  'effects',
  'audio',
  'ai',
  'export',
  'workspace',
  'studio'
] as const

export type McpToolCategory = (typeof MCP_TOOL_CATEGORIES)[number]

export const MCP_TOOL_GROUPS = [
  'edit',
  'studio',
  'media',
  'export',
  'system'
] as const

export type McpToolGroup = (typeof MCP_TOOL_GROUPS)[number]

export type McpToolName =
  | 'get_project'
  | 'list_media'
  | 'import_media'
  | 'download_media'
  | 'analyze_media'
  | 'get_transcript'
  | 'look_at_media'
  | 'note_media'
  | 'get_frame'
  | 'add_clip'
  | 'add_title'
  | 'move_clip'
  | 'trim_clip'
  | 'set_speed'
  | 'set_speed_ramp'
  | 'set_captions'
  | 'split_clip'
  | 'delete_clips'
  | 'set_grade'
  | 'list_looks'
  | 'set_audio'
  | 'set_transition'
  | 'add_track'
  | 'set_sequence'
  | 'playback'
  | 'history'
  | 'auto_edit'
  | 'save_project'
  | 'export'
  | 'export_status'
  | 'search_media'
  | 'set_marker'
  | 'delete_markers'
  | 'set_in_out'
  | 'set_effects'
  | 'set_transform'
  | 'set_title_style'
  | 'freeze_frame'
  | 'reverse_clip'
  | 'detach_audio'
  | 'duplicate_clip'
  | 'set_track'
  | 'add_solid'
  | 'set_solid_color'
  | 'new_project'
  | 'open_project'
  | 'load_demo_media'
  | 'remove_media'
  | 'delete_track'
  | 'close_gaps'
  | 'get_histogram'
  | 'measure_loudness'
  | 'draft_session'
  | 'set_ui_state'
  | 'get_workspace_state'
  | 'batch_edit'
  | 'organize_media'
  | 'remove_silences'
  | 'get_scopes'
  | 'import_export_captions'
  | 'copy_attributes'
  | 'project_health_check'
  | 'relink_media'
  | 'transcribe_media'
  | 'case_library'
  | 'model_manager'
  | 'magic_director'
  | 'manage_tabs'
  | 'get_telemetry'
  | 'quick_timeline_ops'
  | 'manage_shortcuts'
  | 'app_updater'
  | 'script_edit'
  | 'transcript_edit'
  | 'verify_export_qa'
  | 'view_contact_sheet'
  | 'manage_versions'
  | 'set_fx_stack'
  | 'manage_keyframes'
  | 'apply_layout_and_reframe'
  | 'track_and_safe_zones'
  | 'multicam_edit'
  | 'ffmpeg_filter'
  | 'manage_shape'
  | 'set_clip_motion'
  | 'manage_transition_clip'
  | 'sound_library'
  | 'merge_clips'
  | 'manage_timelines'
  | 'manage_masks'
  | 'enhance_and_stabilize'
  | 'separate_vocals'
  | 'generate_speech'
  | 'record_voiceover'
  | 'manage_proxies'
  | 'interactive_matte'
  | 'manage_fx_packages'
  | 'get_studio_state'
  | 'list_assets'
  | 'import_asset'
  | 'generate_asset_image'
  | 'bake_refmod'
  | 'update_asset'
  | 'delete_asset'
  | 'list_shots'
  | 'add_shot'
  | 'update_shot'
  | 'reorder_shots'
  | 'delete_shots'
  | 'bind_shot_refs'
  | 'set_shot_prompt'
  | 'manage_takes'
  | 'render_shot_draft'
  | 'refine_shot'
  | 'upscale_media'
  | 'batch_render_shots'
  | 'get_job_queue'
  | 'cancel_job'
  | 'wait_for_jobs'
  | 'lint_h3_prompt'
  | 'compare_takes'
  | 'get_canvas_graph'
  | 'mutate_canvas_graph'
  | 'build_drama_workflow'
  | 'apply_lip_sync'
  | 'manage_templates'
  | 'manage_stage3d'
  | 'adapt_short_drama'
  | 'manage_interactive_story'
  | 'manage_sculta_3d'
  | 'studio_shots_to_timeline'
  | 'manage_localization'
  | 'list_recent_projects'
  | 'manage_tela_workers'
  | 'manage_engine'
  | 'manage_providers'
  | 'manage_series_bible'
  | 'manage_agent_crew'
  | 'manage_director_notes'
  | 'timeline_generative_edit'
  | 'build_website_sizzle'
  | 'manage_music_studio'
  | 'manage_voice_studio'
  | 'build_mv_pipeline'
  | 'forensic_qa_repair'
  | 'manage_fonts'
  | 'manage_extras_studio'
  | 'manage_delivery_pack'
  | 'manage_consistency_lock'
  | 'manage_canvas_documents'
  | 'stitch_rough_cut'
  | 'manage_history_film'
  | 'apply_timeline_blueprint'
  | 'align_script_to_audio'

export interface McpSsotToolMeta {
  readonly index: number
  readonly name: McpToolName
  readonly title: string
  readonly category: McpToolCategory
  readonly group: McpToolGroup
  readonly description: string
  readonly readOnlyHint: boolean
  readonly requiredParams: readonly string[]
  readonly paramNames: readonly string[]
}

export interface McpToolAliasMeta {
  readonly oldName: string
  readonly targetName: McpToolName
  readonly removeIn: string
  readonly hint: string
}

export const MCP_SSOT_TOOLS: readonly McpSsotToolMeta[] = [
  {
    index: 1,
    name: 'get_project',
    title: 'Get project',
    category: 'project',
    group: 'system',
    description: 'The sequence (size, frame rate, length), tracks, and every clip with its id, track, times, source, grade, sound and transition.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: []
  },
  {
    index: 2,
    name: 'list_media',
    title: 'List media',
    category: 'media',
    group: 'media',
    description: 'Everything in the library: id, name, kind (video, audio, image), length, size, frame rate, what it shows, whether people talk in it, and saved notes. Returns an array by default, or {assets, media, count} when envelope=true.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['envelope']
  },
  {
    index: 3,
    name: 'import_media',
    title: 'Import media',
    category: 'media',
    group: 'media',
    description: 'Adds files or folders to the library. Returns unified assets array alongside legacy imported array.',
    readOnlyHint: false,
    requiredParams: ['paths'],
    paramNames: ['paths']
  },
  {
    index: 4,
    name: 'download_media',
    title: 'Download media',
    category: 'media',
    group: 'media',
    description: 'Downloads one music or sound file from a direct https URL and adds it to the library.',
    readOnlyHint: false,
    requiredParams: ['url', 'source_page', 'licence'],
    paramNames: ['licence', 'name', 'source_page', 'url']
  },
  {
    index: 5,
    name: 'analyze_media',
    title: 'Analyze media',
    category: 'media',
    group: 'media',
    description: 'For a video or photo: its best moments, scored for focus, exposure, color, faces and steadiness. For music: tempo, beats and bar starts. Local & cached.',
    readOnlyHint: true,
    requiredParams: ['asset_id'],
    paramNames: ['asset_id', 'moment_length']
  },
  {
    index: 6,
    name: 'get_transcript',
    title: 'Get transcript',
    category: 'titles_captions',
    group: 'edit',
    description: 'What\'s said in a video or sound file: sentences and pauses with file timestamps (and word times if requested).',
    readOnlyHint: true,
    requiredParams: ['asset_id'],
    paramNames: ['asset_id', 'words']
  },
  {
    index: 7,
    name: 'look_at_media',
    title: 'Look at media',
    category: 'media',
    group: 'media',
    description: 'Inspects a timeline/studio media asset, Studio shot take, or direct local media file (image or video frames, optional inline Kitty preview).',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['asset_id', 'frames', 'times', 'shot_id', 'path', 'time_sec', 'out_path', 'include_image', 'max_image_width', 'kitty_preview', 'kitty_cols', 'kitty_rows', 'kitty_scale']
  },
  {
    index: 8,
    name: 'note_media',
    title: 'Note what\'s in media',
    category: 'media',
    group: 'media',
    description: 'Saves what you saw in a library item locally so list_media returns it next time.',
    readOnlyHint: false,
    requiredParams: ['asset_id', 'notes'],
    paramNames: ['asset_id', 'notes']
  },
  {
    index: 9,
    name: 'get_frame',
    title: 'Get frame',
    category: 'export',
    group: 'export',
    description: 'A picture of the cut at a time (default: playhead), 640 pixels on its longer side. Optional safe_zone_overlay draws mobile UI exclusion zones.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['time', 'safe_zone_overlay']
  },
  {
    index: 10,
    name: 'add_clip',
    title: 'Add clip',
    category: 'timeline',
    group: 'edit',
    description: 'Places a library item (or local file via path, auto-imported idempotently) onto the timeline. Returns {clip_id, clip_ids, added}.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['asset_id', 'path', 'clip_id', 'copy_from_clip_id', 'copy_transform', 'copy_transform_offset', 'duration', 'gain_db', 'source_start', 'start', 'track']
  },
  {
    index: 11,
    name: 'add_title',
    title: 'Add title',
    category: 'titles_captions',
    group: 'edit',
    description: 'Adds a text title clip onto a free video track above V1. Returns {clip_id, added: {id, track, start, end}, clips: [...]}.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['animation', 'animation_accent', 'animation_duration', 'animation_loop', 'background', 'bold', 'color', 'duration', 'fade_in', 'fade_out', 'preset', 'secondary_text', 'size', 'start', 'text', 'track', 'writing_direction', 'x', 'y', 'font_weight', 'letter_spacing', 'font_name', 'outline', 'outline_width', 'shadow']
  },
  {
    index: 12,
    name: 'move_clip',
    title: 'Move clip',
    category: 'timeline',
    group: 'edit',
    description: 'Moves a clip (and anything linked to it) in time, and optionally to another track of the same kind.',
    readOnlyHint: false,
    requiredParams: ['clip_id', 'start'],
    paramNames: ['clip_id', 'start', 'track']
  },
  {
    index: 13,
    name: 'trim_clip',
    title: 'Trim clip',
    category: 'timeline',
    group: 'edit',
    description: 'Moves a clip\'s start and/or end edge on the timeline (and its linked clip\'s), optionally rippling downstream clips.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['clip_id', 'end', 'ripple', 'start']
  },
  {
    index: 14,
    name: 'set_speed',
    title: 'Set speed',
    category: 'timeline',
    group: 'edit',
    description: 'Changes playback speed of a clip and its linked sound (0.05..100), with optional WSOLA pitch preservation.',
    readOnlyHint: false,
    requiredParams: ['clip_id', 'speed'],
    paramNames: ['clip_id', 'preserve_pitch', 'speed']
  },
  {
    index: 15,
    name: 'set_speed_ramp',
    title: 'Set speed ramp',
    category: 'timeline',
    group: 'edit',
    description: 'Applies or removes a smooth or multi-point hand-drawn speed ramp (or 6 built-in presets) on a clip (and its linked sound).',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['around', 'clip_id', 'curve_points', 'ease', 'from', 'preset', 'remove', 'speed', 'to']
  },
  {
    index: 16,
    name: 'set_captions',
    title: 'Set captions',
    category: 'titles_captions',
    group: 'edit',
    description: 'Adds, styles (32 presets incl. us_shorts_static, color_only zero-jump highlight, bilingual_style, ass_path), edits, or removes captions.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['action', 'operation', 'overrideId', 'overrideIds', 'find', 'replace', 'caseSensitive', 'deltaSec', 'splitTime', 'splitText', 'joiner', 'text', 'wordIndex', 'wordColor', 'fontWeight', 'fontScale', 'dryRun', 'anchor', 'bilingual_enabled', 'bilingual_lines', 'clear_bilingual', 'clear_fixes', 'clear_overrides', 'clip_ids', 'edit', 'fixes', 'hidden', 'highlight', 'highlight_color', 'language', 'max_chars_per_line', 'motion', 'one_click_styled', 'outline', 'outline_color', 'outline_width', 'overrides', 'pill_bg', 'pill_color', 'pill_radius', 'position', 'preset', 'remove', 'size', 'text_color', 'translation_fingerprint', 'update_fingerprint', 'font_name', 'font_weight', 'letter_spacing', 'bilingual_scale', 'bilingual_style', 'ass_path', 'margin_v', 'fade_in_ms', 'fade_out_ms', 'shadow']
  },
  {
    index: 17,
    name: 'split_clip',
    title: 'Split clip',
    category: 'timeline',
    group: 'edit',
    description: 'Cuts a clip (and its linked clip) in two with the blade. Returns left and right pieces.',
    readOnlyHint: false,
    requiredParams: ['clip_id', 'at'],
    paramNames: ['at', 'clip_id']
  },
  {
    index: 18,
    name: 'delete_clips',
    title: 'Delete clips',
    category: 'timeline',
    group: 'edit',
    description: 'Deletes clips and anything linked to them.',
    readOnlyHint: false,
    requiredParams: ['clip_ids'],
    paramNames: ['clip_ids', 'ripple']
  },
  {
    index: 19,
    name: 'set_grade',
    title: 'Color',
    category: 'color',
    group: 'edit',
    description: 'Adjusts Color Grade (look, .cube 3D LUT, exposure, contrast, saturation, temperature, tint, 3-way color wheels, tonal levels) or auto-matches timeline clips and toggles Matched vs As-shot grades.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['clip_id', 'clip_ids', 'contrast', 'enabled', 'exposure', 'highlights', 'highlights_level', 'look', 'look_intensity', 'midtones', 'midtones_level', 'reset', 'saturation', 'shadows', 'shadows_level', 'temperature', 'tint', 'action', 'reference_clip_id', 'strength', 'mode']
  },
  {
    index: 20,
    name: 'list_looks',
    title: 'List looks',
    category: 'color',
    group: 'edit',
    description: 'Lists all 36 built-in film & cinema looks for set_grade (Classic Chrome, Portra 400, Kodak 2383, Fuji Eterna, Cyberpunk Neon, Noir Contrast, Hong Kong 90s, and more).',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: []
  },
  {
    index: 21,
    name: 'set_audio',
    title: 'Set level and fades',
    category: 'audio',
    group: 'edit',
    description: 'Sets a clip\'s gain_db (-60..12), fade_in / fade_out durations and fade curves.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['clip_id', 'fade_in', 'fade_in_curve', 'fade_out', 'fade_out_curve', 'gain_db']
  },
  {
    index: 22,
    name: 'set_transition',
    title: 'Set transition',
    category: 'effects',
    group: 'edit',
    description: 'Sets one of 32 built-in real-time WGSL cinematic transitions or an open declarative dual-texture transition package (package_id + params) into a clip from the touching clip before it on the same track (accepts camelCase or snake_case).',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['clip_id', 'duration', 'kind', 'package_id', 'params']
  },
  {
    index: 23,
    name: 'add_track',
    title: 'Add track',
    category: 'timeline',
    group: 'edit',
    description: 'Adds an empty video or audio track on top of existing ones.',
    readOnlyHint: false,
    requiredParams: ['kind'],
    paramNames: ['kind']
  },
  {
    index: 24,
    name: 'set_sequence',
    title: 'Set sequence',
    category: 'project',
    group: 'system',
    description: 'Sets the sequence width, height, fps, HDR flag, and timeline behavior flags (frame_quantize, magnetic_timeline, linkage).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['fps', 'frame_quantize', 'hdr', 'height', 'linkage', 'magnetic_timeline', 'width']
  },
  {
    index: 25,
    name: 'playback',
    title: 'Playback',
    category: 'workspace',
    group: 'system',
    description: 'Play, pause or seek the playhead.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'time']
  },
  {
    index: 26,
    name: 'history',
    title: 'Undo or redo',
    category: 'project',
    group: 'system',
    description: 'Undo, redo, or inspect Undo/Redo stack status across timeline editing and/or AI Studio state.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'scope']
  },
  {
    index: 27,
    name: 'auto_edit',
    title: 'Auto edit',
    category: 'ai',
    group: 'edit',
    description: 'Builds a whole cut automatically from library media, fits a short BGM clip to timeline bars (action=fit_bgm_bars), or performs frame-locked percussive onset hard-cutting driven by BGM or an isolated YuE2 drum stem (action=beat_onset_cut).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['target_seconds', 'action', 'audio_clip_id', 'audio_asset_id', 'drum_stem_path', 'drum_asset_id', 'video_asset_ids', 'min_shot_sec', 'max_duration_sec', 'snap_fps', 'bgm_gain_db', 'mute_source_audio', 'plan_only', 'target_duration', 'bpm', 'beats_per_bar', 'crossfade_sec', 'outro_fade_sec']
  },
  {
    index: 28,
    name: 'save_project',
    title: 'Save project',
    category: 'project',
    group: 'system',
    description: 'Saves the active DirectCut timeline (.room/.dcut) and/or AI Studio project (.dstudio / portable .dstudio.zip) atomically.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['path', 'target', 'bundle', 'include_takes']
  },
  {
    index: 29,
    name: 'export',
    title: 'Export',
    category: 'export',
    group: 'export',
    description: 'Exports the edit timeline (MP4/MOV/WAV/FCPXML/FCP7 XML/CMX3600 EDL/Interchange ZIP/CapCut-JianYing draft directory) or AI Studio storyboard (rough-cut MP4 with BGM/subtitles or DirectCut .room/.dcut project). format=capcut_draft writes a new atomic draft directory (output_path is the target directory, caption-only projects allowed) and returns file/draft_dir directory paths; output_encryption=encrypted additionally encrypts the main draft JSON and verifies require-mode encrypted readback before rename.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['codec', 'color_space', 'format', 'height', 'include_audio', 'loudness', 'loudnorm_two_pass', 'bgm_duck_db', 'bgm_duck_track', 'dialogue_track', 'mastering_engine', 'name', 'no_audio', 'output_path', 'quality', 'range_only', 'reframe_x', 'reframe_y', 'shape', 'subtitle_engine', 'upscale_fsr1', 'wait', 'source', 'bgm_path', 'bgm_volume', 'normalize_loudness', 'burn_subtitles', 'embed_subtitles', 'srt_path', 'subtitles', 'subtitle_font', 'subtitle_font_size', 'target_variant', 'verify_roundtrip', 'copy_media', 'output_encryption', 'engine_dir', 'adapter_path', 'timeout_ms']
  },
  {
    index: 30,
    name: 'export_status',
    title: 'Export status & queue',
    category: 'export',
    group: 'export',
    description: 'Lists recent and running export jobs with realtime progress, cancels a running export, clears finished items, queries the default export directory, or reveals an exported file in the OS file manager.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['action', 'cancel', 'dry_run', 'job_id', 'open_os', 'path']
  },
  {
    index: 31,
    name: 'search_media',
    title: 'Search media',
    category: 'media',
    group: 'media',
    description: 'Finds library items by what they show (scene tags/notes) and/or what is said in them (transcripts).',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['said', 'shows']
  },
  {
    index: 32,
    name: 'set_marker',
    title: 'Set marker',
    category: 'timeline',
    group: 'edit',
    description: 'Adds a marker on the timeline or updates an existing marker by marker_id.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['color', 'marker_id', 'name', 'time']
  },
  {
    index: 33,
    name: 'delete_markers',
    title: 'Delete markers',
    category: 'timeline',
    group: 'edit',
    description: 'Removes specified markers or all markers.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['all', 'marker_ids']
  },
  {
    index: 34,
    name: 'set_in_out',
    title: 'Set in and out',
    category: 'timeline',
    group: 'edit',
    description: 'Sets or clears the timeline in/out playback and export range.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['clear', 'in', 'out']
  },
  {
    index: 35,
    name: 'set_effects',
    title: 'Hue/saturation, levels, mask, green screen, AI portrait matte, drop shadow and voice isolation',
    category: 'effects',
    group: 'edit',
    description: 'Configures or removes hue_saturation, levels, mask (with x, y, width, height, rotation, feather, corners, shadow, keep_outside, and inward erode 0..100), green_screen, portrait_matte (green-screen-free AI cutout or one-click \'text_behind\' person layering), drop_shadow and voice_isolation effects.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['blend_mode', 'clip_id', 'drop_shadow', 'green_screen', 'hue_saturation', 'levels', 'mask', 'portrait_matte', 'voice_isolation']
  },
  {
    index: 36,
    name: 'set_transform',
    title: 'Position, scale, rotation and zoom',
    category: 'effects',
    group: 'edit',
    description: 'Moves, scales (uniform or non-uniform scale_x/scale_y), flips (flip_h/flip_v), rotates (degrees) and animates zoom / pan / tilt on a video, image, solid or shape clip.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['blend_mode', 'clip_id', 'flip_h', 'flip_v', 'focus_x', 'focus_y', 'from_focus_x', 'from_focus_y', 'reset', 'rotation', 'scale', 'scale_x', 'scale_y', 'x', 'x_from', 'x_move', 'x_seconds', 'x_smooth', 'x_start', 'y', 'y_from', 'y_move', 'y_seconds', 'y_smooth', 'y_start', 'zoom', 'zoom_end', 'zoom_from', 'zoom_seconds', 'zoom_smooth', 'zoom_start', 'fill_clip']
  },
  {
    index: 37,
    name: 'set_title_style',
    title: 'Title style',
    category: 'titles_captions',
    group: 'edit',
    description: 'Changes a title clip\'s text, font, size, color, position, outline, shadow, rounded backdrop, 15 language presets, writing direction and 12 pro text animations, or queries presets / installed OS fonts (action=\'list_presets\' | \'list_animations\' | \'list_fonts\').',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['action', 'animation', 'animation_accent', 'animation_duration', 'animation_loop', 'background', 'bold', 'clip_id', 'color', 'font', 'outline', 'outline_color', 'outline_width', 'preset', 'query', 'secondary_text', 'shadow', 'shadow_blur', 'shadow_color', 'shadow_distance', 'shadow_opacity', 'size', 'text', 'writing_direction', 'x', 'y', 'font_weight', 'letter_spacing']
  },
  {
    index: 38,
    name: 'freeze_frame',
    title: 'Freeze frame',
    category: 'timeline',
    group: 'edit',
    description: 'Splits a video clip at `at`, inserts a held freeze frame, and shifts downstream clips right.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['at', 'clip_id', 'seconds']
  },
  {
    index: 39,
    name: 'reverse_clip',
    title: 'Reverse',
    category: 'timeline',
    group: 'edit',
    description: 'Toggles reverse playback on a clip and its linked sound.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['clip_id']
  },
  {
    index: 40,
    name: 'detach_audio',
    title: 'Detach audio',
    category: 'timeline',
    group: 'edit',
    description: 'Unlinks a video clip from its linked audio clip.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['clip_id']
  },
  {
    index: 41,
    name: 'duplicate_clip',
    title: 'Duplicate clip',
    category: 'timeline',
    group: 'edit',
    description: 'Copies a clip (and linked clip) to another timeline time.',
    readOnlyHint: false,
    requiredParams: ['clip_id'],
    paramNames: ['clip_id', 'start']
  },
  {
    index: 42,
    name: 'set_track',
    title: 'Set track',
    category: 'timeline',
    group: 'edit',
    description: 'Updates a track\'s hidden, muted, solo, locked or gain_db settings.',
    readOnlyHint: false,
    requiredParams: ['track'],
    paramNames: ['duck_db', 'duck_under', 'gain_db', 'hidden', 'locked', 'muted', 'solo', 'track']
  },
  {
    index: 43,
    name: 'add_solid',
    title: 'Add solid',
    category: 'timeline',
    group: 'edit',
    description: 'Adds a solid color clip (background, flash or color card).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['color', 'duration', 'start', 'track', 'envelope']
  },
  {
    index: 44,
    name: 'set_solid_color',
    title: 'Solid color',
    category: 'timeline',
    group: 'edit',
    description: 'Changes a solid clip\'s color.',
    readOnlyHint: false,
    requiredParams: ['clip_id', 'color'],
    paramNames: ['clip_id', 'color']
  },
  {
    index: 45,
    name: 'new_project',
    title: 'New project',
    category: 'project',
    group: 'system',
    description: 'Creates a fresh DirectCut timeline (.room/.dcut) and/or AI Studio (.dstudio) project, optionally from a built-in template.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['fps', 'hdr', 'height', 'title', 'width', 'name', 'mode', 'template_id', 'project_path', 'workspace_dir']
  },
  {
    index: 46,
    name: 'open_project',
    title: 'Open project',
    category: 'project',
    group: 'system',
    description: 'Opens a DirectCut (.room/.dcut/.cutplay) or AI Studio (.dstudio/.dstudio.zip) project, or imports a CapCut/JianYing draft (default plaintext_only) with a degradation report. Encrypted drafts are decrypted only when encryptedDraft opts into auto/require via an isolated jy-draftc child process.',
    readOnlyHint: false,
    requiredParams: ['path'],
    paramNames: ['path', 'sourceFormat', 'dryRun', 'extract_dir', 'mcp_url', 'encryptedDraft']
  },
  {
    index: 47,
    name: 'load_demo_media',
    title: 'Load built-in demo media',
    category: 'media',
    group: 'media',
    description: 'Imports the built-in MiniMax H3 & H3-Image sample media pack (16:9/9:16/2:3/1:1 videos, images, green screen & 124 BPM music).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: []
  },
  {
    index: 48,
    name: 'remove_media',
    title: 'Remove media',
    category: 'media',
    group: 'media',
    description: 'Removes assets from the media library (and optionally removes timeline clips referencing them).',
    readOnlyHint: false,
    requiredParams: ['asset_ids'],
    paramNames: ['asset_ids', 'remove_clips']
  },
  {
    index: 49,
    name: 'delete_track',
    title: 'Delete track',
    category: 'timeline',
    group: 'edit',
    description: 'Deletes a video or audio track (V1..Vn, A1..An). Keeps at least one video track and one audio track.',
    readOnlyHint: false,
    requiredParams: ['track'],
    paramNames: ['force', 'track']
  },
  {
    index: 50,
    name: 'close_gaps',
    title: 'Close timeline gaps',
    category: 'timeline',
    group: 'edit',
    description: 'Closes all empty black/silent gaps on a specific track or across all unlocked tracks.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['track']
  },
  {
    index: 51,
    name: 'get_histogram',
    title: 'Get luma histogram scope',
    category: 'color',
    group: 'edit',
    description: 'Computes the 64-bin Rec.709 luma histogram and exposure percentiles (p5, p50, p95, clipped black/white %) at a timeline time.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['time']
  },
  {
    index: 52,
    name: 'measure_loudness',
    title: 'Measure BS.1770-4 loudness',
    category: 'audio',
    group: 'edit',
    description: 'Measures integrated loudness (LUFS) and 4x oversampled True Peak (dBTP) of the current timeline mix via ITU-R BS.1770-4.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['range_only']
  },
  {
    index: 53,
    name: 'draft_session',
    title: 'Manage AI draft sandbox',
    category: 'timeline',
    group: 'edit',
    description: 'Opens, inspects semantic diff, commits, discards or lists isolated Magic AI draft sandboxes for safe speculative edits.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'token', 'pin', 'owner']
  },
  {
    index: 54,
    name: 'set_ui_state',
    title: 'Control desktop UI state & OS actions',
    category: 'workspace',
    group: 'system',
    description: 'Reads or patches desktop workspace UI state (stage, panels, modals, studio view/selection, Tela Kitty preview, MCP group filter).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['active_folder', 'active_tool', 'audio_scrub', 'auto_save', 'carry_overlays', 'clipboard_text', 'dialog', 'dialog_default_path', 'dialog_title', 'dry_run', 'fullscreen', 'hide_magic', 'language', 'magic_effort', 'magic_engine', 'media_filter', 'modal', 'open_os', 'reveal_path', 'scope_mode', 'search_query', 'selected_clip_id', 'show_guides', 'show_hidden_media', 'show_safe_zones', 'snap', 'sticky', 'strip_mode', 'theme', 'time_style', 'toast', 'tool', 'stage', 'subview', 'studio_view_mode', 'selected_shot_id', 'selected_asset_id', 'left_take_id', 'right_take_id', 'tela_preview_mode', 'tela_preview_proto', 'tela_preview_scale', 'mcp_groups', 'edit_only']
  },
  {
    index: 55,
    name: 'get_workspace_state',
    title: 'Get full workspace & UI state',
    category: 'workspace',
    group: 'system',
    description: 'Returns hardware engine summary, project metadata, playhead/playback status, undo/redo history depth, active draft count and live desktop UI state.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: []
  },
  {
    index: 56,
    name: 'batch_edit',
    title: 'Atomic multi-step batch edit',
    category: 'timeline',
    group: 'system',
    description: 'Runs multiple edit and/or studio tool calls atomically in one Undo transaction; rolls back both EditorModel and StudioModel if any step fails.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['steps', 'stop_on_error', 'ops']
  },
  {
    index: 57,
    name: 'organize_media',
    title: 'Organize media folders, watchers & hidden items',
    category: 'media',
    group: 'media',
    description: 'Creates, renames, deletes, disk-syncs, or starts/stops real-time disk watchers for media folders, moves assets into/out of folders, and hides or unhides media assets in the library.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'all', 'asset_ids', 'disk_path', 'folder_id', 'folder_name']
  },
  {
    index: 58,
    name: 'remove_silences',
    title: 'Detect & ripple-cut silent pauses',
    category: 'audio',
    group: 'edit',
    description: 'Pure local C++20 48kHz RMS silence/breath detector and ripple jump-cutter. Keeps linked video+audio pairs synced with paired linkIDs and skips locked tracks.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['clip_id', 'dry_run', 'min_silence_sec', 'padding_sec', 'threshold_db', 'track']
  },
  {
    index: 59,
    name: 'get_scopes',
    title: '3-in-1 video scopes (Histogram, Waveform & RGB Parade)',
    category: 'color',
    group: 'edit',
    description: 'Computes 64-bin Luma Histogram, 128x64 Luma Waveform, 128x64 RGB Parade, exposure percentiles, per-channel clipping and color-cast diagnosis.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['include_grids', 'mode', 'time']
  },
  {
    index: 60,
    name: 'import_export_captions',
    title: 'Import or export SRT / WebVTT captions',
    category: 'titles_captions',
    group: 'edit',
    description: 'Imports/exports .srt/.vtt timeline captions or manages AI Studio subtitle cues (list/set/auto_from_shots/import_srt/export_srt/clear).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'apply_fixes', 'format', 'path', 'replace', 'scope', 'cues', 'show_speaker_prefix']
  },
  {
    index: 61,
    name: 'copy_attributes',
    title: 'Copy & paste clip attributes',
    category: 'timeline',
    group: 'edit',
    description: 'Batch-copies color grade, effects, transform and/or audio attributes from one source clip onto multiple target clips (skipping locked tracks and incompatible clip kinds).',
    readOnlyHint: false,
    requiredParams: ['source_clip_id', 'target_clip_ids'],
    paramNames: ['attributes', 'source_clip_id', 'target_clip_ids']
  },
  {
    index: 62,
    name: 'project_health_check',
    title: 'AI project health check & safe auto-fix',
    category: 'project',
    group: 'system',
    description: 'Diagnoses (and optionally auto-fixes) timeline project issues and/or runs the 5-dimension AI Studio Pre-Flight Audit.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['auto_fix', 'check_loudness', 'fix_codes', 'prune_unused_media', 'scope', 'tier']
  },
  {
    index: 63,
    name: 'relink_media',
    title: 'Relink missing or moved media files',
    category: 'media',
    group: 'media',
    description: 'Relinks a specific missing media asset to a new file path, or recursively scans a search directory to automatically relink all offline media assets by filename.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['asset_id', 'new_path', 'search_dir']
  },
  {
    index: 64,
    name: 'transcribe_media',
    title: 'Offline speech transcription & auto-captions',
    category: 'titles_captions',
    group: 'edit',
    description: 'Runs offline speech-to-text transcription (disk cache, sidecar .srt/.vtt, local whisper.cpp CLI, or pure C++ VAD speech-segment fallback) and optionally writes aligned cues directly onto the project caption track.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['apply_to_captions', 'asset_id', 'clip_id', 'dynamic_sync', 'force', 'language', 'max_chars_per_line', 'model_path', 'one_click_styled', 'preset', 'replace_existing', 'vad_fallback', 'whisper_bin']
  },
  {
    index: 65,
    name: 'case_library',
    title: 'Browse & load built-in community case templates',
    category: 'project',
    group: 'system',
    description: 'Lists built-in real-world community editing case templates or loads a complete multi-track case project (with optional MagicShow AI swarm playback animation). Use source=\'tela\' to browse the full Tela README showcase catalog and variant_id to download and open a specific output on demand.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'animate', 'source', 'variant_id', 'case_id']
  },
  {
    index: 66,
    name: 'model_manager',
    title: 'Manage local AI models (sherpa-onnx, whisper.cpp & ONNX)',
    category: 'ai',
    group: 'system',
    description: 'Lists, checks status, downloads single models or multi-file bundles (including .tar.bz2 auto-extract, mirror & DIRECTCUT_MODEL_BASE_URL support and SHA-256 verification), registers local files/folders, activates, deletes local AI models, configures mirror or ONNX ExecutionProvider (auto/directml/cuda/cpu), or hot-switches the ONNX Runtime / sherpa-onnx C-API library paths.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'async_enqueue', 'resume', 'task_id', 'activate', 'copy', 'dll_path', 'dry_run', 'execution_provider', 'expected_sha256', 'mirror', 'model_id', 'open_os', 'path', 'remove_file']
  },
  {
    index: 67,
    name: 'magic_director',
    title: 'Magic Director fast-path, DAG & slot compiler',
    category: 'ai',
    group: 'edit',
    description: 'Plans or executes offline Magic Fast-Path / Choreographer V2 multi-wave DAG edits, compiles structured LocalBrain intent slots deterministically, or reads/writes Magic engine configuration.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'base_url', 'effort', 'engine_mode', 'execute', 'model', 'playhead', 'prompt', 'selected_clip_id', 'slots']
  },
  {
    index: 68,
    name: 'manage_tabs',
    title: 'Manage project tabs & crash recovery',
    category: 'workspace',
    group: 'system',
    description: 'Lists, creates, switches, or closes multi-project tabs in the desktop workspace, and inspects or clears crash recovery snapshots.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'force', 'index', 'tab_id', 'title']
  },
  {
    index: 69,
    name: 'get_telemetry',
    title: 'Live GPU, audio & preview telemetry',
    category: 'workspace',
    group: 'system',
    description: 'Reads live GPU compute utilization and VRAM used/free/total metrics, master & per-track 32-slot audio meters, voice isolation progress, dual-slot GPU Staging Ring / OS SharedFrameRing / WebGL2-PBO transport metrics, or toggles 16F linear HDR preview.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'asset_id', 'hdr16f_preview', 'use_hdr16f_preview']
  },
  {
    index: 70,
    name: 'quick_timeline_ops',
    title: 'One-click timeline macros (even out audio, crop project, reverse copy, slip)',
    category: 'timeline',
    group: 'edit',
    description: 'Executes high-level NLE timeline macros: BS.1770-4 loudness leveling across clips (expanding linked audio), cropping the entire project to [start, end], creating an independent reversed copy of a clip, or Slip editing (shifting source_start while preserving timeline start/duration and keeping linked audio synced).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'clip_id', 'clip_ids', 'delta', 'delta_sec', 'end', 'insert_at', 'slip_delta', 'start', 'target_lufs']
  },
  {
    index: 71,
    name: 'manage_shortcuts',
    title: 'Inspect, rebind & reset keyboard shortcuts',
    category: 'workspace',
    group: 'system',
    description: 'Lists all editor keyboard shortcut bindings, rebinds an action with automatic conflict resolution, or resets one or all bindings to factory defaults.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'action_id', 'all', 'shortcut']
  },
  {
    index: 72,
    name: 'app_updater',
    title: 'Application updater & FFmpeg LGPL about info',
    category: 'workspace',
    group: 'system',
    description: 'Queries updater state, safely triggers update checks, toggles auto-check preference, initiates download/install when packaged, or returns DirectCut version and FFmpeg LGPL compliance metadata.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'enabled']
  },
  {
    index: 73,
    name: 'script_edit',
    title: 'Frame-free timeline.md script editing (read / plan / apply)',
    category: 'titles_captions',
    group: 'edit',
    description: 'Exports a frame-number-free timeline.md ([cN]/[sN]/[silence=Xs] with djb2 script_stamp & word fingerprints), validates and plans edits (rejecting stale stamps or LLM word tampering), and atomically applies edits across both Video and linked Audio tracks in one Undo step.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'cut_pad_sec', 'markdown', 'script_stamp']
  },
  {
    index: 74,
    name: 'transcript_edit',
    title: 'Word-level text-based editing, filler cleanup & silence compression',
    category: 'titles_captions',
    group: 'edit',
    description: 'Lists timeline-mapped transcript words with speaker tags, deletes selected word_ids, cleans EN/ZH fillers (um/uh/er/like/you know/那个/就是/然后/呃/嗯), or compresses pauses (tight/natural/broadcast/custom), synchronously cutting both Video and linked Audio tracks in a single Undo step.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'clip_id', 'cut_pad_sec', 'dry_run', 'languages', 'max_pause_sec', 'min_pause_sec', 'mode', 'word_ids']
  },
  {
    index: 75,
    name: 'verify_export_qa',
    title: 'Single-pass exported video/audio QA verification & dual-review repair patches',
    category: 'export',
    group: 'export',
    description: 'Runs automated QA on an exported video/audio file or Studio shot take (black/freeze/overexposure/loudness/AV-drift/FFmpeg decode -xerror, plus 5-dimension forensics: skin_clip_pct, oil_gap, freeze_ratio_pct, cut_color_drift_max, luma_p5/p95/sat_mean, lip_motion_audio_corr).',
    readOnlyHint: true,
    requiredParams: ['path'],
    paramNames: ['cut_times', 'expected_fps', 'expected_height', 'expected_width', 'include_cut_contact_sheet', 'max_static_shot_sec', 'overexposure_luma_pct', 'path', 'subtitle_jump_ratio', 'target_lufs', 'shot_id', 'max_av_drift_ms', 'check_decode_xerror', 'enable_forensics', 'skin_clip_max_pct', 'oil_gap_max', 'cut_color_drift_threshold', 'max_opening_silence_ms', 'check_tail_clip', 'check_caption_bounds', 'include_caption_midpoint_sheet', 'caption_midpoint_sheet_path', 'caption_midpoints', 'profile', 'safe_zone_overlay', 'srt_path', 'reference_script']
  },
  {
    index: 76,
    name: 'view_contact_sheet',
    title: 'Labeled multi-frame contact sheet & 36/108-frame dual-review boards',
    category: 'export',
    group: 'export',
    description: 'Generates multi-frame contact sheets from the timeline, library asset, local file, Studio shot take, or cross-shot continuity strip.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['asset_id', 'cols', 'count', 'end', 'frames_per_sheet', 'jpeg_quality', 'output_dir', 'path', 'preset', 'source', 'start', 'tile_width', 'safe_zone_overlay', 'shot_id', 'shot_ids', 'rows', 'out_path', 'include_image', 'max_image_width']
  },
  {
    index: 77,
    name: 'manage_versions',
    title: 'Named & automatic project version snapshots',
    category: 'project',
    group: 'system',
    description: 'Lists, saves, restores, or deletes project snapshots in the shared <cache>/Versions/<projectKey>/ store. Manual snapshots are never evicted; automatic milestones keep up to 30 SHA-256 deduplicated entries; restore auto-saves a pre-restore backup first (blocked inside Draft sandboxes).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'kind', 'name', 'project_key', 'version_id']
  },
  {
    index: 78,
    name: 'set_fx_stack',
    title: 'Manage 44 WGSL per-clip visual FX stack',
    category: 'effects',
    group: 'edit',
    description: 'Lists all 44 built-in WGSL FX presets (blur, stylize, optics, film, keying, kinetic shake/impact, retro VHS/CRT) or gets, adds, updates, removes, reorders, or clears FX items on a visual clip.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'clip_id', 'enabled', 'from_index', 'fx_id', 'fx_ids', 'index', 'intensity', 'kind', 'params', 'to_index']
  },
  {
    index: 79,
    name: 'manage_keyframes',
    title: 'Cubic Bezier keyframes for clip, FX & mask properties (de Casteljau split)',
    category: 'effects',
    group: 'edit',
    description: 'Reads, sets, removes, clears, or evaluates clip-local cubic Bezier keyframes across 9 clip properties (x, y, scale, scale_x, scale_y, rotation, opacity, volume, blur) plus dynamic fx:<fx_id>.<param> and mask:<mask_id>.<field> (x|y|width|height|rotation|feather|corners|erode) tracks.',
    readOnlyHint: false,
    requiredParams: ['action', 'clip_id'],
    paramNames: ['action', 'clip_id', 'easing', 'handle_in', 'handle_out', 'index', 'points', 'property', 'replace', 'time', 'times', 'tolerance', 'value']
  },
  {
    index: 80,
    name: 'apply_layout_and_reframe',
    title: 'FlexCrop, BackgroundFill, 8 named layouts, pixel-slot & Auto-Reframe',
    category: 'effects',
    group: 'edit',
    description: 'Lists or applies 8 named multi-track layouts (split_2h, split_2v, pip_br/bl/tr/tl, grid_2x2, side_by_side_3), configures per-clip FlexCrop, computes exact canvas pixel slots (set_pixel_slot for rect/circle/rounded PiP), sets blurred/solid BackgroundFill, or computes Auto-Reframe keyframes.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'blur_radius', 'bottom', 'clip_id', 'clip_ids', 'color', 'corner_radius', 'dim', 'dry_run', 'ema_alpha', 'focus_y', 'height', 'layout', 'left', 'mode', 'reset', 'right', 'sample_step_sec', 'shape', 'target_aspect', 'time', 'top', 'width', 'x', 'y']
  },
  {
    index: 81,
    name: 'track_and_safe_zones',
    title: '18x32 face-avoiding safe zones & two-level pyramid NCC tracking',
    category: 'effects',
    group: 'edit',
    description: 'Computes Top-3 largest empty safe zones on an 18x32 face+saliency occupancy grid, automatically repositions captions or titles to avoid faces, or runs two-level pyramid NCC object tracking (stride=4 coarse + stride=1 fine + parabolic sub-pixel fit) and binds keyframes.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'apply_keyframes', 'apply_to_clip_id', 'box_h', 'box_w', 'clip_id', 'dry_run', 'duration', 'extra_occupied', 'h', 'include_saliency_clutter', 'init_cx', 'init_cy', 'mode', 'start_offset', 'step_sec', 'time', 'w', 'x', 'y', 'zone_index']
  },
  {
    index: 82,
    name: 'multicam_edit',
    title: 'Multicam group, 3-tier sync & reversible live camera switching',
    category: 'timeline',
    group: 'edit',
    description: 'Lists, creates, synchronizes (Timecode -> creation_time -> 4kHz/200Hz audio waveform NCC), atomically switches camera angles (preserving master audio by default and fully reversible with zero drift), or dissolves multicam groups.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'angle', 'angle_index', 'asset_ids', 'auto_sync', 'duration', 'group_id', 'keep_master_audio', 'name', 'place_on_timeline', 'start', 'sync_method', 'time', 'track']
  },
  {
    index: 83,
    name: 'ffmpeg_filter',
    title: 'Native FFmpeg libavfilter, libass & controlled CLI graphs',
    category: 'effects',
    group: 'edit',
    description: 'Inspects linked FFmpeg 9.1 libavfilter/libass/CLI capabilities, lists built-in broadcast/cinema filter presets, binds per-clip or project-master FFmpeg video/audio filtergraphs, selects the subtitle burn-in engine (native vs ffmpeg_ass), or executes controlled local FFmpeg filter_complex graphs.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'af', 'audio_codec', 'bitrate_kbps', 'clear', 'clip_id', 'engine', 'extra_output_args', 'filter_complex', 'fps', 'inputs', 'maps', 'output_path', 'timeout_sec', 'vf', 'video_codec']
  },
  {
    index: 84,
    name: 'manage_shape',
    title: 'Add or style parametric vector Shape clips',
    category: 'effects',
    group: 'edit',
    description: 'Lists all 8 built-in vector shapes (rounded_rect, rectangle, circle, ellipse, triangle, star, arrow, capsule), or adds/updates a parametric Shape clip with solid or linear gradient fill, stroke, and drop shadow.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'clip_id', 'corner_radius', 'duration', 'fade_in', 'fade_out', 'fill', 'fill_end', 'gradient', 'gradient_angle', 'height', 'inner_ratio', 'points', 'shadow', 'shadow_blur', 'shadow_color', 'shadow_distance', 'shadow_opacity', 'shape', 'start', 'stroke', 'stroke_color', 'stroke_width', 'track', 'width', 'x', 'y']
  },
  {
    index: 85,
    name: 'set_clip_motion',
    title: 'Set universal In, Out and Loop animations on visual clips',
    category: 'effects',
    group: 'edit',
    description: 'Lists all 16 symmetric In/Out + 12 periodic Loop presets, or applies/clears In, Out, and Loop clip animations on any video, image, solid, title, or shape clip (pass clip_ids=[\'*\'] for all unlocked visual clips).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['action', 'clear', 'clip_id', 'clip_ids', 'in', 'loop', 'out']
  },
  {
    index: 86,
    name: 'manage_transition_clip',
    title: 'List, add or update independent transition clips',
    category: 'effects',
    group: 'edit',
    description: 'Lists all transition clips and available presets (including open declarative dual-texture transition packages), or adds/updates an independent movable & trimmable transition clip across an edit cut or clip edge without disturbing underlying media (move/trim with move_clip/trim_clip/delete_clips).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'at_cut', 'clip_id', 'duration', 'intensity', 'kind', 'package_id', 'params', 'start', 'target_track', 'track']
  },
  {
    index: 87,
    name: 'sound_library',
    title: 'List, verify or insert built-in AI BGM & SFX audio assets',
    category: 'audio',
    group: 'edit',
    description: 'Lists all 44 built-in CC0 offline BGM & SFX assets (30 core + 14 cartoon comedy SFX), verifies asset integrity, inserts one sound, or batch-places multiple timed SFX onto an independent track (place_batch).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'category', 'placements', 'duration', 'gain_db', 'query', 'sound_id', 'start', 'track']
  },
  {
    index: 88,
    name: 'merge_clips',
    title: 'Merge contiguous clips',
    category: 'timeline',
    group: 'edit',
    description: 'Merges 2 or more contiguous same-track clips (same kind, asset, speed, direction, contiguous timeline & source timestamps) and paired contiguous linked audio slices into one clip, preserving fades and time-remapped keyframes.',
    readOnlyHint: false,
    requiredParams: ['clip_ids'],
    paramNames: ['clip_ids']
  },
  {
    index: 89,
    name: 'manage_timelines',
    title: 'Manage multiple timelines in a project',
    category: 'project',
    group: 'system',
    description: 'Lists, creates, duplicates, switches, renames or deletes independent timelines (sequences) within the current project.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'fps', 'height', 'name', 'switch_to', 'timeline_id', 'width']
  },
  {
    index: 90,
    name: 'manage_masks',
    title: 'Manage multi-shape SDF masks & ChromaKey V2',
    category: 'effects',
    group: 'edit',
    description: 'Adds, updates, removes, clears, reorders, or lists up to 8 analytical SDF masks (rectangle, circle, linear, mirror, heart, star) with add/subtract/intersect booleans on a clip, or configures ChromaKey V2 (auto_pick, custom key_color, spill, clip_black, clip_white, shadows, restore, view_matte).',
    readOnlyHint: false,
    requiredParams: ['action', 'clip_id'],
    paramNames: ['action', 'chroma_key', 'clip_id', 'corners', 'enabled', 'erode', 'feather', 'height', 'keep_outside', 'mask_id', 'mode', 'ordered_ids', 'rotation', 'shadow', 'shape', 'width', 'x', 'y']
  },
  {
    index: 91,
    name: 'enhance_and_stabilize',
    title: 'Video stabilization (LK+RANSAC) & 2K frame enhancement',
    category: 'effects',
    group: 'edit',
    description: 'Analyzes camera motion to build a .stab stabilization cache, configures stabilization smoothness/max_zoom/method, configures 2K resolution enhancement (ONNX realesr-general-x4v3 or C++20 fallback), queries status, or clears stabilization & enhancement on a clip.',
    readOnlyHint: false,
    requiredParams: ['action', 'clip_id'],
    paramNames: ['action', 'clip_id', 'enhance', 'stabilize']
  },
  {
    index: 92,
    name: 'separate_vocals',
    title: 'Dual-track vocal/accompaniment separation & stem export',
    category: 'audio',
    group: 'edit',
    description: 'Configures independent vocal (0..200%) & accompaniment (0..200%) gain mix with vocals_only/remove_vocals/custom modes and selectable stem_engine (auto/bsroformer/htdemucs_6stems/spleeter ONNX/C++20 dsp), clears isolation, or exports 48kHz stereo vocals & background (or 6-stem) WAV files (optionally importing onto the timeline).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'amount', 'background_gain', 'clip_id', 'export_6stems', 'import_to_timeline', 'out_background_path', 'out_vocals_path', 'sep_mode', 'stem_engine', 'vocal_gain']
  },
  {
    index: 93,
    name: 'generate_speech',
    title: 'Local multilingual text-to-speech & Few-shot voice cloning',
    category: 'audio',
    group: 'edit',
    description: 'Synthesizes speech/voiceover via local ONNX/SAPI TTS or Studio IndexTTS 2.5 / VoxCPM2 backends and optionally adds to timeline or binds to a Studio shot.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'add_to_timeline', 'clone_ref_audio_path', 'engine', 'language', 'out_wav_path', 'pitch_semitones', 'speed', 'emo_vector', 'emo_audio_prompt', 'emo_alpha', 'duration_factor', 'prompt_text', 'text', 'timeline_start', 'track_id', 'voice_id', 'tts_text', 'speaker', 'voice_description', 'shot_id', 'bind_to_shot', 'update_subtitle']
  },
  {
    index: 94,
    name: 'record_voiceover',
    title: 'Live voiceover recording, VU metering & 8 voice FX presets',
    category: 'audio',
    group: 'edit',
    description: 'Lists audio input devices, controls real-time 48kHz stereo WAV voiceover recording (start/pause/resume/stop with auto-import to timeline & deterministic synthetic_test_mode), reads live VU meters, or applies one-click vocal clean & 8 voice FX presets on audio clips.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'add_to_timeline', 'clip_id', 'device_name', 'out_wav_path', 'synthetic_test_mode', 'timeline_start', 'track_id', 'voice_fx']
  },
  {
    index: 95,
    name: 'manage_proxies',
    title: 'Manage 1/4-res All-Intra media proxies for smooth 4K scrubbing',
    category: 'media',
    group: 'media',
    description: 'Enables/disables project proxy playback mode, inspects per-asset proxy status, builds 1/4-resolution All-Intra .proxy.mp4 files (sync or async), or purges cached proxy files.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'asset_id', 'async', 'enabled']
  },
  {
    index: 96,
    name: 'interactive_matte',
    title: 'Interactive point-prompt AI matting (SlimSAM / Geodesic)',
    category: 'effects',
    group: 'edit',
    description: 'Controls click-based interactive foreground/background point-prompt matting on a visual clip (SlimSAM ONNX neural decoder when installed, with instant C++20 geodesic color-affinity fallback), supporting positive/negative points, temporal point tracking (track_points), edge feather/erode, mask inversion, and status inspection.',
    readOnlyHint: false,
    requiredParams: ['action', 'clip_id'],
    paramNames: ['action', 'clip_id', 'enabled', 'engine', 'erode', 'feather', 'index', 'invert', 'point_tracks', 'points', 'positive', 'sample_step_sec', 'window_radius', 'x', 'y']
  },
  {
    index: 97,
    name: 'manage_fx_packages',
    title: 'Manage declarative FX packages and local Editor plugins',
    category: 'effects',
    group: 'edit',
    description: 'Discovers and applies declarative WGSL/FFmpeg FX packages and local Editor Plugin API v1 JSON manifests (editor-plugin.json), with tool allowlists, permissions, lifecycle and dry-run; also runs deterministic FX fixture verification.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'clip_id', 'extra_dir', 'intensity', 'package_id', 'params', 'plugin_id', 'input', 'dryRun']
  },
  {
    index: 98,
    name: 'get_studio_state',
    title: 'Get studio state',
    category: 'studio',
    group: 'studio',
    description: 'Gets full current AI Studio project snapshot (assets, storyboard shots, takes, job summary, UI state, telaConfig).',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: []
  },
  {
    index: 99,
    name: 'list_assets',
    title: 'List studio assets',
    category: 'studio',
    group: 'studio',
    description: 'Lists Character / Prop / Scene / RefMod / Audio assets in the AI Studio asset library.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['kind']
  },
  {
    index: 100,
    name: 'import_asset',
    title: 'Import studio asset',
    category: 'studio',
    group: 'studio',
    description: 'Imports a local image, video, audio, or RefMod safetensors file into the AI Studio asset library.',
    readOnlyHint: false,
    requiredParams: ['path', 'kind'],
    paramNames: ['path', 'kind', 'name', 'prompt', 'tags']
  },
  {
    index: 101,
    name: 'generate_asset_image',
    title: 'Generate studio asset image',
    category: 'studio',
    group: 'studio',
    description: 'Text-to-Image (t2i) and Image Editing/Inpainting via Tela (Ideogram 4.6 dev, MiniMax-H3-Image, etc.) for 3-card Character/Prop/Scene assets. Supports optional residencyMode override and automatic resident tela serve routing for h3_image / ideogram / H3 still recipes.',
    readOnlyHint: false,
    requiredParams: ['kind', 'prompt'],
    paramNames: ['kind', 'name', 'prompt', 'bibleId', 'characterId', 'turnaroundView', 'consistencyLock', 'task', 'sourceAssetId', 'sourceImagePath', 'maskImagePath', 'denoise', 'snapback', 'model', 'cliModel', 'canvasId', 'creditCeiling', 'creditToken', 'wait', 'refs', 'command', 'profile', 'dryRun', 'outputPath', 'customCheckpoint', 'resolution', 'aspectRatio', 'width', 'height', 'steps', 'seed', 'sampler', 'cfg', 'refAssetIds', 'useSkinLora', 'loraPath', 'loraStrength', 'upscaleTier', 'upscaler', 'outPath', 'facefix', 'diffDiffusion', 'residencyMode']
  },
  {
    index: 102,
    name: 'bake_refmod',
    title: 'Bake RefMod concept',
    category: 'studio',
    group: 'studio',
    description: 'Bakes a lightweight (<400KB) concept package via `tela refmod` from a reference asset and registers it.',
    readOnlyHint: false,
    requiredParams: ['refAssetId', 'name'],
    paramNames: ['refAssetId', 'name', 'description', 'conceptType', 'retention', 'outPath']
  },
  {
    index: 103,
    name: 'update_asset',
    title: 'Update studio asset',
    category: 'studio',
    group: 'studio',
    description: 'Updates AI Studio asset name, kind, prompt, filePath, refmodPath, or tags.',
    readOnlyHint: false,
    requiredParams: ['assetId', 'patch'],
    paramNames: ['assetId', 'patch']
  },
  {
    index: 104,
    name: 'delete_asset',
    title: 'Delete studio asset',
    category: 'studio',
    group: 'studio',
    description: 'Removes an asset from the AI Studio library and cleans shot bindings referencing it.',
    readOnlyHint: false,
    requiredParams: ['assetId'],
    paramNames: ['assetId']
  },
  {
    index: 105,
    name: 'list_shots',
    title: 'List storyboard shots',
    category: 'studio',
    group: 'studio',
    description: 'Lists all AI Studio storyboard shots in sequence order with reference bindings and takes.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: []
  },
  {
    index: 106,
    name: 'add_shot',
    title: 'Add storyboard shot',
    category: 'studio',
    group: 'studio',
    description: 'Adds a new AI Studio storyboard shot card. Use mode=viggle_swap with motionVideoAssetId/Path as source video and firstFrameAssetId or refs as the target person for Tela Viggle-Remake person replacement.',
    readOnlyHint: false,
    requiredParams: ['title'],
    paramNames: ['title', 'code', 'mode', 'preferredTier', 'prompt', 'audioPrompt', 'speaker', 'dialogue', 'width', 'height', 'resolution', 'aspectRatio', 'durationSec', 'frames', 'fps', 'steps', 'seed', 'spark', 'generateAudio', 'firstFrameAssetId', 'lastFrameAssetId', 'motionVideoAssetId', 'motionVideoPath', 'motionEngine', 'motionStrength', 'motionEndPct', 'motionAudioMode', 'refCacheDna', 'videoEngine', 'twoStageUpscaler', 'viggleQuant', 'vigglePins', 'viggleMegapixels', 'spectralMode', 'spectralSchedule', 'sceneTag', 'cutToNext', 'insertIndex', 'stepCache', 'windowBlend', 'refTokensMode', 'facefix', 'diffDiffusion']
  },
  {
    index: 107,
    name: 'update_shot',
    title: 'Update storyboard shot',
    category: 'studio',
    group: 'studio',
    description: 'Patches storyboard shot properties (title, mode, prompt, frames, seed, preferredTier, dials, etc.).',
    readOnlyHint: false,
    requiredParams: ['shotId', 'patch'],
    paramNames: ['shotId', 'patch']
  },
  {
    index: 108,
    name: 'reorder_shots',
    title: 'Reorder storyboard shots',
    category: 'studio',
    group: 'studio',
    description: 'Reorders storyboard shots according to an ordered list of shot IDs.',
    readOnlyHint: false,
    requiredParams: ['orderedShotIds'],
    paramNames: ['orderedShotIds']
  },
  {
    index: 109,
    name: 'delete_shots',
    title: 'Delete storyboard shots',
    category: 'studio',
    group: 'studio',
    description: 'Deletes one or more AI Studio storyboard shots.',
    readOnlyHint: false,
    requiredParams: ['shotIds'],
    paramNames: ['shotIds']
  },
  {
    index: 110,
    name: 'bind_shot_refs',
    title: 'Bind shot references',
    category: 'studio',
    group: 'studio',
    description: 'Binds first/last frame assets, motion reference video, and multi-reference <Picture>/<RefMod>/<Audio> slots to a shot. For viggle_swap person replacement, bind the source video through motionVideoAssetId/Path and the target person image through firstFrameAssetId or refs.',
    readOnlyHint: false,
    requiredParams: ['shotId'],
    paramNames: ['shotId', 'firstFrameAssetId', 'lastFrameAssetId', 'motionVideoAssetId', 'motionVideoPath', 'refs']
  },
  {
    index: 111,
    name: 'set_shot_prompt',
    title: 'Set shot prompt',
    category: 'studio',
    group: 'studio',
    description: 'Validates and updates a shot prompt (optionally rejecting on CFG=1.0 lint errors).',
    readOnlyHint: false,
    requiredParams: ['shotId', 'prompt'],
    paramNames: ['shotId', 'prompt', 'audioPrompt', 'strictLint']
  },
  {
    index: 112,
    name: 'manage_takes',
    title: 'Manage shot takes',
    category: 'studio',
    group: 'studio',
    description: 'Lists, adds, switches active, deletes, ranks (6D), records picks, or reviews memory for rendered Takes.',
    readOnlyHint: false,
    requiredParams: ['shotId', 'action'],
    paramNames: ['shotId', 'action', 'takeId', 'take_ids', 'take', 'issues', 'strategy_hint', 'weights_path', 'identityAudit', 'identityMaxFrames', 'applyRepair', 'maxAttempts']
  },
  {
    index: 113,
    name: 'render_shot_draft',
    title: 'Render shot draft',
    category: 'studio',
    group: 'studio',
    description: 'Runs Pass-1 fast draft render via Tela (requires configured Tela engine), including Viggle-Remake person replacement for viggle_swap shots with source video and target person refs. Also supports residency override, DC-F18 lossless latent chaining (--extend), saveLatent, early-stop preview (stopAfterStep) / resume (resumeFromLatent), prefixNoiseAug and tela decode stitching (stitchLatents).',
    readOnlyHint: false,
    requiredParams: ['shotId'],
    paramNames: ['shotId', 'async', 'reuseUnchanged', 'vramBudget', 'outPath', 'residencyMode', 'saveLatent', 'extendFromPath', 'extendFrames', 'extendPosition', 'stopAfterStep', 'stopPreviewPath', 'resumeFromLatent', 'resumeStep', 'prefixNoiseAug', 'stitchLatents', 'stitchOverlaps', 'stitchOutputPath']
  },
  {
    index: 114,
    name: 'refine_shot',
    title: 'Refine shot render',
    category: 'studio',
    group: 'studio',
    description: 'Runs Pass-2 high-quality refinement (balanced_latent_up / native_1080p / refine_7b) via Tela. Also supports residency override, DC-F18 lossless latent chaining (--extend), saveLatent, early-stop preview (stopAfterStep) / resume (resumeFromLatent), prefixNoiseAug and tela decode stitching (stitchLatents).',
    readOnlyHint: false,
    requiredParams: ['shotId'],
    paramNames: ['shotId', 'tier', 'async', 'reuseUnchanged', 'vramBudget', 'outPath', 'residencyMode', 'saveLatent', 'extendFromPath', 'extendFrames', 'extendPosition', 'stopAfterStep', 'stopPreviewPath', 'resumeFromLatent', 'resumeStep', 'prefixNoiseAug', 'stitchLatents', 'stitchOverlaps', 'stitchOutputPath']
  },
  {
    index: 115,
    name: 'upscale_media',
    title: 'Upscale media via Tela',
    category: 'studio',
    group: 'studio',
    description: 'Runs isolated Tela 2D/3D pixel upscaling (RelayVSR 2x/4x & SeedVR2 3B/7B/7B Sharp).',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['inputPath', 'assetId', 'shotId', 'engine', 'scale', 'quant', 'colorFix', 'interval', 'detail', 'batch', 'overlap', 'tile', 'tileOverlap', 'noise', 'seed', 'vramBudget', 'autoImport', 'async', 'outPath']
  },
  {
    index: 116,
    name: 'batch_render_shots',
    title: 'Batch render shots',
    category: 'studio',
    group: 'studio',
    description: 'Enqueues draft/refine batch renders with SHA-256 fingerprint reuse, or manages Overnight Batch Hunt plans, sleep-guarded queues, and 6-dim morning dailies reports.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['shotIds', 'tier', 'reuseUnchanged', 'forceRerun', 'dryRun', 'wait', 'action', 'variantsPerShot', 'variationStrategy', 'preventSleep', 'batchId', 'residencyMode']
  },
  {
    index: 117,
    name: 'get_job_queue',
    title: 'Get render job queue',
    category: 'studio',
    group: 'studio',
    description: 'Queries status, wall time, perf telemetry, and errors of AI Studio render jobs.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['jobId']
  },
  {
    index: 118,
    name: 'cancel_job',
    title: 'Cancel render job',
    category: 'studio',
    group: 'studio',
    description: 'Cancels a queued or running Tela render job cleanly.',
    readOnlyHint: false,
    requiredParams: ['jobId'],
    paramNames: ['jobId']
  },
  {
    index: 119,
    name: 'wait_for_jobs',
    title: 'Wait for render jobs',
    category: 'studio',
    group: 'studio',
    description: 'Waits until all queued/running jobs in RenderJobQueue finish and returns updated job list.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['timeoutSec']
  },
  {
    index: 120,
    name: 'lint_h3_prompt',
    title: 'Lint H3 prompt / pre-flight audit',
    category: 'studio',
    group: 'studio',
    description: 'Validates an H3/Ideogram prompt against CFG=1.0 pitfalls, or runs the 5-dimension Pre-Flight Audit (scope="project").',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['scope', 'auditProject', 'tier', 'prompt', 'mode', 'durationSec', 'duration_sec', 'dialogue', 'has_identity_lora', 'apply_fix', 'audit_project', 'frames', 'width', 'height', 'cfg']
  },
  {
    index: 121,
    name: 'compare_takes',
    title: 'Compare shot takes',
    category: 'studio',
    group: 'studio',
    description: 'Generates a side-by-side comparison PNG between two Takes of a shot via FFmpeg hstack.',
    readOnlyHint: false,
    requiredParams: ['shotId', 'leftTakeId', 'rightTakeId'],
    paramNames: ['shotId', 'leftTakeId', 'rightTakeId', 'timeSec', 'outPath']
  },
  {
    index: 122,
    name: 'get_canvas_graph',
    title: 'Get infinite canvas graph',
    category: 'studio',
    group: 'studio',
    description: 'Returns the infinite canvas DAG snapshot (revision, nodes, edges) synchronized with assets, shots, and subtitles.',
    readOnlyHint: true,
    requiredParams: [],
    paramNames: ['autoSync', 'autoLayout', 'includeAudit', 'auditNodeIds']
  },
  {
    index: 123,
    name: 'mutate_canvas_graph',
    title: 'Mutate infinite canvas graph',
    category: 'studio',
    group: 'studio',
    description: 'Mutates infinite canvas nodes/edges with expectedRevision optimistic locking and bidirectional asset->shot reference sync.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['expectedRevision', 'addNodes', 'updateNodes', 'deleteNodeIds', 'removeNodeIds', 'connectEdges', 'addEdges', 'disconnectEdgeIds', 'removeEdgeIds', 'createLinkedEntities', 'syncProjectEntities', 'alignNodes', 'duplicateNodeIds', 'duplicateOffset', 'duplicateInternalEdges', 'branchAb', 'markStaleFromNodeIds', 'clearStaleNodeIds', 'fanoutStage3dCameras', 'historyAction', 'assignCanvasPage', 'autoLayout', 'branchEngine']
  },
  {
    index: 124,
    name: 'build_drama_workflow',
    title: 'Build drama workflow',
    category: 'studio',
    group: 'studio',
    description: 'Breaks a script into auditable Global Bible / Rhythm & Runtime Budget / Shot-by-Shot tables and atomically builds the approved short-drama workflow in one Undo transaction.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['action', 'sourceScript', 'breakdown', 'targetDurationSec', 'useProviderLlm', 'confirmApply', 'projectName', 'aspectRatio', 'resolution', 'fps', 'resetProject', 'characters', 'props', 'scenes', 'shots', 'autoGenerateSubtitles']
  },
  {
    index: 125,
    name: 'apply_lip_sync',
    title: 'Apply shot lip-sync',
    category: 'studio',
    group: 'studio',
    description: 'Aligns a shot 17k+5 frame grid to its voiceover audio duration and runs audio-driven Tela H3 lip-sync render (or dryRun preview).',
    readOnlyHint: false,
    requiredParams: ['shotId'],
    paramNames: ['shotId', 'audioAssetId', 'audioPath', 'tier', 'alignFramesToAudio', 'async', 'dryRun', 'outPath']
  },
  {
    index: 126,
    name: 'manage_templates',
    title: 'Manage studio templates',
    category: 'studio',
    group: 'studio',
    description: 'Lists, inspects, saves current project as custom template, instantiates, deletes, exports, imports, remixes with a new premise, or syncs static template feeds.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'templateId', 'name', 'category', 'description', 'badge', 'tags', 'projectName', 'workflowInputs', 'dryRun', 'templateJson', 'remixPremise', 'characterOverrides', 'useProviderVlm', 'feedUrlOrPath']
  },
  {
    index: 127,
    name: 'manage_stage3d',
    title: 'Manage Stage3D blocking',
    category: 'studio',
    group: 'studio',
    description: 'Reads/updates 3D blocking presets, compiles 8m x 8m 2D top-down blocking with 180-degree axis checking, lists/applies 12 classic coverage plans, or captures 3D viewport frames.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'presetId', 'stage3d', 'cameraId', 'shotId', 'createNewShot', 'capturedImagePath', 'compiledPrompt', 'blocking2d', 'planId', 'actorA', 'actorB', 'actorC', 'sceneContext', 'aspectRatio']
  },
  {
    index: 128,
    name: 'adapt_short_drama',
    title: 'Adapt short drama script',
    category: 'studio',
    group: 'studio',
    description: 'Offline deterministic short-drama adaptation engine: list samples, analyze story/video, draft script, and build full StudioProject + subtitles + canvas DAG.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'sampleId', 'storyText', 'referenceVideoPath', 'title', 'aspectRatio', 'style', 'directionId', 'customDirection', 'shotCount', 'shots', 'characters', 'scenes', 'projectName', 'useVlm', 'providerId', 'frameCount']
  },
  {
    index: 129,
    name: 'manage_interactive_story',
    title: 'Manage interactive story',
    category: 'studio',
    group: 'studio',
    description: 'Manages interactive branching FMV story state: load presets, import from shots, BFS validate, simulate choices, or export playable HTML.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'presetId', 'story', 'choices', 'outputPath']
  },
  {
    index: 130,
    name: 'manage_sculta_3d',
    title: 'Manage Sculta 3D models',
    category: 'studio',
    group: 'studio',
    description: 'Lists Sculta-Pipe 3D modeling presets, probes external sculta CLI or compiles DSL into binary glTF 2.0 (.glb), and imports .glb assets.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'presetId', 'name', 'code', 'assetId', 'outputPath']
  },
  {
    index: 131,
    name: 'studio_shots_to_timeline',
    title: 'Send studio shots to timeline',
    category: 'studio',
    group: 'studio',
    description: 'Bridges AI Studio storyboard shots directly onto the DirectCut editing timeline in-process with lineage tracking (studio_shot_id/studio_take_id), markers, subtitles, and atomic Undo.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['action', 'shot_ids', 'video_track', 'audio_track', 'insert_at', 'add_markers', 'sync_subtitles', 'use_clean_stretch']
  },
  {
    index: 132,
    name: 'manage_localization',
    title: 'Manage multi-language localization',
    category: 'export',
    group: 'export',
    description: 'Manages multi-language subtitle & dubbing localization (zh-CN/en-US/ja-JP/ko-KR/es-ES): auto-init, edit, sync 48kHz voiceover, and export UTF-8 .srt bundle.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'locale', 'label', 'engine', 'voiceProfileBySpeaker', 'applyLipSync', 'dryRun', 'shotId', 'lines', 'speaker', 'translatedText', 'outputDir']
  },
  {
    index: 133,
    name: 'list_recent_projects',
    title: 'List recent projects & share manifest',
    category: 'export',
    group: 'export',
    description: 'Manages workspace recent_projects.json history and generates standardized Markdown + JSON platform share manifests.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'projectPath', 'name', 'shotCount', 'aspectRatio', 'outputPath', 'platformPreset']
  },
  {
    index: 134,
    name: 'manage_tela_workers',
    title: 'Manage Tela serve workers',
    category: 'workspace',
    group: 'system',
    description: 'Starts, stops, frees (/free) or lists persistent tela serve workers, and manages global model residency policy (set_residency: keep_resident / idle_timeout via native --idle-unload-seconds / unload_after_each batch-safe unloading / off), persisted to local tela.json modelResidency.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'workerId', 'preset', 'port', 'serveArgs', 'startFree', 'idleUnloadSeconds', 'allowLocalPaths', 'residencyMode', 'maxResidentSlots', 'idleSeconds', 'unloadGranularity']
  },
  {
    index: 135,
    name: 'manage_engine',
    title: 'Manage Tela AI engine & models',
    category: 'workspace',
    group: 'system',
    description: 'Inspects and manages external Tela AI engine & model packs (status/versions/install/activate/models/download/cancel/adopt/set_config) with mandatory user-confirmation gates for downloads > threshold or unaccepted third-party licenses.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'version', 'cuda_variant', 'include_w4a4', 'recipe', 'pack_ids', 'preset', 'tela_exe_path', 'model_dir', 'model_dirs', 'hf_mirror', 'hf_mirror_custom_url', 'hf_token', 'proxy_url', 'agent_confirm_threshold_gb', 'vram_tier_preset', 'spill_dir', 'vram_budget', 'video_vae_quant', 'auto_downscale_refs_1024', 'allow_low_vram_spectral', 'task_id', 'run_doctor', 'mode', 'kind', 'megapixels', 'frames', 'takes', 'steps', 'wall_sec', 'raw_error', 'lang']
  },
  {
    index: 136,
    name: 'manage_providers',
    title: 'Manage AI compute providers',
    category: 'studio',
    group: 'studio',
    description: 'Configures dual-track local/LAN/BYOK AI providers (tela_remote, openai_compatible, ollama_local, rest_video_async) with masked API keys and task routing.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'operation', 'command', 'profile', 'canvasId', 'name', 'prompt', 'model', 'mode', 'ratio', 'resolution', 'count', 'refs', 'dryRun', 'wait', 'creditCeiling', 'creditToken', 'submitId', 'resourceId', 'outputPath', 'kind', 'providerId', 'provider', 'routing', 'timeoutMs', 'policy', 'approval_id', 'approval_token', 'note', 'tool_name', 'duration_sec', 'candidates', 'chars']
  },
  {
    index: 137,
    name: 'manage_series_bible',
    title: 'Manage series asset bible',
    category: 'studio',
    group: 'studio',
    description: 'Manages cross-episode Series Bible assets (characters with wardrobes, voice profiles, scenes, props, optical style lock) with idempotent mount/sync.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'bibleId', 'title', 'genre', 'aspectRatio', 'visualStyleLock', 'characters', 'characterId', 'character', 'scenes', 'props', 'wardrobeOverrides', 'applyStyleLock', 'outputPath', 'bundleJson']
  },
  {
    index: 138,
    name: 'manage_agent_crew',
    title: 'Manage multi-agent crew desks, queue, inbox, memory & GPU mutex',
    category: 'workspace',
    group: 'system',
    description: 'Manages parallel local coding-agent crew desks with isolated ?draft= sandboxes, follow-up prompt queueing & merge-flush, CLI session resume, turn summary cards, unified Needs You inbox with inline reply continuation, dual-layer CREW_MEMORY.md (proposal/confirm), draft A/B comparison, pre-snapshot merge, and single-GPU serial mutex inspection.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'desk_id', 'desk_id_b', 'title', 'role', 'agent_id', 'model', 'isolation_mode', 'mcp_groups', 'prompt', 'queue_id', 'queue_if_busy', 'preset_id', 'dry_run', 'approved', 'reply_text', 'auto_continue', 'scope', 'entry', 'content', 'reason', 'proposal_id', 'save_snapshot', 'discard_loser_desk_id']
  },
  {
    index: 139,
    name: 'manage_director_notes',
    title: 'Manage visual frame-markup, shot & diff director annotations',
    category: 'workspace',
    group: 'system',
    description: 'Creates, lists, updates, dispatches, and resolves timestamped visual frame-markup (rect/ellipse/arrow + normalized ROI + persisted PNG), shot-card, or draft-diff director annotations with customizable PNG storage folder.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'note_id', 'note_ids', 'desk_id', 'status', 'anchor_kind', 'stage', 'timecode_sec', 'clip_id', 'track', 'shot_id', 'take_id', 'node_id', 'draft_token', 'comment', 'frame_data_url', 'annotations', 'roi', 'storage_dir']
  },
  {
    index: 140,
    name: 'timeline_generative_edit',
    title: 'Timeline in-place generative edit',
    category: 'studio',
    group: 'studio',
    description: 'Performs in-place generative timeline edits: bridge gaps (FL2VA), extend clips (I2VA), dub/retake ranges, apply generated takes with optional ripple in one Undo, and list ops.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'track', 'gap_time', 'left_clip_id', 'right_clip_id', 'clip_id', 'duration_sec', 'extend_sec', 'range_start', 'range_end', 'retake_mode', 'prompt', 'dialogue', 'speaker', 'candidates', 'ripple', 'dry_run', 'plan_only', 'shot_id', 'op_id', 'take_id', 'media_path']
  },
  {
    index: 141,
    name: 'build_website_sizzle',
    title: 'Build website sizzle reel',
    category: 'studio',
    group: 'studio',
    description: 'Extracts real product selling points from a public URL (SSRF-guarded) or offline HTML/claims, plans a 5-act sizzle storyboard, and optionally assembles a complete multi-track timeline cut.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'url', 'html', 'html_path', 'product_name', 'tagline', 'highlights', 'brand_color', 'screenshot_paths', 'bgm_path', 'bgm_asset_id', 'aspect_ratio', 'duration_sec', 'populate_studio', 'allow_loopback']
  },
  {
    index: 142,
    name: 'manage_music_studio',
    title: 'Manage Music Studio',
    category: 'audio',
    group: 'studio',
    description: 'Local music studio for composition, ABC scores, stems, karaoke, restoration, and regional PCM.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'install_dir', 'mcp_url', 'auto_pause_vram', 'title', 'style', 'style_spec', 'lyrics', 'abc', 'abc_after', 'events', 'keep_voice', 'overlap', 'keep_chords', 'voices', 'allow_tempo_change', 'instrumental', 'harmony', 'lora', 'input_path', 'out_dir', 'stem_engine', 'export_6stems', 'shot_ids', 'vocal_path', 'song_id', 'import_to_timeline', 'add_to_timeline', 'bind_to_shots', 'apply_captions', 'target_lufs', 'ceiling_dbtp', 'sample_rate', 'bit_depth', 'duration_sec', 'seed', 'mcp_tool', 'mcp_args', 'engine_preset', 'music_source', 'ace_backend', 'ace_variant', 'loop_depth', 'sampler_mode', 'steps', 'redo', 'keyscale', 'timesignature', 'synth_batch_size', 'acestep_mode', 'recipe_engine', 'recipe_model', 'confirm_install', 'align_engine', 'language', 'lrc_text', 'vad_snap', 'vad_threshold_db', 'write_mode', 'inspiration', 'target_line', 'item_kind', 'item_id', 'item_payload', 'delete_file', 'culture', 'scenes', 'target_duration_sec', 'output_path']
  },
  {
    index: 143,
    name: 'manage_voice_studio',
    title: 'Manage local Voice & Voiceprint Studio (VoxCPM2 48kHz, IndexTTS 2.5, Voice QC, Series Bible)',
    category: 'audio',
    group: 'studio',
    description: 'Zero-bundle local Voice & Voiceprint Studio combining VoxCPM2 (48kHz voice design & zero-shot cloning), IndexTTS 2.5 (persistent NDJSON worker with emotion vector/audio & polyphonic tts_text), natural Voice QC (cps/wpm, speaking ratio, median F0 anti-child guard), Series Bible voice binding, and stereo scene reverb.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'indextts_dir', 'voxcpm2_dir', 'auto_unload_vram', 'worker_idle_timeout_sec', 'default_engine', 'engine', 'speaker', 'text', 'tts_text', 'language', 'voice_description', 'prompt_wav_path', 'prompt_text', 'speaker_audio_path', 'emo_mode', 'emo_audio_prompt', 'emo_alpha', 'emo_vector', 'emo_text', 'duration_factor', 'cfg_value', 'inference_timesteps', 'target_gender', 'master_postprocess', 'reverb_preset', 'audio_path', 'duration_sec', 'shot_id', 'shot_ids', 'bible_id', 'character_id', 'character_name', 'tone_notes', 'median_f0_hz', 'bind_to_shot', 'trigger_lip_sync', 'add_to_timeline', 'out_wav_path', 'output_dir']
  },
  {
    index: 144,
    name: 'build_mv_pipeline',
    title: 'Automated MV beat-sync storyboard, vocal slicing & timeline assembly pipeline',
    category: 'studio',
    group: 'studio',
    description: 'Built-in agy-mv-studio MV skills (14 style mothers, 17 genres, 4 track mixes, GATE-01 routing, H3 5-mode prompt compiler & 6-gate QC), beat-locked storyboards from real detected beats/ABC/lyrics, clean BS-RoFormer vocal slicing, two-step 1344x768 rendering plans, 35mm Look auto-grading and intra-glyph karaoke bilingual captions.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'abc_score', 'lyrics', 'bpm', 'duration_sec', 'song_path', 'vocal_stem_path', 'lrc_text', 'storyboard', 'clip_paths', 'target_shot_count', 'aspect_ratio', 'style_preset', 'caption_style', 'transition_type', 'out_dir', 'sync_shots', 'dry_run', 'skill_key', 'genre_key', 'track_mix', 'render_tier', 'two_step_keyframes', 'use_real_beats', 'apply_film_look', 'subject_desc', 'allow_music_fallback']
  },
  {
    index: 145,
    name: 'forensic_qa_repair',
    title: '5-dimension forensic visual/audio QA audit & automated repair loop',
    category: 'studio',
    group: 'studio',
    description: 'Audits media files or project shots across 5 forensic dimensions (skin clip/oil gap, freeze ratio, cross-cut color drift, optical P5/P95/sat, lip-audio correlation + optional Voice QC) and runs bounded auto-repair loops with ReviewMemory safeguards.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'path', 'cut_times', 'expected_width', 'expected_height', 'expected_fps', 'target_lufs', 'skin_clip_max_pct', 'oil_gap_max', 'freeze_ratio_max_pct', 'cut_color_drift_max', 'target_score', 'max_rounds', 'voice_qc_lang', 'voice_qc_text', 'dry_run']
  },
  {
    index: 146,
    name: 'manage_fonts',
    title: 'Manage SIL OFL 1.1 open-source commercial CJK fonts & resumable downloads',
    category: 'workspace',
    group: 'system',
    description: 'Lists 15 verified SIL OFL 1.1 open-source commercial CJK fonts and 3 one-click font packs, scans system fonts for JP Source Han conflicts, downloads fonts via HTTP Range resume with mirror switching (official/gh-proxy/custom), manages download queues, imports local TTF/OTF/TTC files, and safely uninstalls managed fonts (available in Edit-Only mode).',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'font_id', 'pack_id', 'task_id', 'path', 'mirror', 'custom_base_url']
  },
  {
    index: 147,
    name: 'manage_extras_studio',
    title: 'Manage Extras Casting Studio (28 presets, 16MP 2x6 sheet, lossless crop & feathered patch)',
    category: 'studio',
    group: 'studio',
    description: 'Background-extras casting studio across 28 film/TV/commercial presets: two-layer lifelike prompt compilation with toxic-word sanitization, 16MP (5472x3072) 2x6 or 1x6+1x6 acting contact sheets, lossless single-cell cropping with <=1024px 16-aligned Ref2VA cards, bit-exact single-cell feathered patch-grid (PSNR=inf on untouched cells), M4 acting-pair safety guard, and V3 Ref2VA / V4 I2VA shot dispatch.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'preset_id', 'category', 'query', 'layout_mode', 'model', 'resolution', 'lifelike_skin', 'sunlit_default', 'style_ref_asset_id', 'name', 'prompt', 'extra_notes', 'sheet_path', 'sheet_asset_id', 'cells', 'cell_id', 'replace_description', 'target_cell_framing', 'patch_image_path', 'feather_px', 'inset_ratio', 'generate_ref2va_copy', 'auto_import', 'target_width', 'target_height', 'dispatch_mode', 'asset_ids', 'shot_id', 'shot_title', 'seed', 'steps', 'upscaler', 'merge_vertical_acting_column']
  },
  {
    index: 148,
    name: 'manage_delivery_pack',
    title: 'Blind review gate, vertical Chinese plaque overlay, dual clean/signed export & multi-ratio covers',
    category: 'export',
    group: 'export',
    description: 'Native local delivery & quality-gate engine: zero-context storyboard blind review (catching AI rhetorical questions & hollow filler), parameterized vertical Chinese title-plaque transparent PNG overlay, one-click dual clean/signed MP4 export from one editable .room/.dcut project, and automated 3:4 / 4:3 / 16:9 multi-ratio cover + 4-platform publish draft packaging.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'title', 'subtitle', 'text', 'shots', 'max_chars_per_shot', 'vertical_text', 'seal_text', 'signature_text', 'plaque_style', 'width', 'height', 'output_path', 'output_dir', 'outputDir', 'locales', 'dryRun', 'place_on_track', 'overlay_track', 'base_name', 'codec', 'quality', 'loudness', 'save_projects', 'hero_time_sec', 'ratios', 'tags', 'face_avoidance', 'cover_style', 'cover_subtitle_en', 'flashcard_layout', 'flashcard_times', 'flashcard_lines']
  },
  {
    index: 149,
    name: 'manage_consistency_lock',
    title: 'Manage canvas consistency lock',
    category: 'studio',
    group: 'studio',
    description: 'Reads, updates, clears, previews or lists presets for canvas consistencyLock. Applies style/palette prompts, per-shot characterBindings with wardrobe/referenceSetRevision, ordered turnaround references and Character/RefMod --refmod to downstream image/video renders. Preview returns resolvedBindings, referenceBudget (4-image limit) and legacyFallback; per-speaker locked voice IDs remain supported.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'locked', 'characterIds', 'stylePreset', 'palettePreset', 'stylePrompt', 'voiceBindings', 'characterPrompts', 'shotId', 'prompt', 'mode', 'speaker', 'imageModel', 'task']
  },
  {
    index: 150,
    name: 'manage_canvas_documents',
    title: 'Manage multi-canvas documents',
    category: 'studio',
    group: 'studio',
    description: 'Manages independent multi-canvas documents stored per project. The active document always lives in project.canvas (nodes, edges, revision); switching persists the current document and swaps in the target document with its own consistencyLock. New documents default to manual mode so autoSync does not overwrite them.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'docId', 'name', 'cloneCurrent', 'switchTo']
  },
  {
    index: 151,
    name: 'stitch_rough_cut',
    title: 'Stitch quick rough-cut sample',
    category: 'studio',
    group: 'studio',
    description: 'Deterministic local FFmpeg rough-cut stitch of shots with takes (no timeline round-trip needed): normalizes resolution/fps, concatenates clips with audio, loops and ducks optional BGM (default volume 0.25), generates SRT from shot dialogues and muxes mov_text subtitles plus sidecar .srt. Result mp4 is also registered into project assets for Media page visibility.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['shotIds', 'order', 'locale', 'includeAudio', 'bgmPath', 'bgmAssetId', 'bgmVolume', 'subtitles', 'width', 'height', 'fps', 'outPath']
  },
  {
    index: 152,
    name: 'manage_history_film',
    title: 'Manage historical film sources, schedule and pilot approval',
    category: 'studio',
    group: 'studio',
    description: 'Builds historical, legend and culture films with fact-source ledgers, AI/fictional disclosure, character introductions, narration/dialogue/silence schedules, real pilot take and transcript approval, plus regional score planning. Pilot approval is required before batch rendering when enabled.',
    readOnlyHint: false,
    requiredParams: ['action'],
    paramNames: ['action', 'bible', 'record', 'confirmApply', 'resetProject', 'shotId', 'takeId', 'transcript', 'approved', 'actualCostUsd', 'requirePilot']
  },
  {
    index: 153,
    name: 'apply_timeline_blueprint',
    title: 'Declarative atomic multi-track timeline blueprint + single-source export',
    category: 'timeline',
    group: 'edit',
    description: 'Atomically builds an entire multi-track project (project settings, media imports, V/A/SFX tracks with duck_under, clips, batch comedy/built-in SFX placements, bilingual captions with independent bilingual_style or ass_path) in one MCP call, optionally exporting MP4/MOV/WAV and saving editable .dcut/.room from the exact same timeline.',
    readOnlyHint: false,
    requiredParams: [],
    paramNames: ['reset_project', 'project', 'media', 'tracks', 'clips', 'sfx', 'captions', 'bgm_duck_db', 'save_projects', 'export']
  },
  {
    index: 154,
    name: 'align_script_to_audio',
    title: 'Forced-align known bilingual script to audio & auto-trim dialogue edges',
    category: 'ai',
    group: 'media',
    description: 'Aligns a known bilingual script (zero-typo exact text + optional translation) to timeline audio clips or an audio asset using local RMS/VAD speech-activity segmentation (with optional local Qwen3-ForcedAligner enhancement), locking phrase boundaries, writing editable bilingual captions, and optionally frame-trimming redundant head/tail silences with auto close_gaps.',
    readOnlyHint: false,
    requiredParams: ['script'],
    paramNames: ['clip_ids', 'asset_id', 'script', 'threshold_db', 'min_silence_ms', 'pad_head_ms', 'pad_tail_ms', 'auto_trim_edges', 'write_captions', 'bilingual_style', 'qwen_aligner_url']
  }
] as const

export const MCP_SSOT_TOOL_NAMES: readonly McpToolName[] = MCP_SSOT_TOOLS.map((tool) => tool.name)

export const MCP_SSOT_TOOL_MAP: Readonly<Record<string, McpSsotToolMeta>> = Object.fromEntries(
  MCP_SSOT_TOOLS.map((tool) => [tool.name, tool])
)

export const MCP_SSOT_TOOLS_BY_CATEGORY: Readonly<Record<McpToolCategory, readonly McpSsotToolMeta[]>> = {
  project: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'project'),
  media: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'media'),
  timeline: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'timeline'),
  titles_captions: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'titles_captions'),
  color: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'color'),
  effects: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'effects'),
  audio: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'audio'),
  ai: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'ai'),
  export: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'export'),
  workspace: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'workspace'),
  studio: MCP_SSOT_TOOLS.filter((tool) => tool.category === 'studio')
}

export const MCP_SSOT_TOOLS_BY_GROUP: Readonly<Record<McpToolGroup, readonly McpSsotToolMeta[]>> = {
  edit: MCP_SSOT_TOOLS.filter((tool) => tool.group === 'edit'),
  studio: MCP_SSOT_TOOLS.filter((tool) => tool.group === 'studio'),
  media: MCP_SSOT_TOOLS.filter((tool) => tool.group === 'media'),
  export: MCP_SSOT_TOOLS.filter((tool) => tool.group === 'export'),
  system: MCP_SSOT_TOOLS.filter((tool) => tool.group === 'system')
}

export const MCP_TOOL_ALIASES: readonly McpToolAliasMeta[] = [
  {
    oldName: 'batch_studio_ops',
    targetName: 'batch_edit',
    removeIn: 'v4.0.0',
    hint: 'Use batch_edit({operations:[...]}); supports mixed timeline and studio ops in one atomic Undo.'
  },
  {
    oldName: 'set_studio_ui',
    targetName: 'set_ui_state',
    removeIn: 'v4.0.0',
    hint: 'Use set_ui_state({stage, subview, studio_view_mode, selected_shot_id, ...}).'
  },
  {
    oldName: 'new_studio_project',
    targetName: 'new_project',
    removeIn: 'v4.0.0',
    hint: 'Use new_project({mode:"studio", title, template_id, ...}).'
  },
  {
    oldName: 'open_studio_project',
    targetName: 'open_project',
    removeIn: 'v4.0.0',
    hint: 'Use open_project({path, extract_dir}); auto-detects .dstudio/.dstudio.zip and .room/.dcut.'
  },
  {
    oldName: 'open_in_directcut',
    targetName: 'open_project',
    removeIn: 'v4.0.0',
    hint: 'DirectCut & DirectStudio are unified in-process; use open_project({path}) directly.'
  },
  {
    oldName: 'save_studio_project',
    targetName: 'save_project',
    removeIn: 'v4.0.0',
    hint: 'Use save_project({target:"studio", path, bundle, include_takes}).'
  },
  {
    oldName: 'export_rough_cut',
    targetName: 'export',
    removeIn: 'v4.0.0',
    hint: 'Use export({source:"storyboard", format:"video", output_path, ...}).'
  },
  {
    oldName: 'export_to_directcut',
    targetName: 'export',
    removeIn: 'v4.0.0',
    hint: 'Use export({source:"storyboard", format:"room"|"dcut", output_path}) or studio_shots_to_timeline.'
  },
  {
    oldName: 'verify_media_qa',
    targetName: 'verify_export_qa',
    removeIn: 'v4.0.0',
    hint: 'Use verify_export_qa({path|shot_id, max_av_drift_ms, check_decode_xerror:true}).'
  },
  {
    oldName: 'get_shot_contact_sheet',
    targetName: 'view_contact_sheet',
    removeIn: 'v4.0.0',
    hint: 'Use view_contact_sheet({source:"shot"|"continuity_strip", shot_id, ...}).'
  },
  {
    oldName: 'inspect_asset_frame',
    targetName: 'look_at_media',
    removeIn: 'v4.0.0',
    hint: 'Use look_at_media({asset_id|shot_id|path, time_sec, include_image, kitty_preview}).'
  },
  {
    oldName: 'manage_subtitles',
    targetName: 'import_export_captions',
    removeIn: 'v4.0.0',
    hint: 'Use import_export_captions({scope:"studio", action, cues, path, show_speaker_prefix}).'
  },
  {
    oldName: 'synthesize_voiceover',
    targetName: 'generate_speech',
    removeIn: 'v4.0.0',
    hint: 'Use generate_speech({action:"synthesize", engine:"indextts"|"voxcpm2"|"auto", text, speaker, shot_id}).'
  },
  {
    oldName: 'get_hardware_and_tela_status',
    targetName: 'manage_engine',
    removeIn: 'v4.0.0',
    hint: 'Use manage_engine({action:"status", run_doctor:true}).'
  }
] as const

export const MCP_TOOL_ALIAS_MAP: Readonly<Record<string, McpToolAliasMeta>> = Object.fromEntries(
  MCP_TOOL_ALIASES.map((alias) => [alias.oldName, alias])
)

export function isMcpSsotToolName(name: string): name is McpToolName {
  return Object.prototype.hasOwnProperty.call(MCP_SSOT_TOOL_MAP, name)
}

export function resolveMcpToolAlias(name: string): McpToolAliasMeta | undefined {
  return Object.prototype.hasOwnProperty.call(MCP_TOOL_ALIAS_MAP, name) ? MCP_TOOL_ALIAS_MAP[name] : undefined
}
