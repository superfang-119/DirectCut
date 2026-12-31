// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_templates.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <unordered_map>

#include "directcut/room_io.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_features.hpp"
#include "directstudio/studio_history_film.hpp"
#include "directstudio/studio_model.hpp"
#include "directstudio/studio_providers.hpp"
#include "directstudio/tela_runtime.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

std::string lower_str(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

std::string make_template_slug(const std::string& name, const std::string& fallback_id) {
    std::string out;
    for (unsigned char c : name) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
            out.push_back(static_cast<char>(std::tolower(c)));
        } else if (c == ' ' || c == '.') {
            if (!out.empty() && out.back() != '-') out.push_back('-');
        }
    }
    while (!out.empty() && (out.back() == '-' || out.back() == '_')) out.pop_back();
    if (out.empty()) {
        std::string fid;
        for (unsigned char c : fallback_id) {
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
                fid.push_back(static_cast<char>(std::tolower(c)));
            }
        }
        out = fid.empty() ? ("tpl-" + directcut::generate_uuid().substr(0, 8)) : fid;
    }
    if (out.size() > 48) out.resize(48);
    return out;
}

void write_atomic_tpl_file(const fs::path& dst, const std::string& content) {
    if (dst.has_parent_path()) {
        std::error_code ec;
        fs::create_directories(dst.parent_path(), ec);
    }
    const fs::path tmp = directcut::utf8_to_path(directcut::path_to_utf8(dst) + ".tmp");
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs.is_open()) {
            throw std::runtime_error("Cannot open template file for writing: " + directcut::path_to_utf8(dst));
        }
        ofs.write(content.data(), static_cast<std::streamsize>(content.size()));
        ofs.flush();
    }
    std::error_code ec;
    fs::rename(tmp, dst, ec);
    if (ec) {
        fs::remove(dst, ec);
        ec.clear();
        fs::rename(tmp, dst, ec);
    }
}

std::string read_tpl_file(const fs::path& p) {
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs.is_open()) return {};
    return std::string((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
}

StudioShot make_video_shot(
    const std::string& code,
    const std::string& title,
    ShotMode mode,
    const std::string& res,
    const std::string& ratio,
    double dur_sec,
    const std::string& prompt,
    const std::string& scene_tag = {},
    ShotCutToNext cut = {},
    const std::string& speaker = {},
    const std::string& dialogue = {}) {
    StudioShot s;
    s.id = directcut::generate_uuid();
    s.code = code;
    s.title = title;
    s.mode = mode;
    s.preferred_tier = QualityTier::BalancedLatentUp;
    s.video_resolution = res;
    s.video_aspect_ratio = ratio;
    const auto [w, h] = resolve_video_preset_dims(res, ratio);
    s.width = w;
    s.height = h;
    s.frames = frames_from_duration_sec(dur_sec, 24.0);
    s.fps = 24.0;
    s.steps = (mode == ShotMode::Ref2VA || mode == ShotMode::Motion2VA) ? 8 : 4;
    s.prompt = prompt;
    s.scene_tag = scene_tag;
    s.cut_to_next = std::move(cut);
    s.speaker = speaker;
    s.dialogue = dialogue;
    return s;
}

void populate_subtitles_and_canvas(StudioProject& p) {
    double cursor = 0.0;
    for (const auto& s : p.shots) {
        const double fps = s.fps > 0.0 ? s.fps : 24.0;
        const double dur = std::max(0.5, static_cast<double>(std::max(5, s.frames)) / fps);
        if (!s.dialogue.empty()) {
            StudioSubtitleCue c;
            c.id = directcut::generate_uuid();
            c.shot_id = s.id;
            c.speaker = s.speaker;
            c.text = s.dialogue;
            c.start_sec = std::round(cursor * 1000.0) / 1000.0;
            c.end_sec = std::round((cursor + dur) * 1000.0) / 1000.0;
            p.subtitles.push_back(std::move(c));
        }
        cursor += dur;
    }
    p.sanitize();
    StudioModel tmp(std::move(p));
    tmp.sync_canvas_from_project(true);
    p = tmp.project();
}

std::string infer_project_ratio(const StudioProject& p) {
    if (p.target_height > p.target_width) return "9:16";
    if (p.target_width == p.target_height) return "1:1";
    return "16:9";
}

std::string infer_project_res(const StudioProject& p) {
    if (!p.shots.empty() && !p.shots[0].video_resolution.empty()) {
        return p.shots[0].video_resolution;
    }
    const int min_dim = std::min(p.target_width, p.target_height);
    return (min_dim >= 720) ? "768p" : "544p";
}

} // namespace

nlohmann::json to_json(const StudioTemplateInfo& info) {
    return {
        {"id", info.id},
        {"name", info.name},
        {"category", info.category},
        {"aspectRatio", info.aspect_ratio},
        {"resolution", info.resolution},
        {"shotCount", info.shot_count},
        {"description", info.description},
        {"tags", info.tags},
        {"author", info.author},
        {"badge", info.badge},
        {"posterGradient", info.poster_gradient},
        {"posterAccent", info.poster_accent},
        {"posterTag", info.poster_tag},
        {"estTimeHint", info.est_time_hint},
        {"builtin", info.builtin},
        {"workflowHighlights", info.workflow_highlights},
        {"samplePremise", info.sample_premise},
        {"workflowRecipe", info.workflow_recipe}
    };
}

StudioTemplateInfo template_info_from_json(const nlohmann::json& j) {
    StudioTemplateInfo info;
    if (!j.is_object()) return info;
    info.id = j.value("id", "");
    info.name = j.value("name", "未命名模板");
    info.category = j.value("category", "custom");
    info.aspect_ratio = j.value("aspectRatio", "16:9");
    info.resolution = j.value("resolution", "544p");
    info.shot_count = j.value("shotCount", 0);
    info.description = j.value("description", "");
    if (j.contains("tags") && j.at("tags").is_array()) {
        info.tags = j.at("tags").get<std::vector<std::string>>();
    }
    info.author = j.value("author", "本地自定义");
    info.badge = j.value("badge", "自定义");
    info.poster_gradient = j.value("posterGradient", "linear-gradient(135deg, #1e293b 0%, #334155 60%, #0ea5e9 100%)");
    info.poster_accent = j.value("posterAccent", "#38bdf8");
    info.poster_tag = j.value("posterTag", "自定义模板");
    info.est_time_hint = j.value("estTimeHint", "约 3 分钟出片");
    info.builtin = j.value("builtin", false);
    if (j.contains("workflowHighlights") && j.at("workflowHighlights").is_array()) {
        info.workflow_highlights = j.at("workflowHighlights").get<std::vector<std::string>>();
    }
    info.sample_premise = j.value("samplePremise", "");
    if (j.contains("workflowRecipe")) info.workflow_recipe = j.at("workflowRecipe");
    return info;
}

namespace {

nlohmann::json make_workflow_recipe(
    const char* kind,
    nlohmann::json required_inputs,
    nlohmann::json steps,
    nlohmann::json duration_contract,
    nlohmann::json delivery_presets) {
    return {
        {"kind", kind},
        {"requiredInputs", std::move(required_inputs)},
        {"steps", std::move(steps)},
        {"durationContract", std::move(duration_contract)},
        {"deliveryPresets", std::move(delivery_presets)}
    };
}

void attach_workflow_recipes(std::vector<StudioTemplateInfo>& items) {
    for (auto& info : items) {
        if (info.id == "tpl_ecommerce_ugc_15s_9x16") {
            info.workflow_recipe = make_workflow_recipe("ugc_15s",
                {{{"id", "productImage"}, {"type", "image"}, {"required", true}}, {{"id", "presenterScript"}, {"type", "text"}, {"required", false}}},
                {"3s pain hook", "product macro", "lip-sync presenter", "CTA card and SRT"},
                {{"targetSec", 15.0}, {"fps", 24.0}, {"toleranceFrames", 1}}, {"9:16", "clean_mp4", "srt"});
        } else if (info.id == "tpl_luxury_product_hero_16x9") {
            info.workflow_recipe = make_workflow_recipe("product_hero",
                {{{"id", "productImage"}, {"type", "image"}, {"required", true}}, {{"id", "geometryLock"}, {"type", "boolean"}, {"required", true}}},
                {"studio hero", "macro texture", "multi-angle motion showcase", "geometry fidelity QA"},
                nlohmann::json::object(), {"hero_png", "macro_mp4", "product_manifest"});
        } else if (info.id == "tpl_game_pv_hybrid_16x9") {
            info.workflow_recipe = make_workflow_recipe("game_pv",
                {{{"id", "gameplayPaths"}, {"type", "media[]"}, {"required", false}}, {{"id", "aspectRatio"}, {"type", "string"}, {"required", true}}},
                {"gameplay selects", "AI cinematic cutaways", "character title cards", "hype narration SFX BGM"},
                nlohmann::json::object(), {"16:9", "9:16", "rough_cut", "caption_pack"});
        } else if (info.id == "tpl_guofeng_motion_comic_16x9") {
            info.workflow_recipe = make_workflow_recipe("anime_25d",
                {{{"id", "lineStyleLock"}, {"type", "text"}, {"required", true}}, {{"id", "heroPanelPath"}, {"type", "image"}, {"required", false}}},
                {"cel line lock", "hero panel upscale", "layered 2.5D parallax", "style drift audit"},
                nlohmann::json::object(), {"hero_panels", "motion_shots", "style_manifest"});
        } else if (info.id == "tpl_suspense_hook_duel_9x16") {
            info.workflow_recipe = make_workflow_recipe("action_choreography",
                {{{"id", "startFramePath"}, {"type", "image"}, {"required", true}}, {{"id", "endFramePath"}, {"type", "image"}, {"required", true}}, {{"id", "screenDirection"}, {"type", "string"}, {"required", true}}},
                {"start and end keyframes", "actor side and eyeline lock", "video extend", "punchy SFX cues"},
                nlohmann::json::object(), {"action_shots", "sfx_cues", "spatial_manifest"});
        } else if (info.id == "tpl_mv_stage") {
            info.workflow_recipe = make_workflow_recipe("music_mv",
                {{{"id", "bpm"}, {"type", "number"}, {"required", true}}, {{"id", "durationSec"}, {"type", "number"}, {"required", true}}, {{"id", "songPath"}, {"type", "audio"}, {"required", false}}},
                {"detect BPM and sections", "beat-aligned shots", "optional lip sync", "assemble rough cut"},
                {{"frameAligned", true}}, {"beat_storyboard", "rough_cut", "karaoke_srt"});
        } else if (info.id == "tpl_history_film_21x9") {
            info.workflow_recipe = make_workflow_recipe("history_film",
                {{{"id", "bibleJson"}, {"type", "text"}, {"required", true}},
                 {{"id", "targetDurationSec"}, {"type", "number"}, {"required", true}},
                 {{"id", "musicCulture"}, {"type", "text"}, {"required", true}},
                 {{"id", "requirePilotApproval"}, {"type", "boolean"}, {"required", false}}},
                {"fact ledger", "hook and character introductions", "narration/dialogue/silence schedule", "pilot approval", "regional PCM and delivery"},
                {{"minSec", 60.0}, {"maxSec", 600.0}}, {"21:9", "history_wav", "source_manifest", "srt"});
        }
    }
}

} // namespace

