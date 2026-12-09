#include "directcut/media_engine.hpp"
#include "directcut/audio_engine.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/room_io.hpp"
#include "directcut/text_renderer.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <unordered_map>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/mathematics.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <libswscale/swscale.h>
}

namespace directcut {

namespace {

uint32_t even_dim(uint32_t v) { return std::max<uint32_t>(2, (v / 2) * 2); }

AVRational rational_fps_for(double fps) {
    if (std::abs(fps - 23.976) < 0.02 || std::abs(fps - 24000.0 / 1001.0) < 0.01) return {24000, 1001};
    if (std::abs(fps - 29.97)  < 0.02 || std::abs(fps - 30000.0 / 1001.0) < 0.01) return {30000, 1001};
    if (std::abs(fps - 47.952) < 0.02 || std::abs(fps - 48000.0 / 1001.0) < 0.01) return {48000, 1001};
    if (std::abs(fps - 59.94)  < 0.02 || std::abs(fps - 60000.0 / 1001.0) < 0.01) return {60000, 1001};
    if (std::abs(fps - 119.88) < 0.02 || std::abs(fps - 120000.0 / 1001.0) < 0.01) return {120000, 1001};
    const int fps_i = std::max(1, static_cast<int>(std::lround(fps)));
    return {fps_i, 1};
}

double smoothstep(double p) {
    p = std::clamp(p, 0.0, 1.0);
    return p * p * (3.0 - 2.0 * p);
}

const AVCodec* pick_video_encoder(ExportCodec codec, std::string& chosen_name) {
    std::vector<const char*> candidates;
    if (codec == ExportCodec::Hevc) {
        candidates = {"hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_mf", "h264_nvenc", "h264_mf", "libopenh264", "mpeg4"};
    } else {
        candidates = {"h264_nvenc", "h264_qsv", "h264_amf", "h264_mf", "libopenh264", "mpeg4"};
    }
    for (const char* name : candidates) {
        if (const AVCodec* c = avcodec_find_encoder_by_name(name)) {
            chosen_name = name;
            return c;
        }
    }
    chosen_name = "mpeg4";
    return avcodec_find_encoder(AV_CODEC_ID_MPEG4);
}

AVCodecContext* open_working_video_encoder(
    ExportCodec codec,
    ExportColorSpace color_space,
    uint32_t width,
    uint32_t height,
    double fps,
    int bitrate_kbps,
    bool global_header,
    std::string& chosen_name
) {
    struct Candidate {
        const char* name;
        AVPixelFormat pix_fmt;
        const char* profile;
    };
    std::vector<Candidate> candidates;
    if (codec == ExportCodec::ProRes4444) {
        candidates = {
            {"prores_ks", AV_PIX_FMT_YUVA444P10LE, "4"},
            {"prores_ks", AV_PIX_FMT_YUV422P10LE,  "3"},
            {"prores_aw", AV_PIX_FMT_YUV422P10LE,  "3"},
            {"prores",    AV_PIX_FMT_YUV422P10LE,  "3"}
        };
    } else if (codec == ExportCodec::ProRes422HQ) {
        candidates = {
            {"prores_ks", AV_PIX_FMT_YUV422P10LE, "3"},
            {"prores_aw", AV_PIX_FMT_YUV422P10LE, "3"},
            {"prores",    AV_PIX_FMT_YUV422P10LE, "3"}
        };
    } else if (codec == ExportCodec::Hevc10) {
        candidates = {
            {"hevc_nvenc", AV_PIX_FMT_P010LE,       "main10"},
            {"hevc_qsv",   AV_PIX_FMT_P010LE,       "main10"},
            {"hevc_amf",   AV_PIX_FMT_P010LE,       "main10"},
            {"hevc_nvenc", AV_PIX_FMT_YUV420P,      nullptr},
            {"hevc_mf",    AV_PIX_FMT_YUV420P,      nullptr},
            {"h264_nvenc", AV_PIX_FMT_YUV420P,      nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P,      nullptr}
        };
    } else if (codec == ExportCodec::Hevc) {
        candidates = {
            {"hevc_nvenc", AV_PIX_FMT_YUV420P, nullptr},
            {"hevc_qsv",   AV_PIX_FMT_YUV420P, nullptr},
            {"hevc_amf",   AV_PIX_FMT_YUV420P, nullptr},
            {"hevc_mf",    AV_PIX_FMT_YUV420P, nullptr},
            {"h264_nvenc", AV_PIX_FMT_YUV420P, nullptr},
            {"h264_mf",    AV_PIX_FMT_YUV420P, nullptr},
            {"libopenh264", AV_PIX_FMT_YUV420P, nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P, nullptr}
        };
    } else {
        candidates = {
            {"h264_nvenc", AV_PIX_FMT_YUV420P, nullptr},
            {"h264_qsv",   AV_PIX_FMT_YUV420P, nullptr},
            {"h264_amf",   AV_PIX_FMT_YUV420P, nullptr},
            {"h264_mf",    AV_PIX_FMT_YUV420P, nullptr},
            {"libopenh264", AV_PIX_FMT_YUV420P, nullptr},
            {"mpeg4",      AV_PIX_FMT_YUV420P, nullptr}
        };
    }

    const AVRational fr = rational_fps_for(fps);
    const int fps_i = std::max(1, static_cast<int>(std::lround(av_q2d(fr))));
    for (const auto& cand : candidates) {
        const AVCodec* enc = avcodec_find_encoder_by_name(cand.name);
        if (!enc) continue;
        AVCodecContext* ctx = avcodec_alloc_context3(enc);
        if (!ctx) continue;

        ctx->width = static_cast<int>(width);
        ctx->height = static_cast<int>(height);
        ctx->framerate = fr;
        ctx->time_base = av_inv_q(fr);
        ctx->gop_size = (std::strncmp(cand.name, "prores", 6) == 0) ? 1 : (fps_i * 2);
        ctx->max_b_frames = 0;
        ctx->pix_fmt = cand.pix_fmt;
        if (std::strncmp(cand.name, "prores", 6) != 0) {
            ctx->bit_rate = static_cast<int64_t>(bitrate_kbps) * 1000;
        }
        ctx->color_range = AVCOL_RANGE_MPEG;
        if (color_space == ExportColorSpace::HdrHlg) {
            ctx->color_primaries = AVCOL_PRI_BT2020;
            ctx->colorspace = AVCOL_SPC_BT2020_NCL;
            ctx->color_trc = AVCOL_TRC_ARIB_STD_B67;
        } else if (color_space == ExportColorSpace::HdrPq) {
            ctx->color_primaries = AVCOL_PRI_BT2020;
            ctx->colorspace = AVCOL_SPC_BT2020_NCL;
            ctx->color_trc = AVCOL_TRC_SMPTE2084;
        } else {
            ctx->color_primaries = AVCOL_PRI_BT709;
            ctx->colorspace = AVCOL_SPC_BT709;
            ctx->color_trc = AVCOL_TRC_BT709;
        }
        if (global_header) ctx->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;

        if (std::strstr(cand.name, "nvenc") != nullptr) {
            av_opt_set(ctx->priv_data, "preset", "p4", 0);
            av_opt_set(ctx->priv_data, "rc", "vbr", 0);
            if (cand.profile) av_opt_set(ctx->priv_data, "profile", cand.profile, 0);
        } else if (std::strncmp(cand.name, "prores", 6) == 0) {
            if (cand.profile) av_opt_set(ctx->priv_data, "profile", cand.profile, 0);
            av_opt_set(ctx->priv_data, "vendor", "apl0", 0);
        } else if (cand.profile) {
            av_opt_set(ctx->priv_data, "profile", cand.profile, 0);
        }

        if (avcodec_open2(ctx, enc, nullptr) >= 0) {
            chosen_name = cand.name;
            return ctx;
        }
        avcodec_free_context(&ctx);
    }

    (void)pick_video_encoder(codec, chosen_name);
    return nullptr;
}

bool write_packets(AVFormatContext* fmt, AVCodecContext* ctx, AVStream* st, AVPacket* pkt) {
    while (true) {
        const int ret = avcodec_receive_packet(ctx, pkt);
        if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) return true;
        if (ret < 0) return false;
        av_packet_rescale_ts(pkt, ctx->time_base, st->time_base);
        pkt->stream_index = st->index;
        const int wret = av_interleaved_write_frame(fmt, pkt);
        av_packet_unref(pkt);
        if (wret < 0) return false;
    }
}

enum class RenderLayerScope { All, VisualOnly, OverlayOnly };

struct PreparedTrackClips {
    const Track* track = nullptr;
    std::vector<const Clip*> clips;
};

std::vector<PreparedTrackClips> prepare_video_tracks(const Project& project) {
    std::vector<PreparedTrackClips> out;
    out.reserve(project.video_tracks.size());
    for (const auto& track : project.video_tracks) {
        if (track.hidden) continue;
        PreparedTrackClips pt;
        pt.track = &track;
        for (const auto& c : project.clips) {
            if (c.track_id == track.id && c.kind != ClipKind::Audio) {
                pt.clips.push_back(&c);
            }
        }
        std::sort(pt.clips.begin(), pt.clips.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
        out.push_back(std::move(pt));
    }
    return out;
}

struct FramePinStorage {
    std::vector<std::shared_ptr<const VideoFrameRGBA>> decoded_frames;
    std::vector<std::shared_ptr<const std::vector<uint8_t>>> text_buffers;
};

struct TransitionSpan {
    double start = 0.0;
    double end = 0.0;
    bool active = false;
};

TransitionSpan compute_video_transition_span(
    const Project& project,
    const Clip& prev,
    const Clip& curr
) {
    TransitionSpan sp;
    if (!curr.transition_in.has_value()) return sp;
    const double touch_tol = std::max(0.02, 0.5 / std::max(1.0, project.fps));
    if (std::abs(prev.end() - curr.start) > touch_tol) return sp;
    const double cut = curr.start;
    const double frame_dur = 1.0 / std::max(1.0, project.fps);

    if (curr.transition_in->kind == TransitionKind::DipToBlack) {
        const double half = std::min({curr.transition_in->duration * 0.5, prev.duration * 0.49, curr.duration * 0.49});
        if (half <= 1e-4) return sp;
        sp.start = cut - half;
        sp.end = cut + half;
        sp.active = true;
        return sp;
    }

    // Symmetrical media-handle borrow matching AudioMixerCore & Editroom Project.transitionSpan:
    // prefer real source headroom on `curr` (before cut), then real tailroom on `prev` (after cut),
    // falling back to symmetrical centered split only when neither clip has spare handles.
    auto asset_dur_of = [&](const Clip& c) -> double {
        if (!c.asset_id.has_value()) return 0.0;
        const MediaAsset* a = project.find_asset(*c.asset_id);
        return a ? a->duration : 0.0;
    };
    auto head_room_of = [&](const Clip& c) -> double {
        if (!c.plays_source()) return 1e9;
        // Matches AudioMixerCore & reversed sampling (`asset_dur - source_time_at(t)`):
        // earlier timeline `t < start` moves `source_time_at(t)` toward 0, so real headroom is always `source_start / speed`.
        return std::max(0.0, c.source_start / std::max(0.01, c.speed));
    };
    auto tail_room_of = [&](const Clip& c) -> double {
        if (!c.plays_source()) return 1e9;
        const double d = asset_dur_of(c);
        return d > 0.0 ? std::max(0.0, (d - (c.source_start + c.source_length())) / std::max(0.01, c.speed)) : 0.0;
    };

    const double want = std::min({curr.transition_in->duration, prev.duration, curr.duration});
    const double head_v = head_room_of(curr);
    const double tail_v = tail_room_of(prev);

    if (head_v >= want && want >= frame_dur) {
        sp.start = cut - want;
        sp.end = cut;
        sp.active = true;
        return sp;
    }
    if (tail_v >= want && want >= frame_dur) {
        sp.start = cut;
        sp.end = cut + want;
        sp.active = true;
        return sp;
    }
    if (head_v >= frame_dur && tail_v >= frame_dur && (head_v + tail_v) >= frame_dur * 2.0) {
        const double take_head = std::min(head_v, want * 0.5);
        const double take_tail = std::min(tail_v, want - take_head);
        const double extra_head = std::min(head_v - take_head, std::max(0.0, want - take_head - take_tail));
        sp.start = cut - (take_head + extra_head);
        sp.end = cut + take_tail;
        if (sp.end > sp.start + 1e-4) {
            sp.active = true;
            return sp;
        }
    } else if (std::max(head_v, tail_v) >= frame_dur) {
        if (head_v >= tail_v) {
            const double lead = std::min(want, head_v);
            sp.start = cut - lead;
            sp.end = cut;
            sp.active = true;
            return sp;
        } else {
            const double tail = std::min(want, tail_v);
            sp.start = cut;
            sp.end = cut + tail;
            sp.active = true;
            return sp;
        }
    }

    const double half = std::min({curr.transition_in->duration * 0.5, prev.duration * 0.49, curr.duration * 0.49});
    if (half > 1e-4) {
        sp.start = cut - half;
        sp.end = cut + half;
        sp.active = true;
    }
    return sp;
}

void build_project_layers(
    const Project& project,
    const std::vector<PreparedTrackClips>& prepared_tracks,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    RenderLayerScope scope,
    FramePinStorage& pin_storage,
    std::vector<CompositeLayer>& layers,
    bool allow_scrub_cache = false,
    bool allow_layer_fsr1 = false,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool skip_captions = false
) {
    if (out_preload_hit) *out_preload_hit = false;
    // Video tracks are ordered bottom-to-top (index 0 = V1), clips pre-sorted by start.
    for (const auto& pt : prepared_tracks) {
        const auto& tclips = pt.clips;
        if (tclips.empty()) continue;

        // Active-track range pruning: compute track's max transition margin and skip inactive tracks/segments immediately.
        double track_max_trans = 0.0;
        const double track_min_s = tclips.front()->start;
        double track_max_e = 0.0;
        for (const Clip* cp : tclips) {
            if (cp->end() > track_max_e) track_max_e = cp->end();
            if (cp->transition_in.has_value()) {
                track_max_trans = std::max(track_max_trans, cp->transition_in->duration);
            }
        }
        if (time_sec < track_min_s - track_max_trans - 0.05 || time_sec > track_max_e + track_max_trans + 0.05) {
            continue;
        }

        for (size_t i = 0; i < tclips.size(); ++i) {
            const Clip& c = *tclips[i];
            if (c.start - track_max_trans - 0.05 > time_sec) break;
            if (c.end() + track_max_trans + 0.05 < time_sec) continue;
            if (scope == RenderLayerScope::VisualOnly && c.kind == ClipKind::Text) continue;
            if (scope == RenderLayerScope::OverlayOnly && c.kind != ClipKind::Text) continue;

            // Check transition overlap with previous / next clip on the same track (with symmetrical media-handle borrow).
            double eff_start = c.start;
            double eff_end = c.end();
            double trans_opacity = 1.0;
            bool wipe_on = false;
            double wipe_prog = 1.0;
            bool trans_active = false;
            TransitionKind trans_kind = TransitionKind::Dissolve;
            double trans_prog = 1.0;
            bool trans_outgoing = false;

            // Incoming transition on clip `c` (supports all 16 Wave 2 cinematic transitions).
            if (c.transition_in.has_value() && i > 0) {
                const auto sp = compute_video_transition_span(project, *tclips[i - 1], c);
                if (sp.active) {
                    const double t0 = sp.start;
                    const double t1 = sp.end;
                    const TransitionKind tk = c.transition_in->kind;
                    if (tk == TransitionKind::DipToBlack) {
                        const double half = std::max(1e-6, t1 - c.start);
                        if (time_sec >= c.start && time_sec < t1) {
                            trans_opacity *= std::clamp((time_sec - c.start) / half, 0.0, 1.0);
                        }
                    } else {
                        eff_start = std::min(eff_start, t0);
                        if (time_sec >= t0 && time_sec < t1) {
                            const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                            if (tk == TransitionKind::Dissolve) {
                                trans_opacity *= p;
                            } else if (tk == TransitionKind::Wipe) {
                                wipe_on = true;
                                wipe_prog = smoothstep(p);
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = wipe_prog;
                                trans_outgoing = false;
                            } else {
                                trans_active = true;
                                trans_kind = tk;
                                trans_prog = p;
                                trans_outgoing = false;
                            }
                        }
                    }
                }
            }

            // Outgoing transition triggered by next clip `tclips[i + 1]`.
            if (i + 1 < tclips.size() && tclips[i + 1]->transition_in.has_value()) {
                const auto& next = *tclips[i + 1];
                const auto sp = compute_video_transition_span(project, c, next);
                if (sp.active) {
                    const double t0 = sp.start;
                    const double t1 = sp.end;
                    const TransitionKind tk = next.transition_in->kind;
                    if (tk == TransitionKind::DipToBlack) {
                        const double half = std::max(1e-6, next.start - t0);
                        if (time_sec >= t0 && time_sec < next.start) {
                            trans_opacity *= std::clamp((next.start - time_sec) / half, 0.0, 1.0);
                        }
                    } else {
                        eff_end = std::max(eff_end, t1);
                        if (time_sec >= t0 && time_sec < t1 && tk != TransitionKind::Dissolve && tk != TransitionKind::Wipe) {
                            const double p = std::clamp((time_sec - t0) / std::max(1e-6, t1 - t0), 0.0, 1.0);
                            trans_active = true;
                            trans_kind = tk;
                            trans_prog = p;
                            trans_outgoing = true;
                        }
                    }
                }
            }

            if (time_sec < eff_start || time_sec >= eff_end) continue;

            // Clip fade-in / fade-out curves.
            const double local_t = std::clamp(time_sec - c.start, 0.0, c.duration);
            double opacity = trans_opacity;
            if (c.fade_in > 1e-6 && time_sec < c.start + c.fade_in) {
                opacity *= apply_fade_curve(c.fade_in_curve.value_or(FadeCurve::Linear), (time_sec - c.start) / c.fade_in);
            }
            if (c.fade_out > 1e-6 && time_sec > c.end() - c.fade_out) {
                opacity *= apply_fade_curve(c.fade_out_curve.value_or(FadeCurve::Linear), (c.end() - time_sec) / c.fade_out);
            }

            CompositeLayer layer;
            layer.time_sec = time_sec;
            layer.opacity = std::clamp(opacity * evaluate_clip_keyframe(c, "opacity", local_t, 1.0), 0.0, 1.0);
            layer.wipe_enabled = wipe_on;
            layer.wipe_progress = wipe_prog;
            layer.transition_active = trans_active;
            layer.transition_kind = trans_kind;
            layer.transition_progress = trans_prog;
            layer.transition_outgoing = trans_outgoing;
            if (c.transform.has_value()) {
                const auto& tf = *c.transform;
                auto eval_curve = [](const std::string& mode, double p1, double p2, double p3, double p4, bool smooth, double t) -> double {
                    auto ramp_u = [smooth](double x) {
                        x = std::clamp(x, 0.0, 1.0);
                        return smooth ? (x * x * (3.0 - 2.0 * x)) : x;
                    };
                    if (mode == "in") {
                        return (p2 > p1) ? ramp_u((t - p1) / (p2 - p1)) : (t >= p1 ? 1.0 : 0.0);
                    }
                    if (mode == "out") {
                        return (p4 > p3) ? (1.0 - ramp_u((t - p3) / (p4 - p3))) : (t >= p3 ? 0.0 : 1.0);
                    }
                    // in_out
                    if (t < p2) return (p2 > p1) ? ramp_u((t - p1) / (p2 - p1)) : (t >= p1 ? 1.0 : 0.0);
                    if (t > p3) return (p4 > p3) ? (1.0 - ramp_u((t - p3) / (p4 - p3))) : 0.0;
                    return 1.0;
                };
                if (tf.zoom.has_value()) {
                    const auto& z = *tf.zoom;
                    const double f = eval_curve(z.mode, z.p1, z.p2, z.p3, z.p4, z.smooth, local_t);
                    const double from_s = z.from.value_or(1.0);
                    layer.scale = from_s + (tf.scale - from_s) * f;
                } else {
                    layer.scale = tf.scale;
                }
                layer.scale_x = tf.scale_x;
                layer.scale_y = tf.scale_y;
                layer.rotation = tf.rotation;
                const double zoom_off_k = (tf.zoom.has_value() && tf.scale > 1.0001)
                    ? std::clamp((layer.scale - 1.0) / std::max(1e-4, tf.scale - 1.0), 0.0, 1.0)
                    : 1.0;
                if (tf.x_move.has_value()) {
                    const auto& xm = *tf.x_move;
                    const double f = eval_curve(xm.mode, xm.p1, xm.p2, xm.p3, xm.p4, xm.smooth, local_t);
                    layer.offset_x = xm.from + (tf.x - xm.from) * f;
                } else {
                    layer.offset_x = tf.x * zoom_off_k;
                }
                if (tf.y_move.has_value()) {
                    const auto& ym = *tf.y_move;
                    const double f = eval_curve(ym.mode, ym.p1, ym.p2, ym.p3, ym.p4, ym.smooth, local_t);
                    layer.offset_y = ym.from + (tf.y - ym.from) * f;
                } else {
                    layer.offset_y = tf.y * zoom_off_k;
                }
            }
            // Wave 2 cubic Bezier keyframe overrides (x, y, scale, scale_x, scale_y, rotation, blur)
            if (c.keyframes.has_value() && !c.keyframes->empty()) {
                layer.offset_x = evaluate_clip_keyframe(c, "x", local_t, layer.offset_x);
                layer.offset_y = evaluate_clip_keyframe(c, "y", local_t, layer.offset_y);
                layer.scale    = std::max(0.01, evaluate_clip_keyframe(c, "scale", local_t, layer.scale));
                layer.scale_x  = std::max(0.01, evaluate_clip_keyframe(c, "scale_x", local_t, layer.scale_x));
                layer.scale_y  = std::max(0.01, evaluate_clip_keyframe(c, "scale_y", local_t, layer.scale_y));
                layer.rotation = evaluate_clip_keyframe(c, "rotation", local_t, layer.rotation);
                layer.keyframe_blur = std::clamp(evaluate_clip_keyframe(c, "blur", local_t, 0.0), 0.0, 1.0);
            }
            const bool is_media_visual = (c.kind == ClipKind::Video || c.kind == ClipKind::Image);
            // Solid & Text clips strictly bypass color grade / hue-sat / levels (matching Editroom).
            if (is_media_visual) {
                if (c.grade.has_value())          layer.grade = *c.grade;
                if (c.hue_saturation.has_value()) layer.hue_saturation = c.hue_saturation;
                if (c.levels.has_value())         layer.levels = c.levels;
            }
            if (c.green_screen.has_value())    layer.green_screen = c.green_screen;
            if (c.mask.has_value())            layer.mask = c.mask;
            if (c.drop_shadow.has_value())     layer.drop_shadow = c.drop_shadow;
            if (c.flex_crop.has_value())       layer.flex_crop = c.flex_crop;
            if (c.background_fill.has_value()) layer.background_fill = c.background_fill;
            if (c.fx_stack.has_value())        layer.fx_stack = *c.fx_stack;

            const double dst_aspect = static_cast<double>(out_width) / std::max<uint32_t>(1, out_height);
            auto clamp_zoom_offsets = [&](double src_aspect) {
                // Prevent black edges when zoomed in (scale > 1.0) without mask, rotation, non-uniform scale, FlexCrop, BackgroundFill, or explicit x/y keyframes.
                if (layer.scale <= 1.0001) return;
                if (c.mask.has_value() && c.mask->on) return;
                if (std::abs(layer.rotation) > 1e-4 || std::abs(layer.scale_x - 1.0) > 1e-4 || std::abs(layer.scale_y - 1.0) > 1e-4) return;
                if (c.flex_crop.has_value() && !c.flex_crop->is_identity()) return;
                if (c.background_fill.has_value() && c.background_fill->is_active()) return;
                if (c.keyframes.has_value() && (c.keyframes->count("x") || c.keyframes->count("y"))) return;
                const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
                const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;
                const double eff_sx = fit_sx * layer.scale;
                const double eff_sy = fit_sy * layer.scale;
                const double max_ox = std::max(0.0, 0.5 * (eff_sx - 1.0));
                const double max_oy = std::max(0.0, 0.5 * (eff_sy - 1.0));
                layer.offset_x = std::clamp(layer.offset_x, -max_ox, max_ox);
                layer.offset_y = std::clamp(layer.offset_y, -max_oy, max_oy);
            };

            if (c.kind == ClipKind::Solid) {
                clamp_zoom_offsets(dst_aspect);
                layer.is_solid = true;
                layer.solid_color = c.color;
                layers.push_back(std::move(layer));
            } else if (c.kind == ClipKind::Text) {
                if (!c.text.text.empty()) {
                    auto buf = render_text_layer_rgba_shared(c.text, out_width, out_height);
                    if (buf && !buf->empty()) {
                        layer.is_solid = false;
                        layer.has_alpha = true;
                        layer.src_width = out_width;
                        layer.src_height = out_height;
                        layer.src_rgba = buf->data();
                        pin_storage.text_buffers.push_back(std::move(buf));
                        layers.push_back(std::move(layer));
                    }
                }
            } else if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) && c.asset_id.has_value()) {
                const MediaAsset* asset = project.find_asset(*c.asset_id);
                if (!asset) continue;
                const std::string& path = asset->playable_path.value_or(asset->path);
                double src_t = 0.0;
                if (c.kind != ClipKind::Image) {
                    src_t = c.is_freeze() ? c.source_start : std::max(0.0, c.source_time_at(time_sec));
                    if (c.reversed.value_or(false) && asset->duration > 0.0) {
                        src_t = std::clamp(asset->duration - src_t, 0.0, asset->duration);
                    }
                }
                std::shared_ptr<const VideoFrameRGBA> frame;
                const uint32_t max_edge = std::max(out_width, out_height);
                bool decoded = false;
                if (preloader && preloader->try_take_preloaded(path, src_t, max_edge, frame)) {
                    decoded = true;
                    if (out_preload_hit) *out_preload_hit = true;
                }
                if (!decoded && allow_scrub_cache && c.kind == ClipKind::Video && max_edge <= 1280) {
                    decoded = ScrubCache::try_decode_cached_shared(path, src_t, max_edge, frame);
                }
                if (!decoded) {
                    decoded = decoder_pool.decode_frame_shared(path, src_t, max_edge, frame);
                }
                if (decoded && frame) {
                    const double src_aspect = (frame->height > 0)
                        ? static_cast<double>(frame->width) / frame->height
                        : dst_aspect;
                    clamp_zoom_offsets(src_aspect);
                    layer.is_solid = false;
                    layer.has_alpha = (c.kind == ClipKind::Image);
                    layer.source_color = asset->source_color;
                    layer.src_width = frame->width;
                    layer.src_height = frame->height;
                    layer.src_rgba = frame->rgba.data();
                    if (c.ffmpeg_vf.has_value() && !c.ffmpeg_vf->empty() && *c.ffmpeg_vf != "none") {
                        std::string vf_desc;
                        std::string vf_err;
                        if (resolve_ffmpeg_filter_spec(*c.ffmpeg_vf, "video", vf_desc, vf_err)) {
                            std::vector<uint8_t> filtered_rgba;
                            if (apply_ffmpeg_video_filter_rgba(frame->rgba, frame->width, frame->height,
                                                               project.fps, vf_desc, filtered_rgba, vf_err) &&
                                filtered_rgba.size() >= static_cast<size_t>(frame->width) * frame->height * 4) {
                                auto pinned_filtered = std::make_shared<std::vector<uint8_t>>(std::move(filtered_rgba));
                                layer.src_rgba = pinned_filtered->data();
                                pin_storage.text_buffers.push_back(std::move(pinned_filtered));
                            }
                        }
                    }
                    const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
                    const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;
                    const double drawn_w = static_cast<double>(out_width) * fit_sx * layer.scale;
                    const double drawn_h = static_cast<double>(out_height) * fit_sy * layer.scale;
                    if (allow_layer_fsr1 && drawn_w > static_cast<double>(frame->width) * 1.05 &&
                        drawn_h > static_cast<double>(frame->height) * 1.05) {
                        layer.enable_fsr1 = true;
                    }
                    pin_storage.decoded_frames.push_back(std::move(frame));
                    layers.push_back(std::move(layer));
                }
            }
        }
    }

