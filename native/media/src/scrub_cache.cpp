#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <unordered_map>

namespace fs = std::filesystem;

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

namespace directcut {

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

// Reusable MJPEG encoder context across all frames of ScrubCache::build (eliminates per-frame codec open/close).
struct MjpegEncoderSession {
    AVCodecContext* ctx = nullptr;
    AVFrame* yuv = nullptr;
    SwsContext* sws = nullptr;
    AVPacket* pkt = nullptr;
    uint32_t width = 0;
    uint32_t height = 0;
    int64_t pts = 0;

    ~MjpegEncoderSession() { reset(); }

    void reset() {
        if (pkt) { av_packet_free(&pkt); }
        if (sws) { sws_freeContext(sws); sws = nullptr; }
        if (yuv) { av_frame_free(&yuv); }
        if (ctx) { avcodec_free_context(&ctx); }
        width = 0; height = 0; pts = 0;
    }

    bool ensure(uint32_t w, uint32_t h) {
        if (ctx && width == w && height == h) return true;
        reset();
        const AVCodec* enc = avcodec_find_encoder(AV_CODEC_ID_MJPEG);
        if (!enc) return false;
        ctx = avcodec_alloc_context3(enc);
        if (!ctx) return false;
        ctx->width = static_cast<int>(w);
        ctx->height = static_cast<int>(h);
        ctx->time_base = {1, 25};
        ctx->pix_fmt = AV_PIX_FMT_YUVJ420P;
        ctx->strict_std_compliance = FF_COMPLIANCE_UNOFFICIAL;
        ctx->flags |= AV_CODEC_FLAG_QSCALE;
        ctx->global_quality = FF_QP2LAMBDA * 4; // ~86% visual quality
        if (avcodec_open2(ctx, enc, nullptr) < 0) { reset(); return false; }

        yuv = av_frame_alloc();
        yuv->format = ctx->pix_fmt;
        yuv->width = ctx->width;
        yuv->height = ctx->height;
        if (av_frame_get_buffer(yuv, 32) < 0) { reset(); return false; }

        sws = sws_getContext(
            ctx->width, ctx->height, AV_PIX_FMT_RGBA,
            ctx->width, ctx->height, ctx->pix_fmt,
            SWS_BILINEAR, nullptr, nullptr, nullptr
        );
        pkt = av_packet_alloc();
        if (!sws || !pkt) { reset(); return false; }
        width = w; height = h; pts = 0;
        return true;
    }

    bool encode(const VideoFrameRGBA& src, std::vector<uint8_t>& out_jpeg) {
        if (!ensure(src.width, src.height)) return false;
        av_frame_make_writable(yuv);
        const uint8_t* src_planes[4] = {src.rgba.data(), nullptr, nullptr, nullptr};
        int src_stride[4] = {static_cast<int>(src.width * 4), 0, 0, 0};
        sws_scale(sws, src_planes, src_stride, 0, static_cast<int>(src.height), yuv->data, yuv->linesize);
        yuv->pts = pts++;

        av_packet_unref(pkt);
        if (avcodec_send_frame(ctx, yuv) >= 0 && avcodec_receive_packet(ctx, pkt) >= 0) {
            out_jpeg.assign(pkt->data, pkt->data + pkt->size);
            av_packet_unref(pkt);
            return true;
        }
        return false;
    }
};

// Reusable MJPEG decoder + SwsContext for sub-millisecond ScrubCache::read_frame_at.
struct MjpegDecoderSession {
    AVCodecContext* ctx = nullptr;
    AVFrame* frame = nullptr;
    AVPacket* pkt = nullptr;
    SwsContext* sws = nullptr;
    int last_w = 0;
    int last_h = 0;
    AVPixelFormat last_fmt = AV_PIX_FMT_NONE;

    ~MjpegDecoderSession() { reset(); }

    void reset() {
        if (sws) { sws_freeContext(sws); sws = nullptr; }
        if (frame) { av_frame_free(&frame); }
        if (pkt) { av_packet_free(&pkt); }
        if (ctx) { avcodec_free_context(&ctx); }
        last_w = 0; last_h = 0; last_fmt = AV_PIX_FMT_NONE;
    }

