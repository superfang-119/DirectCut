// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/types.hpp"

namespace directcut::capcut_fast {

inline std::string fast_str_field(const nlohmann::json& obj, const char* key) {
    if (!obj.is_object()) return {};
    const auto it = obj.find(key);
    if (it == obj.end() || !it->is_string()) return {};
    return it->get_ref<const std::string&>();
}

/// O(N log N) build + O(log K) query seam index for CapCut pending_transitions.
/// Eliminates O(T * N) full clips scan and deep nlohmann::json copies of `extra_fields["capcutSource"]`.
class ClipSeamIndex {
public:
    struct Entry {
        double start = 0.0;
        size_t clip_index = 0;
    };

    explicit ClipSeamIndex(const std::vector<Clip>& clips) {
        buckets_.reserve(16);
        for (size_t i = 0; i < clips.size(); ++i) {
            const Clip& c = clips[i];
            std::string src_track;
            if (c.extra_fields.is_object()) {
                const auto it = c.extra_fields.find("capcutSource");
                if (it != c.extra_fields.end() && it->is_object()) {
                    src_track = fast_str_field(*it, "trackId");
                }
            }
            std::string key;
            key.reserve(c.track_id.size() + 1u + src_track.size());
            key += c.track_id;
            key.push_back('\x1f');
            key += src_track;
            buckets_[std::move(key)].push_back(Entry{c.start, i});
        }
        for (auto& kv : buckets_) {
            auto& vec = kv.second;
            std::sort(vec.begin(), vec.end(), [](const Entry& a, const Entry& b) {
                if (a.start != b.start) return a.start < b.start;
                return a.clip_index < b.clip_index;
            });
        }
    }

    size_t find_seam_target(
        const std::string& dc_track_id,
        const std::string& source_track_id,
        size_t outgoing_index,
        double seam,
        size_t clip_count
    ) const {
        std::string key;
        key.reserve(dc_track_id.size() + 1u + source_track_id.size());
        key += dc_track_id;
        key.push_back('\x1f');
        key += source_track_id;
        const auto bit = buckets_.find(key);
        if (bit == buckets_.end()) return clip_count;

        const auto& vec = bit->second;
        constexpr double kEps = 1e-5;
        auto it = std::lower_bound(vec.begin(), vec.end(), seam - kEps,
            [](const Entry& e, double v) { return e.start < v; });

        size_t best_index = clip_count;
        double best_start = 0.0;
        for (; it != vec.end() && it->start <= seam + kEps; ++it) {
            if (it->clip_index == outgoing_index) continue;
            if (std::abs(it->start - seam) > kEps) continue;
            if (best_index == clip_count || it->start < best_start) {
                best_index = it->clip_index;
                best_start = it->start;
            }
        }
        return best_index;
    }

private:
    std::unordered_map<std::string, std::vector<Entry>> buckets_;
};

/// O(N log N) build + O(log N + K) overlap query index for CapCut pending_track_effects.
class VisualClipIntervalIndex {
public:
    struct Item {
        double start = 0.0;
        double end = 0.0;
        size_t clip_index = 0;
    };

    explicit VisualClipIntervalIndex(const std::vector<Clip>& clips) {
        items_.reserve(clips.size());
        for (size_t i = 0; i < clips.size(); ++i) {
            const Clip& c = clips[i];
            if (c.kind != ClipKind::Video && c.kind != ClipKind::Image) continue;
            items_.push_back(Item{c.start, c.end(), i});
        }
        std::sort(items_.begin(), items_.end(), [](const Item& a, const Item& b) {
            if (a.start != b.start) return a.start < b.start;
            return a.clip_index < b.clip_index;
        });
        prefix_max_end_.resize(items_.size());
        double mx = -1e30;
        for (size_t i = 0; i < items_.size(); ++i) {
            mx = std::max(mx, items_[i].end);
            prefix_max_end_[i] = mx;
        }
    }

    void query_overlaps(double eff_start, double eff_end, std::vector<size_t>& out_indices) const {
        out_indices.clear();
        if (items_.empty()) return;
        // First index whose prefix_max_end > eff_start
        auto it0 = std::upper_bound(prefix_max_end_.begin(), prefix_max_end_.end(), eff_start);
        size_t i = static_cast<size_t>(std::distance(prefix_max_end_.begin(), it0));
        for (; i < items_.size(); ++i) {
            if (items_[i].start >= eff_end) break;
            if (items_[i].end > eff_start) out_indices.push_back(items_[i].clip_index);
        }
        if (out_indices.size() > 1u) std::sort(out_indices.begin(), out_indices.end());
    }

private:
    std::vector<Item> items_;
    std::vector<double> prefix_max_end_;
};

/// Self-synchronizing amortized-O(1) hash index over `document["materials"][bucket]`.
/// Automatically ingests newly pushed materials and heals itself on shrink or in-place ID edits.
class MaterialBucketIndex {
public:
    std::optional<size_t> find(const nlohmann::json& materials_obj, const std::string& bucket, const std::string& material_id) {
        if (material_id.empty() || !materials_obj.is_object()) return std::nullopt;
        const auto bit = materials_obj.find(bucket);
        if (bit == materials_obj.end() || !bit->is_array()) return std::nullopt;
        const auto& arr = *bit;
        auto& st = buckets_[bucket];

        const size_t sz = arr.size();
        if (sz < st.indexed_size) {
            rebuild(arr, st);
        } else if (sz > st.indexed_size) {
            for (size_t i = st.indexed_size; i < sz; ++i) {
                const auto& elem = arr.at(i);
                const std::string id = fast_str_field(elem, "id");
                if (!id.empty()) st.id_to_idx.emplace(id, i);
            }
            st.indexed_size = sz;
        }

        const auto mit = st.id_to_idx.find(material_id);
        if (mit != st.id_to_idx.end()) {
            const size_t idx = mit->second;
            if (idx < sz && fast_str_field(arr.at(idx), "id") == material_id) {
                return idx;
            }
            // Element was mutated in-place; rebuild bucket once and retry.
            rebuild(arr, st);
            const auto mit2 = st.id_to_idx.find(material_id);
            if (mit2 != st.id_to_idx.end()) return mit2->second;
        }
        return std::nullopt;
    }

private:
    struct BucketState {
        size_t indexed_size = 0;
        std::unordered_map<std::string, size_t> id_to_idx;
    };