    // Optional top-most CaptionTrack overlay (overrides + clip-bound cached transcripts + sidecar .srt/.vtt + 18 viral presets + 5 frame-deterministic motions + bilingual).
    if (!skip_captions && scope != RenderLayerScope::VisualOnly && project.captions.has_value() && !project.captions->hidden) {
        const ResolvedCaptionCue cue = resolve_caption_cue_at(project, time_sec);
        if (!cue.text.empty()) {
            const auto& st = project.captions->style;
            const auto preset_spec = resolve_caption_preset(st.preset.value_or("default"));
            const std::string eff_motion = st.motion.value_or(preset_spec.default_motion);
            auto buf = render_caption_cue_rgba_shared(cue, st, out_width, out_height, time_sec);
            if (buf && !buf->empty()) {
                CompositeLayer cap_layer;
                cap_layer.is_solid = false;
                cap_layer.has_alpha = true;
                cap_layer.src_width = out_width;
                cap_layer.src_height = out_height;
                cap_layer.src_rgba = buf->data();
                // Frame-deterministic entry motion (fade_up / pop) applied smoothly in GPU compositor
                const double elapsed = std::max(0.0, time_sec - cue.start);
                if (eff_motion == "fade_up") {
                    const double u = std::clamp(elapsed / 0.18, 0.0, 1.0);
                    const double ease = 1.0 - std::pow(1.0 - u, 3.0);
                    cap_layer.opacity = ease;
                    cap_layer.offset_y = (1.0 - ease) * 0.032;
                } else if (eff_motion == "pop") {
                    const double u = std::clamp(elapsed / 0.16, 0.0, 1.0);
                    const double overshoot = (u < 0.7)
                        ? (0.76 + (1.08 - 0.76) * (u / 0.7))
                        : (1.08 - 0.08 * ((u - 0.7) / 0.3));
                    cap_layer.scale = overshoot;
                    cap_layer.opacity = std::clamp(elapsed / 0.06, 0.0, 1.0);
                }
                pin_storage.text_buffers.push_back(std::move(buf));
                layers.push_back(std::move(cap_layer));
            }
        }
    }
}