    bool ensure_open() {
        if (ctx) return true;
        const AVCodec* dec = avcodec_find_decoder(AV_CODEC_ID_MJPEG);
        if (!dec) return false;
        ctx = avcodec_alloc_context3(dec);
        if (!ctx || avcodec_open2(ctx, dec, nullptr) < 0) { reset(); return false; }
        frame = av_frame_alloc();
        pkt = av_packet_alloc();
        if (!frame || !pkt) { reset(); return false; }
        return true;
    }

    bool decode(const uint8_t* bytes, size_t size, VideoFrameRGBA& out) {
        if (!ensure_open()) return false;
        av_packet_unref(pkt);
        pkt->data = const_cast<uint8_t*>(bytes);
        pkt->size = static_cast<int>(size);
        av_frame_unref(frame);

        if (avcodec_send_packet(ctx, pkt) < 0 || avcodec_receive_frame(ctx, frame) < 0) {
            pkt->data = nullptr;
            pkt->size = 0;
            return false;
        }
        pkt->data = nullptr;
        pkt->size = 0;

        const auto fmt = static_cast<AVPixelFormat>(frame->format);
        if (!sws || last_w != frame->width || last_h != frame->height || last_fmt != fmt) {
            if (sws) sws_freeContext(sws);
            sws = sws_getContext(
                frame->width, frame->height, fmt,
                frame->width, frame->height, AV_PIX_FMT_RGBA,
                SWS_FAST_BILINEAR, nullptr, nullptr, nullptr
            );
            last_w = frame->width;
            last_h = frame->height;
            last_fmt = fmt;
        }
        if (!sws) return false;

        out.width = static_cast<uint32_t>(frame->width);
        out.height = static_cast<uint32_t>(frame->height);
        out.rgba.resize(static_cast<size_t>(out.width) * out.height * 4);
        uint8_t* dst[4] = {out.rgba.data(), nullptr, nullptr, nullptr};
        int stride[4] = {frame->width * 4, 0, 0, 0};
        sws_scale(sws, frame->data, frame->linesize, 0, frame->height, dst, stride);
        out.frame_uid = next_video_frame_uid();
        return true;
    }
};

} // namespace

struct ScrubCache::Impl {
    const uint8_t* base = nullptr;
    size_t file_size = 0;
    ScrubHeader header{};
    const uint64_t* offsets = nullptr;

    mutable std::mutex dec_mu;
    mutable MjpegDecoderSession decoder;

#ifdef _WIN32
    HANDLE file_handle = INVALID_HANDLE_VALUE;
    HANDLE map_handle = nullptr;
#else
    int fd = -1;
#endif

    ~Impl() { close(); }

