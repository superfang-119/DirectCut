#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/display.h>
#include <libavutil/mathematics.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
}

namespace fs = std::filesystem;

namespace openeditroom {

PlaybackGate& PlaybackGate::shared() {
    static PlaybackGate g;
    return g;
}

void PlaybackGate::begin_playback() {
    active_players_.fetch_add(1, std::memory_order_release);
}

void PlaybackGate::end_playback() {
    if (active_players_.fetch_sub(1, std::memory_order_acq_rel) <= 1) {
        cv_.notify_all();
    }
}

void PlaybackGate::wait_until_idle() {
    if (!is_playing()) return;
    std::unique_lock<std::mutex> lk(mu_);
    cv_.wait(lk, [this] { return !is_playing(); });
}

namespace {

std::string av_err_str(int errnum) {
    char buf[AV_ERROR_MAX_STRING_SIZE]{};
    av_strerror(errnum, buf, sizeof(buf));
    return std::string(buf);
}

bool is_still_image_ext(const std::string& ext_lower) {
    return ext_lower == ".png" || ext_lower == ".jpg" || ext_lower == ".jpeg" ||
           ext_lower == ".webp" || ext_lower == ".bmp" || ext_lower == ".tif" || ext_lower == ".tiff";
}

} // namespace

MediaProbeResult probe_media_file(const std::string& file_path) {
    MediaProbeResult res;
    AVFormatContext* fmt = nullptr;
    int err = avformat_open_input(&fmt, file_path.c_str(), nullptr, nullptr);
    if (err < 0 || !fmt) {
        res.error = "avformat_open_input failed: " + av_err_str(err);
        return res;
    }

    err = avformat_find_stream_info(fmt, nullptr);
    if (err < 0) {
        avformat_close_input(&fmt);
        res.error = "avformat_find_stream_info failed: " + av_err_str(err);
        return res;
    }

    const fs::path p = utf8_to_path(file_path);
    std::string ext = path_to_utf8(p.extension());
    std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });

    int v_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    int a_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);

    // Ignore attached album cover art on audio files.
    if (v_idx >= 0 && (fmt->streams[v_idx]->disposition & AV_DISPOSITION_ATTACHED_PIC)) {
        v_idx = -1;
    }

    MediaAsset asset;
    asset.id = generate_uuid();
    asset.path = file_path;
    asset.name = path_to_utf8(p.filename());
    asset.has_audio = (a_idx >= 0);

    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        asset.duration = static_cast<double>(fmt->duration) / AV_TIME_BASE;
    }

    if (v_idx >= 0) {
        AVStream* vs = fmt->streams[v_idx];
        AVCodecParameters* vp = vs->codecpar;
        asset.width = vp->width;
        asset.height = vp->height;
        const AVCodecDescriptor* desc = avcodec_descriptor_get(vp->codec_id);
        if (desc && desc->name) res.video_codec = desc->name;

        AVRational fr = av_guess_frame_rate(fmt, vs, nullptr);
        if (fr.num > 0 && fr.den > 0) {
            asset.fps = av_q2d(fr);
        } else {
            asset.fps = 30.0;
        }

        // Check display matrix rotation side data (FFmpeg 7+/9 codecpar->coded_side_data).
        if (const AVPacketSideData* sd = av_packet_side_data_get(
                vp->coded_side_data, vp->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX)) {
            if (sd->size >= 9 * sizeof(int32_t)) {
                double rot = -av_display_rotation_get(reinterpret_cast<const int32_t*>(sd->data));
                int deg = static_cast<int>(std::lround(rot)) % 360;
                if (deg < 0) deg += 360;
                res.rotation_deg = deg;
            }
        }

        if (is_still_image_ext(ext) || (vs->nb_frames == 1 && asset.duration < 0.1)) {
            asset.kind = MediaKind::Image;
            if (asset.duration <= 0.0) asset.duration = 5.0;
        } else {
            asset.kind = MediaKind::Video;
        }
    } else if (a_idx >= 0) {
        asset.kind = MediaKind::Audio;
        asset.width = 0;
        asset.height = 0;
        asset.fps = 30.0;
    } else {
        avformat_close_input(&fmt);
        res.error = "File contains no decodable video or audio stream";
        return res;
    }

    if (a_idx >= 0) {
        const AVCodecDescriptor* adesc = avcodec_descriptor_get(fmt->streams[a_idx]->codecpar->codec_id);
        if (adesc && adesc->name) res.audio_codec = adesc->name;
    }

    avformat_close_input(&fmt);
    res.asset = std::move(asset);
    res.ok = true;
    return res;
}

