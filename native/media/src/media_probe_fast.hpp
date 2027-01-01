// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <cstdint>
#include <functional>
#include <thread>
#include <vector>

namespace directcut::probe_fast {

/// Splits long-span filmstrip extraction requests (>= 24 timestamps spanning >= 45s) into contiguous
/// sorted time slices across 2..4 parallel decoder+MJPEG workers, writing back to exact original
/// slot indices. Short clips avoid multi-instance demuxer/codec init overhead via the fast single stream.
inline bool run_parallel_filmstrip_slices(
    const std::vector<double>& times_sec,
    const std::function<std::vector<std::vector<uint8_t>>(const std::vector<double>&)>& single_worker_fn,
    std::vector<std::vector<uint8_t>>& out_results
) {
    const size_t n = times_sec.size();
    const unsigned hw = std::thread::hardware_concurrency();
    if (n < 24u || hw < 4u) return false;

    const size_t workers = std::min<size_t>({4u, static_cast<size_t>(hw / 2u), n / 6u});
    if (workers <= 1u) return false;

    struct IdxTime { size_t orig; double t; };
    std::vector<IdxTime> sorted(n);
    for (size_t i = 0; i < n; ++i) sorted[i] = {i, times_sec[i]};
    std::sort(sorted.begin(), sorted.end(), [](const IdxTime& a, const IdxTime& b) { return a.t < b.t; });
    if (sorted.back().t - sorted.front().t < 45.0) return false;

    out_results.assign(n, {});
    std::vector<std::vector<double>> slice_times(workers);
    std::vector<std::vector<size_t>> slice_orig(workers);
    for (size_t w = 0; w < workers; ++w) {
        const size_t b = (n * w) / workers;
        const size_t e = (n * (w + 1u)) / workers;
        slice_times[w].reserve(e - b);
        slice_orig[w].reserve(e - b);
        for (size_t i = b; i < e; ++i) {
            slice_times[w].push_back(sorted[i].t);
            slice_orig[w].push_back(sorted[i].orig);
        }
    }

    std::vector<std::vector<std::vector<uint8_t>>> partial(workers);
    std::vector<std::thread> threads;
    threads.reserve(workers - 1u);
    for (size_t w = 1; w < workers; ++w) {
        threads.emplace_back([&, w]() {
            partial[w] = single_worker_fn(slice_times[w]);
        });
    }
    partial[0] = single_worker_fn(slice_times[0]);
    for (auto& th : threads) th.join();

    for (size_t w = 0; w < workers; ++w) {
        const size_t cnt = std::min(partial[w].size(), slice_orig[w].size());
        for (size_t i = 0; i < cnt; ++i) {
            out_results[slice_orig[w][i]] = std::move(partial[w][i]);
        }
    }
    return true;
}

} // namespace directcut::probe_fast
