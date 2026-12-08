#include "directcut/shared_frame_ring.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstring>
#include <sstream>
#include <thread>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace directcut {

namespace {

constexpr uint32_t kRingMagic = 0x4F455246u; // "OERF"
constexpr uint32_t kRingVersion = 1u;
constexpr size_t kHeaderAlignedBytes = 256u;
constexpr uint32_t kMaxRingBytesPerSlot = 64u * 1024u * 1024u; // 64 MB per slot (covers 4K RGBA16F)

struct alignas(8) SlotMeta {
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t stride = 0;
    uint32_t pixel_format = 0;
    double timestamp_sec = 0.0;
    uint64_t frame_seq = 0;
};

struct alignas(8) SharedFrameRingHeader {
    uint32_t magic = 0;
    uint32_t version = 0;
    uint32_t max_width = 0;
    uint32_t max_height = 0;
    uint32_t slot_capacity_bytes = 0;
    uint32_t pad0 = 0;
    std::atomic<uint64_t> seq{0};         // odd = commit in progress, even = stable
    std::atomic<uint32_t> active_slot{0}; // 0 or 1
    uint32_t pad1 = 0;
    SlotMeta slots[2]{};
};

static_assert(sizeof(SharedFrameRingHeader) <= kHeaderAlignedBytes, "SharedFrameRingHeader exceeds 256 bytes");
static_assert(std::atomic<uint64_t>::is_always_lock_free, "atomic<uint64_t> must be lock-free for cross-process shm");
static_assert(std::atomic<uint32_t>::is_always_lock_free, "atomic<uint32_t> must be lock-free for cross-process shm");

uint64_t fnv1a64(const std::string& s) {
    uint64_t h = 0xcbf29ce484222325ULL;
    for (unsigned char b : s) {
        h = (h ^ b) * 0x100000001b3ULL;
    }
    return h;
}

std::string sanitize_logical_name(const std::string& raw) {
    std::string clean;
    clean.reserve(raw.size());
    for (unsigned char ch : raw) {
        if (std::isalnum(ch) || ch == '_' || ch == '-' || ch == '.') {
            clean.push_back(static_cast<char>(ch));
        } else {
            clean.push_back('_');
        }
    }
    if (clean.empty()) clean = "dc_ring";
    return clean;
}

#ifdef _WIN32
std::wstring make_win32_mapping_name(const std::string& logical_name) {
    const std::string clean = sanitize_logical_name(logical_name);
    std::string full = "Local\\DirectCut_SharedFrame_" + clean;
    if (full.size() > 120) {
        std::ostringstream oss;
        oss << "Local\\DirectCut_SharedFrame_" << std::hex << fnv1a64(logical_name);
        full = oss.str();
    }
    std::wstring out;
    out.reserve(full.size());
    for (char c : full) out.push_back(static_cast<wchar_t>(static_cast<unsigned char>(c)));
    return out;
}
#else
std::string make_posix_shm_name(const std::string& logical_name) {
    // macOS limits POSIX shm names to 31 bytes including leading '/' and trailing NUL.
    const std::string clean = sanitize_logical_name(logical_name);
    if (clean.size() <= 22) {
        return "/dc_" + clean;
    }
    std::ostringstream oss;
    oss << "/dc_" << std::hex << fnv1a64(logical_name);
    return oss.str();
}
#endif

} // namespace

struct SharedFrameRing::Impl {
    std::string logical_name;
    bool is_creator = false;
    bool open_ok = false;
    size_t total_mapped_bytes = 0;
    uint8_t* base = nullptr;
#ifdef _WIN32
    HANDLE mapping = nullptr;
#else
    int shm_fd = -1;
    std::string posix_name;
#endif

    SharedFrameRingHeader* header() const {
        return base ? reinterpret_cast<SharedFrameRingHeader*>(base) : nullptr;
    }

    uint8_t* slot_ptr(uint32_t slot_idx) const {
        auto* h = header();
        if (!h || slot_idx > 1u) return nullptr;
        const size_t off = kHeaderAlignedBytes + static_cast<size_t>(slot_idx) * h->slot_capacity_bytes;
        if (off + h->slot_capacity_bytes > total_mapped_bytes) return nullptr;
        return base + off;
    }