    void close() {
        {
            std::lock_guard<std::mutex> lk(dec_mu);
            decoder.reset();
        }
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
    auto permit = BlockingWork::shared().acquire();
    PlaybackGate::shared().wait_until_idle();

    VideoDecoderStream dec;
    if (!dec.open(media_path, max_long_edge, true)) return false;

    const double dur = std::max(0.05, dec.duration());
    const float safe_fps = std::clamp(target_fps, 1.0f, 60.0f);
    const uint32_t max_count = std::max<uint32_t>(1, static_cast<uint32_t>(std::ceil(dur * safe_fps)));

    const fs::path dst_path = utf8_to_path(cache_path);
    std::error_code ec;
    if (dst_path.has_parent_path()) {
        fs::create_directories(dst_path.parent_path(), ec);
    }
    const fs::path tmp_path = utf8_to_path(cache_path + ".tmp");

    // Stream frames directly to disk so long 4K videos use O(1) RAM instead of buffering all JPEGs in memory.
    std::ofstream ofs(tmp_path, std::ios::binary | std::ios::trunc);
    if (!ofs) return false;

    ScrubHeader hdr{};
    std::memcpy(hdr.magic, "OERS", 4);
    hdr.version = 2;
    hdr.fps = safe_fps;
    hdr.width = 0;
    hdr.height = 0;
    hdr.frame_count = 0;

    std::vector<uint64_t> offsets(static_cast<size_t>(max_count) + 1u, 0);
    ofs.write(reinterpret_cast<const char*>(&hdr), sizeof(hdr));
    ofs.write(reinterpret_cast<const char*>(offsets.data()), static_cast<std::streamsize>(offsets.size() * sizeof(uint64_t)));
    if (!ofs.good()) {
        ofs.close();
        fs::remove(tmp_path, ec);
        return false;
    }

    uint64_t cur_offset = sizeof(ScrubHeader) + static_cast<uint64_t>(offsets.size()) * sizeof(uint64_t);
    uint32_t written = 0;
    uint32_t w = 0, h = 0;
    MjpegEncoderSession enc;
    std::vector<uint8_t> jpg;
    StallGuard guard(15.0);

    for (uint32_t i = 0; i < max_count; ++i) {
        PlaybackGate::shared().wait_until_idle();
        if (guard.is_stalled()) break;
        const double t = static_cast<double>(i) / safe_fps;
        std::shared_ptr<const VideoFrameRGBA> frame;
        if (!dec.decode_at_shared(t, frame) || !frame) break;
        w = frame->width;
        h = frame->height;
        jpg.clear();
        if (!enc.encode(*frame, jpg) || jpg.empty()) {
            ofs.close();
            fs::remove(tmp_path, ec);
            return false;
        }
        offsets[written] = cur_offset;
        ofs.write(reinterpret_cast<const char*>(jpg.data()), static_cast<std::streamsize>(jpg.size()));
        if (!ofs.good()) {
            ofs.close();
            fs::remove(tmp_path, ec);
            return false;
        }
        cur_offset += static_cast<uint64_t>(jpg.size());
        ++written;
        guard.tick();
    }

    if (written == 0) {
        ofs.close();
        fs::remove(tmp_path, ec);
        return false;
    }

    offsets[written] = cur_offset;
    hdr.width = w;
    hdr.height = h;
    hdr.frame_count = written;

    // Backpatch finalized header and compact offsets table at offset 0.
    ofs.seekp(0, std::ios::beg);
    ofs.write(reinterpret_cast<const char*>(&hdr), sizeof(hdr));
    ofs.write(reinterpret_cast<const char*>(offsets.data()), static_cast<std::streamsize>(static_cast<size_t>(written + 1) * sizeof(uint64_t)));
    ofs.flush();
    const bool write_ok = ofs.good();
    ofs.close();
    if (!write_ok) {
        fs::remove(tmp_path, ec);
        return false;
    }

    // Release any open mmap handle targeting the same cache file before atomic replace on Windows.
    clear_shared_pool();
    fs::remove(dst_path, ec);
    ec.clear();
    fs::rename(tmp_path, dst_path, ec);
    if (ec) {
        fs::remove(tmp_path, ec);
        return false;
    }
    if (dst_path.has_parent_path()) {
        enforce_disk_lru(path_to_generic_utf8(dst_path.parent_path()), kDefaultMaxDiskBytes);
    }
    return true;
}

std::string ScrubCache::cache_path_for(const std::string& media_path) {
    const fs::path dir = utf8_to_path(media_cache_root()) / "scrub";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return path_to_generic_utf8(dir / (media_file_stamp_key(media_path) + ".scrub"));
}

uint64_t ScrubCache::enforce_disk_lru(const std::string& cache_dir, uint64_t max_bytes) {
    std::error_code ec;
    const fs::path root = utf8_to_path(cache_dir);
    if (!fs::exists(root, ec) || !fs::is_directory(root, ec)) return 0;

    struct DiskItem {
        fs::path path;
        uint64_t size = 0;
        fs::file_time_type mtime{};
    };
    std::vector<DiskItem> items;
    uint64_t total_bytes = 0;

    for (const auto& entry : fs::recursive_directory_iterator(root, fs::directory_options::skip_permission_denied, ec)) {
        if (!entry.is_regular_file(ec)) continue;
        std::string ext = path_to_utf8(entry.path().extension());
        std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (ext != ".scrub" && ext != ".strip" && ext != ".wave") continue;
        const uint64_t sz = entry.file_size(ec);
        if (ec) { ec.clear(); continue; }
        const auto mt = entry.last_write_time(ec);
        if (ec) { ec.clear(); continue; }
        items.push_back({entry.path(), sz, mt});
        total_bytes += sz;
    }
    if (total_bytes <= max_bytes) return 0;

    std::sort(items.begin(), items.end(), [](const DiskItem& a, const DiskItem& b) {
        return a.mtime < b.mtime;
    });

    uint64_t removed = 0;
    for (const auto& it : items) {
        if (total_bytes <= max_bytes) break;
        ec.clear();
        if (fs::remove(it.path, ec) && !ec) {
            total_bytes = (total_bytes >= it.size) ? (total_bytes - it.size) : 0;
            removed += it.size;
        }
    }
    return removed;
}

namespace {
struct SharedScrubPool {
    std::mutex mu;
    struct Entry {
        std::string cache_path;
        std::shared_ptr<ScrubCache> cache;
        uint64_t last_used = 0;
    };
    std::vector<Entry> entries;
    uint64_t tick = 0;
};

SharedScrubPool& shared_scrub_pool() {
    static SharedScrubPool pool;
    return pool;
}
} // namespace

void ScrubCache::clear_shared_pool() {
    auto& pool = shared_scrub_pool();
    std::lock_guard<std::mutex> lk(pool.mu);
    pool.entries.clear();
}

bool ScrubCache::try_decode_cached_shared(
    const std::string& media_path,
    double time_sec,
    uint32_t max_long_edge,
    std::shared_ptr<const VideoFrameRGBA>& out_frame
) {
    // Only accelerate scrub/preview resolutions (<= 1280px); full-HD/4K exports always decode native source.
    if (max_long_edge == 0 || max_long_edge > 1280u) return false;

    const std::string cpath = cache_path_for(media_path);
    std::error_code ec;
    if (!fs::exists(utf8_to_path(cpath), ec)) return false;

    std::shared_ptr<ScrubCache> cache;
    {
        auto& pool = shared_scrub_pool();
        std::lock_guard<std::mutex> lk(pool.mu);
        ++pool.tick;
        for (auto& e : pool.entries) {
            if (e.cache_path == cpath) {
                e.last_used = pool.tick;
                cache = e.cache;
                break;
            }
        }
        if (!cache) {
            auto opened = std::make_shared<ScrubCache>();
            if (!opened->open_mapped(cpath)) return false;
            constexpr size_t kMaxMappedScrubs = 8;
            if (pool.entries.size() >= kMaxMappedScrubs) {
                auto victim = std::min_element(pool.entries.begin(), pool.entries.end(), [](const auto& a, const auto& b) {
                    return a.last_used < b.last_used;
                });
                pool.entries.erase(victim);
            }
            pool.entries.push_back({cpath, opened, pool.tick});
            cache = opened;
        }
    }

    if (!cache || !cache->is_open()) return false;
    auto frame = std::make_shared<VideoFrameRGBA>();
    if (!cache->read_frame_at(time_sec, *frame) || frame->rgba.empty()) return false;
    if (frame->frame_uid == 0) frame->frame_uid = next_video_frame_uid();
    out_frame = std::move(frame);
    return true;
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
    if (std::memcmp(impl_->header.magic, "OERS", 4) != 0 ||
        (impl_->header.version != 1 && impl_->header.version != 2) ||
        impl_->header.frame_count == 0) {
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
uint32_t ScrubCache::width() const { return impl_->header.width; }
uint32_t ScrubCache::height() const { return impl_->header.height; }

bool ScrubCache::read_frame_at(double time_sec, VideoFrameRGBA& out_frame) const {
    if (!is_open()) return false;
    const int64_t raw_idx = static_cast<int64_t>(std::llround(std::max(0.0, time_sec) * impl_->header.fps));
    const uint32_t idx = static_cast<uint32_t>(std::clamp<int64_t>(raw_idx, 0, static_cast<int64_t>(impl_->header.frame_count) - 1));
    const uint64_t begin = impl_->offsets[idx];
    const uint64_t end = impl_->offsets[idx + 1];
    if (end <= begin || end > impl_->file_size) return false;
    out_frame.pts = static_cast<double>(idx) / impl_->header.fps;
    out_frame.hw_decoded = false;
    std::lock_guard<std::mutex> lk(impl_->dec_mu);
    return impl_->decoder.decode(impl_->base + begin, static_cast<size_t>(end - begin), out_frame);
}

} // namespace directcut