    static void rebuild(const nlohmann::json& arr, BucketState& st) {
        st.id_to_idx.clear();
        const size_t sz = arr.size();
        st.id_to_idx.reserve(sz + 8u);
        for (size_t i = 0; i < sz; ++i) {
            const std::string id = fast_str_field(arr.at(i), "id");
            if (!id.empty()) st.id_to_idx.emplace(id, i);
        }
        st.indexed_size = sz;
    }

    std::unordered_map<std::string, BucketState> buckets_;
};

/// O(1) self-healing drop-in replacement for linear `find_material_json(materials_obj, bucket, id)`.
/// Uses a tiny 4-slot thread_local cache keyed by `&materials_obj`, automatically validating size and ID match.
inline const nlohmann::json* fast_find_material_json(
    const nlohmann::json& materials_obj,
    const std::string& bucket,
    const std::string& id
) {
    if (id.empty() || !materials_obj.is_object()) return nullptr;
    const auto bit = materials_obj.find(bucket);
    if (bit == materials_obj.end() || !bit->is_array()) return nullptr;
    const auto& arr = *bit;
    const size_t sz = arr.size();
    if (sz == 0) return nullptr;
    if (sz <= 8u) {
        for (const auto& m : arr) {
            if (fast_str_field(m, "id") == id) return &m;
        }
        return nullptr;
    }

    struct Slot {
        const nlohmann::json* obj_ptr = nullptr;
        uint64_t tick = 0;
        MaterialBucketIndex index;
    };
    thread_local std::array<Slot, 4> slots{};
    thread_local uint64_t g_tick = 0;

    Slot* target = nullptr;
    for (auto& sl : slots) {
        if (sl.obj_ptr == &materials_obj) { target = &sl; break; }
    }
    if (!target) {
        target = &slots[0];
        for (size_t i = 1; i < slots.size(); ++i) {
            if (slots[i].tick < target->tick) target = &slots[i];
        }
        target->obj_ptr = &materials_obj;
        target->index = MaterialBucketIndex{};
    }
    target->tick = ++g_tick;
    if (auto idx = target->index.find(materials_obj, bucket, id)) {
        return &arr.at(*idx);
    }
    return nullptr;
}

/// Generic O(N log N) build + O(log K) query seam lookup by string/integer track key & timestamp.
struct KeyedTimeEntry {
    double key_time = 0.0;
    double tie_start = 0.0;
    size_t idx = 0;
};

class KeyedSeamIndex {
public:
    void add(std::string track_key, double key_time, double tie_start, size_t idx) {
        buckets_[std::move(track_key)].push_back(KeyedTimeEntry{key_time, tie_start, idx});
    }

    void finalize() {
        for (auto& kv : buckets_) {
            auto& v = kv.second;
            std::sort(v.begin(), v.end(), [](const KeyedTimeEntry& a, const KeyedTimeEntry& b) {
                if (a.key_time != b.key_time) return a.key_time < b.key_time;
                if (a.tie_start != b.tie_start) return a.tie_start < b.tie_start;
                return a.idx < b.idx;
            });
        }
    }

    size_t find_best(const std::string& track_key, double target_time, size_t exclude_idx, size_t not_found) const {
        const auto bit = buckets_.find(track_key);
        if (bit == buckets_.end()) return not_found;
        const auto& vec = bit->second;
        constexpr double kEps = 1e-5;
        auto it = std::lower_bound(vec.begin(), vec.end(), target_time - kEps,
            [](const KeyedTimeEntry& e, double v) { return e.key_time < v; });
        size_t best_idx = not_found;
        double best_start = 0.0;
        for (; it != vec.end() && it->key_time <= target_time + kEps; ++it) {
            if (it->idx == exclude_idx) continue;
            if (std::abs(it->key_time - target_time) > kEps) continue;
            if (best_idx == not_found || it->tie_start < best_start) {
                best_idx = it->idx;
                best_start = it->tie_start;
            }
        }
        return best_idx;
    }

private:
    std::unordered_map<std::string, std::vector<KeyedTimeEntry>> buckets_;
};

/// True when a DirectCut clip kind can legally bind to `asset_kind` (including linked/detached
/// audio clips referencing a video asset that carries an audio stream).
inline bool is_valid_clip_asset_binding(ClipKind clip_kind, MediaKind asset_kind, bool asset_has_audio) {
    if (clip_kind == ClipKind::Audio) {
        return asset_kind == MediaKind::Audio || (asset_kind == MediaKind::Video && asset_has_audio);
    }
    return asset_kind != MediaKind::Audio;
}

/// Builds a standard JianYing/CapCut `extract_music` audio material referencing a video file.
inline nlohmann::json make_extracted_audio_material(
    const std::string& mat_id,
    const MediaAsset& asset,
    int64_t duration_us
) {
    return {
        {"id", mat_id},
        {"path", asset.path},
        {"name", asset.name},
        {"material_name", asset.name},
        {"duration", duration_us},
        {"local_material_id", ""},
        {"type", "extract_music"},
        {"has_audio", true}
    };
}

} // namespace directcut::capcut_fast