    void close() {
#ifdef _WIN32
        if (base) {
            UnmapViewOfFile(base);
            base = nullptr;
        }
        if (mapping) {
            CloseHandle(mapping);
            mapping = nullptr;
        }
#else
        if (base && base != MAP_FAILED && total_mapped_bytes > 0) {
            munmap(base, total_mapped_bytes);
        }
        base = nullptr;
        if (shm_fd >= 0) {
            ::close(shm_fd);
            shm_fd = -1;
        }
        if (is_creator && !posix_name.empty()) {
            shm_unlink(posix_name.c_str());
        }
        posix_name.clear();
#endif
        total_mapped_bytes = 0;
        is_creator = false;
        open_ok = false;
        logical_name.clear();
    }

    ~Impl() {
        close();
    }
};

SharedFrameRing::SharedFrameRing() : impl_(std::make_unique<Impl>()) {}
SharedFrameRing::~SharedFrameRing() = default;
SharedFrameRing::SharedFrameRing(SharedFrameRing&&) noexcept = default;
SharedFrameRing& SharedFrameRing::operator=(SharedFrameRing&&) noexcept = default;

bool SharedFrameRing::create(
    const std::string& logical_name,
    uint32_t max_width,
    uint32_t max_height,
    uint32_t bytes_per_pixel
) {
    close();
    if (max_width < 2 || max_height < 2 || (bytes_per_pixel != 4 && bytes_per_pixel != 8)) {
        return false;
    }
    const uint64_t raw_slot = static_cast<uint64_t>(max_width) * max_height * bytes_per_pixel;
    if (raw_slot == 0 || raw_slot > kMaxRingBytesPerSlot) return false;
    // Align each slot to 64 bytes for SIMD / DMA friendliness.
    const uint32_t slot_cap = static_cast<uint32_t>((raw_slot + 63ULL) & ~63ULL);
    const size_t total_bytes = kHeaderAlignedBytes + static_cast<size_t>(slot_cap) * 2u;

#ifdef _WIN32
    const std::wstring wname = make_win32_mapping_name(logical_name);
    const DWORD size_hi = static_cast<DWORD>((static_cast<uint64_t>(total_bytes) >> 32) & 0xFFFFFFFFULL);
    const DWORD size_lo = static_cast<DWORD>(static_cast<uint64_t>(total_bytes) & 0xFFFFFFFFULL);
    HANDLE hmap = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, size_hi, size_lo, wname.c_str());
    if (!hmap) return false;
    void* view = MapViewOfFile(hmap, FILE_MAP_ALL_ACCESS, 0, 0, total_bytes);
    if (!view) {
        CloseHandle(hmap);
        return false;
    }
    impl_->mapping = hmap;
    impl_->base = static_cast<uint8_t*>(view);
#else
    const std::string pname = make_posix_shm_name(logical_name);
    shm_unlink(pname.c_str());
    int fd = shm_open(pname.c_str(), O_CREAT | O_RDWR, 0600);
    if (fd < 0) return false;
    if (ftruncate(fd, static_cast<off_t>(total_bytes)) != 0) {
        ::close(fd);
        shm_unlink(pname.c_str());
        return false;
    }
    void* view = mmap(nullptr, total_bytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (view == MAP_FAILED) {
        ::close(fd);
        shm_unlink(pname.c_str());
        return false;
    }
    impl_->shm_fd = fd;
    impl_->posix_name = pname;
    impl_->base = static_cast<uint8_t*>(view);
#endif

    impl_->total_mapped_bytes = total_bytes;
    impl_->is_creator = true;
    impl_->logical_name = logical_name;

    std::memset(impl_->base, 0, kHeaderAlignedBytes);
    auto* hdr = new (impl_->base) SharedFrameRingHeader();
    hdr->magic = kRingMagic;
    hdr->version = kRingVersion;
    hdr->max_width = max_width;
    hdr->max_height = max_height;
    hdr->slot_capacity_bytes = slot_cap;
    hdr->seq.store(0, std::memory_order_release);
    hdr->active_slot.store(0, std::memory_order_release);
    impl_->open_ok = true;
    return true;
}