std::vector<StudioTemplateInfo> list_studio_templates() {
    std::vector<StudioTemplateInfo> items = {
        {
            "tpl_short_drama_9x16",
            "9:16 都市悬疑竖屏短剧 (3镜连戏)",
            "short-drama",
            "9:16",
            "544p",
            3,
            "开篇 3 秒钩子 + 同场正反打 action/reaction 连戏，适配竖屏短剧流快速验证。",
            {"9:16 竖屏", "连戏", "短剧钩子"},
            "DirectStudio 官方",
            "热门",
            "linear-gradient(135deg, #1b2838 0%, #3a4f6d 55%, #8b5e3c 100%)",
            "#f59e0b",
            "悬疑钩子 · 连戏",
            "约 2 分钟出片",
            true,
            {"开篇 3 秒天台钩子", "Action/Reaction 双向连戏编译器", "自动对白字幕轨同步"},
            "天台突发来电引出神秘信封交接，3 镜完成起承悬念。"
        },
        {
            "tpl_comic_16x9",
            "16:9 国风动画漫剧模板 (3镜)",
            "comic-drama",
            "16:9",
            "544p",
            3,
            "锐利工笔墨线 + 明亮日照长街与剑气动态，适合横屏国风动画漫剧。",
            {"16:9 横屏", "漫剧", "国风"},
            "DirectStudio 官方",
            "精选",
            "linear-gradient(135deg, #143638 0%, #2e6b62 55%, #d9a05b 100%)",
            "#34d399",
            "工笔墨线 · 漫剧",
            "约 2 分钟出片",
            true,
            {"晨光长街推镜定场", "拔剑蓄势动作衔接", "高速破风特写张力"},
            "晨雾石桥之上，青衣剑客一步拔剑破风迎战。"
        },
        {
            "tpl_mv_stage",
            "16:9 音乐舞台 MV 快切模板 (3镜)",
            "music-mv",
            "16:9",
            "768p",
            3,
            "低饱和莫兰迪舞台配独立 5000K 追光、反应切镜不断律动，1.5–3s 快切节奏。",
            {"MV 舞台", "快切", "768p"},
            "DirectStudio 官方",
            "768p 黄金画质",
            "linear-gradient(135deg, #1e293b 0%, #475569 55%, #6366f1 100%)",
            "#818cf8",
            "莫兰迪舞台 · 快切",
            "约 3 分钟出片",
            true,
            {"0.98MP 768p 高清舞台基线", "1.5–3s 律动切镜", "前景主唱+纵深伴舞构图"},
            "5000K 追光锁定主唱，副歌环绕推镜点燃现场。"
        },
        {
            "tpl_product_tvc",
            "9:16 商业产品广告模板 (3镜)",
            "commercial",
            "9:16",
            "768p",
            3,
            "清透日光棚拍开箱特写 + 手持产品口播节奏 + 质感收尾定格。",
            {"TVC 广告", "手持特写", "清透日光"},
            "DirectStudio 官方",
            "商业交付",
            "linear-gradient(135deg, #3b352d 0%, #8c7a64 55%, #e2d5c1 100%)",
            "#fbbf24",
            "日光棚拍 · 产品广告",
            "约 3 分钟出片",
            true,
            {"桌面微距质感开场", "UGC 手持自然互动", "极简定版焦距转换"},
            "银色金属相机在晨光橡木桌面上完成开箱与手持演示。"
        },
        {
            "tpl_motion2va_dance",
            "9:16 动作参考驱动 (Motion2VA) 模板",
            "motion-ref",
            "9:16",
            "544p",
            2,
            "OmniRef 0.25mp 与 Fun ControlNet 骨骼双路线动作复刻模板，可直接绑定参考舞蹈视频。",
            {"Motion2VA", "动作复刻", "ControlNet"},
            "DirectStudio 官方",
            "动作驱动",
            "linear-gradient(135deg, #1b1b3a 0%, #4a2c6b 55%, #ec4899 100%)",
            "#f472b6",
            "OmniRef + Canny 双引擎",
            "约 2 分钟出片",
            true,
            {"OmniRef 0.25mp 锁脸迁移", "Fun ControlNet 轮廓复刻", "RefCache DNA 身份锁定"},
            "一套参考舞蹈视频同时对比 OmniRef 与 ControlNet 双路线效果。"
        },
        {
            "tpl_ab_compare",
            "16:9 双规格对比评测模板 (2镜)",
            "ab-test",
            "16:9",
            "544p",
            2,
            "同一叙事提示词对比 T2VA 与 Ref2VA / 480p 与 768p 视觉与帧率表现。",
            {"A/B 对比", "评测", "16:9"},
            "DirectStudio 官方",
            "基准评测",
            "linear-gradient(135deg, #0f172a 0%, #1e40af 55%, #06b6d4 100%)",
            "#22d3ee",
            "同词双轨对比",
            "约 2 分钟出片",
            true,
            {"同提示词 544p vs 768p 对照", "支持 Take 横向滑杆盲测", "自动输出像素对比图"},
            "黄金时刻海滨公路航拍双规格清晰度与时序连贯性实测。"
        },
        {
            "tpl_period_romance_9x16",
            "9:16 古装权谋言情短剧 (4镜+3D庭院)",
            "short-drama",
            "9:16",
            "768p",
            4,
            "朱廊庭院晨光正反打 + 对白配音与字幕轨预设，内置 tang_courtyard 3D 机位调度。",
            {"古装言情", "9:16 竖屏", "3D 预设", "对白字幕"},
            "DirectStudio 原创",
            "新上线",
            "linear-gradient(135deg, #3b1725 0%, #7c2d3b 55%, #d4a373 100%)",
            "#fb7185",
            "朱廊庭院 · 4镜言情",
            "约 4 分钟出片",
            true,
            {"内置 tang_courtyard 3D 机位", "4 镜古风对峙情感递进", "完整中文对白与 SRT 字幕轨"},
            "晨露未散的朱漆长廊，密信重逢揭开十年旧约。"
        },
        {
            "tpl_scifi_noir_16x9",
            "16:9 轨道空间站科幻悬疑 (4镜+3D舱室)",
            "short-drama",
            "16:9",
            "768p",
            4,
            "冷调轨道观测舱内景连戏 + 警报光影变换 + 太空窗景纵深，内置 orbital_station 3D 预设。",
            {"科幻悬疑", "16:9 电影感", "3D 预设", "对白字幕"},
            "DirectStudio 原创",
            "电影感",
            "linear-gradient(135deg, #09111e 0%, #173a5e 55%, #38bdf8 100%)",
            "#38bdf8",
            "轨道观测舱 · 科幻剧",
            "约 4 分钟出片",
            true,
            {"内置 orbital_station 3D 场景", "主控室双人调度与正反打", "含科幻对白与环境声景提示"},
            "近地轨道观测舱捕获异常脉冲信号，领航员必须在三分钟内做出抉择。"
        },
        {
            "tpl_folklore_ink_16x9",
            "16:9 东方志怪水墨漫剧 (3镜)",
            "comic-drama",
            "16:9",
            "768p",
            3,
            "宣纸泼墨肌理 + 竹林灯笼微光 + 纸鹤化灵奇幻转场，兼顾国画留白与动态张力。",
            {"水墨志怪", "漫剧", "16:9 横屏"},
            "DirectStudio 原创",
            "国风美学",
            "linear-gradient(135deg, #1b2421 0%, #3a4f49 55%, #cbd5c0 100%)",
            "#a7f3d0",
            "宣纸泼墨 · 志怪",
            "约 3 分钟出片",
            true,
            {"水墨留白与纸面纤维质感", "竹林灯影Action连戏", "含旁白诗句字幕轨"},
            "暮色竹林提灯独行，一只朱砂折纸鹤振翅引路。"
        },
        {
            "tpl_kpop_multicam_16x9",
            "16:9 多机位偶像舞台打歌 MV (4镜+3D T台)",
            "music-mv",
            "16:9",
            "768p",
            4,
            "摇臂全景 + 前景主舞特写 + 侧面群舞纵深 + 终场定格，内置 kpop_runway 3D 机位预设。",
            {"多机位 MV", "偶像舞台", "3D 预设", "快切"},
            "DirectStudio 原创",
            "舞台旗舰",
            "linear-gradient(135deg, #1f1035 0%, #6d28d9 55%, #f43f5e 100%)",
            "#e879f9",
            "多机位 · T台打歌",
            "约 4 分钟出片",
            true,
            {"内置 kpop_runway 4 机位舞台", "1.5s–2.5s 强节拍快切", "主舞前景锁脸+后排纵深群舞"},
            "全景激光开启，主舞踏步走上玻璃 T 台完成高潮四机位轮切。"
        },
        {
            "tpl_pet_ip_comedy_9x16",
            "9:16 萌宠 IP 日常轻喜剧 (3镜)",
            "short-drama",
            "9:16",
            "544p",
            3,
            "阳光客厅里的拟人化萌宠偷吃翻车三连拍，自带搞笑旁白台词与快节奏反转字幕。",
            {"萌宠 IP", "轻喜剧", "9:16 竖屏"},
            "DirectStudio 原创",
            "爆款竖屏",
            "linear-gradient(135deg, #422006 0%, #b45309 55%, #fde68a 100%)",
            "#fcd34d",
            "萌宠反转 · 轻喜剧",
            "约 2 分钟出片",
            true,
            {"高亮度日光家居影调", "动作-反应喜剧切镜", "自带槽点旁白与 SRT 字幕"},
            "橘猫趁主人倒水企图偷走桌面小鱼干，结果被自动相机抓个正着。"
        },
        {
            "tpl_action_camera_tvc_16x9",
            "16:9 极限运动相机商业广告 (3镜)",
            "commercial",
            "16:9",
            "768p",
            3,
            "山地骑行第一视角穿梭 + 飞跃慢镜水花 + 品牌质感定版，突出高速动态与广角张力。",
            {"运动 TVC", "第一视角", "768p"},
            "DirectStudio 原创",
            "动感 TVC",
            "linear-gradient(135deg, #064e3b 0%, #0d9488 55%, #fef08a 100%)",
            "#2dd4bf",
            "FPV 穿梭 · 极限广告",
            "约 3 分钟出片",
            true,
            {"广角高动态速度感", "自然日光溪谷飞溅", "768p 原生高帧质感"},
            "黎明山林赛道疾驰，涉水飞跃后稳稳定格运动相机防抖镜头。"
        },
        {
            "tpl_talking_head_ugc_9x16",
            "9:16 口播评测与知识博主 UGC (3镜)",
            "commercial",
            "9:16",
            "768p",
            3,
            "书房自然窗光中景口播 + 切入桌面产品细节 B-Roll + 回到人物总结 CTA，适合口型对齐。",
            {"口播 UGC", "对嘴配音", "9:16 竖屏"},
            "DirectStudio 原创",
            "口播利器",
            "linear-gradient(135deg, #1e293b 0%, #334155 55%, #38bdf8 100%)",
            "#60a5fa",
            "A/B-Roll 口播结构",
            "约 3 分钟出片",
            true,
            {"A-Roll 口播 + B-Roll 插画穿插", "预置 3 段完整口播台词与字幕", "可直接触发 IndexTTS/SAPI 对嘴"},
            "创作者在明亮书桌前分享本地 AI 视频工作流的三条提效秘诀。"
        },
        {
            "tpl_viggle_character_swap_9x16",
            "9:16 Viggle-Remake 角色替换与动作迁移 (3镜)",
            "motion-ref",
            "9:16",
            "544p",
            3,
            "基于 Viggle-Remake NVFP4 (--pins 12) 一键替换原视频角色并保留光影动态，搭配 Ref2VA 定妆与收尾。",
            {"Viggle Swap", "NVFP4", "角色替换", "Motion2VA"},
            "DirectStudio 原创",
            "Viggle NVFP4",
            "linear-gradient(135deg, #311042 0%, #7e22ce 55%, #22d3ee 100%)",
            "#c084fc",
            "Viggle Swap · pins 12",
            "约 3 分钟出片",
            true,
            {"Viggle-Remake NVFP4 Swap", "--pins 12 时空锚点防漂移", "原视频动作+声场强制继承"},
            "将原创角色卡无缝替换进参考舞蹈/剧情视频并保持服饰与光影一致性。"
        },
        {
            "tpl_stage3d_blocking_16x9",
            "16:9 3D 导演台走位机位预设工程 (3镜)",
            "director3d",
            "16:9",
            "768p",
            3,
            "专为 3D 导演台打造的双人对峙调度工程，内置 rooftop_noir 三机位与道具布局。",
            {"3D 导演台", "机位调度", "rooftop_noir"},
            "DirectStudio 原创",
            "3D 协同",
            "linear-gradient(135deg, #111827 0%, #1f2937 55%, #f97316 100%)",
            "#fb923c",
            "三机位调度 · 3D 场景",
            "约 3 分钟出片",
            true,
            {"内置 3 机位 3D 走位图 (主镜/特写/过肩)", "支持取景器一键截帧绑首帧", "自动同步 H3 空间构图提示词"},
            "天台双人走位，机位 1 远景定场，机位 2 近景台词，机位 3 过肩反应。"
        },
        {
            "tpl_multi_ep_trailer_9x16",
            "9:16 连载短剧高燃预告片 (4镜)",
            "short-drama",
            "9:16",
            "768p",
            4,
            "四场跨时空高能快切 + 强冲突台词钩子 + 悬念定格片尾，适合多集预告与投流测试。",
            {"高燃预告", "多场景快切", "9:16 竖屏", "对白字幕"},
            "DirectStudio 原创",
            "预告片模板",
            "linear-gradient(135deg, #2b0b18 0%, #991b1b 55%, #f59e0b 100%)",
            "#f87171",
            "4镜跨景 · 强钩子预告",
            "约 4 分钟出片",
            true,
            {"4 组跨时空高反差分镜", "强冲突台词与字幕同步", "适配 9:16 信息流投流首帧"},
            "雨夜归来、档案解密、霓虹追击、天台亮牌四连击预告。"
        },
        {
            "tpl_viggle_scene_edit_16x9",
            "16:9 Viggle-Remake 视频重绘与换景 (3镜)",
            "motion-ref",
            "16:9",
            "768p",
            3,
            "基于 viggle-remake-edit-nvfp4 原视频直改装扮、背景与时代氛围，保持主体运动轨迹不变。",
            {"Viggle Edit", "NVFP4", "视频换景", "16:9"},
            "DirectStudio 原创",
            "Viggle Edit",
            "linear-gradient(135deg, #0f172a 0%, #0e7490 55%, #22d3ee 100%)",
            "#22d3ee",
            "Viggle Edit · 实拍重绘",
            "约 3 分钟出片",
            true,
            {"Viggle-Remake Edit NVFP4", "保留原片节奏改写服饰与光景", "支持 0.38MP–0.5MP 精细重绘"},
            "将现代街头实拍人物一键重绘为未来赛博或古风廊道场景。"
        },
        {
            "tpl_pih3_768_to_1080_fast",
            "16:9 pi-H3 1.5 极速 768p → 1080p 两段母带 (3镜)",
            "ab-test",
            "16:9",
            "768p",
            3,
            "非蒸馏底模 + pi-H3 1.5 4步 DWD Adapter 直出 768p 后自动串联 SeedVR2 7B (:x1.43:lab) 直出 1080p。",
            {"pi-H3 1.5", "SeedVR2 7B", "两段1080p", "4步极速"},
            "DirectStudio 原创",
            "pi-H3 1.5",
            "linear-gradient(135deg, #172554 0%, #2563eb 55%, #38bdf8 100%)",
            "#60a5fa",
            "pi-H3 1.5 + SeedVR2 7B",
            "约 2 分钟 1080p",
            true,
            {"pi_h3_1_5_4step_dwd_adapter 无痘坑直出", "自动两段式 SeedVR2 7B lab 锁色 1080p", "16:9 电影级近景与台词字幕"},
            "3 镜剧情近景以 4 步 pi-H3 1.5 极速生成并自动升格为 1080p 零偏色母带。"
        },
        {
            "tpl_ecommerce_ugc_15s_9x16",
            "9:16 电商爆款 15 秒 UGC 带货广告 (4镜)",
            "commercial",
            "9:16",
            "768p",
            4,
            "3 秒痛点钩子 + 产品微距质感 + 真实光感口播 + 行动号召收尾，15 秒转化结构。",
            {"电商UGC", "9:16 竖屏", "带货广告", "15秒"},
            "DirectCut 官方",
            "高转化",
            "linear-gradient(135deg, #0f172a 0%, #be123c 55%, #fb7185 100%)",
            "#fb7185",
            "UGC 15s · 转化结构",
            "约 2 分钟出片",
            true,
            {"3 秒痛点开场留人", "产品材质微距特写", "口播演示与清晰收尾"},
            "桌面晨光场景中展示便携咖啡机：开篇困扰 -> 一键萃取微距 -> 试用微笑 -> 行动号召。"
        },
        {
            "tpl_game_pv_hybrid_16x9",
            "16:9 游戏 PV 实录混剪预告片 (4镜)",
            "music-mv",
            "16:9",
            "768p",
            4,
            "世界观广角定场 + 角色亮相卡 + 高燃动感切镜 + 标题定格收束，适配新游宣发。",
            {"游戏PV", "16:9 横屏", "宣发预告", "混剪"},
            "DirectCut 官方",
            "高燃 PV",
            "linear-gradient(135deg, #0c1220 0%, #3730a3 55%, #38bdf8 100%)",
            "#38bdf8",
            "世界观 + 动作高燃",
            "约 3 分钟出片",
            true,
            {"开篇云海城邦定场", "主角兵器亮相近景", "高速穿梭节奏卡点"},
            "浮空城邦黎明时分，年轻机械师启动能源核心冲入云层展开高速追逐。"
        },
        {
            "tpl_suspense_hook_duel_9x16",
            "9:16 双人审讯悬疑反转短剧 (4镜)",
            "short-drama",
            "9:16",
            "768p",
            4,
            "强因果正反打对峙 + 证据特写反转 + 呼吸停顿，突出微表情张力与眼神戏。",
            {"悬疑反转", "正反打", "9:16 竖屏", "审讯"},
            "DirectCut 官方",
            "强反转",
            "linear-gradient(135deg, #111827 0%, #334155 55%, #f59e0b 100%)",
            "#fbbf24",
            "对峙连戏 · 强反转",
            "约 3 分钟出片",
            true,
            {"冷静双人视线对峙", "桌面物证推近特写", "末镜眼神骤变反转"},
            "明亮玻璃会议室内，法务总监推过封存优盘，两人三回合拆穿伪证。"
        },
        {
            "tpl_guofeng_motion_comic_16x9",
            "16:9 国风工笔动态漫剧 (4镜)",
            "comic-drama",
            "16:9",
            "768p",
            4,
            "清朗青绿山水 + 利落黑线勾边 + 2.5D 景深视差运镜，保持统一手绘线稿质感。",
            {"国风漫剧", "工笔线稿", "16:9 横屏", "2.5D"},
            "DirectCut 官方",
            "新国风",
            "linear-gradient(135deg, #064e3b 0%, #0f766e 55%, #eab308 100%)",
            "#2dd4bf",
            "青绿山水 · 动态漫",
            "约 2 分钟出片",
            true,
            {"青绿山水视差推镜", "衣袂飘动柔和动态", "朱印落款收尾定格"},
            "晨雾笼罩江南石桥，少年携古卷乘乌篷船穿过荷塘奔赴书院。"
        },
        {
            "tpl_multilang_knowledge_host_9x16",
            "9:16 多语言知识科普主播 (3镜)",
            "commercial",
            "9:16",
            "768p",
            3,
            "明快演播室口播主位 + 图表切镜 + 结论卡收束，支持一键多语本地化翻译配音。",
            {"知识科普", "多语言", "数字人口播", "9:16"},
            "DirectCut 官方",
            "出海必备",
            "linear-gradient(135deg, #1e1b4b 0%, #2563eb 55%, #10b981 100%)",
            "#34d399",
            "科普口播 · 多语",
            "约 2 分钟出片",
            true,
            {"标准主位 50mm 人像", "中景切入数据图解", "适配多语字幕配音"},
            "极简浅灰演播室内，科技主播用 3 句话讲清本地 GPU 推理加速原理。"
        },
        {
            "tpl_luxury_product_hero_16x9",
            "16:9 奢品级工业产品主视觉 (3镜)",
            "commercial",
            "16:9",
            "768p",
            3,
            "柔光棚拍轮廓勾边 + 材质微距缓慢推镜 + 极简建筑感底座定格，凸显几何精度。",
            {"奢品广告", "产品主视觉", "微距", "16:9"},
            "DirectCut 官方",
            "棚拍质感",
            "linear-gradient(135deg, #18181b 0%, #3f3f46 55%, #d4af37 100%)",
            "#eab308",
            "工业微距 · 主视觉",
            "约 2 分钟出片",
            true,
            {"柔光箱精密轮廓光", "金属拉丝微距滑轨", "极简石材陈列定格"},
            "浅米色石材展台上展示钛金属腕表，光线缓慢扫过表盘与拉丝表耳。"
        },
        {
            "tpl_lifelike_ccd_night_reel_9x16",
            "9:16 复古 CCD 夜场活人感短视频 (4镜)",
            "short-drama",
            "9:16",
            "768p",
            4,
            "居酒屋暖光 -> 凌晨空地铁 -> 电梯镜面直闪 -> 夏夜天台仙女棒；零动态腮红词、零 BGM 污染，直推时间轴叠 directcut.lifelike-optical。",
            {"活人感", "复古CCD", "夜场直闪", "9:16"},
            "DirectCut 官方",
            "爆款实证",
            "linear-gradient(135deg, #12151c 0%, #6d1f2e 55%, #f59e0b 100%)",
            "#fb923c",
            "夜场CCD · 活人感",
            "约 3 分钟出片",
            true,
            {"三层微表情肌肉动作", "零动态腮红与零 BGM 污染", "配套 lifelike-optical WGSL 后期包"},
            "4 个高情绪都市深夜场景（居酒屋/空地铁/电梯直闪/天台仙女棒），每镜 3 秒自然抬眸与呼吸微动。"
        },
        {
            "tpl_history_film_21x9",
            "21:9 历史电影 · 史实与试镜工作流 (6镜)",
            "history",
            "21:9",
            "768p",
            6,
            "史实来源与虚构声明先行，人物介绍和因果排期，单镜批准后批量，配套地域程序化 WAV。",
            {"历史电影", "史实来源", "角色对白", "地域配乐"},
            "DirectCut 官方",
            "史实制片",
            "linear-gradient(135deg, #18181b 0%, #513a1f 55%, #b58a4a 100%)",
            "#d4af37",
            "史实来源 · 试镜批准",
            "60–600 秒可审计排期",
            true,
            {"史实来源与虚构声明", "旁白／对白／留白排期", "试镜批准后批量", "地域程序化 WAV"},
            "一场风暴中的归乡与认错，先审事实与人物关系，再批准试镜后批量。"
        },
        {
            "tpl_lifelike_microexpr_4pack_9x16",
            "9:16 活人感 3 秒微表情 4 联模板 (4镜)",
            "ab-test",
            "9:16",
            "768p",
            4,
            "锁定静止 85mm 柔和侧窗光特写：叹息 / 害羞(无腮红安全版) / 心动 / 娇嗔，验证眼神先到、嘴角后到与呼吸贯穿尾帧。",
            {"微表情", "活人感", "三层动作", "9:16"},
            "DirectCut 官方",
            "零腮红坑",
            "linear-gradient(135deg, #1f2937 0%, #4b5563 55%, #9ca3af 100%)",
            "#60a5fa",
            "微表情 · 演技验证",
            "约 2 分钟出片",
            true,
            {"眼神->嘴角->呼吸三层结构", "剔除动态 peach flush 贴纸坑", "纯室内环境音 non_diegetic_music: N/A"},
            "同一张 24 岁侧窗光特写母卡，连续演绎 4 段 3 秒克制微表情。"
        }
    };
    attach_workflow_recipes(items);
    return items;
}