bool render_project_frame_prepared_into(
    const Project& project,
    const std::vector<PreparedTrackClips>& prepared_tracks,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    RenderLayerScope scope,
    bool allow_scrub_cache = false,
    bool allow_layer_fsr1 = false,
    bool prefer_hdr16f = false,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool skip_captions = false,
    bool apply_master_vf = true
) {
    out_width = even_dim(out_width);
    out_height = even_dim(out_height);

    // Active-track segmented decode windowing: release decoders for clips outside [t - 1.5s, t + 1.5s]
    // before decoding the current frame so 20+ track / multi-segment projects stay tightly bounded.
    if (decoder_pool.active_stream_count() > 0 && project.clips.size() > 2) {
        decoder_pool.evict_outside_active_window(project, time_sec, 1.5);
    }

    // Pin immutable shared_ptr frame & text buffers alive until gpu.compose_frame_into() finishes (zero copies).
    FramePinStorage pin_storage;
    std::vector<CompositeLayer> layers;
    build_project_layers(project, prepared_tracks, time_sec, out_width, out_height, decoder_pool, scope,
                         pin_storage, layers, allow_scrub_cache, allow_layer_fsr1, preloader, out_preload_hit, skip_captions);

    if (!gpu.compose_frame_into(layers, out_width, out_height, dst_rgba, dst_bytes, prefer_hdr16f || project.hdr.value_or(false))) {
        return false;
    }
    if (apply_master_vf && scope == RenderLayerScope::All &&
        project.master_ffmpeg_vf.has_value() && !project.master_ffmpeg_vf->empty() &&
        *project.master_ffmpeg_vf != "none") {
        const size_t nbytes = static_cast<size_t>(out_width) * out_height * 4;
        if (dst_bytes >= nbytes) {
            std::string vf_desc;
            std::string vf_err;
            if (resolve_ffmpeg_filter_spec(*project.master_ffmpeg_vf, "video", vf_desc, vf_err)) {
                std::vector<uint8_t> in_copy(dst_rgba, dst_rgba + nbytes);
                std::vector<uint8_t> out_filtered;
                if (apply_ffmpeg_video_filter_rgba(in_copy, out_width, out_height, project.fps, vf_desc, out_filtered, vf_err) &&
                    out_filtered.size() >= nbytes) {
                    std::memcpy(dst_rgba, out_filtered.data(), nbytes);
                }
            }
        }
    }
    return true;
}