bool SharedFrameRing::open(const std::string& logical_name) {
    close();
#ifdef _WIN32
    const std::wstring wname = make_win32_mapping_name(logical_name);
    HANDLE hmap = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, wname.c_str());
    if (!hmap) return false;
    // First map the 256-byte header to inspect the total mapping size.
    void* hdr_view = MapViewOfFile(hmap, FILE_MAP_READ, 0, 0, kHeaderAlignedBytes);
    if (!hdr_view) {
        CloseHandle(hmap);
        return false;
    }
    const auto* probe = reinterpret_cast<const SharedFrameRingHeader*>(hdr_view);
    const uint32_t magic = probe->magic;
    const uint32_t ver = probe->version;
    const uint32_t slot_cap = probe->slot_capacity_bytes;
    UnmapViewOfFile(hdr_view);

    if (magic != kRingMagic || ver != kRingVersion || slot_cap == 0 || slot_cap > kMaxRingBytesPerSlot) {
        CloseHandle(hmap);
        return false;
    }
    const size_t total_bytes = kHeaderAlignedBytes + static_cast<size_t>(slot_cap) * 2u;
    void* view = MapViewOfFile(hmap, FILE_MAP_ALL_ACCESS, 0, 0, total_bytes);
    if (!view) {
        CloseHandle(hmap);
        return false;
    }
    impl_->mapping = hmap;
    impl_->base = static_cast<uint8_t*>(view);
    impl_->total_mapped_bytes = total_bytes;
#else
    const std::string pname = make_posix_shm_name(logical_name);
    int fd = shm_open(pname.c_str(), O_RDWR, 0600);
    if (fd < 0) return false;
    struct stat st{};
    if (fstat(fd, &st) != 0 || st.st_size < static_cast<off_t>(kHeaderAlignedBytes)) {
        ::close(fd);
        return false;
    }
    const size_t total_bytes = static_cast<size_t>(st.st_size);
    void* view = mmap(nullptr, total_bytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (view == MAP_FAILED) {
        ::close(fd);
        return false;
    }
    const auto* probe = reinterpret_cast<const SharedFrameRingHeader*>(view);
    if (probe->magic != kRingMagic || probe->version != kRingVersion ||
        probe->slot_capacity_bytes == 0 ||
        kHeaderAlignedBytes + static_cast<size_t>(probe->slot_capacity_bytes) * 2u > total_bytes) {
        munmap(view, total_bytes);
        ::close(fd);
        return false;
    }
    impl_->shm_fd = fd;
    impl_->posix_name = pname;
    impl_->base = static_cast<uint8_t*>(view);
    impl_->total_mapped_bytes = total_bytes;
#endif

    impl_->is_creator = false;
    impl_->logical_name = logical_name;
    impl_->open_ok = true;
    return true;
}

void SharedFrameRing::close() {
    if (impl_) impl_->close();
}

bool SharedFrameRing::is_open() const {
    return impl_ && impl_->open_ok && impl_->base != nullptr;
}

const std::string& SharedFrameRing::name() const {
    static const std::string kEmpty;
    return impl_ ? impl_->logical_name : kEmpty;
}

uint32_t SharedFrameRing::max_width() const {
    return is_open() ? impl_->header()->max_width : 0u;
}

uint32_t SharedFrameRing::max_height() const {
    return is_open() ? impl_->header()->max_height : 0u;
}

uint32_t SharedFrameRing::slot_capacity_bytes() const {
    return is_open() ? impl_->header()->slot_capacity_bytes : 0u;
}

uint64_t SharedFrameRing::latest_seq() const {
    return is_open() ? impl_->header()->seq.load(std::memory_order_acquire) : 0ULL;
}

bool SharedFrameRing::begin_write_slot(uint32_t& out_slot_index, uint8_t*& out_ptr, uint32_t& out_capacity_bytes) {
    if (!is_open()) return false;
    auto* hdr = impl_->header();
    const uint32_t cur_active = hdr->active_slot.load(std::memory_order_acquire) & 1u;
    const uint32_t next_slot = 1u - cur_active;
    uint8_t* ptr = impl_->slot_ptr(next_slot);
    if (!ptr) return false;
    out_slot_index = next_slot;
    out_ptr = ptr;
    out_capacity_bytes = hdr->slot_capacity_bytes;
    return true;
}

