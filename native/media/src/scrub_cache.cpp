#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
}

namespace openeditroom {

namespace {

#pragma pack(push, 1)
struct ScrubHeader {
    char magic[4]; // "OERS"
    uint32_t version;
    float fps;
    uint32_t width;
    uint32_t height;
    uint32_t frame_count;
};
#pragma pack(pop)

bool encode_rgba_to_jpeg(const VideoFrameRGBA& src, std::vector<uint8_t>& out_jpeg) {
    const AVCodec* enc = avcodec_find_encoder(AV_CODEC_ID_MJPEG);
    if (!enc) return false;

    AVCodecContext* ctx = avcodec_alloc_context3(enc);
    if (!ctx) return false;
    ctx->width = static_cast<int>(src.width);
    ctx->height = static_cast<int>(src.height);
    ctx->time_base = {1, 25};
    ctx->pix_fmt = AV_PIX_FMT_YUVJ420P;
    ctx->strict_std_compliance = FF_COMPLIANCE_UNOFFICIAL;
    ctx->flags |= AV_CODEC_FLAG_QSCALE;
    ctx->global_quality = FF_QP2LAMBDA * 4; // ~86% visual quality

    if (avcodec_open2(ctx, enc, nullptr) < 0) {
        avcodec_free_context(&ctx);
        return false;
    }

    AVFrame* yuv = av_frame_alloc();
    yuv->format = ctx->pix_fmt;
    yuv->width = ctx->width;
    yuv->height = ctx->height;
    av_frame_get_buffer(yuv, 32);

    SwsContext* sws = sws_getContext(
        ctx->width, ctx->height, AV_PIX_FMT_RGBA,
        ctx->width, ctx->height, ctx->pix_fmt,
        SWS_BILINEAR, nullptr, nullptr, nullptr
    );
    const uint8_t* src_planes[4] = {src.rgba.data(), nullptr, nullptr, nullptr};
    int src_stride[4] = {ctx->width * 4, 0, 0, 0};
    sws_scale(sws, src_planes, src_stride, 0, ctx->height, yuv->data, yuv->linesize);
    yuv->pts = 0;

    AVPacket* pkt = av_packet_alloc();
    bool ok = false;
    if (avcodec_send_frame(ctx, yuv) >= 0 && avcodec_receive_packet(ctx, pkt) >= 0) {
        out_jpeg.assign(pkt->data, pkt->data + pkt->size);
        ok = true;
    }

    av_packet_free(&pkt);
    sws_freeContext(sws);
    av_frame_free(&yuv);
    avcodec_free_context(&ctx);
    return ok;
}

bool decode_jpeg_to_rgba(const uint8_t* bytes, size_t size, VideoFrameRGBA& out) {
    const AVCodec* dec = avcodec_find_decoder(AV_CODEC_ID_MJPEG);
    if (!dec) return false;
    AVCodecContext* ctx = avcodec_alloc_context3(dec);
    if (!ctx || avcodec_open2(ctx, dec, nullptr) < 0) {
        if (ctx) avcodec_free_context(&ctx);
        return false;
    }

    AVPacket* pkt = av_packet_alloc();
    pkt->data = const_cast<uint8_t*>(bytes);
    pkt->size = static_cast<int>(size);
    AVFrame* f = av_frame_alloc();

    bool ok = false;
    if (avcodec_send_packet(ctx, pkt) >= 0 && avcodec_receive_frame(ctx, f) >= 0) {
        out.width = static_cast<uint32_t>(f->width);
        out.height = static_cast<uint32_t>(f->height);
        out.rgba.resize(static_cast<size_t>(out.width) * out.height * 4);
        SwsContext* sws = sws_getContext(
            f->width, f->height, static_cast<AVPixelFormat>(f->format),
            f->width, f->height, AV_PIX_FMT_RGBA,
            SWS_FAST_BILINEAR, nullptr, nullptr, nullptr
        );
        uint8_t* dst[4] = {out.rgba.data(), nullptr, nullptr, nullptr};
        int stride[4] = {f->width * 4, 0, 0, 0};
        sws_scale(sws, f->data, f->linesize, 0, f->height, dst, stride);
        sws_freeContext(sws);
        ok = true;
    }

    av_frame_free(&f);
    av_packet_free(&pkt);
    avcodec_free_context(&ctx);
    return ok;
}

} // namespace

struct ScrubCache::Impl {
    const uint8_t* base = nullptr;
    size_t file_size = 0;
    ScrubHeader header{};
    const uint64_t* offsets = nullptr;

#ifdef _WIN32
    HANDLE file_handle = INVALID_HANDLE_VALUE;
    HANDLE map_handle = nullptr;
#else
    int fd = -1;
#endif

    ~Impl() { close(); }