nlohmann::json validate_studio_workflow(
    const std::string& template_id,
    const nlohmann::json& workflow_inputs) {
    const auto items = list_studio_templates();
    const auto it = std::find_if(items.begin(), items.end(), [&](const auto& info) { return lower_str(info.id) == lower_str(template_id); });
    if (it == items.end()) return {{"ok", false}, {"errors", nlohmann::json::array({{{"code", "unknown_template"}, {"templateId", template_id}}})}};
    return validate_studio_workflow_info(*it, workflow_inputs);
}

nlohmann::json validate_studio_workflow_info(
    const StudioTemplateInfo& info,
    const nlohmann::json& workflow_inputs) {
    nlohmann::json errors = nlohmann::json::array();
    nlohmann::json warnings = nlohmann::json::array();
    const auto& recipe = info.workflow_recipe;
    if (recipe.is_null()) return {{"ok", true}, {"errors", std::move(errors)}, {"warnings", std::move(warnings)}, {"workflowRecipe", nullptr}};
    for (const auto& input : recipe.at("requiredInputs")) {
        const std::string id = input.value("id", "");
        const bool required = input.value("required", false);
        const bool present = workflow_inputs.is_object() && workflow_inputs.contains(id) && !workflow_inputs.at(id).is_null();
        bool nonempty = present;
        if (present && workflow_inputs.at(id).is_string()) nonempty = !workflow_inputs.at(id).get<std::string>().empty();
        if (present && workflow_inputs.at(id).is_array()) nonempty = !workflow_inputs.at(id).empty();
        if (present && workflow_inputs.at(id).is_boolean() && id == "geometryLock") nonempty = workflow_inputs.at(id).get<bool>();
        if (required && !nonempty) {
            std::string code = "missing_required_input";
            if (id == "productImage") code = "missing_product_image";
            else if (id == "lineStyleLock") code = "missing_line_style_lock";
            else if (id == "startFramePath" || id == "endFramePath" || id == "screenDirection") code = "missing_action_spatial_contract";
            errors.push_back({{"code", code}, {"inputId", id}});
        }
    }
    const std::string kind = recipe.value("kind", "");
    if (kind == "ugc_15s") {
        const double duration = workflow_inputs.value("durationSec", 15.0);
        const double fps = recipe.at("durationContract").value("fps", 24.0);
        if (std::abs(duration - 15.0) > 1.0 / fps) errors.push_back({{"code", "duration_mismatch"}, {"expectedSec", 15.0}, {"actualSec", duration}});
    }
    if (kind == "game_pv" && (!workflow_inputs.contains("gameplayPaths") || workflow_inputs.at("gameplayPaths").empty())) {
        warnings.push_back({{"code", "ai_only_mode"}, {"message", "No gameplay captures supplied; AI-only trailer mode."}});
    }
    if (kind == "music_mv" && (workflow_inputs.value("bpm", 0.0) <= 0.0 || workflow_inputs.value("durationSec", 0.0) <= 0.0)) {
        errors.push_back({{"code", "invalid_music_timing"}, {"bpm", workflow_inputs.value("bpm", 0.0)}, {"durationSec", workflow_inputs.value("durationSec", 0.0)}});
    }
    if (kind == "history_film") {
        try {
            auto bible = nlohmann::json::parse(workflow_inputs.at("bibleJson").get<std::string>());
            bible["targetDurationSec"] = workflow_inputs.at("targetDurationSec").get<double>();
            bible["musicCulture"] = workflow_inputs.at("musicCulture").get<std::string>();
            if (workflow_inputs.contains("requirePilotApproval")) bible["requirePilotApproval"] = workflow_inputs.at("requirePilotApproval").get<bool>();
            const auto audit = audit_history_film(bible, false);
            for (const auto& finding : audit.findings) {
                if (finding.severity == "error") errors.push_back({{"code", finding.code}, {"sceneId", finding.sceneId}});
            }
            const std::string culture = bible.at("musicCulture").get<std::string>();
            if (culture != "jawa" && culture != "sunda" && culture != "minang") errors.push_back({{"code", "invalid_music_culture"}});
        } catch (const std::exception&) {
            errors.push_back({{"code", "invalid_history_bible"}});
        }
    }
    return {
        {"ok", errors.empty()},
        {"errors", std::move(errors)},
        {"warnings", std::move(warnings)},
        {"workflowRecipe", recipe},
        {"durationSec", workflow_inputs.value("durationSec", 0.0)}
    };
}

void apply_studio_workflow_recipe(
    StudioProject& project,
    const StudioTemplateInfo& info,
    const nlohmann::json& workflow_inputs) {
    if (info.workflow_recipe.is_null()) return;
    if (info.workflow_recipe.at("kind") == "history_film") {
        try {
            auto bible = nlohmann::json::parse(workflow_inputs.at("bibleJson").get<std::string>());
            bible["targetDurationSec"] = workflow_inputs.at("targetDurationSec").get<double>();
            bible["musicCulture"] = workflow_inputs.at("musicCulture").get<std::string>();
            if (workflow_inputs.contains("requirePilotApproval")) bible["requirePilotApproval"] = workflow_inputs.at("requirePilotApproval").get<bool>();
            std::string error;
            if (!apply_history_bible_to_project(project, bible, true, error)) return;
        } catch (const std::exception&) {
            return;
        }
    }
    project.extra_fields["workflowRecipe"] = info.workflow_recipe;
    project.extra_fields["workflowInputs"] = workflow_inputs;
    for (auto& shot : project.shots) {
        if (!shot.extra_fields.is_object()) shot.extra_fields = nlohmann::json::object();
        shot.extra_fields["workflowConstraints"] = {
            {"kind", info.workflow_recipe.at("kind")},
            {"durationContract", info.workflow_recipe.at("durationContract")},
            {"inputs", workflow_inputs}
        };
    }
}