std::vector<float> decode_audio_48k_stereo(const std::string& file_path, double max_seconds) {
    std::vector<float> pcm;
    AVFormatContext* fmt = nullptr;
    if (avformat_open_input(&fmt, file_path.c_str(), nullptr, nullptr) < 0 || !fmt) return pcm;
    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        return pcm;
    }

    const int a_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
    if (a_idx < 0) {
        avformat_close_input(&fmt);
        return pcm;
    }

    AVStream* as = fmt->streams[a_idx];
    const AVCodec* dec = avcodec_find_decoder(as->codecpar->codec_id);
    if (!dec) {
        avformat_close_input(&fmt);
        return pcm;
    }

    AVCodecContext* ctx = avcodec_alloc_context3(dec);
    if (!ctx || avcodec_parameters_to_context(ctx, as->codecpar) < 0 || avcodec_open2(ctx, dec, nullptr) < 0) {
        if (ctx) avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return pcm;
    }

    SwrContext* swr = nullptr;
    AVChannelLayout out_ch = AV_CHANNEL_LAYOUT_STEREO;
    AVChannelLayout in_ch = ctx->ch_layout;
    if (in_ch.nb_channels <= 0) {
        av_channel_layout_default(&in_ch, 2);
    }

    if (swr_alloc_set_opts2(&swr, &out_ch, AV_SAMPLE_FMT_FLT, 48000,
                            &in_ch, ctx->sample_fmt, ctx->sample_rate, 0, nullptr) < 0 ||
        swr_init(swr) < 0) {
        if (swr) swr_free(&swr);
        avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return pcm;
    }

    const size_t max_frames = static_cast<size_t>(std::max(1.0, max_seconds) * 48000.0);
    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    std::vector<float> tmp;

    auto drain_frame = [&](AVFrame* f) {
        const int out_cap = swr_get_out_samples(swr, f ? f->nb_samples : 0) + 64;
        if (out_cap <= 0) return;
        tmp.resize(static_cast<size_t>(out_cap) * 2);
        uint8_t* out_ptrs[1] = {reinterpret_cast<uint8_t*>(tmp.data())};
        const uint8_t** in_ptrs = f ? const_cast<const uint8_t**>(f->extended_data) : nullptr;
        const int got = swr_convert(swr, out_ptrs, out_cap, in_ptrs, f ? f->nb_samples : 0);
        if (got > 0) {
            const size_t cur_frames = pcm.size() / 2;
            const size_t take = std::min(static_cast<size_t>(got), max_frames > cur_frames ? max_frames - cur_frames : 0);
            pcm.insert(pcm.end(), tmp.begin(), tmp.begin() + static_cast<ptrdiff_t>(take * 2));
        }
    };

    while (av_read_frame(fmt, pkt) >= 0) {
        if (pkt->stream_index == a_idx) {
            if (avcodec_send_packet(ctx, pkt) >= 0) {
                while (avcodec_receive_frame(ctx, frame) >= 0) {
                    drain_frame(frame);
                    av_frame_unref(frame);
                }
            }
        }
        av_packet_unref(pkt);
        if (pcm.size() / 2 >= max_frames) break;
    }
    avcodec_send_packet(ctx, nullptr);
    while (avcodec_receive_frame(ctx, frame) >= 0) {
        drain_frame(frame);
        av_frame_unref(frame);
    }
    drain_frame(nullptr);

    av_frame_free(&frame);
    av_packet_free(&pkt);
    swr_free(&swr);
    avcodec_free_context(&ctx);
    avformat_close_input(&fmt);
    return pcm;
}

WaveformData extract_waveform(const std::string& file_path, int peaks_per_sec) {
    WaveformData wf;
    wf.peaks_per_sec = std::max(10, peaks_per_sec);
    const auto pcm = decode_audio_48k_stereo(file_path, 600.0);
    if (pcm.empty()) return wf;

    const size_t total_frames = pcm.size() / 2;
    const size_t bucket_frames = std::max<size_t>(1, 48000 / static_cast<size_t>(wf.peaks_per_sec));
    const size_t num_buckets = (total_frames + bucket_frames - 1) / bucket_frames;
    wf.peak.resize(num_buckets, 0.0f);
    wf.rms.resize(num_buckets, 0.0f);

    for (size_t b = 0; b < num_buckets; ++b) {
        const size_t f0 = b * bucket_frames;
        const size_t f1 = std::min(total_frames, f0 + bucket_frames);
        float mx = 0.0f;
        double sum_sq = 0.0;
        for (size_t f = f0; f < f1; ++f) {
            const float mono = 0.5f * (pcm[f * 2] + pcm[f * 2 + 1]);
            const float a = std::abs(mono);
            if (a > mx) mx = a;
            sum_sq += static_cast<double>(mono) * mono;
        }
        wf.peak[b] = mx;
        wf.rms[b] = static_cast<float>(std::sqrt(sum_sq / static_cast<double>(std::max<size_t>(1, f1 - f0))));
    }
    return wf;
}

} // namespace openeditroom
