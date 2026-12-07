#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "openeditroom/gpu_compositor.hpp"

namespace openeditroom {

enum class SharedFramePixelFormat : uint32_t {
    Rgba8 = 0,
    Rgba16f = 1
};

/// Result of reading the latest stable frame from a lock-free dual-slot OS shared-memory ring.
struct SharedFrameReadResult {
    bool ok = false;
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t stride = 0;
    double timestamp_sec = 0.0;
    uint64_t seq = 0;
    SharedFramePixelFormat format = SharedFramePixelFormat::Rgba8;
};

/// Cross-platform OS shared-memory dual-slot lock-free frame ring.
/// - Windows: CreateFileMappingW / OpenFileMappingW / MapViewOfFile (Local\ namespace, RAII cleanup)
/// - macOS/Linux: shm_open / ftruncate / mmap (MAP_SHARED, creator shm_unlink on close)
/// Uses a 256-byte aligned seqlock + ping-pong dual-slot header so readers never tear and writers
/// never block or stall the active read slot.
class SharedFrameRing {
public:
    SharedFrameRing();
    ~SharedFrameRing();

    SharedFrameRing(const SharedFrameRing&) = delete;
    SharedFrameRing& operator=(const SharedFrameRing&) = delete;
    SharedFrameRing(SharedFrameRing&&) noexcept;
    SharedFrameRing& operator=(SharedFrameRing&&) noexcept;

    /// Creates a new dual-slot OS shared-memory mapping sized for (max_width * max_height * bytes_per_pixel) per slot.
    bool create(const std::string& logical_name, uint32_t max_width, uint32_t max_height, uint32_t bytes_per_pixel = 4);

    /// Opens an existing dual-slot OS shared-memory mapping created by another handle or process.
    bool open(const std::string& logical_name);

    /// Unmaps and closes all OS handles (and unlinks POSIX shm object if created by this instance).
    void close();

    bool is_open() const;
    const std::string& name() const;
    uint32_t max_width() const;
    uint32_t max_height() const;
    uint32_t slot_capacity_bytes() const;
    uint64_t latest_seq() const;

    /// Acquires the inactive write slot's raw pixel pointer for zero-intermediate-allocation direct rendering
    /// (e.g. WgpuCompositor::compose_frame_into). Returns false if ring is not open or not writable.
    bool begin_write_slot(uint32_t& out_slot_index, uint8_t*& out_ptr, uint32_t& out_capacity_bytes);

    /// Atomically publishes a previously written slot via release-ordered seqlock flip.
    /// Returns the new monotonic frame sequence number (even, >= 2) or 0 on error.
    uint64_t commit_write_slot(
        uint32_t slot_index,
        uint32_t width,
        uint32_t height,
        uint32_t stride,
        double timestamp_sec,
        SharedFramePixelFormat format = SharedFramePixelFormat::Rgba8
    );

    /// Returns a const pointer to the start of `slot_index` (0 or 1) pixel storage, or nullptr if invalid.
    const uint8_t* slot_data_ptr(uint32_t slot_index) const;

    /// Convenience one-shot write into the inactive slot + atomic publish.
    uint64_t write_frame(
        const uint8_t* pixels,
        uint32_t width,
        uint32_t height,
        uint32_t stride,
        double timestamp_sec,
        SharedFramePixelFormat format = SharedFramePixelFormat::Rgba8
    );

    /// Lock-free tear-free read of the latest published frame into `out_pixels`.
    SharedFrameReadResult read_latest(std::vector<uint8_t>& out_pixels, int max_retries = 12) const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/// Probes real OS/driver external shared GPU texture handle support for the active WebGPU backend.
SharedTextureCapability probe_gpu_shared_texture_support(const GpuAdapterSummary& summary);

} // namespace openeditroom