    void close() {
#ifdef _WIN32
        if (base) { UnmapViewOfFile(base); base = nullptr; }
        if (map_handle) { CloseHandle(map_handle); map_handle = nullptr; }
        if (file_handle != INVALID_HANDLE_VALUE) { CloseHandle(file_handle); file_handle = INVALID_HANDLE_VALUE; }
#else
        if (base) { munmap(const_cast<uint8_t*>(base), file_size); base = nullptr; }
        if (fd >= 0) { ::close(fd); fd = -1; }
#endif
        file_size = 0;
        offsets = nullptr;
        header = {};
    }
};

ScrubCache::ScrubCache() : impl_(std::make_unique<Impl>()) {}
ScrubCache::~ScrubCache() = default;

bool ScrubCache::build(
    const std::string& media_path,
    const std::string& cache_path,
    float target_fps,
    uint32_t max_long_edge
) {
    VideoDecoderStream dec;
    if (!dec.open(media_path, max_long_edge, true)) return false;

    const double dur = std::max(0.05, dec.duration());
    const uint32_t count = std::max<uint32_t>(1, static_cast<uint32_t>(std::ceil(dur * target_fps)));

    std::vector<std::vector<uint8_t>> jpegs;
    jpegs.reserve(count);
    uint32_t w = 0, h = 0;
    VideoFrameRGBA frame;

    for (uint32_t i = 0; i < count; ++i) {
        PlaybackGate::shared().wait_until_idle();
        const double t = static_cast<double>(i) / target_fps;
        if (!dec.decode_at(t, frame)) break;
        w = frame.width;
        h = frame.height;
        std::vector<uint8_t> jpg;
        if (!encode_rgba_to_jpeg(frame, jpg)) return false;
        jpegs.push_back(std::move(jpg));
    }
    if (jpegs.empty()) return false;

    ScrubHeader hdr{};
    std::memcpy(hdr.magic, "OERS", 4);
    hdr.version = 1;
    hdr.fps = target_fps;
    hdr.width = w;
    hdr.height = h;
    hdr.frame_count = static_cast<uint32_t>(jpegs.size());

    const uint64_t data_start = sizeof(ScrubHeader) + static_cast<uint64_t>(hdr.frame_count + 1) * sizeof(uint64_t);
    std::vector<uint64_t> offsets(hdr.frame_count + 1, 0);
    uint64_t cur = data_start;
    for (uint32_t i = 0; i < hdr.frame_count; ++i) {
        offsets[i] = cur;
        cur += jpegs[i].size();
    }
    offsets[hdr.frame_count] = cur;

    std::ofstream ofs(utf8_to_path(cache_path), std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    ofs.write(reinterpret_cast<const char*>(&hdr), sizeof(hdr));
    ofs.write(reinterpret_cast<const char*>(offsets.data()), static_cast<std::streamsize>(offsets.size() * sizeof(uint64_t)));
    for (const auto& j : jpegs) {
        ofs.write(reinterpret_cast<const char*>(j.data()), static_cast<std::streamsize>(j.size()));
    }
    return ofs.good();
}

bool ScrubCache::open_mapped(const std::string& cache_path) {
    impl_->close();
#ifdef _WIN32
    const std::wstring wpath = utf8_to_path(cache_path).wstring();
    impl_->file_handle = CreateFileW(wpath.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (impl_->file_handle == INVALID_HANDLE_VALUE) return false;

    LARGE_INTEGER sz{};
    if (!GetFileSizeEx(impl_->file_handle, &sz) || sz.QuadPart < static_cast<LONGLONG>(sizeof(ScrubHeader))) {
        impl_->close();
        return false;
    }
    impl_->file_size = static_cast<size_t>(sz.QuadPart);
    impl_->map_handle = CreateFileMappingW(impl_->file_handle, nullptr, PAGE_READONLY, 0, 0, nullptr);
    if (!impl_->map_handle) {
        impl_->close();
        return false;
    }
    impl_->base = static_cast<const uint8_t*>(MapViewOfFile(impl_->map_handle, FILE_MAP_READ, 0, 0, 0));
    if (!impl_->base) {
        impl_->close();
        return false;
    }
#else
    impl_->fd = ::open(cache_path.c_str(), O_RDONLY);
    if (impl_->fd < 0) return false;
    struct stat st{};
    if (fstat(impl_->fd, &st) != 0 || st.st_size < static_cast<off_t>(sizeof(ScrubHeader))) {
        impl_->close();
        return false;
    }
    impl_->file_size = static_cast<size_t>(st.st_size);
    void* ptr = mmap(nullptr, impl_->file_size, PROT_READ, MAP_PRIVATE, impl_->fd, 0);
    if (ptr == MAP_FAILED) {
        impl_->close();
        return false;
    }
    impl_->base = static_cast<const uint8_t*>(ptr);
#endif

    std::memcpy(&impl_->header, impl_->base, sizeof(ScrubHeader));
    if (std::memcmp(impl_->header.magic, "OERS", 4) != 0 || impl_->header.version != 1 || impl_->header.frame_count == 0) {
        impl_->close();
        return false;
    }
    const size_t table_end = sizeof(ScrubHeader) + static_cast<size_t>(impl_->header.frame_count + 1) * sizeof(uint64_t);
    if (table_end > impl_->file_size) {
        impl_->close();
        return false;
    }
    impl_->offsets = reinterpret_cast<const uint64_t*>(impl_->base + sizeof(ScrubHeader));
    return true;
}

void ScrubCache::close() { impl_->close(); }
bool ScrubCache::is_open() const { return impl_->base != nullptr; }
uint32_t ScrubCache::frame_count() const { return impl_->header.frame_count; }
float ScrubCache::fps() const { return impl_->header.fps; }

bool ScrubCache::read_frame_at(double time_sec, VideoFrameRGBA& out_frame) const {
    if (!is_open()) return false;
    const int64_t raw_idx = static_cast<int64_t>(std::llround(std::max(0.0, time_sec) * impl_->header.fps));
    const uint32_t idx = static_cast<uint32_t>(std::clamp<int64_t>(raw_idx, 0, static_cast<int64_t>(impl_->header.frame_count) - 1));
    const uint64_t begin = impl_->offsets[idx];
    const uint64_t end = impl_->offsets[idx + 1];
    if (end <= begin || end > impl_->file_size) return false;
    out_frame.pts = static_cast<double>(idx) / impl_->header.fps;
    out_frame.hw_decoded = false;
    return decode_jpeg_to_rgba(impl_->base + begin, static_cast<size_t>(end - begin), out_frame);
}

} // namespace openeditroom