std::vector<uint8_t> render_project_frame_prepared(
    const Project& project,
    const std::vector<PreparedTrackClips>& prepared_tracks,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    RenderLayerScope scope,
    bool allow_scrub_cache = false,
    bool allow_layer_fsr1 = false,
    bool prefer_hdr16f = false,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool skip_captions = false,
    bool apply_master_vf = true
) {
    out_width = even_dim(out_width);
    out_height = even_dim(out_height);
    std::vector<uint8_t> out(static_cast<size_t>(out_width) * out_height * 4, 0);
    if (!render_project_frame_prepared_into(
            project, prepared_tracks, time_sec, out_width, out_height, out.data(), out.size(),
            decoder_pool, gpu, scope, allow_scrub_cache, allow_layer_fsr1, prefer_hdr16f, preloader, out_preload_hit,
            skip_captions, apply_master_vf)) {
        out.clear();
    }
    return out;
}

} // namespace

std::vector<uint8_t> render_project_frame(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu
) {
    return render_project_frame_with_preload(project, time_sec, out_width, out_height, decoder_pool, gpu, nullptr, nullptr, false);
}

bool render_project_frame_into(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    DualPreloadDecoder* preloader,
    bool* out_preload_hit,
    bool prefer_hdr16f
) {
    const auto prepared = prepare_video_tracks(project);
    const bool is_preview = (std::max(out_width, out_height) <= 1280);
    const bool ok = render_project_frame_prepared_into(
        project, prepared, time_sec, out_width, out_height, dst_rgba, dst_bytes,
        decoder_pool, gpu, RenderLayerScope::All, is_preview, false, prefer_hdr16f, preloader, out_preload_hit
    );
    if (preloader) {
        preloader->schedule_next_cut(project, time_sec, std::max(out_width, out_height));
    }
    return ok;
}

std::vector<uint8_t> render_project_frame_with_preload(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    DualPreloadDecoder* preloader,
    bool* out_preload_hit,
    bool prefer_hdr16f
) {
    out_width = even_dim(out_width);
    out_height = even_dim(out_height);
    std::vector<uint8_t> rgba(static_cast<size_t>(out_width) * out_height * 4, 0);
    if (!render_project_frame_into(
            project, time_sec, out_width, out_height, rgba.data(), rgba.size(),
            decoder_pool, gpu, preloader, out_preload_hit, prefer_hdr16f)) {
        rgba.clear();
    }
    return rgba;
}