uint64_t SharedFrameRing::commit_write_slot(
    uint32_t slot_index,
    uint32_t width,
    uint32_t height,
    uint32_t stride,
    double timestamp_sec,
    SharedFramePixelFormat format
) {
    if (!is_open() || slot_index > 1u || width == 0 || height == 0) return 0ULL;
    auto* hdr = impl_->header();
    const uint64_t frame_bytes = static_cast<uint64_t>(stride) * height;
    if (frame_bytes == 0 || frame_bytes > hdr->slot_capacity_bytes) return 0ULL;

    const uint64_t prev_seq = hdr->seq.load(std::memory_order_relaxed);
    const uint64_t odd_seq = (prev_seq & 1ULL) ? (prev_seq + 2ULL) : (prev_seq + 1ULL);
    // ARM64 / weak-memory-order seqlock writer protocol:
    // publish odd_seq + release fence so subsequent SlotMeta/active_slot writes cannot reorder before odd_seq.
    hdr->seq.store(odd_seq, std::memory_order_relaxed);
    std::atomic_thread_fence(std::memory_order_release);

    SlotMeta& m = hdr->slots[slot_index];
    m.width = width;
    m.height = height;
    m.stride = stride;
    m.pixel_format = static_cast<uint32_t>(format);
    m.timestamp_sec = timestamp_sec;
    m.frame_seq = odd_seq + 1ULL;

    hdr->active_slot.store(slot_index, std::memory_order_release);
    std::atomic_thread_fence(std::memory_order_release);
    hdr->seq.store(odd_seq + 1ULL, std::memory_order_release);
    return odd_seq + 1ULL;
}

const uint8_t* SharedFrameRing::slot_data_ptr(uint32_t slot_index) const {
    if (!is_open() || slot_index > 1u) return nullptr;
    return impl_->slot_ptr(slot_index);
}

uint64_t SharedFrameRing::write_frame(
    const uint8_t* pixels,
    uint32_t width,
    uint32_t height,
    uint32_t stride,
    double timestamp_sec,
    SharedFramePixelFormat format
) {
    if (!pixels || !is_open() || width == 0 || height == 0) return 0ULL;
    const uint64_t frame_bytes = static_cast<uint64_t>(stride) * height;
    uint32_t slot_idx = 0;
    uint8_t* dst = nullptr;
    uint32_t cap = 0;
    if (!begin_write_slot(slot_idx, dst, cap) || frame_bytes == 0 || frame_bytes > cap) {
        return 0ULL;
    }
    std::memcpy(dst, pixels, static_cast<size_t>(frame_bytes));
    return commit_write_slot(slot_idx, width, height, stride, timestamp_sec, format);
}

SharedFrameReadResult SharedFrameRing::read_latest(std::vector<uint8_t>& out_pixels, int max_retries) const {
    SharedFrameReadResult res;
    if (!is_open()) return res;
    const auto* hdr = impl_->header();
    const int attempts = std::max(1, max_retries);

    for (int attempt = 0; attempt < attempts; ++attempt) {
        const uint64_t s1 = hdr->seq.load(std::memory_order_acquire);
        if (s1 == 0ULL) return res;
        if (s1 & 1ULL) {
            std::this_thread::yield();
            continue;
        }
        const uint32_t slot_idx = hdr->active_slot.load(std::memory_order_acquire) & 1u;
        const SlotMeta m = hdr->slots[slot_idx];
        const uint64_t frame_bytes = static_cast<uint64_t>(m.stride) * m.height;
        if (m.width == 0 || m.height == 0 || frame_bytes == 0 || frame_bytes > hdr->slot_capacity_bytes) {
            std::this_thread::yield();
            continue;
        }
        const uint8_t* src = impl_->slot_ptr(slot_idx);
        if (!src) return res;

        out_pixels.resize(static_cast<size_t>(frame_bytes));
        std::memcpy(out_pixels.data(), src, static_cast<size_t>(frame_bytes));

        std::atomic_thread_fence(std::memory_order_acquire);
        const uint64_t s2 = hdr->seq.load(std::memory_order_acquire);
        if (s2 == s1) {
            res.ok = true;
            res.width = m.width;
            res.height = m.height;
            res.stride = m.stride;
            res.timestamp_sec = m.timestamp_sec;
            res.seq = m.frame_seq;
            res.format = (m.pixel_format == static_cast<uint32_t>(SharedFramePixelFormat::Rgba16f))
                ? SharedFramePixelFormat::Rgba16f
                : SharedFramePixelFormat::Rgba8;
            return res;
        }
        std::this_thread::yield();
    }
    return res;
}