std::optional<StudioProject> instantiate_studio_template(
    const std::string& template_id,
    const std::string& project_name) {
    const std::string k = lower_str(template_id);
    StudioProject p = StudioProject::make_default(project_name);

    if (k == "tpl_short_drama_9x16") {
        if (project_name.empty()) p.name = "9:16 都市悬疑竖屏短剧";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("rooftop_noir");
        p.shots.push_back(make_video_shot(
            "S01", "天台来电 · 开场钩子", ShotMode::T2VA, "544p", "9:16", 3.0,
            "Vertical 9:16 sunlit rooftop terrace over a modern skyline, crisp morning daylight at 5600K, East Asian man in tailored charcoal coat raises a ringing phone toward his ear with calm urgency, medium close-up, subtle wind lifting hair strands, 35mm film texture, natural matte skin.",
            "SC01",
            {
                "action",
                "Right hand brings smartphone firmly to ear while eyes turn left toward stairwell door",
                "Tighter close-up on his jaw and phone held to right ear, city skyline soft behind shoulder",
                "charcoal coat collar and matte black phone in right hand"
            },
            "林风", "三分钟内离开大楼？你现在在哪？"));
        p.shots.push_back(make_video_shot(
            "S02", "回头锁定 · 同场反转", ShotMode::T2VA, "544p", "9:16", 3.0,
            "Vertical 9:16 continuous rooftop confrontation, East Asian man lowers phone slightly and locks eyes on someone stepping out from the stairwell door, crisp natural daylight, shallow depth of field, medium shot, quiet rooftop breeze ambiance.",
            "SC01",
            {
                "reaction",
                "Man lowers phone to chest level while maintaining direct eye contact toward stairwell entrance",
                "Reverse over-shoulder angle onto young woman in crisp beige trench coat holding a sealed envelope",
                "concrete rooftop parapet and sunlit glass skyline backdrop"
            },
            "林风", "门后面的人，是你。"));
        p.shots.push_back(make_video_shot(
            "S03", "交锋递信 · 悬念定格", ShotMode::T2VA, "544p", "9:16", 3.0,
            "Vertical 9:16 reverse shot, East Asian woman in clean beige trench coat extends a sealed cream envelope forward with composed expression, bright soft daylight, 50mm lens portrait framing, clean rooftop parapet behind her.",
            "SC01",
            {},
            "苏晚", "打开看看，真正的幕后人就在楼下。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_comic_16x9") {
        if (project_name.empty()) p.name = "16:9 国风动画漫剧";
        p.target_width = 1920;
        p.target_height = 1088;
        p.shots.push_back(make_video_shot(
            "S01", "晨钟长街 · 远景定场", ShotMode::T2VA, "544p", "16:9", 3.0,
            "16:9 high-craft Chinese animated film frame, crisp ink linework and soft painted skies, golden dawn sunbeams illuminating curved timber eaves over a quiet stone bridge, swallows gliding across clear air, gentle wind fluttering silk banners.",
            "SC_GATE",
            {
                "action",
                "Camera glides forward down the stone bridge toward a lone traveler in indigo robe",
                "Medium shot on the stone bridge from behind traveler's left shoulder",
                "stone bridge balustrade and fluttering cyan silk banner"
            }));
        p.shots.push_back(make_video_shot(
            "S02", "长剑出鞘 · 中景蓄势", ShotMode::T2VA, "544p", "16:9", 3.0,
            "16:9 Chinese donghua action beat, young swordsman in clean indigo tunic halts mid-bridge, right thumb slides bronze sword guard three inches clear of scabbard, drifting willow leaves swirling around boots, luminous morning light.",
            "SC_GATE"));
        p.shots.push_back(make_video_shot(
            "S03", "破风一击 · 动态特写", ShotMode::T2VA, "544p", "16:9", 2.0,
            "16:9 dynamic animated close-up, keen sword blade catches warm sunrise gleam as wind ripples sleeves cleanly across frame, decisive gaze locked forward, crisp brush ink contour.",
            "SC_GATE"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_mv_stage") {
        if (project_name.empty()) p.name = "16:9 音乐舞台 MV";
        p.target_width = 1920;
        p.target_height = 1088;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("kpop_runway");
        p.shots.push_back(make_video_shot(
            "S01", "追光入歌 · 前景特写", ShotMode::T2VA, "768p", "16:9", 2.0,
            "16:9 cinema concert stage in muted sage and slate blue Morandi tones, independent 5000K top followspot on lead singer in foreground medium close-up holding vintage chrome microphone, dancers blurred in soft background depth, clean matte skin, calm rhythmic sway.",
            "SC_STAGE"));
        p.shots.push_back(make_video_shot(
            "S02", "副歌纵深 · 环绕推镜", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 smooth orbiting stage dolly shot, lead vocalist steps forward onto illuminated glass floor cue while band silhouettes play clearly behind in warm amber and slate haze, expressive hand phrasing in rhythm, crisp concert acoustics.",
            "SC_STAGE"));
        p.shots.push_back(make_video_shot(
            "S03", "尾奏余韵 · 广角定格", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 wide concert stage pullback, soft spotlight beam holds vocalist center frame as stage fog settles smoothly around monitor wedges, natural cinema color grading.",
            "SC_STAGE"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_product_tvc") {
        if (project_name.empty()) p.name = "9:16 商业产品广告";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("studio_portrait");
        p.shots.push_back(make_video_shot(
            "S01", "桌面特写 · 开场质感", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 commercial tabletop macro dolly-in, brushed anodized aluminum camera body resting on warm oak workbench beside soft window curtains, clean morning sunlight at 5500K casting gentle shadows, crisp dust-free texture.",
            "SC_STUDIO"));
        p.shots.push_back(make_video_shot(
            "S02", "手持演示 · 真人开麦", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 lifestyle UGC framing, cheerful creator in bright sunlit Scandinavian studio lifts the compact silver camera toward eye level with natural hand motion, matte natural skin tone, clean 50mm lens depth.",
            "SC_STUDIO"));
        p.shots.push_back(make_video_shot(
            "S03", "产品定版 · 优雅收尾", ShotMode::T2VA, "768p", "9:16", 2.0,
            "Vertical 9:16 clean studio hero frame, silver camera placed smoothly beside ceramic coffee cup in soft diffused window light, subtle lens focus rack from mug foreground to crisp engraved metal dial.",
            "SC_STUDIO"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_motion2va_dance") {
        if (project_name.empty()) p.name = "9:16 动作参考驱动 (Motion2VA)";
        p.target_width = 1088;
        p.target_height = 1920;
        StudioShot s1 = make_video_shot(
            "S01", "OmniRef 动作迁移 · 主镜", ShotMode::Motion2VA, "544p", "9:16", 3.0,
            "Vertical 9:16 sunlit dance rehearsal loft with light oak floor and tall north windows, dancer in clean white hoodie and sage track pants reproduces the reference choreography smoothly, crisp fabric motion and steady facial identity.",
            "SC_DANCE");
        s1.motion_engine = "omniref_motion";
        s1.motion_audio_mode = "forced";
        s1.ref_cache_dna = true;
        StudioShot s2 = make_video_shot(
            "S02", "Fun ControlNet 轮廓复刻 · 对照", ShotMode::Motion2VA, "544p", "9:16", 3.0,
            "Vertical 9:16 minimalist gallery studio, dancer in warm sand linen jacket performs crisp rhythmic arm isolation matching reference motion contour, natural 5600K daylight, clean background depth.",
            "SC_DANCE");
        s2.motion_engine = "controlnet_canny";
        s2.motion_strength = 0.90;
        s2.motion_end_pct = 0.65;
        s2.motion_audio_mode = "generate";
        p.shots = {std::move(s1), std::move(s2)};
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_ab_compare") {
        if (project_name.empty()) p.name = "16:9 双规格对比评测";
        p.target_width = 1920;
        p.target_height = 1088;
        p.shots.push_back(make_video_shot(
            "A01", "基线 544p · 4步快速预览", ShotMode::T2VA, "544p", "16:9", 3.0,
            "16:9 coastal highway at warm golden sunrise, gentle ocean mist rolling along dark cliffs as a silver coupe glides smoothly along the bend, aerial drone tracking shot, clean 35mm cinema tone.",
            "SC_AB"));
        p.shots.push_back(make_video_shot(
            "B01", "高清 768p · 5秒延展对照", ShotMode::T2VA, "768p", "16:9", 5.0,
            "16:9 coastal highway at warm golden sunrise, gentle ocean mist rolling along dark cliffs as a silver coupe glides smoothly along the bend, aerial drone tracking shot, clean 35mm cinema tone.",
            "SC_AB"));
        p.shots.back().preferred_tier = QualityTier::Native1080p;
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_period_romance_9x16") {
        if (project_name.empty()) p.name = "9:16 古装权谋言情短剧";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("tang_courtyard");
        p.shots.push_back(make_video_shot(
            "S01", "朱廊晨露 · 玉佩静候", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 Tang-style vermilion timber corridor courtyard in warm golden morning sunbeams, young East Asian woman in pale celadon embroidered silk hanfu holding half a white jade pendant gently in her palm, medium close-up, soft courtyard breeze.",
            "SC_TANG",
            {"action", "She lowers her gaze to the jade pendant and hears footsteps along the stone path", "Wide courtyard shot as a figure enters through the moon gate", "vermilion timber pillar and sunlit stone steps"},
            "沈清", "十年了，这半枚玉佩你竟然还留着。"));
        p.shots.push_back(make_video_shot(
            "S02", "月洞门入画 · 故人重逢", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 Tang courtyard stone terrace, young East Asian nobleman in dark navy brocade robe walks briskly through the circular moon gate and stops three paces away, golden morning light across his calm determined face.",
            "SC_TANG",
            {"reaction", "He halts cleanly and locks eyes on her palm", "Over-shoulder close-up onto her lifting chin with composed poise", "warm morning courtyard stone balustrade"},
            "顾言", "当年的约定，我从未敢忘。"));
        p.shots.push_back(make_video_shot(
            "S03", "反打试探 · 暗流交锋", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 over-shoulder reverse portrait in sunlit Chinese corridor, woman in pale celadon silk steps half a pace closer with steady clear eyes, crisp hairpins catching warm rim light, shallow depth of field.",
            "SC_TANG",
            {"action", "She extends her palm smoothly forward", "Tight close-up of two jade halves uniting in soft sunlight", "celadon silk sleeve cuff and white jade pendant"},
            "沈清", "可城门今晚亥时就要封锁，你打算怎么带我走？"));
        p.shots.push_back(make_video_shot(
            "S04", "合璧定情 · 悬念落幕", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 intimate close-up on two hands bringing matching carved white jade halves cleanly together in warm morning light, delicate silk sleeves framing the stone balustrade, calm courtyard bird ambience.",
            "SC_TANG",
            {},
            "顾言", "信我一次，子时南门见。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_scifi_noir_16x9") {
        if (project_name.empty()) p.name = "16:9 轨道空间站科幻悬疑";
        p.target_width = 1920;
        p.target_height = 1088;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("orbital_station");
        p.shots.push_back(make_video_shot(
            "S01", "观测舱全景 · 地球晨昏线", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 sleek orbital space station observation deck, huge curved viewport revealing sunlit blue Earth horizon outside, East Asian female commander in dark charcoal flight jacket standing center frame, crisp cool cockpit lighting, 28mm anamorphic lens.",
            "SC_ORBIT",
            {"action", "Commander turns calmly toward the illuminated holographic console on her right", "Medium close-up of navigator leaning over pulsing cyan spectrum monitor", "curved metallic console rim and sunlit Earth glow"},
            "苏衡", "第三轨道频段刚才出现了0.4秒的异常脉冲。"));
        p.shots.push_back(make_video_shot(
            "S02", "频谱异动 · 呼号破译", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 orbital control room medium shot, young male navigator in slate grey tactical suit taps illuminated glass telemetry screen as crisp cyan waveform spikes steadily, clean natural skin tone under soft instrument bounce light.",
            "SC_ORBIT",
            {"reaction", "Navigator looks up sharply toward commander across console", "Close-up of commander narrowing eyes as cyan telemetry reflects softly on visor rim", "glowing cyan telemetry display"},
            "陆远", "指令长，这段加密呼号……是我们去年失联的七号舱。"));
        p.shots.push_back(make_video_shot(
            "S03", "指令下达 · 静默切换", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 close-up portrait inside orbital station, female commander leans toward microphone boom and speaks with calm authority, clean background bokeh of starlight and Earth horizon, crisp 50mm cinema prime look.",
            "SC_ORBIT",
            {"action", "Commander nods decisively toward ignition switch", "Tight close-up of gloved hand pressing illuminated amber confirmation key", "matte charcoal flight sleeve"},
            "苏衡", "切断对外广播，锁定反向坐标，我们只有三分钟窗口。"));
        p.shots.push_back(make_video_shot(
            "S04", "引擎响应 · 轨道变轨", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 wide exterior orbital view, clean silver modular space station fires crisp attitude thrusters smoothly above luminous blue Earth limb in clear orbital daylight, steady tracking shot.",
            "SC_ORBIT",
            {},
            "陆远", "变轨确认，正在切入目标轨道。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_folklore_ink_16x9") {
        if (project_name.empty()) p.name = "16:9 东方志怪水墨漫剧";
        p.target_width = 1920;
        p.target_height = 1088;
        p.shots.push_back(make_video_shot(
            "S01", "竹林提灯 · 雾径入画", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 Chinese ink-wash and mineral pigment animated cinema frame, young traveler in indigo cloak carrying warm amber paper lantern walks slowly along misty bamboo forest stone path, delicate ink brushstrokes on textured rice paper sky.",
            "SC_BAMBOO",
            {"action", "Traveler pauses beside mossy stone lantern and opens palm", "Close-up of crimson origami crane trembling gently inside cupped hands", "warm lantern glow on indigo sleeve"},
            "旅人", "雾起竹深处，唯有纸鹤认得归途。"));
        p.shots.push_back(make_video_shot(
            "S02", "朱砂纸鹤 · 振翅化灵", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 painterly Chinese animation close-up, delicate vermilion folded paper crane unfolds crisp wings smoothly in traveler's palm, glowing gently as ink-wash wind swirls pale golden dust upward into bamboo canopy.",
            "SC_BAMBOO",
            {"action", "Paper crane lifts off upward past tall green bamboo stalks", "Wide upward tilt following crane toward distant mountain temple eaves", "vermilion paper crane wingtip"},
            "旅人", "去吧，带我走出这重迷阵。"));
        p.shots.push_back(make_video_shot(
            "S03", "云开见刹 · 踏风追影", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 sweeping Chinese animated landscape shot, crimson paper crane glides gracefully through parting mist toward sunlit ancient temple eaves perched on emerald peaks, traveler strides forward into bright horizon.",
            "SC_BAMBOO"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_kpop_multicam_16x9") {
        if (project_name.empty()) p.name = "16:9 多机位偶像舞台打歌 MV";
        p.target_width = 1920;
        p.target_height = 1088;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("kpop_runway");
        p.shots.push_back(make_video_shot(
            "S01", "机位A · 摇臂全景开场", ShotMode::T2VA, "768p", "16:9", 2.0,
            "16:9 sweeping concert jib wide shot, sleek glass runway stage illuminated by crisp magenta and cool cyan light beams, center idol steps forward confidently while synchronized backup dancers hold formation deeper in background haze.",
            "SC_RUNWAY"));
        p.shots.push_back(make_video_shot(
            "S02", "机位B · 主舞前景特写", ShotMode::T2VA, "768p", "16:9", 2.0,
            "16:9 foreground medium close-up at 85mm on center idol executing sharp rhythmic shoulder isolation and confident smile toward lens, dancers softly blurred behind in cool violet stage wash, clean natural matte skin.",
            "SC_RUNWAY"));
        p.shots.push_back(make_video_shot(
            "S03", "机位C · 低角广角律动", ShotMode::T2VA, "768p", "16:9", 2.5,
            "16:9 dynamic 24mm low-angle tracking shot gliding along illuminated glass runway, crisp geometric LED backdrop pulsing behind center idol and flanking dancers hitting synchronized turn in beat.",
            "SC_RUNWAY"));
        p.shots.push_back(make_video_shot(
            "S04", "机位D · 终场定格剪影", ShotMode::T2VA, "768p", "16:9", 2.0,
            "16:9 medium wide stage finale, crisp overhead 5000K followspot locks onto lead performer holding ending pose center frame as shimmering confetti drifts smoothly across muted slate air.",
            "SC_RUNWAY"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_pet_ip_comedy_9x16") {
        if (project_name.empty()) p.name = "9:16 萌宠 IP 日常轻喜剧";
        p.target_width = 1088;
        p.target_height = 1920;
        p.shots.push_back(make_video_shot(
            "S01", "悄悄潜行 · 客厅日光", ShotMode::T2VA, "544p", "9:16", 2.5,
            "Vertical 9:16 bright sunny Scandinavian living room, plump ginger tabby cat tiptoes slyly across warm oak dining table toward a ceramic bowl of dried fish snacks, wide curious eyes, crisp morning window light.",
            "SC_PET",
            {"action", "Ginger cat reaches one furry paw slowly onto edge of ceramic snack bowl", "Close-up of smart pet camera lens rotating smoothly with soft green indicator light", "warm oak table and ceramic snack bowl"},
            "橘老板", "铲屎官去倒水了，这波小鱼干稳了！"));
        p.shots.push_back(make_video_shot(
            "S02", "当场抓包 · 自动镜头转向", ShotMode::T2VA, "544p", "9:16", 2.0,
            "Vertical 9:16 crisp tabletop reaction shot, white smart home pet monitor rotates smoothly toward table and plays a gentle chime as owner's hand appears in sunlit background holding coffee mug.",
            "SC_PET",
            {"reaction", "Camera clicks and tilts down toward guilty cat", "Tight close-up of ginger cat freezing mid-reach with wide comedic eyes", "sunlit window sheer curtains behind dining table"},
            "智能管家", "叮咚，检测到客厅桌面出现偷吃嫌疑猫。"));
        p.shots.push_back(make_video_shot(
            "S03", "装作无事 · 萌宠翻车定格", ShotMode::T2VA, "544p", "9:16", 2.5,
            "Vertical 9:16 hilarious close-up portrait, ginger tabby cat freezes upright beside snack bowl, slowly tucks both paws beneath chin and blinks innocently in warm morning sunlight.",
            "SC_PET",
            {},
            "橘老板", "我只是帮主人检查一下小鱼干干不干燥。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_action_camera_tvc_16x9") {
        if (project_name.empty()) p.name = "16:9 极限运动相机商业广告";
        p.target_width = 1920;
        p.target_height = 1088;
        p.shots.push_back(make_video_shot(
            "S01", "林道疾驰 · FPV 广角穿行", ShotMode::T2VA, "768p", "16:9", 2.5,
            "16:9 crisp ultra-wide action camera FPV shot racing down a sunlit pine forest mountain bike trail at dawn, dappled golden light streaking cleanly past handlebars, natural rock dust kicking up cleanly, ultra-steady horizon lock.",
            "SC_TVC_SPORT"));
        p.shots.push_back(make_video_shot(
            "S02", "溪谷飞跃 · 水花慢镜", ShotMode::T2VA, "768p", "16:9", 3.0,
            "16:9 sunlit mountain stream crossing, mountain biker launches smoothly off mossy stone ramp splashing crystal-clear water droplets across crisp morning sunlight, side tracking shot with sharp motion clarity.",
            "SC_TVC_SPORT"));
        p.shots.push_back(make_video_shot(
            "S03", "山顶定版 · 机身特写", ShotMode::T2VA, "768p", "16:9", 2.5,
            "16:9 commercial hero close-up on rugged matte-black action camera mounted on bicycle stem overlooking sunlit misty alpine ridge, tiny water droplets gleaming cleanly on glass lens housing, crisp daylight.",
            "SC_TVC_SPORT"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_talking_head_ugc_9x16") {
        if (project_name.empty()) p.name = "9:16 口播评测与知识博主 UGC";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("studio_portrait");
        p.shots.push_back(make_video_shot(
            "S01", "A-Roll 开篇 · 书房自然口播", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 bright clean creator studio desk with soft daylight from tall window, friendly East Asian creator in casual sage overshirt speaks directly to camera with natural expressive hand gestures, crisp 50mm lens depth, matte skin.",
            "SC_UGC",
            {"action", "Creator gestures cleanly toward workstation monitor on desk", "Close-up B-roll on clean desktop timeline monitor and studio dial", "oak desk surface and soft window light"},
            "阿微", "还在为多镜头角色漂移反复返工？教你三步直接本地跑通。"));
        p.shots.push_back(make_video_shot(
            "S02", "B-Roll 演示 · 工作台细节", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 crisp overhead tabletop B-roll, hands adjust compact silver aluminum rotary controller beside a sleek workstation display showing clean node graph layout, bright natural studio lighting.",
            "SC_UGC",
            {"reaction", "Hand turns silver dial smoothly to lock frame", "Medium close-up back onto creator smiling confidently at camera", "oak desk and warm ceramic mug"},
            "阿微", "先锁三卡角色参考，再用无限画布串起音画字幕。"));
        p.shots.push_back(make_video_shot(
            "S03", "A-Roll 收尾 · 总结引导", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 bright creator portrait medium close-up, creator leans slightly forward with assured warm smile and points gently toward viewer as soft afternoon sunlight illuminates tidy bookshelf behind.",
            "SC_UGC",
            {},
            "阿微", "一键导出零漂移成片，赶紧点开模板自己试一遍。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_viggle_character_swap_9x16") {
        if (project_name.empty()) p.name = "9:16 Viggle-Remake 角色替换与动作迁移";
        p.target_width = 1088;
        p.target_height = 1920;
        StudioShot s1 = make_video_shot(
            "S01", "定妆入画 · Ref2VA 身份锚定", ShotMode::Ref2VA, "544p", "9:16", 2.5,
            "Vertical 9:16 sunlit urban courtyard with pale limestone steps, stylish young dancer in cream windbreaker and dark cargo trousers steps into ready stance with steady clear gaze toward camera, crisp daylight.",
            "SC_SWAP",
            {"action", "Dancer drops weight cleanly onto right foot preparing for spin", "Full-body Viggle Swap shot replacing subject cleanly while preserving original motion", "cream windbreaker and pale limestone steps"});
        s1.ref_cache_dna = true;
        s1.video_engine = "fasth3_omniref";
        StudioShot s2 = make_video_shot(
            "S02", "Viggle Swap · NVFP4 角色替换", ShotMode::ViggleSwap, "544p", "9:16", 3.0,
            "Vertical 9:16 sunlit urban courtyard, replace the foreground performer cleanly with the character reference wearing cream windbreaker and dark cargo trousers, preserving original dance trajectory and natural daylight.",
            "SC_SWAP");
        s2.video_engine = "viggle_swap";
        s2.viggle_quant = "nvfp4";
        s2.viggle_pins = "12";
        s2.viggle_megapixels = 0.38;
        StudioShot s3 = make_video_shot(
            "S03", "转身定格 · Ref2VA 收尾", ShotMode::Ref2VA, "544p", "9:16", 2.5,
            "Vertical 9:16 medium close-up in sunlit courtyard, dancer completes smooth spin, faces lens with relaxed confident smile as wind gently lifts jacket collar, clean 85mm shallow background blur.",
            "SC_SWAP");
        s3.ref_cache_dna = true;
        p.shots = {std::move(s1), std::move(s2), std::move(s3)};
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_viggle_scene_edit_16x9") {
        if (project_name.empty()) p.name = "16:9 Viggle-Remake 视频重绘与换景";
        p.target_width = 1920;
        p.target_height = 1088;
        StudioShot s1 = make_video_shot(
            "S01", "街景重绘 · 赛博雨夜换景", ShotMode::ViggleEdit, "768p", "16:9", 3.0,
            "16:9 transform the scene into a glistening cyan and warm amber neon urban alley at twilight, change subject attire to a tailored charcoal trench coat while preserving exact walking stride and head turn.",
            "SC_VIGGLE_EDIT");
        s1.video_engine = "viggle_edit";
        s1.viggle_quant = "nvfp4";
        s1.viggle_pins = "12";
        s1.viggle_megapixels = 0.38;
        StudioShot s2 = make_video_shot(
            "S02", "服饰变换 · 晨光廊道重绘", ShotMode::ViggleEdit, "768p", "16:9", 3.0,
            "16:9 restyle the sunlit corridor into a traditional vermilion timber courtyard, attire changed to pale celadon silk robe while maintaining original camera glide and hand gesture.",
            "SC_VIGGLE_EDIT");
        s2.video_engine = "viggle_edit";
        s2.viggle_quant = "nvfp4";
        s2.viggle_pins = "12";
        s2.viggle_megapixels = 0.38;
        StudioShot s3 = make_video_shot(
            "S03", "收尾特写 · 清透胶片直出", ShotMode::ViggleEdit, "768p", "16:9", 2.5,
            "16:9 clean 35mm cinema daylight close-up restyle, crisp natural skin texture and subtle warm rim glow, preserving original facial turn.",
            "SC_VIGGLE_EDIT");
        s3.video_engine = "viggle_edit";
        s3.viggle_quant = "nvfp4";
        s3.viggle_pins = "12";
        s3.viggle_megapixels = 0.38;
        p.shots = {std::move(s1), std::move(s2), std::move(s3)};
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_pih3_768_to_1080_fast") {
        if (project_name.empty()) p.name = "16:9 pi-H3 1.5 极速 768p → 1080p 两段母带";
        p.target_width = 1920;
        p.target_height = 1088;
        auto make_pih3_shot = [](
            const std::string& code,
            const std::string& title,
            const std::string& prompt,
            const std::string& spk,
            const std::string& dlg,
            ShotCutToNext cut = {}) {
            StudioShot s = make_video_shot(code, title, ShotMode::T2VA, "768p", "16:9", 3.0, prompt, "SC_PIH3", std::move(cut), spk, dlg);
            s.video_engine = "pi_h3_1_5_4step";
            s.two_stage_upscaler = "seedvr2_7b_lab_1080p";
            s.steps = 4;
            return s;
        };
        p.shots.push_back(make_pih3_shot(
            "S01", "书桌启封 · pi-H3 1.5 4步近景",
            "16:9 sunlit modern study room at 5600K daylight, East Asian woman investigator in crisp ivory shirt opens a brass-clasped leather ledger on oak desk, medium close-up, natural matte skin pores, 35mm cinema grain.",
            "林汐", "这本账册里的日期，和档案室完全对不上。",
            {"action", "She turns a crisp paper page toward camera light", "Close-up on her focused eyes glancing toward doorway", "ivory shirt collar and oak desk"}));
        p.shots.push_back(make_pih3_shot(
            "S02", "门口对峙 · pi-H3 1.5 同场反打",
            "16:9 continuous sunlit study doorway reverse angle, East Asian man in tailored slate jacket leans calmly against timber frame holding a silver key, natural window fill light, crisp 50mm lens depth.",
            "周墨", "因为有人在三年前就把真正的原件调换了。",
            {"reaction", "Man tosses silver key smoothly onto oak desk", "Close-up of silver key landing beside open ledger page", "sunlit window reflection on oak surface"}));
        p.shots.push_back(make_pih3_shot(
            "S03", "物证特写 · SeedVR2 7B 1080p 定格",
            "16:9 crisp macro close-up on silver key resting upon handwritten ledger page bathed in golden morning window beam, fine paper fibers and brushed metal scratches clearly visible.",
            "林汐", "走吧，趁天黑前把这页送去公证。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_stage3d_blocking_16x9") {
        if (project_name.empty()) p.name = "16:9 3D 导演台走位机位预设工程";
        p.target_width = 1920;
        p.target_height = 1088;
        const nlohmann::json st3d = *make_stage3d_preset_json("rooftop_noir");
        p.extra_fields["stage3d"] = st3d;
        p.shots.push_back(make_video_shot(
            "S01", "Cam1 主镜 35mm · 天台双人定场", ShotMode::T2VA, "768p", "16:9", 3.0,
            compile_stage3d_camera_prompt(st3d, "cam_master"),
            "SC_3D",
            {"action", "LuFeng frame left turns head calmly toward XuWan standing near rooftop parapet", "85mm close-up on LuFeng speaking steadily in crisp morning light", "concrete rooftop parapet and skyline backdrop"},
            "陆风", "先确认彼此站位，三号机位马上推进。"));
        p.shots.push_back(make_video_shot(
            "S02", "Cam2 特写 85mm · 主角A台词", ShotMode::T2VA, "768p", "16:9", 3.0,
            compile_stage3d_camera_prompt(st3d, "cam_cu_a"),
            "SC_3D",
            {"reaction", "LuFeng lowers gaze briefly then looks steadily across frame", "50mm over-shoulder reverse shot onto XuWan frame right", "charcoal coat collar and sunlit skyline"},
            "陆风", "这份资料一旦公开，整个项目都会停摆。"));
        p.shots.push_back(make_video_shot(
            "S03", "Cam3 过肩 50mm · 角色B反打", ShotMode::T2VA, "768p", "16:9", 3.0,
            compile_stage3d_camera_prompt(st3d, "cam_ots_b"),
            "SC_3D",
            {},
            "徐晚", "所以我们必须赶在日落前给出答案。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_multi_ep_trailer_9x16") {
        if (project_name.empty()) p.name = "9:16 连载短剧高燃预告片";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("cyber_alley");
        p.shots.push_back(make_video_shot(
            "S01", "第一幕 · 雨夜街头归来", ShotMode::T2VA, "768p", "9:16", 2.0,
            "Vertical 9:16 wet urban alley illuminated by crisp cyan and warm amber neon reflections, young investigator in dark trench coat strides briskly forward toward camera, steady tracking shot, crisp droplet sheen.",
            "SC_EP1",
            {},
            "旁白", "三年前那桩失踪案，今晚重新洗牌。"));
        p.shots.push_back(make_video_shot(
            "S02", "第二幕 · 档案室密柜开启", ShotMode::T2VA, "768p", "9:16", 2.0,
            "Vertical 9:16 sunlit archive room, gloved hands pull open brushed steel drawer revealing stamped confidential folder bathed in crisp window beam, sharp insert close-up.",
            "SC_EP2",
            {},
            "苏晚", "每一页签字背后，都藏着同一个名字。"));
        p.shots.push_back(make_video_shot(
            "S03", "第三幕 · 隧道加速追击", ShotMode::T2VA, "768p", "9:16", 2.0,
            "Vertical 9:16 bright modern glass skybridge corridor, protagonist sprints swiftly past sunlit steel pillars glancing back over shoulder, high-energy handheld tracking camera.",
            "SC_EP3",
            {},
            "林风", "别让他们拿到最后一份备份！"));
        p.shots.push_back(make_video_shot(
            "S04", "第四幕 · 天台亮牌定格", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 dramatic sunlit rooftop close-up, protagonist turns straight into camera holding golden brass key aloft against clear bright morning sky, crisp 85mm portrait, clean confident expression.",
            "SC_EP4",
            {},
            "林风", "这一局，该我们收网了。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_ecommerce_ugc_15s_9x16") {
        if (project_name.empty()) p.name = "9:16 电商爆款 15 秒 UGC 带货广告";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("studio_portrait");
        p.shots.push_back(make_video_shot(
            "S01", "痛点钩子 · 早晨桌面", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 sunlit minimalist kitchen counter at 5400K morning daylight, cheerful young creator sighs gently looking at cluttered instant coffee packets beside a watch, 35mm handheld medium shot, natural matte skin.",
            "SC_KITCHEN",
            {"action", "creator pushes packets aside reaching off-frame", "clean countertop revealing compact espresso maker", "warm daylight wood grain"},
            "主播", "每天早上赶时间，还在凑合喝速溶咖啡？"));
        p.shots.push_back(make_video_shot(
            "S02", "产品微距 · 一键萃取", ShotMode::T2VA, "768p", "9:16", 4.5,
            "Vertical 9:16 crisp macro close-up of brushed aluminum portable espresso maker resting on warm oak countertop, golden crema pouring smoothly into clear glass cup, soft diffused morning key light, steady slider move.",
            "SC_KITCHEN",
            {},
            "主播", "四十秒现萃油脂，体积跟保温杯一样小。"));
        p.shots.push_back(make_video_shot(
            "S03", "真人试用 · 口播体验", ShotMode::T2VA, "768p", "9:16", 4.0,
            "Vertical 9:16 bright modern living room, young creator holds glass espresso cup smiling warmly toward lens while gesturing naturally, 50mm portrait lens, natural matte skin texture, soft window fill.",
            "SC_LIVING",
            {},
            "主播", "放包里带去办公室，随时都是现磨口感。"));
        p.shots.push_back(make_video_shot(
            "S04", "收尾转化 · 桌拍定格", ShotMode::T2VA, "768p", "9:16", 4.0,
            "Vertical 9:16 clean sunlit hero table shot featuring the compact espresso maker next to fresh glass cup and whole coffee beans, gentle camera pull-back revealing open airy negative space above.",
            "SC_LIVING",
            {},
            "主播", "现在入手限时礼盒装，点击下方即可带走。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_game_pv_hybrid_16x9") {
        if (project_name.empty()) p.name = "16:9 游戏 PV 实录混剪预告片";
        p.target_width = 1920;
        p.target_height = 1088;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("orbital_station");
        p.shots.push_back(make_video_shot(
            "S01", "世界观定场 · 浮空城邦", ShotMode::T2VA, "768p", "16:9", 3.5,
            "Widescreen 16:9 sweeping aerial vista of sunlit floating sky citadel above crisp white clouds, bronze windmills spinning slowly along stone terraces, bright golden dawn horizon, cinematic 24mm drone push forward.",
            "SC_CITADEL",
            {},
            "旁白", "三百年后，云海之上的齿轮再次转动。"));
        p.shots.push_back(make_video_shot(
            "S02", "主角亮相 · 机械核心", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 heroic medium close-up of agile young engineer in cobalt utility jacket lifting a glowing brass energy core on sunlit deck, crisp rim light, confident steady gaze, 50mm lens.",
            "SC_DECK",
            {"action", "engineer clicks core into wrist gauntlet", "bright spark arcs across skybridge", "cobalt sleeve movement"},
            "主角", "这次，航道由我们自己开启。"));
        p.shots.push_back(make_video_shot(
            "S03", "高燃动态 · 云层穿梭", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 dynamic tracking shot following sleek glider diving past towering sunlit stone arches and trailing clean white cloud ribbons, exhilarating speed sensation, crisp architectural parallax.",
            "SC_SKY",
            {},
            "主角", "全速推进，突破风暴眼！"));
        p.shots.push_back(make_video_shot(
            "S04", "标题定格 · 曙光远景", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 calm expansive horizon overlooking sunlit citadel silhouette floating in clear azure sky, gentle slow crane rise leaving clean open central framing for title card.",
            "SC_SKY",
            {},
            "旁白", "全新纪元，现已开启预约。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_suspense_hook_duel_9x16") {
        if (project_name.empty()) p.name = "9:16 双人审讯悬疑反转短剧";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("studio_portrait");
        p.shots.push_back(make_video_shot(
            "S01", "视线对峙 · 会议室开场", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 bright glass-walled corporate conference room in crisp cool daylight, composed East Asian woman in ivory blazer looks across sleek table holding a sealed folder, steady 50mm framing, natural matte skin.",
            "SC_MEETING",
            {"action", "woman slides silver flash drive across glass surface", "man eyes flick down toward drive", "table reflection line"},
            "许总监", "这份时间戳，你能解释清楚吗？"));
        p.shots.push_back(make_video_shot(
            "S02", "物证特写 · 金属优盘", ShotMode::T2VA, "768p", "9:16", 2.5,
            "Vertical 9:16 tight macro insert of brushed silver USB drive sliding to a crisp halt beside a ceramic coffee cup on matte conference table, subtle soft directional daylight, clean shallow depth of field.",
            "SC_MEETING",
            {},
            "周明", "备份从来就不只在我手里。"));
        p.shots.push_back(make_video_shot(
            "S03", "反打压迫 · 冷静反问", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 reverse medium close-up of poised East Asian man in tailored slate suit leaning slightly forward with calm half-smile, clean daylight fill across face, crisp 85mm lens, natural matte skin.",
            "SC_MEETING",
            {"reaction", "man relaxes shoulders locking eye contact", "woman brows tighten subtly", "vertical window mullions"},
            "周明", "你真确认，签字的人是我吗？"));
        p.shots.push_back(make_video_shot(
            "S04", "末镜反转 · 翻开末页", ShotMode::T2VA, "768p", "9:16", 3.0,
            "Vertical 9:16 close-up of woman turning final crisp paper page to reveal a bold blue stamp seal, eyes widening slightly in quiet realization, steady subtle push-in, clean daylight optics.",
            "SC_MEETING",
            {},
            "许总监", "原来昨晚改权限的人是……"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_guofeng_motion_comic_16x9") {
        if (project_name.empty()) p.name = "16:9 国风工笔动态漫剧";
        p.target_width = 1920;
        p.target_height = 1088;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("tang_courtyard");
        p.shots.push_back(make_video_shot(
            "S01", "山水入画 · 石桥晨雾", ShotMode::T2VA, "768p", "16:9", 3.5,
            "Widescreen 16:9 refined Chinese gongbi ink-wash illustration in crisp mineral blue-green palette, elegant thin ink linework, sunlit arched stone bridge over calm lotus canal with soft morning mist drifting, gentle 2.5D parallax push.",
            "SC_CANAL",
            {},
            "说书人", "烟雨初晴，少年携古卷入城。"));
        p.shots.push_back(make_video_shot(
            "S02", "舟行荷塘 · 衣袂微动", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 stylized cel-shaded guofeng comic frame, young scholar in pale jade robe stands on wooden skiff gliding past crisp painted lotus leaves, soft breeze rippling robe hem and scroll ribbon, bright warm daylight.",
            "SC_CANAL",
            {},
            "少年", "三日之期，必到白鹿书院。"));
        p.shots.push_back(make_video_shot(
            "S03", "长卷特写 · 墨字浮现", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 close-up gongbi hand-painted illustration of hands carefully unrolling aged cream rice-paper scroll framed by carved wooden desk and fresh bamboo leaves outside bright lattice window, crisp steady composition.",
            "SC_STUDY",
            {},
            "说书人", "卷中残图，正是失传百年的山河志。"));
        p.shots.push_back(make_video_shot(
            "S04", "远眺山门 · 朱印落款", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 serene traditional Chinese mineral-green mountain academy gate bathed in clear morning sunbeams, drifting crane silhouette across airy sky, crisp illustrative ink linework.",
            "SC_ACADEMY",
            {},
            "少年", "这盘棋，该落第一子了。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_multilang_knowledge_host_9x16") {
        if (project_name.empty()) p.name = "9:16 多语言知识科普主播";
        p.target_width = 1088;
        p.target_height = 1920;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("studio_portrait");
        p.shots.push_back(make_video_shot(
            "S01", "主位开场 · 3秒抛结论", ShotMode::T2VA, "768p", "9:16", 3.5,
            "Vertical 9:16 clean bright minimalist tech studio with soft neutral gray acoustic wall and subtle warm desk lamp accent, friendly East Asian host in crisp navy knit sweater speaks directly to camera with relaxed hand gesture, 50mm lens, natural matte skin.",
            "SC_STUDIO",
            {},
            "主播", "三十秒讲懂，为什么本地 GPU 剪辑能快十倍。"));
        p.shots.push_back(make_video_shot(
            "S02", "中景切镜 · 核心拆解", ShotMode::T2VA, "768p", "9:16", 4.0,
            "Vertical 9:16 sleek macro view of aluminum workstation desk showing dual-slot color-calibrated monitor glowing softly beside tidy matte black mechanical keyboard, crisp slow lateral slider pan, balanced studio daylight.",
            "SC_STUDIO",
            {},
            "主播", "零拷贝显存管道让每一帧合成都停留在显卡内完成。"));
        p.shots.push_back(make_video_shot(
            "S03", "结论收束 · 多语复用", ShotMode::T2VA, "768p", "9:16", 3.5,
            "Vertical 9:16 medium close-up of tech host smiling calmly and nodding toward camera in clean bright studio, steady frame leaving clear lower-third space for multilingual subtitles.",
            "SC_STUDIO",
            {},
            "主播", "关注收藏，一条工程直接导出中英日韩四语版本。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_luxury_product_hero_16x9") {
        if (project_name.empty()) p.name = "16:9 奢品级工业产品主视觉";
        p.target_width = 1920;
        p.target_height = 1088;
        p.extra_fields["stage3d"] = *make_stage3d_preset_json("studio_portrait");
        p.shots.push_back(make_video_shot(
            "S01", "轮廓定场 · 石材展台", ShotMode::T2VA, "768p", "16:9", 3.5,
            "Widescreen 16:9 architectural luxury studio scene, minimalist honed travertine stone plinth displaying a precision brushed titanium wristwatch, soft broad diffused overhead softbox tracing clean metallic edges, slow graceful dolly forward.",
            "SC_SHOWROOM",
            {},
            "旁白", "以建筑尺度，雕琢每一毫米的秩序。"));
        p.shots.push_back(make_video_shot(
            "S02", "材质微距 · 扫光表耳", ShotMode::T2VA, "768p", "16:9", 3.5,
            "Widescreen 16:9 ultra-crisp macro close-up gliding smoothly across chamfered titanium watch bezel and finely textured slate dial indices, soft controlled moving highlight ribbon, pure optical clarity.",
            "SC_SHOWROOM",
            {},
            "旁白", "缎面拉丝与倒角镜面交错，光线随角度流转。"));
        p.shots.push_back(make_video_shot(
            "S03", "主视觉定格 · 留白构图", ShotMode::T2VA, "768p", "16:9", 3.0,
            "Widescreen 16:9 serene centered product hero composition of titanium watch resting diagonally on warm pale limestone block, generous balanced airy studio backdrop for refined brand wordmark.",
            "SC_SHOWROOM",
            {},
            "旁白", "恒久精密，静待启程。"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_lifelike_ccd_night_reel_9x16") {
        if (project_name.empty()) p.name = "9:16 复古 CCD 夜场活人感短视频";
        p.target_width = 1080;
        p.target_height = 1920;
        p.shots.push_back(make_video_shot(
            "S01", "居酒屋暖光 · 抬头微醺浅笑", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static handheld 35mm night portrait close-up with extremely faint organic breathing sway, warm tungsten lantern glow and soft vintage film grain in the cozy izakaya background. Action: The 24-year-old East Asian woman begins looking calmly downward beside the wooden bar counter, matte-velvet skin and soft dark wavy hair clearly visible. At 0.4s she slowly lifts her gaze directly toward the camera lens with bright amber catchlights and blinks gently once. At 1.3s the corners of her relaxed lips lift slightly into a quiet half-smile while stray hair strands shift softly. Through the final frame her shoulders keep a subtle calm breathing motion. Audio: quiet cozy late-night wooden bar ambience, faint distant glass clink, and soft natural breath. non_diegetic_music: N/A",
            "SC_IZAKAYA"));
        p.shots.push_back(make_video_shot(
            "S02", "凌晨空地铁 · 眼神回正轻呼吸", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static locked-off 35mm vertical night snapshot inside a quiet late-night subway car with cool greenish fluorescent reflections and gentle film grain. Action: The 22-year-old East Asian woman leans relaxed against the metal grab pole wearing silver wired headphones around her neck. At 0.4s her eyes drift slightly sideways then slowly refocus straight into the camera lens with an unhurried blink. At 1.2s her head tilts faintly to one side and her relaxed lips part in a tiny soft breathing curve as loose hair strands stir gently from ventilation breeze. Through the final frame her shoulders rise smoothly with quiet breathing. Audio: quiet muffled late-night subway cabin hum and subtle ventilation air sound. non_diegetic_music: N/A",
            "SC_SUBWAY"));
        p.shots.push_back(make_video_shot(
            "S03", "深夜电梯镜面 · 卡片机直闪回眸", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static handheld vertical mirror selfie framing inside a dimly lit brushed-stainless-steel apartment elevator late at night with subtle green-grey overhead LED reflections and fine vintage CCD grain. Action: The 23-year-old East Asian woman leans casually against the steel wall holding a small silver compact digital camera near shoulder level. At 0.4s she shifts her eyes into the mirror reflection and blinks slowly. At 1.3s her shoulders settle with a quiet exhale and her lips relax into a faint unposed half-smile as loose dark hair strands sway slightly. Audio: faint elevator hum, quiet fabric rustle, and subtle breath. non_diegetic_music: N/A",
            "SC_ELEVATOR"));
        p.shots.push_back(make_video_shot(
            "S04", "夏夜天台仙女棒 · 微风轻笑", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static handheld 35mm vertical night portrait on an old urban rooftop terrace overlooking deep-indigo blurred city lights with soft organic film grain. Action: The 23-year-old East Asian woman holds a softly glowing sparkler slightly off to her side illuminating her fingertips and jawline. At 0.4s warm wind brushes fine hair strands across her cheek as her eyes brighten toward the camera. At 1.2s her mouth corners lift gently into an effortless warm smile while golden sparks shimmer naturally through the final frame. Audio: soft rooftop night breeze, delicate sparkler crackle, and calm breath. non_diegetic_music: N/A",
            "SC_ROOFTOP"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_lifelike_microexpr_4pack_9x16") {
        if (project_name.empty()) p.name = "9:16 活人感 3 秒微表情 4 联模板";
        p.target_width = 1080;
        p.target_height = 1920;
        p.shots.push_back(make_video_shot(
            "S01", "叹息 · 低垂眼睑微沉肩", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static locked-off 85mm extreme close-up vertical 9:16 portrait, soft diffused side window light on a muted dark-grey indoor background. Action: The 24-year-old East Asian woman starts looking calmly slightly off-axis with matte velvet skin. At 0.4s her upper eyelids lower slowly and her gaze drifts downward as blinking slows. At 1.1s she releases a gentle quiet exhale: lips press softly together, shoulders settle slightly lower, wispy hair beside her temple stirs faintly. Through the final frame her shoulders keep a tiny calm breathing rise and fall. Audio: soft natural indoor room ambience and very faint natural exhale breath. non_diegetic_music: N/A",
            "SC_WINDOW"));
        p.shots.push_back(make_video_shot(
            "S02", "害羞 · 躲闪偷看(无动态腮红)", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static locked-off 85mm extreme close-up vertical 9:16 portrait, soft diffused side window light on a muted dark-grey indoor background. Action: The 24-year-old East Asian woman starts with calm relaxed features and matte natural skin. At 0.3s her eyes dart gently aside to the lower left before eyelids settle halfway down. At 1.2s her gaze sneaks back toward the camera lens while her mouth corners draw slightly inward holding back a restrained half-formed smile with visible lip lines. Through the final frame her shoulders rise smoothly with quiet breathing and wisps of hair shift slightly. Audio: quiet indoor room tone, faint subtle breath and soft clothing movement. non_diegetic_music: N/A",
            "SC_WINDOW"));
        p.shots.push_back(make_video_shot(
            "S03", "心动 · 抬眼发亮轻扬嘴角", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static locked-off 85mm extreme close-up vertical 9:16 portrait, soft diffused side window light on a muted dark-grey indoor background. Action: The 24-year-old East Asian woman begins with gaze slightly lowered, matte velvet skin and fine lashes clearly visible. At 0.4s she slowly lifts her gaze directly into the camera lens as subtle window catchlights gleam across her irises and blinking slows down. At 1.3s the corners of her closed lips curl gently upward in a restrained tender half-smile. Through the final frame her eyes stay warmly focused with continuous gentle breathing movement. Audio: soft quiet indoor room ambience and calm gentle breathing. non_diegetic_music: N/A",
            "SC_WINDOW"));
        p.shots.push_back(make_video_shot(
            "S04", "娇嗔 · 轻歪头带笑眨眼", ShotMode::I2VA, "768p", "9:16", 3.04,
            "Camera: static locked-off 85mm extreme close-up vertical 9:16 portrait, soft diffused side window light on a muted dark-grey indoor background. Action: The 24-year-old East Asian woman begins looking softly past the lens with relaxed matte features. At 0.4s she tilts her head slightly to one side and brings her bright amused gaze straight into the lens. At 1.2s her mouth corners lift into a subtle playful smirk with one corner slightly puckered, followed by a light unhurried blink. Through the final frame her head holds the soft tilt with live breathing micro-movements. Audio: quiet indoor room tone, subtle hair and collar rustle, soft natural breath. non_diegetic_music: N/A",
            "SC_WINDOW"));
        populate_subtitles_and_canvas(p);
        return p;
    }

    if (k == "tpl_history_film_21x9") {
        auto bible = history_film_example_bible();
        if (!project_name.empty()) bible["title"] = project_name;
        std::string error;
        if (!apply_history_bible_to_project(p, bible, true, error)) return std::nullopt;
        return p;
    }

    return std::nullopt;
}

std::vector<StudioTemplateInfo> list_all_studio_templates(const std::string& workspace_dir) {
    std::vector<StudioTemplateInfo> out;
    if (!workspace_dir.empty()) {
        const fs::path tpl_dir = directcut::utf8_to_path(workspace_dir) / "templates";
        std::error_code ec;
        if (fs::exists(tpl_dir, ec) && fs::is_directory(tpl_dir, ec)) {
            struct Item { std::string updated_at; StudioTemplateInfo info; };
            std::vector<Item> custom_items;
            for (const auto& entry : fs::directory_iterator(tpl_dir, ec)) {
                if (!entry.is_regular_file(ec)) continue;
                const std::string fname = directcut::path_to_utf8(entry.path().filename());
                if (fname.size() < 22 || fname.compare(fname.size() - 22, 22, ".dstudio-template.json") != 0) continue;
                const std::string raw = read_tpl_file(entry.path());
                if (raw.empty()) continue;
                try {
                    const nlohmann::json j = nlohmann::json::parse(raw);
                    if (j.contains("meta") && j.at("meta").is_object()) {
                        StudioTemplateInfo info = template_info_from_json(j.at("meta"));
                        info.builtin = false;
                        if (info.id.empty()) info.id = fname.substr(0, fname.size() - 22);
                        custom_items.push_back({j.value("updatedAt", ""), std::move(info)});
                    }
                } catch (...) {
                }
            }
            std::sort(custom_items.begin(), custom_items.end(), [](const Item& a, const Item& b) {
                return a.updated_at > b.updated_at;
            });
            for (auto& it : custom_items) out.push_back(std::move(it.info));
        }
    }
    auto builtins = list_studio_templates();
    out.insert(out.end(), std::make_move_iterator(builtins.begin()), std::make_move_iterator(builtins.end()));
    return out;
}

StudioProject clone_project_with_fresh_ids(
    const StudioProject& src,
    const std::string& project_name) {
    StudioProject p = src;
    p.id = directcut::generate_uuid();
    if (!project_name.empty()) p.name = project_name;

    std::unordered_map<std::string, std::string> asset_id_map;
    for (auto& a : p.assets) {
        const std::string old_id = a.id;
        const std::string new_id = directcut::generate_uuid();
        if (!old_id.empty()) asset_id_map[old_id] = new_id;
        a.id = new_id;
    }

    std::unordered_map<std::string, std::string> shot_id_map;
    for (auto& s : p.shots) {
        const std::string old_sid = s.id;
        const std::string new_sid = directcut::generate_uuid();
        if (!old_sid.empty()) shot_id_map[old_sid] = new_sid;
        s.id = new_sid;

        if (s.first_frame_asset_id.has_value()) {
            auto it = asset_id_map.find(*s.first_frame_asset_id);
            if (it != asset_id_map.end()) s.first_frame_asset_id = it->second;
        }
        if (s.last_frame_asset_id.has_value()) {
            auto it = asset_id_map.find(*s.last_frame_asset_id);
            if (it != asset_id_map.end()) s.last_frame_asset_id = it->second;
        }
        if (s.motion_video_asset_id.has_value()) {
            auto it = asset_id_map.find(*s.motion_video_asset_id);
            if (it != asset_id_map.end()) s.motion_video_asset_id = it->second;
        }
        for (auto& r : s.refs) {
            auto it = asset_id_map.find(r.asset_id);
            if (it != asset_id_map.end()) r.asset_id = it->second;
        }

        std::unordered_map<std::string, std::string> take_id_map;
        for (auto& tk : s.takes) {
            const std::string old_tid = tk.id;
            const std::string new_tid = directcut::generate_uuid();
            if (!old_tid.empty()) take_id_map[old_tid] = new_tid;
            tk.id = new_tid;
        }
        if (s.active_take_id.has_value()) {
            auto it = take_id_map.find(*s.active_take_id);
            if (it != take_id_map.end()) s.active_take_id = it->second;
            else s.active_take_id.reset();
        }
    }

    for (auto& c : p.subtitles) {
        c.id = directcut::generate_uuid();
        auto it = shot_id_map.find(c.shot_id);
        if (it != shot_id_map.end()) c.shot_id = it->second;
    }

    // Rebuild canvas DAG cleanly for the cloned IDs
    p.canvas = StudioCanvasGraph{};
    p.sanitize();
    StudioModel tmp(std::move(p));
    tmp.sync_canvas_from_project(true);
    return tmp.project();
}

std::optional<StudioProject> instantiate_any_template(
    const std::string& workspace_dir,
    const std::string& template_id,
    const std::string& project_name,
    std::string* err_out) {
    if (auto builtin_proj = instantiate_studio_template(template_id, project_name)) {
        return builtin_proj;
    }
    std::string lerr;
    auto bundle = load_custom_template_bundle(workspace_dir, template_id, nullptr, &lerr);
    if (!bundle.has_value()) {
        if (err_out) *err_out = lerr.empty() ? ("Unknown templateId: " + template_id) : lerr;
        return std::nullopt;
    }
    if (!bundle->contains("projectSnapshot") || !bundle->at("projectSnapshot").is_object()) {
        if (err_out) *err_out = "Custom template missing projectSnapshot: " + template_id;
        return std::nullopt;
    }
    const StudioProject snap = project_from_json(bundle->at("projectSnapshot"));
    return clone_project_with_fresh_ids(snap, project_name);
}

std::optional<StudioTemplateInfo> save_custom_template_file(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const nlohmann::json& meta_overrides,
    std::string* out_file_path,
    std::string* err_out) {
    if (workspace_dir.empty()) {
        if (err_out) *err_out = "workspace_dir cannot be empty";
        return std::nullopt;
    }
    StudioTemplateInfo meta;
    const std::string raw_name = meta_overrides.is_object() ? meta_overrides.value("name", "") : "";
    meta.name = raw_name.empty() ? (proj.name + " · 自定义模板") : raw_name;
    const std::string short_uid = directcut::generate_uuid().substr(0, 8);
    const std::string slug_base = make_template_slug(meta.name, short_uid);
    const std::string slug = slug_base + "_" + short_uid;
    meta.id = meta_overrides.is_object() ? meta_overrides.value("templateId", "") : "";
    if (meta.id.empty()) meta.id = "tpl_user_" + slug;

    meta.category = meta_overrides.is_object() ? meta_overrides.value("category", "custom") : "custom";
    if (meta.category.empty()) meta.category = "custom";
    meta.aspect_ratio = infer_project_ratio(proj);
    meta.resolution = infer_project_res(proj);
    meta.shot_count = static_cast<int>(proj.shots.size());
    meta.description = meta_overrides.is_object()
        ? meta_overrides.value("description", "")
        : "";
    if (meta.description.empty()) {
        meta.description = "从工程「" + proj.name + "」保存的自定义工作流模板（含 " + std::to_string(proj.shots.size()) + " 个镜头与画布 DAG）。";
    }
    if (meta_overrides.is_object() && meta_overrides.contains("tags") && meta_overrides.at("tags").is_array()) {
        meta.tags = meta_overrides.at("tags").get<std::vector<std::string>>();
    } else {
        meta.tags = {meta.aspect_ratio, meta.resolution, "自定义模板"};
    }
    meta.author = "本地自定义";
    meta.badge = meta_overrides.is_object() ? meta_overrides.value("badge", "自定义") : "自定义";
    if (meta.badge.empty()) meta.badge = "自定义";
    meta.poster_gradient = "linear-gradient(135deg, #1e293b 0%, #334155 55%, #0ea5e9 100%)";
    meta.poster_accent = "#38bdf8";
    meta.poster_tag = meta.aspect_ratio + " · " + std::to_string(meta.shot_count) + " 镜";
    meta.est_time_hint = "约 " + std::to_string(std::max<size_t>(1, proj.shots.size())) + " 分钟出片";
    meta.builtin = false;
    meta.workflow_highlights = {
        "包含 " + std::to_string(proj.shots.size()) + " 个预配置分镜",
        "包含 " + std::to_string(proj.assets.size()) + " 个参考资产绑定",
        "完整保存画布 DAG 与字幕配置"
    };
    meta.sample_premise = meta.description;

    const std::string now = current_iso8601_utc();
    const nlohmann::json bundle = {
        {"format", "directstudio-template/v1"},
        {"meta", to_json(meta)},
        {"projectSnapshot", to_json(proj)},
        {"createdAt", now},
        {"updatedAt", now}
    };

    const fs::path tpl_dir = directcut::utf8_to_path(workspace_dir) / "templates";
    const fs::path dst = tpl_dir / (slug + ".dstudio-template.json");
    try {
        write_atomic_tpl_file(dst, bundle.dump(2) + "\n");
    } catch (const std::exception& e) {
        if (err_out) *err_out = e.what();
        return std::nullopt;
    }
    if (out_file_path) *out_file_path = directcut::path_to_utf8(dst);
    return meta;
}

std::optional<nlohmann::json> load_custom_template_bundle(
    const std::string& workspace_dir,
    const std::string& template_id,
    std::string* out_file_path,
    std::string* err_out) {
    if (workspace_dir.empty() || template_id.empty()) {
        if (err_out) *err_out = "Missing workspace_dir or templateId";
        return std::nullopt;
    }
    const fs::path tpl_dir = directcut::utf8_to_path(workspace_dir) / "templates";
    std::error_code ec;
    if (!fs::exists(tpl_dir, ec)) {
        if (err_out) *err_out = "Template not found: " + template_id;
        return std::nullopt;
    }
    const std::string target_l = lower_str(template_id);
    for (const auto& entry : fs::directory_iterator(tpl_dir, ec)) {
        if (!entry.is_regular_file(ec)) continue;
        const std::string fname = directcut::path_to_utf8(entry.path().filename());
        if (fname.size() < 22 || fname.compare(fname.size() - 22, 22, ".dstudio-template.json") != 0) continue;
        const std::string raw = read_tpl_file(entry.path());
        if (raw.empty()) continue;
        try {
            nlohmann::json j = nlohmann::json::parse(raw);
            const std::string mid = j.contains("meta") ? lower_str(j.at("meta").value("id", "")) : "";
            const std::string fstem = lower_str(fname.substr(0, fname.size() - 22));
            if (mid == target_l || fstem == target_l) {
                if (out_file_path) *out_file_path = directcut::path_to_utf8(entry.path());
                return j;
            }
        } catch (...) {
        }
    }
    if (err_out) *err_out = "Custom template not found: " + template_id;
    return std::nullopt;
}

bool delete_custom_template_file(
    const std::string& workspace_dir,
    const std::string& template_id,
    std::string* err_out) {
    for (const auto& bi : list_studio_templates()) {
        if (lower_str(bi.id) == lower_str(template_id)) {
            if (err_out) *err_out = "Built-in template cannot be deleted: " + template_id;
            return false;
        }
    }
    std::string file_path;
    if (!load_custom_template_bundle(workspace_dir, template_id, &file_path, err_out).has_value()) {
        return false;
    }
    std::error_code ec;
    if (!fs::remove(directcut::utf8_to_path(file_path), ec)) {
        if (err_out) *err_out = "Failed deleting template file: " + file_path;
        return false;
    }
    return true;
}

std::optional<nlohmann::json> export_template_bundle_json(
    const std::string& workspace_dir,
    const std::string& template_id,
    std::string* err_out) {
    for (const auto& bi : list_studio_templates()) {
        if (lower_str(bi.id) == lower_str(template_id)) {
            auto proj = instantiate_studio_template(bi.id, bi.name);
            if (!proj.has_value()) break;
            const std::string now = current_iso8601_utc();
            return nlohmann::json{
                {"format", "directstudio-template/v1"},
                {"meta", to_json(bi)},
                {"projectSnapshot", to_json(*proj)},
                {"createdAt", now},
                {"updatedAt", now}
            };
        }
    }
    return load_custom_template_bundle(workspace_dir, template_id, nullptr, err_out);
}

std::optional<StudioTemplateInfo> import_custom_template_json(
    const std::string& workspace_dir,
    const nlohmann::json& bundle_or_raw,
    std::string* out_file_path,
    std::string* err_out) {
    if (!bundle_or_raw.is_object()) {
        if (err_out) *err_out = "Template JSON must be an object";
        return std::nullopt;
    }
    StudioProject proj;
    nlohmann::json meta_overrides = nlohmann::json::object();
    if (bundle_or_raw.contains("projectSnapshot") && bundle_or_raw.at("projectSnapshot").is_object()) {
        proj = project_from_json(bundle_or_raw.at("projectSnapshot"));
        if (bundle_or_raw.contains("meta") && bundle_or_raw.at("meta").is_object()) {
            meta_overrides = bundle_or_raw.at("meta");
            // Avoid colliding with built-in template IDs on import
            const std::string orig_id = lower_str(meta_overrides.value("id", ""));
            bool is_builtin = false;
            for (const auto& bi : list_studio_templates()) {
                if (lower_str(bi.id) == orig_id) is_builtin = true;
            }
            if (is_builtin) meta_overrides.erase("id");
            else if (!orig_id.empty()) meta_overrides["templateId"] = meta_overrides.value("id", "");
        }
    } else if (bundle_or_raw.contains("shots") && bundle_or_raw.at("shots").is_array()) {
        proj = project_from_json(bundle_or_raw);
    } else {
        if (err_out) *err_out = "Invalid template JSON: missing projectSnapshot or shots";
        return std::nullopt;
    }
    return save_custom_template_file(workspace_dir, proj, meta_overrides, out_file_path, err_out);
}

namespace {

std::string replace_all_str(std::string s, const std::string& from, const std::string& to) {
    if (from.empty() || from == to) return s;
    size_t pos = 0;
    while ((pos = s.find(from, pos)) != std::string::npos) {
        s.replace(pos, from.size(), to);
        pos += to.size();
    }
    return s;
}

void strip_local_paths_from_project(StudioProject& p) {
    for (auto& a : p.assets) {
        if (!a.file_path.empty() && (a.file_path.find(":\\") != std::string::npos || a.file_path.find(":/") != std::string::npos)) {
            a.file_path.clear();
        }
        if (a.refmod_path.has_value() && (a.refmod_path->find(":\\") != std::string::npos || a.refmod_path->find(":/") != std::string::npos)) {
            a.refmod_path.reset();
        }
    }
}

} // namespace

std::optional<StudioProject> remix_studio_template(
    const std::string& workspace_dir,
    const std::string& template_id,
    const std::string& remix_premise,
    const nlohmann::json& character_overrides,
    bool use_provider_vlm,
    std::string* out_engine_used,
    std::string* err_out) {
    if (template_id.empty()) {
        if (err_out) *err_out = "templateId is required for remix";
        return std::nullopt;
    }
    auto proj_opt = instantiate_any_template(workspace_dir, template_id, {}, err_out);
    if (!proj_opt.has_value()) return std::nullopt;
    StudioProject proj = std::move(*proj_opt);

    const std::string premise = remix_premise;
    if (!premise.empty()) {
        proj.name = proj.name + " · Remix";
    }

    // Apply character / slot overrides across shots, assets, and subtitles
    if (character_overrides.is_object() && !character_overrides.empty()) {
        for (auto it = character_overrides.begin(); it != character_overrides.end(); ++it) {
            if (!it.value().is_string()) continue;
            const std::string src_name = it.key();
            const std::string dst_name = it.value().get<std::string>();
            if (src_name.empty() || dst_name.empty()) continue;
            for (auto& a : proj.assets) {
                a.name = replace_all_str(a.name, src_name, dst_name);
                a.prompt = replace_all_str(a.prompt, src_name, dst_name);
            }
            for (auto& s : proj.shots) {
                s.title = replace_all_str(s.title, src_name, dst_name);
                s.speaker = replace_all_str(s.speaker, src_name, dst_name);
                s.dialogue = replace_all_str(s.dialogue, src_name, dst_name);
                s.prompt = replace_all_str(s.prompt, src_name, dst_name);
            }
        }
    }

    std::string engine_used = "deterministic_offline";
    bool vlm_applied = false;
    if (use_provider_vlm && !premise.empty()) {
        nlohmann::json shots_in = nlohmann::json::array();
        for (const auto& s : proj.shots) {
            shots_in.push_back({
                {"code", s.code},
                {"title", s.title},
                {"speaker", s.speaker},
                {"dialogue", s.dialogue},
                {"prompt", s.prompt}
            });
        }
        const std::string sys_prompt =
            "You are a film director remixing a storyboard template JSON. Return ONLY a strict JSON array matching the input shot count, each item containing {title, speaker, dialogue, prompt}. Keep English visual prompts positive and concise.";
        const std::string usr_prompt =
            "New premise: " + premise + "\nOriginal shots:\n" + shots_in.dump();
        const ProviderCallResult vr = chat_vlm_via_provider(sys_prompt, usr_prompt, {}, {}, 45000);
        if (vr.ok && !vr.text.empty()) {
            try {
                const size_t lb = vr.text.find('[');
                const size_t rb = vr.text.rfind(']');
                if (lb != std::string::npos && rb != std::string::npos && rb > lb) {
                    const nlohmann::json arr = nlohmann::json::parse(vr.text.substr(lb, rb - lb + 1));
                    if (arr.is_array() && !arr.empty()) {
                        const size_t n = std::min(proj.shots.size(), arr.size());
                        for (size_t i = 0; i < n; ++i) {
                            const auto& item = arr.at(i);
                            if (!item.is_object()) continue;
                            if (item.contains("title") && item.at("title").is_string() && !item.at("title").get<std::string>().empty()) {
                                proj.shots[i].title = item.at("title").get<std::string>();
                            }
                            if (item.contains("speaker") && item.at("speaker").is_string()) {
                                proj.shots[i].speaker = item.at("speaker").get<std::string>();
                            }
                            if (item.contains("dialogue") && item.at("dialogue").is_string()) {
                                proj.shots[i].dialogue = item.at("dialogue").get<std::string>();
                            }
                            if (item.contains("prompt") && item.at("prompt").is_string() && !item.at("prompt").get<std::string>().empty()) {
                                const std::string candidate = item.at("prompt").get<std::string>();
                                if (lint_h3_prompt(candidate, proj.shots[i].mode, 1.0).ok) {
                                    proj.shots[i].prompt = candidate;
                                }
                            }
                        }
                        engine_used = "provider_vlm:" + vr.provider_id;
                        vlm_applied = true;
                    }
                }
            } catch (...) {
            }
        }
    }

    if (!vlm_applied && !premise.empty()) {
        // Deterministic offline premise adaptation across shots while keeping camera grammar intact
        const std::string short_prem = premise.size() > 140 ? premise.substr(0, 140) : premise;
        for (size_t i = 0; i < proj.shots.size(); ++i) {
            auto& s = proj.shots[i];
            if (i == 0) {
                s.title = s.code + " · " + short_prem.substr(0, std::min<size_t>(24, short_prem.size()));
            }
            if (!s.dialogue.empty()) {
                s.dialogue = "[" + short_prem.substr(0, std::min<size_t>(18, short_prem.size())) + "] " + s.dialogue;
            }
            s.prompt = s.prompt + " Remixed narrative focus: " + short_prem + ".";
        }
    }

    proj.subtitles.clear();
    proj.extra_fields["remixedFromTemplateId"] = template_id;
    proj.extra_fields["remixPremise"] = premise;
    proj.extra_fields["remixEngine"] = engine_used;
    populate_subtitles_and_canvas(proj);
    if (out_engine_used) *out_engine_used = engine_used;
    return proj;
}

nlohmann::json sync_template_feed(
    const std::string& workspace_dir,
    const std::string& feed_url_or_path,
    std::string* err_out) {
    if (feed_url_or_path.empty()) {
        if (err_out) *err_out = "feedUrlOrPath is required for sync_feed";
        return {};
    }
    std::string raw_json;
    std::string source_kind;
    if (is_safe_http_url(feed_url_or_path)) {
        source_kind = "remote_url";
        const HttpResponse resp = http_download_bytes(feed_url_or_path, {}, 30000);
        if (!resp.ok() || resp.body.empty()) {
            if (err_out) *err_out = "Failed fetching template feed URL: " + (resp.error.empty() ? ("HTTP " + std::to_string(resp.status_code)) : resp.error);
            return {};
        }
        raw_json = resp.body;
    } else {
        source_kind = "local_file";
        const fs::path fp = directcut::utf8_to_path(feed_url_or_path);
        std::error_code ec;
        if (!fs::exists(fp, ec) || !fs::is_regular_file(fp, ec)) {
            if (err_out) *err_out = "Template feed file not found: " + feed_url_or_path;
            return {};
        }
        raw_json = read_tpl_file(fp);
    }

    nlohmann::json doc;
    try {
        doc = nlohmann::json::parse(raw_json);
    } catch (const std::exception& e) {
        if (err_out) *err_out = std::string("Invalid template feed JSON: ") + e.what();
        return {};
    }

    nlohmann::json items = nlohmann::json::array();
    if (doc.is_array()) items = doc;
    else if (doc.is_object() && doc.contains("templates") && doc.at("templates").is_array()) items = doc.at("templates");
    else if (doc.is_object() && (doc.contains("projectSnapshot") || doc.contains("shots"))) items.push_back(doc);
    else {
        if (err_out) *err_out = "Template feed must be an array or object containing 'templates'";
        return {};
    }

    nlohmann::json imported = nlohmann::json::array();
    nlohmann::json skipped = nlohmann::json::array();
    for (const auto& item : items) {
        if (!item.is_object()) continue;
        nlohmann::json sanitized = item;
        if (sanitized.contains("projectSnapshot") && sanitized.at("projectSnapshot").is_object()) {
            StudioProject tmp = project_from_json(sanitized.at("projectSnapshot"));
            strip_local_paths_from_project(tmp);
            sanitized["projectSnapshot"] = to_json(tmp);
        }
        std::string fpath;
        std::string item_err;
        auto meta = import_custom_template_json(workspace_dir, sanitized, &fpath, &item_err);
        if (meta.has_value()) {
            imported.push_back({{"id", meta->id}, {"name", meta->name}, {"filePath", fpath}});
        } else {
            skipped.push_back({{"error", item_err}});
        }
    }

    return {
        {"ok", true},
        {"source", feed_url_or_path},
        {"sourceKind", source_kind},
        {"importedCount", imported.size()},
        {"skippedCount", skipped.size()},
        {"imported", std::move(imported)},
        {"skipped", std::move(skipped)}
    };
}

} // namespace directstudio