ExportResult export_project(
    const Project& project,
    WgpuCompositor& gpu,
    const ExportOptions& options
) {
    ExportResult res;
    const double t_start = (options.range_only && project.in_point.has_value()) ? std::max(0.0, *project.in_point) : 0.0;
    const double proj_end = project.duration();
    const double t_end = (options.range_only && project.out_point.has_value()) ? std::min(proj_end, *project.out_point) : proj_end;
    const double span = t_end - t_start;
    if (span <= 1e-3) {
        res.error = "Project timeline is empty (duration <= 0)";
        return res;
    }

    const uint32_t out_w = even_dim(options.width > 0 ? options.width : static_cast<uint32_t>(project.width));
    const uint32_t out_h = even_dim(options.height > 0 ? options.height : static_cast<uint32_t>(project.height));
    const double raw_fps = options.fps > 0.0 ? options.fps : project.fps;
    const AVRational fr = rational_fps_for(raw_fps);
    const double fps = av_q2d(fr);
    const int fps_i = std::max(1, static_cast<int>(std::lround(fps)));
    const uint64_t total_frames = std::max<uint64_t>(1, static_cast<uint64_t>(std::llround(span * fps)));

    auto is_cancelled = [&]() -> bool {
        return options.cancel_flag != nullptr && options.cancel_flag->load(std::memory_order_acquire);
    };
    auto cleanup_partial_output = [&]() {
        if (!options.output_path.empty()) {
            std::error_code ec;
            std::filesystem::remove(utf8_to_path(options.output_path), ec);
        }
    };

    if (is_cancelled()) {
        res.ok = false;
        res.cancelled = true;
        res.error = "Export cancelled";
        return res;
    }

    // Prepare AudioMixerCore + optional BS.1770-4 loudness mastering buffer when audio is included.
    AudioMixerCore mixer;
    std::vector<float> mastered_audio;
    const int64_t audio_start_sample = static_cast<int64_t>(std::llround(t_start * AudioMixerCore::kSampleRate));
    const int64_t audio_total_samples = static_cast<int64_t>(std::llround(span * AudioMixerCore::kSampleRate));
    if (options.include_audio || options.format == ExportFormat::Wav) {
        if (options.on_progress) options.on_progress(0.01, "Preparing audio");
        std::unordered_map<std::string, std::vector<float>> asset_pcm_cache;
        for (const auto& a : project.assets) {
            if (is_cancelled()) {
                res.ok = false;
                res.cancelled = true;
                res.error = "Export cancelled";
                return res;
            }
            if (!a.has_audio && a.kind != MediaKind::Audio) continue;
            auto pcm = decode_audio_48k_stereo(a.playable_path.value_or(a.path), 1800.0);
            if (!pcm.empty()) {
                asset_pcm_cache.emplace(a.id, pcm);
                mixer.register_pcm_asset(a.id, std::move(pcm));
            }
        }

        Project mix_project = project;
        std::unordered_map<std::string, std::string> filtered_audio_aliases;
        int next_filtered_idx = 0;
        for (auto& mc : mix_project.clips) {
            if (!mc.asset_id.has_value() || !mc.ffmpeg_af.has_value() ||
                mc.ffmpeg_af->empty() || *mc.ffmpeg_af == "none") {
                continue;
            }
            auto it_pcm = asset_pcm_cache.find(*mc.asset_id);
            if (it_pcm == asset_pcm_cache.end() || it_pcm->second.empty()) continue;

            std::string af_desc;
            std::string af_err;
            if (!resolve_ffmpeg_filter_spec(*mc.ffmpeg_af, "audio", af_desc, af_err)) continue;

            const std::string cache_key = *mc.asset_id + "\n" + af_desc;
            auto it_alias = filtered_audio_aliases.find(cache_key);
            if (it_alias != filtered_audio_aliases.end()) {
                mc.asset_id = it_alias->second;
                continue;
            }

            std::vector<float> filtered_pcm = it_pcm->second;
            if (apply_ffmpeg_audio_filter_stereo48k(filtered_pcm, af_desc, af_err)) {
                const std::string virt_id = "__dc_ffaf_" + std::to_string(next_filtered_idx++);
                mixer.register_pcm_asset(virt_id, std::move(filtered_pcm));
                filtered_audio_aliases.emplace(cache_key, virt_id);
                mc.asset_id = virt_id;
            }
        }
        mixer.set_project(mix_project);

        // Render full timeline stereo mix for ITU-R BS.1770-4 loudness measurement & optional 4-pass mastering.
        if (audio_total_samples > 0) {
            mastered_audio.resize(static_cast<size_t>(audio_total_samples) * 2, 0.0f);
            constexpr int64_t kMixChunk = 8192;
            for (int64_t off = 0; off < audio_total_samples; off += kMixChunk) {
                if (is_cancelled()) {
                    res.ok = false;
                    res.cancelled = true;
                    res.error = "Export cancelled";
                    return res;
                }
                const size_t n = static_cast<size_t>(std::min<int64_t>(kMixChunk, audio_total_samples - off));
                mixer.render_block(audio_start_sample + off, mastered_audio.data() + static_cast<size_t>(off) * 2, n);
            }

            if (project.master_ffmpeg_af.has_value() && !project.master_ffmpeg_af->empty() &&
                *project.master_ffmpeg_af != "none") {
                std::string maf_desc;
                std::string maf_err;
                if (resolve_ffmpeg_filter_spec(*project.master_ffmpeg_af, "master_audio", maf_desc, maf_err)) {
                    (void)apply_ffmpeg_audio_filter_stereo48k(mastered_audio, maf_desc, maf_err);
                }
            }

            LoudnessResult lu;
            const bool use_ffmpeg_limiter = (options.mastering_engine.empty() || options.mastering_engine == "ffmpeg_avfilter");
            if (options.target_lufs.has_value()) {
                // Auto format-specific true-peak ceiling when caller leaves default (>= 0.0):
                // -1.1 dBTP for lossless WAV (PCM) vs -1.8 dBTP for lossy MP4/MOV (leaves headroom for native AAC MDCT transient overshoot).
                const double ceiling_dbtp = (options.true_peak_ceiling_dbtp < 0.0)
                    ? options.true_peak_ceiling_dbtp
                    : (options.format == ExportFormat::Wav ? -1.1 : -1.8);
                lu = normalize_loudness_lufs(mastered_audio, *options.target_lufs, ceiling_dbtp);
                if (use_ffmpeg_limiter) {
                    // 4x true-peak oversampled lookahead brickwall limiting (192kHz -> alimiter -> 48kHz).
                    // MP4/MOV uses limit=0.78 (-2.16 dBTP) to keep post-encode AAC MDCT transients strictly <= -1.3 dBTP.
                    const std::string lim_desc = (options.format == ExportFormat::Wav)
                        ? "aresample=192000,alimiter=level_in=1:level_out=1:limit=0.88:attack=5:release=50:level=disabled:latency=enabled,aresample=48000"
                        : "aresample=192000,alimiter=level_in=1:level_out=1:limit=0.78:attack=5:release=50:level=disabled:latency=enabled,aresample=48000";
                    std::string lim_err;
                    if (apply_ffmpeg_audio_filter_stereo48k(mastered_audio, lim_desc, lim_err)) {
                        lu = measure_loudness_bs1770(mastered_audio.data(), static_cast<size_t>(audio_total_samples));
                    }
                }
            } else {
                lu = measure_loudness_bs1770(mastered_audio.data(), static_cast<size_t>(audio_total_samples));
            }
            if (lu.valid) {
                res.measured_lufs = lu.lufs;
                res.true_peak_dbtp = lu.true_peak_dbtp;
            }
        }
    }

    // WAV 48kHz 24-bit stereo export path.
    if (options.format == ExportFormat::Wav) {
        AVFormatContext* fmt = nullptr;
        if (avformat_alloc_output_context2(&fmt, nullptr, "wav", options.output_path.c_str()) < 0 || !fmt) {
            res.error = "Failed to allocate WAV output context";
            return res;
        }
        const AVCodec* enc = avcodec_find_encoder(AV_CODEC_ID_PCM_S24LE);
        AVCodecContext* actx = avcodec_alloc_context3(enc);
        AVStream* ast = avformat_new_stream(fmt, nullptr);
        actx->sample_rate = AudioMixerCore::kSampleRate;
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        av_channel_layout_copy(&actx->ch_layout, &ch);
        actx->sample_fmt = AV_SAMPLE_FMT_S32; // PCM_S24LE takes S32 input samples shifted left by 8
        actx->time_base = {1, static_cast<int>(AudioMixerCore::kSampleRate)};
        if (avcodec_open2(actx, enc, nullptr) < 0 || avcodec_parameters_from_context(ast->codecpar, actx) < 0) {
            avcodec_free_context(&actx);
            avformat_free_context(fmt);
            res.error = "Failed to open 24-bit WAV encoder";
            return res;
        }
        ast->time_base = actx->time_base;
        if (avio_open(&fmt->pb, options.output_path.c_str(), AVIO_FLAG_WRITE) < 0 || avformat_write_header(fmt, nullptr) < 0) {
            avcodec_free_context(&actx);
            avformat_free_context(fmt);
            res.error = "Failed to open WAV output file";
            return res;
        }

        constexpr size_t kChunk = 2048;
        AVFrame* af = av_frame_alloc();
        AVPacket* pkt = av_packet_alloc();
        int64_t written = 0;
        bool wav_cancelled = false;

        while (written < audio_total_samples) {
            if (is_cancelled()) {
                wav_cancelled = true;
                break;
            }
            const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, audio_total_samples - written));
            const float* src_ptr = mastered_audio.data() + static_cast<size_t>(written) * 2;
            af->format = AV_SAMPLE_FMT_S32;
            av_channel_layout_copy(&af->ch_layout, &ch);
            af->sample_rate = AudioMixerCore::kSampleRate;
            af->nb_samples = static_cast<int>(n);
            av_frame_get_buffer(af, 0);
            auto* dst = reinterpret_cast<int32_t*>(af->data[0]);
            for (size_t i = 0; i < n * 2; ++i) {
                const double clamped = std::clamp(static_cast<double>(src_ptr[i]), -1.0, 1.0);
                dst[i] = static_cast<int32_t>(std::llround(clamped * 2147483392.0));
            }
            af->pts = written;
            avcodec_send_frame(actx, af);
            write_packets(fmt, actx, ast, pkt);
            av_frame_unref(af);
            written += static_cast<int64_t>(n);
            if (options.on_progress) options.on_progress(static_cast<double>(written) / audio_total_samples, "Encoding WAV");
        }
        if (!wav_cancelled) {
            avcodec_send_frame(actx, nullptr);
            write_packets(fmt, actx, ast, pkt);
            av_write_trailer(fmt);
        }

        av_packet_free(&pkt);
        av_frame_free(&af);
        avcodec_free_context(&actx);
        avio_closep(&fmt->pb);
        avformat_free_context(fmt);

        if (wav_cancelled) {
            cleanup_partial_output();
            res.ok = false;
            res.cancelled = true;
            res.error = "Export cancelled";
            return res;
        }
        // Post-encode verification: decode the finalized WAV back to confirm BS.1770-4 loudness & true peak.
        {
            const auto decoded_wav = decode_audio_48k_stereo(options.output_path, span + 10.0);
            if (!decoded_wav.empty()) {
                const auto post_lu = measure_loudness_bs1770(decoded_wav.data(), decoded_wav.size() / 2);
                if (post_lu.valid) {
                    res.measured_lufs = post_lu.lufs;
                    res.true_peak_dbtp = post_lu.true_peak_dbtp;
                }
            }
        }
        if (options.on_progress) options.on_progress(1.0, "Done");
        res.ok = true;
        res.video_encoder_used = "pcm_s24le";
        res.frames_written = static_cast<uint64_t>(written);
        res.duration_sec = span;
        return res;
    }

    // MP4 / MOV (H.264 / HEVC 8&10-bit HDR / ProRes 422HQ & 4444) video + AAC/PCM24 audio export path.
    struct GpuPoolPurgeGuard {
        WgpuCompositor& compositor;
        ~GpuPoolPurgeGuard() { compositor.purge_transient_pools(); }
    } gpu_purge_guard{gpu};

    const bool is_prores = (options.codec == ExportCodec::ProRes422HQ || options.codec == ExportCodec::ProRes4444);
    const bool use_mov = (options.format == ExportFormat::Mov) || is_prores;
    const char* container_fmt = use_mov ? "mov" : "mp4";
    AVFormatContext* fmt = nullptr;
    if (avformat_alloc_output_context2(&fmt, nullptr, container_fmt, options.output_path.c_str()) < 0 || !fmt) {
        res.error = std::string("Failed to allocate ") + container_fmt + " output context";
        return res;
    }

    const bool is_web_quality = (options.quality == "web" || options.quality == "Web");
    const double bpp = is_web_quality
        ? ((options.codec == ExportCodec::Hevc || options.codec == ExportCodec::Hevc10) ? 0.08 : 0.10)
        : (options.codec == ExportCodec::Hevc10 ? 0.24 : 0.20);
    const int min_kbps = is_web_quality ? 800 : 1500;
    const int auto_kbps = std::max(min_kbps, static_cast<int>((static_cast<double>(out_w) * out_h * std::min(fps, 60.0) * bpp) / 1000.0));
    const int target_kbps = options.video_bitrate_kbps > 0 ? options.video_bitrate_kbps : auto_kbps;
    const bool global_hdr = (fmt->oformat->flags & AVFMT_GLOBALHEADER) != 0;

    std::string chosen_enc;
    AVCodecContext* vctx = open_working_video_encoder(options.codec, options.color_space, out_w, out_h, fps, target_kbps, global_hdr, chosen_enc);
    if (!vctx) {
        avformat_free_context(fmt);
        res.error = "No usable video encoder available";
        return res;
    }

    AVStream* vst = avformat_new_stream(fmt, nullptr);
    avcodec_parameters_from_context(vst->codecpar, vctx);
    vst->time_base = vctx->time_base;
    vst->avg_frame_rate = fr;
    vst->r_frame_rate = fr;

    AVCodecContext* actx = nullptr;
    AVStream* ast = nullptr;
    SwrContext* aswr = nullptr;
    bool audio_is_pcm24 = false;
    if (options.include_audio) {
        const AVCodec* aenc = is_prores
            ? avcodec_find_encoder(AV_CODEC_ID_PCM_S24LE)
            : avcodec_find_encoder(AV_CODEC_ID_AAC);
        if (!aenc) aenc = avcodec_find_encoder(AV_CODEC_ID_AAC);
        if (aenc) {
            audio_is_pcm24 = (aenc->id == AV_CODEC_ID_PCM_S24LE);
            actx = avcodec_alloc_context3(aenc);
            actx->sample_rate = AudioMixerCore::kSampleRate;
            AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
            av_channel_layout_copy(&actx->ch_layout, &ch);
            actx->sample_fmt = audio_is_pcm24 ? AV_SAMPLE_FMT_S32 : AV_SAMPLE_FMT_FLTP;
            const int effective_audio_kbps = (options.quality == "web")
                ? std::min(options.audio_bitrate_kbps, 160)
                : options.audio_bitrate_kbps;
            if (!audio_is_pcm24) actx->bit_rate = static_cast<int64_t>(effective_audio_kbps) * 1000;
            actx->time_base = {1, static_cast<int>(AudioMixerCore::kSampleRate)};
            if (global_hdr) actx->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
            if (avcodec_open2(actx, aenc, nullptr) >= 0) {
                ast = avformat_new_stream(fmt, nullptr);
                avcodec_parameters_from_context(ast->codecpar, actx);
                ast->time_base = actx->time_base;
                if (!audio_is_pcm24) {
                    swr_alloc_set_opts2(&aswr, &ch, AV_SAMPLE_FMT_FLTP, AudioMixerCore::kSampleRate,
                                        &ch, AV_SAMPLE_FMT_FLT, AudioMixerCore::kSampleRate, 0, nullptr);
                    swr_init(aswr);
                }
            } else {
                avcodec_free_context(&actx);
            }
        }
    }

    if (avio_open(&fmt->pb, options.output_path.c_str(), AVIO_FLAG_WRITE) < 0) {
        if (aswr) swr_free(&aswr);
        if (actx) avcodec_free_context(&actx);
        avcodec_free_context(&vctx);
        avformat_free_context(fmt);
        res.error = "Failed to open output file for writing";
        return res;
    }

    AVDictionary* mux_opts = nullptr;
    av_dict_set(&mux_opts, "movflags", "+faststart", 0);
    if (avformat_write_header(fmt, &mux_opts) < 0) {
        av_dict_free(&mux_opts);
        avio_closep(&fmt->pb);
        if (aswr) swr_free(&aswr);
        if (actx) avcodec_free_context(&actx);
        avcodec_free_context(&vctx);
        avformat_free_context(fmt);
        res.error = "avformat_write_header failed";
        return res;
    }
    av_dict_free(&mux_opts);

    SwsContext* vsws = sws_getContext(
        static_cast<int>(out_w), static_cast<int>(out_h), AV_PIX_FMT_RGBA,
        static_cast<int>(out_w), static_cast<int>(out_h), vctx->pix_fmt,
        SWS_BILINEAR, nullptr, nullptr, nullptr
    );
    AVFrame* vframe = av_frame_alloc();
    vframe->format = vctx->pix_fmt;
    vframe->width = static_cast<int>(out_w);
    vframe->height = static_cast<int>(out_h);
    vframe->color_range = vctx->color_range;
    vframe->color_primaries = vctx->color_primaries;
    vframe->colorspace = vctx->colorspace;
    vframe->color_trc = vctx->color_trc;
    av_frame_get_buffer(vframe, 32);

    AVPacket* pkt = av_packet_alloc();
    DecoderPool pool(8);

    // 1. Render & encode all video frames (with optional aspect Reframe crop + FSR 1.0 GPU upscale).
    const double proj_aspect = static_cast<double>(std::max(1, project.width)) / std::max(1, project.height);
    const double out_aspect = static_cast<double>(out_w) / std::max<uint32_t>(1, out_h);
    const bool needs_reframe = std::abs(proj_aspect - out_aspect) > 0.02;
    const uint32_t proj_w = even_dim(static_cast<uint32_t>(std::max(16, project.width)));
    const uint32_t proj_h = even_dim(static_cast<uint32_t>(std::max(16, project.height)));
    const bool needs_upscale = !needs_reframe && options.upscale_fsr1 && (out_w > proj_w || out_h > proj_h);
    const FfmpegCapabilities ff_caps = inspect_ffmpeg_capabilities();
    const std::string sub_engine = !options.subtitle_engine.empty()
        ? options.subtitle_engine
        : project.subtitle_render_engine.value_or("native");
    const bool ass_filter_ok = (ff_caps.filters.count("ass") && ff_caps.filters.at("ass"));
    bool use_ffmpeg_ass = (sub_engine == "ffmpeg_ass") &&
        project.captions.has_value() && !project.captions->hidden && ass_filter_ok;

    std::filesystem::path temp_ass_path;
    struct TempFileCleanupGuard {
        std::filesystem::path& path;
        ~TempFileCleanupGuard() {
            if (!path.empty()) {
                std::error_code ec;
                std::filesystem::remove(path, ec);
            }
        }
    } temp_ass_guard{temp_ass_path};

    std::string active_master_vf;
    if (project.master_ffmpeg_vf.has_value() && !project.master_ffmpeg_vf->empty() &&
        *project.master_ffmpeg_vf != "none") {
        std::string vf_err;
        if (!resolve_ffmpeg_filter_spec(*project.master_ffmpeg_vf, "video", active_master_vf, vf_err)) {
            active_master_vf.clear();
        }
    }

    if (use_ffmpeg_ass) {
        const std::string ass_text = build_ass_from_project_captions(project, out_w, out_h, t_start, t_end);
        if (!ass_text.empty()) {
            std::error_code ec;
            const auto tmp_dir = std::filesystem::temp_directory_path(ec);
            const auto uniq = std::chrono::steady_clock::now().time_since_epoch().count();
            temp_ass_path = (ec ? utf8_to_path(options.output_path).parent_path() : tmp_dir) /
                ("directcut_sub_" + std::to_string(uniq) + ".ass");
            std::ofstream ofs(temp_ass_path, std::ios::binary);
            if (ofs.is_open()) {
                ofs.write(ass_text.data(), static_cast<std::streamsize>(ass_text.size()));
                ofs.close();
                const auto u8s = temp_ass_path.generic_u8string();
                const std::string ass_utf8(reinterpret_cast<const char*>(u8s.data()), u8s.size());
                const std::string ass_filter = "ass=filename='" + escape_libavfilter_ass_path(ass_utf8) + "'";
                active_master_vf = active_master_vf.empty() ? ass_filter : (active_master_vf + "," + ass_filter);
            } else {
                temp_ass_path.clear();
                use_ffmpeg_ass = false;
            }
        } else {
            use_ffmpeg_ass = false;
        }
    }

    FfmpegVideoFilterSession master_vf_session;
    bool master_vf_ready = false;
    if (!active_master_vf.empty()) {
        std::string mf_err;
        master_vf_ready = master_vf_session.init(out_w, out_h, fps, active_master_vf, mf_err);
        if (!master_vf_ready) {
            use_ffmpeg_ass = false;
        }
    }

    bool has_text_clips = false;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Text && !c.text.text.empty()) {
            has_text_clips = true;
            break;
        }
    }
    const bool has_text_or_captions = has_text_clips ||
        (!use_ffmpeg_ass && project.captions.has_value() && !project.captions->hidden);

    const auto prepared_tracks = prepare_video_tracks(project);
    SwsContext* rsws = nullptr;
    uint32_t rsws_cw = 0, rsws_ch = 0;
    std::vector<uint8_t> cropped;
    std::vector<uint8_t> master_filtered_rgba;

    const bool export_hdr16f = (options.color_space != ExportColorSpace::Sdr709) || project.hdr.value_or(false);
    StallGuard watchdog(std::max(0.05, options.stall_timeout_sec));
    bool video_cancelled = false;
    bool video_stalled = false;
    uint64_t frames_encoded = 0;
    for (uint64_t fi = 0; fi < total_frames; ++fi) {
        if (is_cancelled()) {
            video_cancelled = true;
            break;
        }
        if (watchdog.is_stalled()) {
            video_stalled = true;
            break;
        }
        const double t = t_start + static_cast<double>(fi) * static_cast<double>(fr.den) / static_cast<double>(fr.num);
        std::vector<uint8_t> rgba;
        if (needs_reframe) {
            // Pass 1: Render visual layers (video/image/solid) in project native aspect, crop around (reframe_x, reframe_y),
            // then scale to (out_w, out_h). Text titles & captions are separated out so narrow vertical/square exports never clip letters.
            const uint32_t rw = proj_w;
            const uint32_t rh = proj_h;
            const auto full = render_project_frame_prepared(
                project, prepared_tracks, t, rw, rh, pool, gpu,
                has_text_or_captions ? RenderLayerScope::VisualOnly : RenderLayerScope::All,
                false, options.upscale_fsr1, export_hdr16f, nullptr, nullptr, use_ffmpeg_ass, false
            );
            uint32_t crop_w = rw;
            uint32_t crop_h = rh;
            if (out_aspect < proj_aspect) {
                crop_w = std::max<uint32_t>(2, std::min(rw, even_dim(static_cast<uint32_t>(std::lround(rh * out_aspect)))));
            } else {
                crop_h = std::max<uint32_t>(2, std::min(rh, even_dim(static_cast<uint32_t>(std::lround(rw / out_aspect)))));
            }
            const double fx = std::clamp(options.reframe_x, 0.0, 1.0);
            const double fy = std::clamp(options.reframe_y, 0.0, 1.0);
            const uint32_t x0 = static_cast<uint32_t>(std::llround((rw - crop_w) * fx));
            const uint32_t y0 = static_cast<uint32_t>(std::llround((rh - crop_h) * fy));

            cropped.resize(static_cast<size_t>(crop_w) * crop_h * 4);
            for (uint32_t y = 0; y < crop_h; ++y) {
                std::memcpy(
                    cropped.data() + static_cast<size_t>(y) * crop_w * 4,
                    full.data() + (static_cast<size_t>(y0 + y) * rw + x0) * 4,
                    static_cast<size_t>(crop_w) * 4
                );
            }
            if (crop_w == out_w && crop_h == out_h) {
                rgba = cropped;
            } else if (options.upscale_fsr1 && (out_w > crop_w || out_h > crop_h)) {
                rgba = gpu.upscale_fsr1(cropped, crop_w, crop_h, out_w, out_h, 0.25f);
            } else {
                rgba.resize(static_cast<size_t>(out_w) * out_h * 4);
                if (!rsws || rsws_cw != crop_w || rsws_ch != crop_h) {
                    if (rsws) sws_freeContext(rsws);
                    rsws = sws_getContext(
                        static_cast<int>(crop_w), static_cast<int>(crop_h), AV_PIX_FMT_RGBA,
                        static_cast<int>(out_w), static_cast<int>(out_h), AV_PIX_FMT_RGBA,
                        SWS_BICUBIC, nullptr, nullptr, nullptr
                    );
                    rsws_cw = crop_w;
                    rsws_ch = crop_h;
                }
                if (rsws) {
                    const uint8_t* sp[4] = {cropped.data(), nullptr, nullptr, nullptr};
                    int ss[4] = {static_cast<int>(crop_w * 4), 0, 0, 0};
                    uint8_t* dp[4] = {rgba.data(), nullptr, nullptr, nullptr};
                    int ds[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
                    sws_scale(rsws, sp, ss, 0, static_cast<int>(crop_h), dp, ds);
                }
            }

            // Pass 2: Rasterize active Text titles & CaptionTrack natively at target (out_w, out_h)
            // with 88% safe-area auto-wrap/shrink and GPU alpha-composite onto the reframed canvas.
            if (has_text_or_captions) {
                FramePinStorage ov_pins;
                std::vector<CompositeLayer> ov_layers;
                CompositeLayer base_layer;
                base_layer.is_solid = false;
                base_layer.has_alpha = false;
                base_layer.src_width = out_w;
                base_layer.src_height = out_h;
                base_layer.src_rgba = rgba.data();
                ov_layers.push_back(base_layer);

                build_project_layers(project, prepared_tracks, t, out_w, out_h, pool, RenderLayerScope::OverlayOnly,
                                     ov_pins, ov_layers, false, false, nullptr, nullptr, use_ffmpeg_ass);
                if (ov_layers.size() > 1) {
                    rgba = gpu.compose_frame(ov_layers, out_w, out_h);
                }
            }
        } else if (needs_upscale) {
            const auto base = render_project_frame_prepared(project, prepared_tracks, t, proj_w, proj_h, pool, gpu,
                                                            RenderLayerScope::All, false, options.upscale_fsr1, export_hdr16f,
                                                            nullptr, nullptr, use_ffmpeg_ass, false);
            rgba = gpu.upscale_fsr1(base, proj_w, proj_h, out_w, out_h, 0.25f);
        } else {
            rgba = render_project_frame_prepared(project, prepared_tracks, t, out_w, out_h, pool, gpu,
                                                 RenderLayerScope::All, false, options.upscale_fsr1, export_hdr16f,
                                                 nullptr, nullptr, use_ffmpeg_ass, false);
        }
        if (master_vf_ready) {
            const int64_t pts_us = static_cast<int64_t>(std::llround((t - t_start) * 1000000.0));
            std::string mf_err;
            if (master_vf_session.process_frame_rgba(rgba, pts_us, master_filtered_rgba, mf_err, false) &&
                master_filtered_rgba.size() >= static_cast<size_t>(out_w) * out_h * 4) {
                rgba.swap(master_filtered_rgba);
            }
        }
        av_frame_make_writable(vframe);
        const uint8_t* src_planes[4] = {rgba.data(), nullptr, nullptr, nullptr};
        int src_stride[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
        sws_scale(vsws, src_planes, src_stride, 0, static_cast<int>(out_h), vframe->data, vframe->linesize);
        vframe->pts = static_cast<int64_t>(fi);

        avcodec_send_frame(vctx, vframe);
        write_packets(fmt, vctx, vst, pkt);
        ++frames_encoded;
        watchdog.tick();

        if (options.on_progress && (fi % static_cast<uint64_t>(std::max(1, fps_i / 4)) == 0 || fi + 1 == total_frames)) {
            const double p_ratio = 0.03 + 0.87 * (static_cast<double>(fi + 1) / static_cast<double>(total_frames));
            options.on_progress(actx ? p_ratio : (0.03 + 0.96 * (static_cast<double>(fi + 1) / static_cast<double>(total_frames))),
                                "Encoding video (" + chosen_enc + ")");
        }
    }
    if (rsws) sws_freeContext(rsws);
    if (!video_cancelled && !video_stalled) {
        avcodec_send_frame(vctx, nullptr);
        write_packets(fmt, vctx, vst, pkt);
    }

    // 2. Render & encode AAC (MP4) or lossless 24-bit PCM (MOV/ProRes) audio track from mastered_audio buffer.
    if (!video_cancelled && !video_stalled && actx && ast && (audio_is_pcm24 || aswr)) {
        const int frame_sz = actx->frame_size > 0 ? actx->frame_size : 1024;
        AVFrame* aframe = av_frame_alloc();
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        int64_t written = 0;

        while (written < audio_total_samples) {
            if (is_cancelled()) {
                video_cancelled = true;
                break;
            }
            if (watchdog.is_stalled()) {
                video_stalled = true;
                break;
            }
            const int n = static_cast<int>(std::min<int64_t>(frame_sz, audio_total_samples - written));
            const float* src_ptr = mastered_audio.data() + static_cast<size_t>(written) * 2;
            aframe->format = audio_is_pcm24 ? AV_SAMPLE_FMT_S32 : AV_SAMPLE_FMT_FLTP;
            av_channel_layout_copy(&aframe->ch_layout, &ch);
            aframe->sample_rate = AudioMixerCore::kSampleRate;
            aframe->nb_samples = n;
            av_frame_get_buffer(aframe, 0);
            if (audio_is_pcm24) {
                auto* dst = reinterpret_cast<int32_t*>(aframe->data[0]);
                for (int i = 0; i < n * 2; ++i) {
                    const double clamped = std::clamp(static_cast<double>(src_ptr[i]), -1.0, 1.0);
                    dst[i] = static_cast<int32_t>(std::llround(clamped * 2147483392.0));
                }
            } else {
                const uint8_t* in_ptrs[1] = {reinterpret_cast<const uint8_t*>(src_ptr)};
                swr_convert(aswr, aframe->extended_data, n, in_ptrs, n);
            }
            aframe->pts = written;
            avcodec_send_frame(actx, aframe);
            write_packets(fmt, actx, ast, pkt);
            av_frame_unref(aframe);
            written += n;
            watchdog.tick();
            if (options.on_progress && audio_total_samples > 0 && (written % (frame_sz * 16) == 0 || written >= audio_total_samples)) {
                options.on_progress(0.90 + 0.09 * (static_cast<double>(written) / static_cast<double>(audio_total_samples)), "Encoding audio");
            }
        }
        if (!video_cancelled && !video_stalled) {
            avcodec_send_frame(actx, nullptr);
            write_packets(fmt, actx, ast, pkt);
        }
        av_frame_free(&aframe);
    }

    if (!video_cancelled && !video_stalled) {
        av_write_trailer(fmt);
    }
    av_packet_free(&pkt);
    av_frame_free(&vframe);
    sws_freeContext(vsws);
    if (aswr) swr_free(&aswr);
    if (actx) avcodec_free_context(&actx);
    avcodec_free_context(&vctx);
    avio_closep(&fmt->pb);
    avformat_free_context(fmt);

    if (video_stalled) {
        cleanup_partial_output();
        res.ok = false;
        res.cancelled = false;
        res.error = "Export stalled: encoder watchdog timeout";
        res.frames_written = frames_encoded;
        return res;
    }

    if (video_cancelled) {
        cleanup_partial_output();
        res.ok = false;
        res.cancelled = true;
        res.error = "Export cancelled";
        res.frames_written = frames_encoded;
        return res;
    }

    // Post-encode loudness re-measurement (v1.4.0): decode finalized MP4/MOV audio stream back through
    // ITU-R BS.1770-4 to report true delivered LUFS & true-peak (capturing AAC ISP/gain shifts accurately).
    if (options.include_audio && ast != nullptr) {
        const auto post_pcm = decode_audio_48k_stereo(options.output_path, span + 10.0);
        if (!post_pcm.empty()) {
            const auto post_lu = measure_loudness_bs1770(post_pcm.data(), post_pcm.size() / 2);
            if (post_lu.valid) {
                res.measured_lufs = post_lu.lufs;
                res.true_peak_dbtp = post_lu.true_peak_dbtp;
            }
        }
    }

    if (options.on_progress) options.on_progress(1.0, "Done");
    res.ok = true;
    res.video_encoder_used = chosen_enc;
    res.frames_written = frames_encoded;
    res.duration_sec = span;
    return res;
}

bool generate_synthetic_test_mp4(
    const std::string& output_path,
    uint32_t width,
    uint32_t height,
    double fps,
    double duration_sec,
    double tone_hz
) {
    width = even_dim(width);
    height = even_dim(height);
    const int fps_i = std::max(1, static_cast<int>(std::lround(fps)));
    const uint64_t total_frames = std::max<uint64_t>(2, static_cast<uint64_t>(std::llround(duration_sec * fps_i)));

    AVFormatContext* fmt = nullptr;
    if (avformat_alloc_output_context2(&fmt, nullptr, "mp4", output_path.c_str()) < 0 || !fmt) return false;

    const bool global_hdr = (fmt->oformat->flags & AVFMT_GLOBALHEADER) != 0;
    std::string enc_name;
    AVCodecContext* vctx = open_working_video_encoder(ExportCodec::H264, ExportColorSpace::Sdr709, width, height, fps_i, 4000, global_hdr, enc_name);
    if (!vctx) {
        avformat_free_context(fmt);
        return false;
    }
    AVStream* vst = avformat_new_stream(fmt, nullptr);
    avcodec_parameters_from_context(vst->codecpar, vctx);
    vst->time_base = vctx->time_base;

    const AVCodec* aenc = avcodec_find_encoder(AV_CODEC_ID_AAC);
    AVCodecContext* actx = nullptr;
    AVStream* ast = nullptr;
    if (aenc) {
        actx = avcodec_alloc_context3(aenc);
        actx->sample_rate = 48000;
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        av_channel_layout_copy(&actx->ch_layout, &ch);
        actx->sample_fmt = AV_SAMPLE_FMT_FLTP;
        actx->bit_rate = 192000;
        actx->time_base = {1, 48000};
        if (global_hdr) actx->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        if (avcodec_open2(actx, aenc, nullptr) >= 0) {
            ast = avformat_new_stream(fmt, nullptr);
            avcodec_parameters_from_context(ast->codecpar, actx);
            ast->time_base = actx->time_base;
        } else {
            avcodec_free_context(&actx);
        }
    }

    if (avio_open(&fmt->pb, output_path.c_str(), AVIO_FLAG_WRITE) < 0 || avformat_write_header(fmt, nullptr) < 0) {
        if (actx) avcodec_free_context(&actx);
        avcodec_free_context(&vctx);
        avformat_free_context(fmt);
        return false;
    }

    SwsContext* sws = sws_getContext(
        static_cast<int>(width), static_cast<int>(height), AV_PIX_FMT_RGBA,
        static_cast<int>(width), static_cast<int>(height), AV_PIX_FMT_YUV420P,
        SWS_POINT, nullptr, nullptr, nullptr
    );
    AVFrame* vf = av_frame_alloc();
    vf->format = AV_PIX_FMT_YUV420P;
    vf->width = static_cast<int>(width);
    vf->height = static_cast<int>(height);
    av_frame_get_buffer(vf, 32);
    AVPacket* pkt = av_packet_alloc();

    // First half = vivid red (220, 30, 30), second half = vivid blue (30, 50, 220) for frame-truth checks.
    std::vector<uint8_t> rgba(static_cast<size_t>(width) * height * 4, 255);
    for (uint64_t fi = 0; fi < total_frames; ++fi) {
        const bool second_half = (fi >= total_frames / 2);
        const uint8_t r = second_half ? 30 : 220;
        const uint8_t g = second_half ? 50 : 30;
        const uint8_t b = second_half ? 220 : 30;
        for (size_t i = 0; i < rgba.size(); i += 4) {
            rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
        }
        av_frame_make_writable(vf);
        const uint8_t* sp[4] = {rgba.data(), nullptr, nullptr, nullptr};
        int ss[4] = {static_cast<int>(width * 4), 0, 0, 0};
        sws_scale(sws, sp, ss, 0, static_cast<int>(height), vf->data, vf->linesize);
        vf->pts = static_cast<int64_t>(fi);
        avcodec_send_frame(vctx, vf);
        write_packets(fmt, vctx, vst, pkt);
    }
    avcodec_send_frame(vctx, nullptr);
    write_packets(fmt, vctx, vst, pkt);

    if (actx && ast) {
        const int64_t total_samples = static_cast<int64_t>(std::llround(duration_sec * 48000.0));
        const int frame_sz = actx->frame_size > 0 ? actx->frame_size : 1024;
        AVFrame* af = av_frame_alloc();
        AVChannelLayout ch = AV_CHANNEL_LAYOUT_STEREO;
        int64_t s = 0;
        while (s < total_samples) {
            const int n = static_cast<int>(std::min<int64_t>(frame_sz, total_samples - s));
            af->format = AV_SAMPLE_FMT_FLTP;
            av_channel_layout_copy(&af->ch_layout, &ch);
            af->sample_rate = 48000;
            af->nb_samples = n;
            av_frame_get_buffer(af, 0);
            auto* ch0 = reinterpret_cast<float*>(af->data[0]);
            auto* ch1 = reinterpret_cast<float*>(af->data[1]);
            for (int i = 0; i < n; ++i) {
                const float val = 0.5f * static_cast<float>(std::sin(2.0 * kPi * tone_hz * (s + i) / 48000.0));
                ch0[i] = val;
                ch1[i] = val;
            }
            af->pts = s;
            avcodec_send_frame(actx, af);
            write_packets(fmt, actx, ast, pkt);
            av_frame_unref(af);
            s += n;
        }
        avcodec_send_frame(actx, nullptr);
        write_packets(fmt, actx, ast, pkt);
        av_frame_free(&af);
    }

    av_write_trailer(fmt);
    av_packet_free(&pkt);
    av_frame_free(&vf);
    sws_freeContext(sws);
    if (actx) avcodec_free_context(&actx);
    avcodec_free_context(&vctx);
    avio_closep(&fmt->pb);
    avformat_free_context(fmt);
    return true;
}

} // namespace directcut