SharedTextureCapability probe_gpu_shared_texture_support(const GpuAdapterSummary& summary) {
    SharedTextureCapability cap;
    cap.backend = summary.backend_name;
    cap.device_name = summary.device_name;
    if (!summary.available) {
        cap.supported = false;
        cap.handle_kind = "none";
        cap.reason = "No active WebGPU hardware adapter; using CPU fallback + OS SharedFrameRing.";
        return cap;
    }

#ifdef _WIN32
    if (summary.backend_name == "Vulkan") {
        HMODULE vk = LoadLibraryW(L"vulkan-1.dll");
        const bool has_vk = (vk != nullptr) && (GetProcAddress(vk, "vkGetDeviceProcAddr") != nullptr);
        if (vk) FreeLibrary(vk);
        cap.handle_kind = "VK_KHR_external_memory_win32 / DXGI_SHARED_HANDLE";
        cap.supported = has_vk;
        cap.reason = has_vk
            ? "Driver exports Vulkan Win32 external memory; wgpu-native C ABI isolates raw VkImage handles, so preview uses persistent dual-slot Staging Ring + OS SharedFrameRing (CreateFileMappingW) + WebGL2 dual-PBO DMA."
            : "vulkan-1.dll not found in loader search path; preview uses persistent dual-slot Staging Ring + OS SharedFrameRing.";
        return cap;
    }
    if (summary.backend_name == "D3D12") {
        HMODULE dxgi = LoadLibraryW(L"dxgi.dll");
        const bool has_dxgi = (dxgi != nullptr);
        if (dxgi) FreeLibrary(dxgi);
        cap.handle_kind = "D3D12_SHARED_NT_HANDLE";
        cap.supported = has_dxgi;
        cap.reason = "D3D12/DXGI shared NT handle supported by OS; wgpu-native C ABI isolates ID3D12Resource, so preview uses persistent dual-slot Staging Ring + OS SharedFrameRing + WebGL2 dual-PBO DMA.";
        return cap;
    }
#elif defined(__APPLE__)
    if (summary.backend_name == "Metal") {
        cap.handle_kind = "IOSurface";
        cap.supported = true;
        cap.reason = "macOS Metal IOSurface supported by OS; wgpu-native C ABI isolates MTLTexture, so preview uses persistent dual-slot Staging Ring + POSIX SharedFrameRing + WebGL2 dual-PBO DMA.";
        return cap;
    }
#else
    if (summary.backend_name == "Vulkan") {
        void* vk = dlopen("libvulkan.so.1", RTLD_LAZY);
        const bool has_vk = (vk != nullptr) && (dlsym(vk, "vkGetDeviceProcAddr") != nullptr);
        if (vk) dlclose(vk);
        cap.handle_kind = "VK_KHR_external_memory_fd / dma-buf";
        cap.supported = has_vk;
        cap.reason = has_vk
            ? "Driver exports Vulkan dma-buf/FD external memory; wgpu-native C ABI isolates raw VkImage, so preview uses persistent dual-slot Staging Ring + POSIX SharedFrameRing + WebGL2 dual-PBO DMA."
            : "libvulkan.so.1 unavailable; preview uses persistent dual-slot Staging Ring + POSIX SharedFrameRing.";
        return cap;
    }
#endif

    cap.handle_kind = "none";
    cap.supported = false;
    cap.reason = "Backend does not expose native external texture handles; preview uses persistent dual-slot Staging Ring + OS SharedFrameRing.";
    return cap;
}

} // namespace directcut
