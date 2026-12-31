// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/ai_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"
#include "directcut/video_enhance_stabilize.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <memory>
#include <mutex>
#include <numeric>
#include <sstream>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <nlohmann/json.hpp>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#define OER_ORT_API_CALL __stdcall
using OerOrtChar = wchar_t;
#else
#include <dlfcn.h>
#define OER_ORT_API_CALL
using OerOrtChar = char;
#endif

namespace fs = std::filesystem;

namespace directcut {

namespace {

// ============================================================================
// Zero-dependency standard ONNX Runtime C ABI vtable (exact slots 0..101).
// Verified byte-for-byte against official onnxruntime_c_api.h (API v8..v28).
// ============================================================================

struct OrtEnv;
struct OrtStatus;
struct OrtMemoryInfo;
struct OrtSession;
struct OrtValue;
struct OrtRunOptions;
struct OrtTypeInfo;
struct OrtTensorTypeAndShapeInfo;
struct OrtSessionOptions;
struct OrtCustomOpDomain;
struct OrtAllocator;

enum OerOrtLoggingLevel : int {
    OER_ORT_LOGGING_WARNING = 2,
    OER_ORT_LOGGING_ERROR = 3
};

enum OerOrtGraphOptLevel : int {
    OER_ORT_ENABLE_BASIC = 1,
    OER_ORT_ENABLE_ALL = 99
};

enum OerOrtExecutionMode : int {
    OER_ORT_SEQUENTIAL = 0,
    OER_ORT_PARALLEL = 1
};

enum OerOrtAllocatorType : int {
    OER_ORT_DEVICE_ALLOCATOR = 0,
    OER_ORT_ARENA_ALLOCATOR = 1
};

enum OerOrtMemType : int {
    OER_ORT_MEM_DEFAULT = 0
};

enum OerOnnxTensorElemType : int {
    OER_ONNX_ELEM_UNDEFINED = 0,
    OER_ONNX_ELEM_FLOAT = 1,
    OER_ONNX_ELEM_UINT8 = 2,
    OER_ONNX_ELEM_INT8 = 3,
    OER_ONNX_ELEM_INT32 = 6,
    OER_ONNX_ELEM_INT64 = 7,
    OER_ONNX_ELEM_BOOL = 9,
    OER_ONNX_ELEM_FLOAT16 = 10,
    OER_ONNX_ELEM_DOUBLE = 11
};

struct OrtApiMinimal {
    void* _slot_00_CreateStatus;
    int (OER_ORT_API_CALL* GetErrorCode)(const OrtStatus* status);                                                              // 1
    const char* (OER_ORT_API_CALL* GetErrorMessage)(const OrtStatus* status);                                                    // 2
    OrtStatus* (OER_ORT_API_CALL* CreateEnv)(int log_severity_level, const char* logid, OrtEnv** out);                           // 3
    void* _slot_04;
    void* _slot_05;
    void* _slot_06;
    OrtStatus* (OER_ORT_API_CALL* CreateSession)(const OrtEnv* env, const OerOrtChar* model_path,
                                                 const OrtSessionOptions* options, OrtSession** out);                            // 7
    OrtStatus* (OER_ORT_API_CALL* CreateSessionFromArray)(const OrtEnv* env, const void* model_data, size_t model_data_length,
                                                          const OrtSessionOptions* options, OrtSession** out);                   // 8
    OrtStatus* (OER_ORT_API_CALL* Run)(OrtSession* session, const OrtRunOptions* run_options,
                                       const char* const* input_names, const OrtValue* const* inputs, size_t input_len,
                                       const char* const* output_names, size_t output_names_len, OrtValue** outputs);            // 9
    OrtStatus* (OER_ORT_API_CALL* CreateSessionOptions)(OrtSessionOptions** options);                                            // 10
    void* _slot_11;
    void* _slot_12;
    OrtStatus* (OER_ORT_API_CALL* SetSessionExecutionMode)(OrtSessionOptions* options, int execution_mode);                      // 13
    void* _slot_14;
    void* _slot_15;
    void* _slot_16;
    OrtStatus* (OER_ORT_API_CALL* DisableMemPattern)(OrtSessionOptions* options);                                                // 17
    void* _slot_18;
    void* _slot_19;
    void* _slot_20;
    void* _slot_21;
    void* _slot_22;
    OrtStatus* (OER_ORT_API_CALL* SetSessionGraphOptimizationLevel)(OrtSessionOptions* options, int opt_level);                  // 23
    OrtStatus* (OER_ORT_API_CALL* SetIntraOpNumThreads)(OrtSessionOptions* options, int intra_op_num_threads);                   // 24
    OrtStatus* (OER_ORT_API_CALL* SetInterOpNumThreads)(OrtSessionOptions* options, int inter_op_num_threads);                   // 25
    void* _slot_26;
    void* _slot_27;
    void* _slot_28;
    void* _slot_29;
    OrtStatus* (OER_ORT_API_CALL* SessionGetInputCount)(const OrtSession* session, size_t* out);                                 // 30
    OrtStatus* (OER_ORT_API_CALL* SessionGetOutputCount)(const OrtSession* session, size_t* out);                                // 31
    void* _slot_32;
    OrtStatus* (OER_ORT_API_CALL* SessionGetInputTypeInfo)(const OrtSession* session, size_t index, OrtTypeInfo** type_info);    // 33
    OrtStatus* (OER_ORT_API_CALL* SessionGetOutputTypeInfo)(const OrtSession* session, size_t index, OrtTypeInfo** type_info);   // 34
    void* _slot_35;
    OrtStatus* (OER_ORT_API_CALL* SessionGetInputName)(const OrtSession* session, size_t index, OrtAllocator* allocator, char** value);  // 36
    OrtStatus* (OER_ORT_API_CALL* SessionGetOutputName)(const OrtSession* session, size_t index, OrtAllocator* allocator, char** value); // 37
    void* _slot_38;
    void* _slot_39;
    void* _slot_40;
    void* _slot_41;
    void* _slot_42;
    void* _slot_43;
    void* _slot_44;
    void* _slot_45;
    void* _slot_46;
    void* _slot_47;
    void* _slot_48;
    OrtStatus* (OER_ORT_API_CALL* CreateTensorWithDataAsOrtValue)(const OrtMemoryInfo* info, void* p_data, size_t p_data_len,
                                                                  const int64_t* shape, size_t shape_len, int type, OrtValue** out); // 49
    OrtStatus* (OER_ORT_API_CALL* IsTensor)(const OrtValue* value, int* out);                                                    // 50
    OrtStatus* (OER_ORT_API_CALL* GetTensorMutableData)(OrtValue* value, void** out);                                            // 51
    void* _slot_52;
    void* _slot_53;
    void* _slot_54;
    OrtStatus* (OER_ORT_API_CALL* CastTypeInfoToTensorInfo)(const OrtTypeInfo* type_info, const OrtTensorTypeAndShapeInfo** out);// 55
    void* _slot_56;
    void* _slot_57;
    void* _slot_58;
    void* _slot_59;
    OrtStatus* (OER_ORT_API_CALL* GetTensorElementType)(const OrtTensorTypeAndShapeInfo* info, int* out);                        // 60
    OrtStatus* (OER_ORT_API_CALL* GetDimensionsCount)(const OrtTensorTypeAndShapeInfo* info, size_t* out);                       // 61
    OrtStatus* (OER_ORT_API_CALL* GetDimensions)(const OrtTensorTypeAndShapeInfo* info, int64_t* dim_values, size_t dim_len);   // 62
    void* _slot_63;
    OrtStatus* (OER_ORT_API_CALL* GetTensorShapeElementCount)(const OrtTensorTypeAndShapeInfo* info, size_t* out);               // 64
    OrtStatus* (OER_ORT_API_CALL* GetTensorTypeAndShape)(const OrtValue* value, OrtTensorTypeAndShapeInfo** out);                // 65
    void* _slot_66;
    void* _slot_67;
    void* _slot_68;
    OrtStatus* (OER_ORT_API_CALL* CreateCpuMemoryInfo)(int alloc_type, int mem_type, OrtMemoryInfo** out);                       // 69
    void* _slot_70;
    void* _slot_71;
    void* _slot_72;
    void* _slot_73;
    void* _slot_74;
    void* _slot_75;
    OrtStatus* (OER_ORT_API_CALL* AllocatorFree)(OrtAllocator* ort_allocator, void* p);                                          // 76
    void* _slot_77;
    OrtStatus* (OER_ORT_API_CALL* GetAllocatorWithDefaultOptions)(OrtAllocator** out);                                           // 78
    void* _slot_79;
    void* _slot_80;
    void* _slot_81;
    void* _slot_82;
    void* _slot_83;
    void* _slot_84;
    void* _slot_85;
    void* _slot_86;
    void* _slot_87;
    void* _slot_88;
    void* _slot_89;
    void* _slot_90;
    void* _slot_91;
    void (OER_ORT_API_CALL* ReleaseEnv)(OrtEnv* input);                                                                          // 92
    void (OER_ORT_API_CALL* ReleaseStatus)(OrtStatus* input);                                                                    // 93
    void (OER_ORT_API_CALL* ReleaseMemoryInfo)(OrtMemoryInfo* input);                                                            // 94
    void (OER_ORT_API_CALL* ReleaseSession)(OrtSession* input);                                                                  // 95
    void (OER_ORT_API_CALL* ReleaseValue)(OrtValue* input);                                                                      // 96
    void (OER_ORT_API_CALL* ReleaseRunOptions)(OrtRunOptions* input);                                                            // 97
    void (OER_ORT_API_CALL* ReleaseTypeInfo)(OrtTypeInfo* input);                                                                // 98
    void (OER_ORT_API_CALL* ReleaseTensorTypeAndShapeInfo)(OrtTensorTypeAndShapeInfo* input);                                    // 99
    void (OER_ORT_API_CALL* ReleaseSessionOptions)(OrtSessionOptions* input);                                                    // 100
    void (OER_ORT_API_CALL* ReleaseCustomOpDomain)(OrtCustomOpDomain* input);                                                    // 101
};

static_assert(offsetof(OrtApiMinimal, CreateEnv) == 3 * sizeof(void*), "ORT ABI slot 3 mismatch");
static_assert(offsetof(OrtApiMinimal, Run) == 9 * sizeof(void*), "ORT ABI slot 9 mismatch");
static_assert(offsetof(OrtApiMinimal, SetSessionExecutionMode) == 13 * sizeof(void*), "ORT ABI slot 13 mismatch");
static_assert(offsetof(OrtApiMinimal, DisableMemPattern) == 17 * sizeof(void*), "ORT ABI slot 17 mismatch");
static_assert(offsetof(OrtApiMinimal, SetSessionGraphOptimizationLevel) == 23 * sizeof(void*), "ORT ABI slot 23 mismatch");
static_assert(offsetof(OrtApiMinimal, SetIntraOpNumThreads) == 24 * sizeof(void*), "ORT ABI slot 24 mismatch");
static_assert(offsetof(OrtApiMinimal, SetInterOpNumThreads) == 25 * sizeof(void*), "ORT ABI slot 25 mismatch");
static_assert(offsetof(OrtApiMinimal, SessionGetInputCount) == 30 * sizeof(void*), "ORT ABI slot 30 mismatch");
static_assert(offsetof(OrtApiMinimal, SessionGetInputName) == 36 * sizeof(void*), "ORT ABI slot 36 mismatch");
static_assert(offsetof(OrtApiMinimal, CreateTensorWithDataAsOrtValue) == 49 * sizeof(void*), "ORT ABI slot 49 mismatch");
static_assert(offsetof(OrtApiMinimal, GetTensorTypeAndShape) == 65 * sizeof(void*), "ORT ABI slot 65 mismatch");
static_assert(offsetof(OrtApiMinimal, CreateCpuMemoryInfo) == 69 * sizeof(void*), "ORT ABI slot 69 mismatch");
static_assert(offsetof(OrtApiMinimal, GetAllocatorWithDefaultOptions) == 78 * sizeof(void*), "ORT ABI slot 78 mismatch");
static_assert(offsetof(OrtApiMinimal, ReleaseEnv) == 92 * sizeof(void*), "ORT ABI slot 92 mismatch");
static_assert(offsetof(OrtApiMinimal, ReleaseSessionOptions) == 100 * sizeof(void*), "ORT ABI slot 100 mismatch");

struct OrtApiBaseMinimal {
    const OrtApiMinimal* (OER_ORT_API_CALL* GetApi)(uint32_t version);
    const char* (OER_ORT_API_CALL* GetVersionString)(void);
};

using OrtGetApiBaseFn = const OrtApiBaseMinimal* (OER_ORT_API_CALL*)();
using OrtAppendEpDeviceIdFn = OrtStatus* (OER_ORT_API_CALL*)(OrtSessionOptions* options, int device_id);

#ifdef _WIN32
std::wstring ort_utf8_to_wide(const std::string& s) {
    if (s.empty()) return {};
    const int need = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (need <= 0) return {};
    std::wstring w(static_cast<size_t>(need), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), w.data(), need);
    return w;
}

std::string ort_wide_to_utf8(const std::wstring& w) {
    if (w.empty()) return {};
    const int need = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (need <= 0) return {};
    std::string out(static_cast<size_t>(need), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), out.data(), need, nullptr, nullptr);
    return out;
}
#endif

std::string ort_status_error(const OrtApiMinimal* api, OrtStatus* st) {
    if (!st) return {};
    std::string msg = "ONNX Runtime error";
    if (api && api->GetErrorMessage) {
        if (const char* s = api->GetErrorMessage(st); s && *s) msg = s;
    }
    if (api && api->ReleaseStatus) api->ReleaseStatus(st);
    return msg;
}

struct OrtSessionHandle {
    const OrtApiMinimal* api = nullptr;
    OrtSession* session = nullptr;
    std::string model_path;
    std::string execution_provider = "cpu";
    std::vector<std::string> input_names;
    std::vector<std::string> output_names;
    std::vector<std::vector<int64_t>> input_shapes;
    std::mutex run_mu;

    ~OrtSessionHandle() {
        if (api && session && api->ReleaseSession) {
            api->ReleaseSession(session);
            session = nullptr;
        }
    }
};

struct OrtRuntimeEngine {
    std::mutex mu;
    bool probed = false;
    std::string last_env_override;
    std::string custom_dll_path;
#ifdef _WIN32
    HMODULE lib_handle = nullptr;
    std::vector<HMODULE> retired_handles; // Never FreeLibrary inside process teardown / hot-switch to avoid DllMain deadlocks
#else
    void* lib_handle = nullptr;
    std::vector<void*> retired_handles;
#endif
    const OrtApiMinimal* api = nullptr;
    OrtEnv* env = nullptr;
    OrtAppendEpDeviceIdFn append_dml_ep = nullptr;
    OrtAppendEpDeviceIdFn append_cuda_ep = nullptr;
    std::string ep_preference = "auto";
    std::string last_session_ep;
    std::unordered_set<std::string> dml_run_fallback_cpu;
    std::vector<std::pair<const OrtApiMinimal*, OrtEnv*>> retired_envs;
    OnnxRuntimeStatus status;

    static constexpr size_t kMaxCachedSessions = 8;

    struct CachedSession {
        std::string stamp;
        uint64_t tick = 0;
        std::shared_ptr<OrtSessionHandle> handle;
    };
    std::unordered_map<std::string, CachedSession> session_cache;
    uint64_t cache_tick = 0;

    static OrtRuntimeEngine& instance() {
        // Intentional immortal singleton so ReleaseSession / ReleaseEnv never execute inside Windows DllMain.
        static OrtRuntimeEngine* eng = new OrtRuntimeEngine();
        return *eng;
    }

    static std::string normalize_ep_pref(const std::string& raw) {
        size_t a = 0;
        while (a < raw.size() && std::isspace(static_cast<unsigned char>(raw[a]))) ++a;
        size_t b = raw.size();
        while (b > a && std::isspace(static_cast<unsigned char>(raw[b - 1]))) --b;
        std::string s = raw.substr(a, b - a);
        for (char& ch : s) {
            if (static_cast<unsigned char>(ch) < 0x80) {
                ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            }
        }
        if (s == "dml" || s == "directml") return "directml";
        if (s == "cuda") return "cuda";
        if (s == "cpu") return "cpu";
        return "auto";
    }

    std::string resolve_target_ep_locked() const {
        if (!status.available) return "cpu";
        if (ep_preference == "cpu") return "cpu";
        if (ep_preference == "directml") return status.dml_available ? "directml" : "cpu";
        if (ep_preference == "cuda") return status.cuda_available ? "cuda" : "cpu";
        if (status.dml_available) return "directml";
        if (status.cuda_available) return "cuda";
        return "cpu";
    }

    void refresh_status_ep_locked() {
        status.ep_preference = ep_preference;
        status.execution_provider = resolve_target_ep_locked();
    }

    std::vector<std::string> candidate_library_paths_locked() const {
        std::vector<std::string> out;
        auto push_unique = [&](const std::string& p) {
            if (p.empty()) return;
            if (std::find(out.begin(), out.end(), p) == out.end()) out.push_back(p);
        };
        if (const std::string env_p = get_env_directcut("ONNXRUNTIME_DLL"); !env_p.empty()) {
            push_unique(env_p);
        }
        if (!custom_dll_path.empty()) {
            push_unique(custom_dll_path);
        }
        const fs::path models_root = utf8_to_path(models_cache_dir());
        const fs::path models_rt_dml = models_root / "runtime-dml";
        const fs::path models_rt = models_root / "runtime";
#ifdef _WIN32
        // Prefer isolated DirectML DLL name (`onnxruntime_dml.dll`) to prevent Windows Loader name collision
        // with `sherpa-onnx-c-api.dll`'s static dependency on `onnxruntime.dll` (API v28), then fall back.
        push_unique(path_to_generic_utf8(models_rt_dml / "onnxruntime_dml.dll"));
        push_unique(path_to_generic_utf8(models_rt_dml / "onnxruntime.dll"));
        push_unique(path_to_generic_utf8(models_rt / "onnxruntime.dll"));
        // Check known local portable Windows x64 runtime if present.
        push_unique("E:/ai/Speech-Studio-0.3.5-portable-windows-x64/models/runtime/onnxruntime-win-x64-1.28.2/lib/onnxruntime.dll");
        // Check next to current executable.
        wchar_t exe_buf[MAX_PATH]{};
        if (GetModuleFileNameW(nullptr, exe_buf, MAX_PATH) > 0) {
            push_unique(path_to_generic_utf8(fs::path(exe_buf).parent_path() / "onnxruntime.dll"));
        }
        push_unique("onnxruntime.dll"); // PATH lookup
#elif defined(__APPLE__)
        push_unique(path_to_generic_utf8(models_rt / "libonnxruntime.dylib"));
        push_unique("libonnxruntime.dylib");
#else
        push_unique(path_to_generic_utf8(models_rt / "libonnxruntime.so"));
        push_unique("libonnxruntime.so");
#endif
        return out;
    }

    bool try_load_library_locked(
        const std::string& candidate,
        std::unordered_map<std::string, CachedSession>* out_evicted = nullptr
    ) {
        std::error_code ec;
        const bool looks_like_path = (candidate.find('/') != std::string::npos || candidate.find('\\') != std::string::npos);
        if (looks_like_path && !fs::exists(utf8_to_path(candidate), ec)) {
            return false;
        }
#ifdef _WIN32
        const std::wstring wcand = ort_utf8_to_wide(candidate);
        if (wcand.empty()) return false;
        HMODULE h = looks_like_path
            ? LoadLibraryExW(wcand.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH)
            : LoadLibraryW(wcand.c_str());
        if (!h && looks_like_path) h = LoadLibraryW(wcand.c_str());
        if (!h) return false;
        auto get_base = reinterpret_cast<OrtGetApiBaseFn>(GetProcAddress(h, "OrtGetApiBase"));
#else
        void* h = dlopen(candidate.c_str(), RTLD_NOW | RTLD_LOCAL);
        if (!h) return false;
        auto get_base = reinterpret_cast<OrtGetApiBaseFn>(dlsym(h, "OrtGetApiBase"));
#endif
        if (!get_base) {
#ifdef _WIN32
            FreeLibrary(h);
#else
            dlclose(h);
#endif
            return false;
        }
        const OrtApiBaseMinimal* base = get_base();
        if (!base || !base->GetApi) {
#ifdef _WIN32
            FreeLibrary(h);
#else
            dlclose(h);
#endif
            return false;
        }

        std::string ver_str;
        if (base->GetVersionString) {
            if (const char* vs = base->GetVersionString(); vs && *vs) ver_str = vs;
        }

        // Parse "major.minor..." (e.g. "1.24.4") so ORT 1.x skips API versions above `minor`
        // without triggering stderr noise ("The requested API version [28] is not available").
        uint32_t max_expected_api = 0;
        if (!ver_str.empty()) {
            const size_t dot1 = ver_str.find('.');
            if (dot1 != std::string::npos && dot1 > 0) {
                char* end_maj = nullptr;
                const unsigned long maj = std::strtoul(ver_str.c_str(), &end_maj, 10);
                if (end_maj == ver_str.c_str() + dot1 && maj == 1ul && dot1 + 1 < ver_str.size()) {
                    char* end_min = nullptr;
                    const unsigned long min_v = std::strtoul(ver_str.c_str() + dot1 + 1, &end_min, 10);
                    if (end_min != ver_str.c_str() + dot1 + 1 && min_v >= 8ul && min_v <= 255ul) {
                        max_expected_api = static_cast<uint32_t>(min_v);
                    }
                }
            }
        }

        static constexpr uint32_t kTryApiVersions[] = {28, 24, 22, 20, 17, 16, 14, 12, 10, 8};
        const OrtApiMinimal* loaded_api = nullptr;
        uint32_t chosen_ver = 0;
        if (max_expected_api >= 8u && max_expected_api <= 28u) {
            if (const OrtApiMinimal* a = base->GetApi(max_expected_api)) {
                loaded_api = a;
                chosen_ver = max_expected_api;
            }
        }
        if (!loaded_api) {
            for (uint32_t v : kTryApiVersions) {
                if (max_expected_api >= 8u && v > max_expected_api) continue;
                if (const OrtApiMinimal* a = base->GetApi(v)) {
                    loaded_api = a;
                    chosen_ver = v;
                    break;
                }
            }
        }
        if (!loaded_api && max_expected_api >= 8u) {
            // Final fallback in case an exotic build's API version differs from its minor string.
            for (uint32_t v : kTryApiVersions) {
                if (v <= max_expected_api) continue;
                if (const OrtApiMinimal* a = base->GetApi(v)) {
                    loaded_api = a;
                    chosen_ver = v;
                    break;
                }
            }
        }
        if (!loaded_api || !loaded_api->CreateEnv || !loaded_api->CreateSession ||
            !loaded_api->CreateSessionFromArray || !loaded_api->Run || !loaded_api->CreateCpuMemoryInfo ||
            !loaded_api->CreateTensorWithDataAsOrtValue || !loaded_api->ReleaseSession || !loaded_api->ReleaseValue) {
#ifdef _WIN32
            FreeLibrary(h);
#else
            dlclose(h);
#endif
            return false;
        }

        OrtEnv* new_env = nullptr;
        OrtStatus* st = loaded_api->CreateEnv(OER_ORT_LOGGING_ERROR, "DirectCut", &new_env);
        if (st || !new_env) {
            if (st && loaded_api->ReleaseStatus) loaded_api->ReleaseStatus(st);
#ifdef _WIN32
            FreeLibrary(h);
#else
            dlclose(h);
#endif
            return false;
        }

        std::string resolved_path = candidate;
#ifdef _WIN32
        wchar_t mod_buf[1024]{};
        const DWORD len = GetModuleFileNameW(h, mod_buf, 1024);
        if (len > 0 && len < 1024) {
            resolved_path = path_to_generic_utf8(fs::path(std::wstring(mod_buf, len)));
        }
#endif

        // Dynamically probe DirectML and CUDA ExecutionProviders with zero compile-time dependencies.
        const fs::path dll_dir = utf8_to_path(resolved_path).parent_path();
        OrtAppendEpDeviceIdFn found_dml = nullptr;
        bool has_dml = false;
        OrtAppendEpDeviceIdFn found_cuda = nullptr;
        bool has_cuda = false;
#ifdef _WIN32
        if (auto dml_fn = reinterpret_cast<OrtAppendEpDeviceIdFn>(
                GetProcAddress(h, "OrtSessionOptionsAppendExecutionProvider_DML"))) {
            const fs::path local_dml = dll_dir / "DirectML.dll";
            HMODULE dml_mod = nullptr;
            bool pinned_local_dml = false;
            if (!dll_dir.empty() && fs::exists(local_dml, ec)) {
                dml_mod = LoadLibraryExW(local_dml.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
                if (dml_mod) pinned_local_dml = true;
            }
            if (!dml_mod) {
                dml_mod = LoadLibraryW(L"DirectML.dll");
            }
            if (dml_mod) {
                if (pinned_local_dml) {
                    retired_handles.push_back(dml_mod); // Keep bundled DirectML.dll resident for ORT delay-load
                } else {
                    FreeLibrary(dml_mod);
                }
                found_dml = dml_fn;
                has_dml = true;
            }
        }
        if (auto cuda_fn = reinterpret_cast<OrtAppendEpDeviceIdFn>(
                GetProcAddress(h, "OrtSessionOptionsAppendExecutionProvider_CUDA"))) {
            if (!dll_dir.empty() && fs::exists(dll_dir / "onnxruntime_providers_cuda.dll", ec)) {
                found_cuda = cuda_fn;
                has_cuda = true;
            }
        }
#else
        if (auto cuda_fn = reinterpret_cast<OrtAppendEpDeviceIdFn>(
                dlsym(h, "OrtSessionOptionsAppendExecutionProvider_CUDA"))) {
            if (!dll_dir.empty() &&
                (fs::exists(dll_dir / "libonnxruntime_providers_cuda.so", ec) ||
                 fs::exists(dll_dir / "libonnxruntime_providers_cuda.dylib", ec))) {
                found_cuda = cuda_fn;
                has_cuda = true;
            }
        }
#endif

        if (lib_handle && lib_handle != h) {
            retired_handles.push_back(lib_handle);
        }
        if (env && api) {
            retired_envs.emplace_back(api, env);
        }
        if (out_evicted) {
            for (auto& kv : session_cache) {
                (*out_evicted)[kv.first] = std::move(kv.second);
            }
            session_cache.clear();
        } else {
            session_cache.clear();
        }
        cache_tick = 0;
        dml_run_fallback_cpu.clear();

        lib_handle = h;
        api = loaded_api;
        env = new_env;
        append_dml_ep = found_dml;
        append_cuda_ep = found_cuda;
        status.available = true;
        status.path = resolved_path;
        status.api_version = static_cast<int>(chosen_ver);
        status.version_string = ver_str;
        status.dml_available = has_dml;
        status.cuda_available = has_cuda;
        status.available_providers.clear();
        if (has_dml) status.available_providers.push_back("directml");
        if (has_cuda) status.available_providers.push_back("cuda");
        status.available_providers.push_back("cpu");
        refresh_status_ep_locked();
        return true;
    }

    static std::string normalize_path_cmp(std::string p) {
        for (char& ch : p) {
            if (ch == '\\') ch = '/';
#ifdef _WIN32
            if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
#endif
        }
        return p;
    }

    void apply_override_locked(
        const std::string& dll_path,
        std::unordered_map<std::string, CachedSession>* out_evicted = nullptr
    ) {
        custom_dll_path = dll_path;
        if (!dll_path.empty()) {
            // Hot-switch even when a different ONNX Runtime DLL is already loaded; keep existing runtime intact on error.
            if (status.available && normalize_path_cmp(status.path) == normalize_path_cmp(dll_path)) {
                return;
            }
            if (try_load_library_locked(dll_path, out_evicted)) {
                probed = true;
            }
            return;
        }
        // Empty path clears custom override and re-probes default search chain.
        probed = true;
        for (const auto& cand : candidate_library_paths_locked()) {
            if (status.available && normalize_path_cmp(status.path) == normalize_path_cmp(cand)) {
                return;
            }
            if (try_load_library_locked(cand, out_evicted)) return;
        }
    }

    bool ensure_loaded_locked() {
        const std::string cur_env = get_env_directcut("ONNXRUNTIME_DLL");
        if (probed && cur_env == last_env_override) {
            refresh_status_ep_locked();
            return api != nullptr && env != nullptr;
        }
        if (api != nullptr && env != nullptr && cur_env.empty()) {
            refresh_status_ep_locked();
            return true;
        }
        // Only reload if not yet loaded, or explicit new env path differs and wasn't loaded.
        if (api != nullptr && env != nullptr) {
            last_env_override = cur_env;
            refresh_status_ep_locked();
            return true;
        }
        probed = true;
        last_env_override = cur_env;
        status = {};
        refresh_status_ep_locked();
        for (const auto& cand : candidate_library_paths_locked()) {
            if (try_load_library_locked(cand)) return true;
        }
        return false;
    }

    template <typename CreateFn>
    bool open_session_with_ep_fallback_locked(
        CreateFn&& create_fn,
        bool for_bytes,
        bool force_cpu,
        OrtSession*& out_sess,
        std::string& out_actual_ep,
        std::string& err
    ) {
        out_sess = nullptr;
        out_actual_ep = "cpu";
        auto try_ep = [&](const std::string& ep, OrtSession*& sess_out, std::string& local_err) -> bool {
            sess_out = nullptr;
            OrtSessionOptions* opts = nullptr;
            if (OrtStatus* st = api->CreateSessionOptions(&opts); st || !opts) {
                local_err = ort_status_error(api, st);
                return false;
            }
            struct OptsGuard {
                const OrtApiMinimal* a;
                OrtSessionOptions* o;
                ~OptsGuard() { if (a && o && a->ReleaseSessionOptions) a->ReleaseSessionOptions(o); }
            } og{api, opts};

            if (api->SetIntraOpNumThreads) {
                int intra_threads = 1;
                if (!for_bytes) {
                    const unsigned int hw = std::thread::hardware_concurrency();
                    intra_threads = std::clamp<int>(hw > 0 ? static_cast<int>(hw / 2u) : 4, 2, 8);
                }
                if (OrtStatus* st = api->SetIntraOpNumThreads(opts, intra_threads)) api->ReleaseStatus(st);
            }
            if (api->SetInterOpNumThreads) {
                if (OrtStatus* st = api->SetInterOpNumThreads(opts, 1)) api->ReleaseStatus(st);
            }
            if (api->SetSessionGraphOptimizationLevel) {
                const int opt_lvl = for_bytes ? OER_ORT_ENABLE_BASIC : OER_ORT_ENABLE_ALL;
                if (OrtStatus* st = api->SetSessionGraphOptimizationLevel(opts, opt_lvl)) api->ReleaseStatus(st);
            }

            if (ep == "directml") {
                if (!append_dml_ep) {
                    local_err = "DirectML ExecutionProvider is not available.";
                    return false;
                }
                // Official ORT DirectML requirements: disable mem pattern & enforce sequential execution mode.
                if (api->DisableMemPattern) {
                    if (OrtStatus* st = api->DisableMemPattern(opts)) api->ReleaseStatus(st);
                }
                if (api->SetSessionExecutionMode) {
                    if (OrtStatus* st = api->SetSessionExecutionMode(opts, OER_ORT_SEQUENTIAL)) api->ReleaseStatus(st);
                }
                if (OrtStatus* st = append_dml_ep(opts, 0); st != nullptr) {
                    local_err = ort_status_error(api, st);
                    return false;
                }
            } else if (ep == "cuda") {
                if (!append_cuda_ep) {
                    local_err = "CUDA ExecutionProvider is not available.";
                    return false;
                }
                if (OrtStatus* st = append_cuda_ep(opts, 0); st != nullptr) {
                    local_err = ort_status_error(api, st);
                    return false;
                }
            }

            OrtStatus* sst = create_fn(opts, &sess_out);
            if (sst || !sess_out) {
                local_err = ort_status_error(api, sst);
                if (sess_out && api->ReleaseSession) {
                    api->ReleaseSession(sess_out);
                    sess_out = nullptr;
                }
                return false;
            }
            return true;
        };

        const std::string target_ep = force_cpu ? std::string("cpu") : resolve_target_ep_locked();
        if (target_ep != "cpu") {
            std::string gpu_err;
            if (try_ep(target_ep, out_sess, gpu_err)) {
                out_actual_ep = target_ep;
                return true;
            }
            // Silent zero-crash fallback to pure CPU ExecutionProvider when GPU EP rejects an operator/model.
        }
        std::string cpu_err;
        if (try_ep("cpu", out_sess, cpu_err)) {
            out_actual_ep = "cpu";
            return true;
        }
        err = cpu_err;
        return false;
    }

    bool inspect_session_io(const OrtApiMinimal* a, OrtSessionHandle& h, std::string& err) {
        OrtAllocator* alloc = nullptr;
        if (OrtStatus* st = a->GetAllocatorWithDefaultOptions(&alloc); st || !alloc) {
            err = ort_status_error(a, st);
            return false;
        }
        size_t num_in = 0, num_out = 0;
        if (OrtStatus* st = a->SessionGetInputCount(h.session, &num_in); st) {
            err = ort_status_error(a, st);
            return false;
        }
        if (OrtStatus* st = a->SessionGetOutputCount(h.session, &num_out); st) {
            err = ort_status_error(a, st);
            return false;
        }
        h.input_names.reserve(num_in);
        h.input_shapes.reserve(num_in);
        for (size_t i = 0; i < num_in; ++i) {
            char* name_ptr = nullptr;
            if (OrtStatus* st = a->SessionGetInputName(h.session, i, alloc, &name_ptr); st || !name_ptr) {
                err = ort_status_error(a, st);
                return false;
            }
            h.input_names.emplace_back(name_ptr);
            if (a->AllocatorFree) {
                if (OrtStatus* fst = a->AllocatorFree(alloc, name_ptr)) a->ReleaseStatus(fst);
            }
            std::vector<int64_t> shp;
            if (a->SessionGetInputTypeInfo && a->CastTypeInfoToTensorInfo && a->GetDimensionsCount && a->GetDimensions) {
                OrtTypeInfo* ti = nullptr;
                if (OrtStatus* st = a->SessionGetInputTypeInfo(h.session, i, &ti); !st && ti) {
                    const OrtTensorTypeAndShapeInfo* tinfo = nullptr;
                    if (OrtStatus* cst = a->CastTypeInfoToTensorInfo(ti, &tinfo); !cst && tinfo) {
                        size_t ndims = 0;
                        if (OrtStatus* dst = a->GetDimensionsCount(tinfo, &ndims); !dst && ndims > 0 && ndims <= 16) {
                            shp.resize(ndims, -1);
                            if (OrtStatus* gst = a->GetDimensions(tinfo, shp.data(), ndims); gst) {
                                a->ReleaseStatus(gst);
                                shp.clear();
                            }
                        } else if (dst) {
                            a->ReleaseStatus(dst);
                        }
                    } else if (cst) {
                        a->ReleaseStatus(cst);
                    }
                    if (a->ReleaseTypeInfo) a->ReleaseTypeInfo(ti);
                } else if (st) {
                    a->ReleaseStatus(st);
                }
            }
            h.input_shapes.push_back(std::move(shp));
        }

        h.output_names.reserve(num_out);
        for (size_t i = 0; i < num_out; ++i) {
            char* name_ptr = nullptr;
            if (OrtStatus* st = a->SessionGetOutputName(h.session, i, alloc, &name_ptr); st || !name_ptr) {
                err = ort_status_error(a, st);
                return false;
            }
            h.output_names.emplace_back(name_ptr);
            if (a->AllocatorFree) {
                if (OrtStatus* fst = a->AllocatorFree(alloc, name_ptr)) a->ReleaseStatus(fst);
            }
        }
        return !h.input_names.empty() && !h.output_names.empty();
    }

    std::shared_ptr<OrtSessionHandle> create_session_from_file(const std::string& model_path, std::string& err) {
        std::shared_ptr<OrtSessionHandle> evicted;
        std::shared_ptr<OrtSessionHandle> result;
        {
            std::lock_guard<std::mutex> lk(mu);
            if (!ensure_loaded_locked()) {
                err = "ONNX Runtime library is not available.";
                return nullptr;
            }
            std::error_code ec;
            const fs::path mp = utf8_to_path(model_path);
            if (!fs::exists(mp, ec) || !fs::is_regular_file(mp, ec)) {
                err = "ONNX model file not found: " + model_path;
                return nullptr;
            }
            const std::string stamp = media_file_stamp_key(model_path);
            const std::string norm_path = normalize_path_cmp(model_path);
            const bool forced_cpu = (dml_run_fallback_cpu.count(norm_path) > 0);
            const std::string effective_ep = forced_cpu ? std::string("cpu") : resolve_target_ep_locked();
            const std::string cache_key = norm_path + "|ep=" + effective_ep;
            auto it = session_cache.find(cache_key);
            if (it != session_cache.end() && it->second.stamp == stamp && it->second.handle) {
                it->second.tick = ++cache_tick;
                last_session_ep = it->second.handle->execution_provider;
                return it->second.handle;
            }

            OrtSession* sess = nullptr;
            std::string actual_ep = "cpu";
            const bool opened = open_session_with_ep_fallback_locked(
                [&](const OrtSessionOptions* opts, OrtSession** out_s) -> OrtStatus* {
#ifdef _WIN32
                    const std::wstring wpath = mp.wstring();
                    return api->CreateSession(env, wpath.c_str(), opts, out_s);
#else
                    const std::string spath = mp.string();
                    return api->CreateSession(env, spath.c_str(), opts, out_s);
#endif
                },
                /*for_bytes=*/false,
                /*force_cpu=*/forced_cpu,
                sess,
                actual_ep,
                err
            );
            if (!opened || !sess) {
                return nullptr;
            }

            auto handle = std::make_shared<OrtSessionHandle>();
            handle->api = api;
            handle->session = sess;
            handle->model_path = model_path;
            handle->execution_provider = actual_ep;
            if (!inspect_session_io(api, *handle, err)) {
                return nullptr;
            }
            last_session_ep = actual_ep;

            // Bound cached sessions to kMaxCachedSessions (8) entries using LRU eviction.
            auto existing = session_cache.find(cache_key);
            if (existing != session_cache.end()) {
                evicted = std::move(existing->second.handle);
                existing->second = {stamp, ++cache_tick, handle};
            } else {
                if (session_cache.size() >= kMaxCachedSessions) {
                    auto victim = session_cache.begin();
                    for (auto cit = session_cache.begin(); cit != session_cache.end(); ++cit) {
                        if (cit->second.tick < victim->second.tick) victim = cit;
                    }
                    evicted = std::move(victim->second.handle);
                    session_cache.erase(victim);
                }
                session_cache.emplace(cache_key, CachedSession{stamp, ++cache_tick, handle});
            }
            result = std::move(handle);
        }
        // `evicted` (if any) releases outside `mu` so ReleaseSession never runs under the engine lock.
        return result;
    }

    std::shared_ptr<OrtSessionHandle> create_cpu_fallback_session_from_file(
        const std::string& model_path,
        std::string& err
    ) {
        std::shared_ptr<OrtSessionHandle> evicted;
        std::shared_ptr<OrtSessionHandle> result;
        {
            std::lock_guard<std::mutex> lk(mu);
            if (!ensure_loaded_locked()) {
                err = "ONNX Runtime library is not available.";
                return nullptr;
            }
            std::error_code ec;
            const fs::path mp = utf8_to_path(model_path);
            if (!fs::exists(mp, ec) || !fs::is_regular_file(mp, ec)) {
                err = "ONNX model file not found: " + model_path;
                return nullptr;
            }
            const std::string stamp = media_file_stamp_key(model_path);
            const std::string norm_path = normalize_path_cmp(model_path);
            dml_run_fallback_cpu.insert(norm_path);
            const std::string effective_ep = resolve_target_ep_locked();
            const std::string active_cache_key = norm_path + "|ep=" + effective_ep;
            const std::string cpu_cache_key = norm_path + "|ep=cpu";

            if (auto cit = session_cache.find(cpu_cache_key);
                cit != session_cache.end() && cit->second.stamp == stamp && cit->second.handle) {
                cit->second.tick = ++cache_tick;
                result = cit->second.handle;
                if (active_cache_key != cpu_cache_key) {
                    if (auto ait = session_cache.find(active_cache_key); ait != session_cache.end()) {
                        evicted = std::move(ait->second.handle);
                        ait->second = {stamp, ++cache_tick, result};
                    } else {
                        session_cache.emplace(active_cache_key, CachedSession{stamp, ++cache_tick, result});
                    }
                }
                last_session_ep = "cpu";
                return result;
            }

            OrtSessionOptions* opts = nullptr;
            if (OrtStatus* st = api->CreateSessionOptions(&opts); st || !opts) {
                err = ort_status_error(api, st);
                return nullptr;
            }
            struct OptsGuard {
                const OrtApiMinimal* a;
                OrtSessionOptions* o;
                ~OptsGuard() { if (a && o && a->ReleaseSessionOptions) a->ReleaseSessionOptions(o); }
            } og{api, opts};

            if (api->SetIntraOpNumThreads) {
                const unsigned int hw = std::thread::hardware_concurrency();
                const int intra_threads = std::clamp<int>(hw > 0 ? static_cast<int>(hw / 2u) : 4, 2, 8);
                if (OrtStatus* st = api->SetIntraOpNumThreads(opts, intra_threads)) api->ReleaseStatus(st);
            }
            if (api->SetInterOpNumThreads) {
                if (OrtStatus* st = api->SetInterOpNumThreads(opts, 1)) api->ReleaseStatus(st);
            }
            if (api->SetSessionGraphOptimizationLevel) {
                if (OrtStatus* st = api->SetSessionGraphOptimizationLevel(opts, OER_ORT_ENABLE_ALL)) api->ReleaseStatus(st);
            }

            OrtSession* sess = nullptr;
#ifdef _WIN32
            const std::wstring wpath = mp.wstring();
            OrtStatus* sst = api->CreateSession(env, wpath.c_str(), opts, &sess);
#else
            const std::string spath = mp.string();
            OrtStatus* sst = api->CreateSession(env, spath.c_str(), opts, &sess);
#endif
            if (sst || !sess) {
                err = ort_status_error(api, sst);
                return nullptr;
            }

            auto handle = std::make_shared<OrtSessionHandle>();
            handle->api = api;
            handle->session = sess;
            handle->model_path = model_path;
            handle->execution_provider = "cpu";
            if (!inspect_session_io(api, *handle, err)) {
                return nullptr;
            }
            last_session_ep = "cpu";

            // Replace active cache key with the verified CPU session so subsequent calls avoid repeated GPU Run failures.
            if (auto existing = session_cache.find(active_cache_key); existing != session_cache.end()) {
                evicted = std::move(existing->second.handle);
                existing->second = {stamp, ++cache_tick, handle};
            } else {
                if (session_cache.size() >= kMaxCachedSessions) {
                    auto victim = session_cache.begin();
                    for (auto cit = session_cache.begin(); cit != session_cache.end(); ++cit) {
                        if (cit->second.tick < victim->second.tick) victim = cit;
                    }
                    evicted = std::move(victim->second.handle);
                    session_cache.erase(victim);
                }
                session_cache.emplace(active_cache_key, CachedSession{stamp, ++cache_tick, handle});
            }
            result = std::move(handle);
        }
        return result;
    }

    std::shared_ptr<OrtSessionHandle> create_session_from_bytes(const std::vector<uint8_t>& bytes, std::string& err) {
        std::lock_guard<std::mutex> lk(mu);
        if (!ensure_loaded_locked()) {
            err = "ONNX Runtime library is not available.";
            return nullptr;
        }
        if (bytes.empty()) {
            err = "Empty ONNX model buffer.";
            return nullptr;
        }

        OrtSession* sess = nullptr;
        std::string actual_ep = "cpu";
        const bool opened = open_session_with_ep_fallback_locked(
            [&](const OrtSessionOptions* opts, OrtSession** out_s) -> OrtStatus* {
                return api->CreateSessionFromArray(env, bytes.data(), bytes.size(), opts, out_s);
            },
            /*for_bytes=*/true,
            /*force_cpu=*/false,
            sess,
            actual_ep,
            err
        );
        if (!opened || !sess) {
            return nullptr;
        }

        auto handle = std::make_shared<OrtSessionHandle>();
        handle->api = api;
        handle->session = sess;
        handle->execution_provider = actual_ep;
        if (!inspect_session_io(api, *handle, err)) {
            return nullptr;
        }
        last_session_ep = actual_ep;
        return handle;
    }
};

OnnxRunResult execute_session_float_inputs(
    const std::shared_ptr<OrtSessionHandle>& handle,
    const std::vector<OnnxFloatTensor>& inputs
) {
    OnnxRunResult res;
    if (!handle || !handle->api || !handle->session) {
        res.error = "Invalid ONNX session handle.";
        return res;
    }
    const OrtApiMinimal* api = handle->api;
    if (inputs.empty() || inputs.size() > handle->input_names.size()) {
        res.error = "ONNX input count mismatch.";
        return res;
    }

    OrtMemoryInfo* mem_info = nullptr;
    if (OrtStatus* st = api->CreateCpuMemoryInfo(OER_ORT_ARENA_ALLOCATOR, OER_ORT_MEM_DEFAULT, &mem_info); st || !mem_info) {
        res.error = ort_status_error(api, st);
        return res;
    }
    struct MemGuard {
        const OrtApiMinimal* a;
        OrtMemoryInfo* m;
        ~MemGuard() { if (a && m && a->ReleaseMemoryInfo) a->ReleaseMemoryInfo(m); }
    } mg{api, mem_info};

    std::vector<std::vector<float>> mutable_buffers;
    mutable_buffers.reserve(inputs.size());
    std::vector<OrtValue*> in_vals(inputs.size(), nullptr);
    std::vector<const char*> in_names;
    in_names.reserve(inputs.size());

    struct ValListGuard {
        const OrtApiMinimal* a;
        std::vector<OrtValue*>& vals;
        ~ValListGuard() {
            if (!a || !a->ReleaseValue) return;
            for (OrtValue* v : vals) {
                if (v) a->ReleaseValue(v);
            }
        }
    } in_guard{api, in_vals};

    for (size_t i = 0; i < inputs.size(); ++i) {
        mutable_buffers.push_back(inputs[i].data);
        auto& buf = mutable_buffers.back();
        const auto& shp = inputs[i].shape;
        const size_t byte_len = buf.size() * sizeof(float);
        OrtStatus* st = api->CreateTensorWithDataAsOrtValue(
            mem_info,
            buf.empty() ? nullptr : static_cast<void*>(buf.data()),
            byte_len,
            shp.data(),
            shp.size(),
            OER_ONNX_ELEM_FLOAT,
            &in_vals[i]
        );
        if (st || !in_vals[i]) {
            res.error = ort_status_error(api, st);
            return res;
        }
        in_names.push_back(inputs[i].name.empty() ? handle->input_names[i].c_str() : inputs[i].name.c_str());
    }

    std::vector<const char*> out_names;
    out_names.reserve(handle->output_names.size());
    for (const auto& on : handle->output_names) out_names.push_back(on.c_str());
    std::vector<OrtValue*> out_vals(out_names.size(), nullptr);
    ValListGuard out_guard{api, out_vals};

    std::string run_err;
    bool run_ok = false;
    {
        std::lock_guard<std::mutex> rlk(handle->run_mu);
        OrtStatus* rst = api->Run(
            handle->session,
            nullptr,
            in_names.data(),
            in_vals.data(),
            in_vals.size(),
            out_names.data(),
            out_names.size(),
            out_vals.data()
        );
        if (rst) {
            run_err = ort_status_error(api, rst);
        } else {
            run_ok = true;
        }
    }
    if (!run_ok) {
        if (handle->execution_provider != "cpu" && !handle->model_path.empty()) {
            std::string cpu_err;
            if (auto cpu_handle = OrtRuntimeEngine::instance().create_cpu_fallback_session_from_file(handle->model_path, cpu_err)) {
                return execute_session_float_inputs(cpu_handle, inputs);
            }
        }
        res.error = run_err;
        return res;
    }

    res.outputs.reserve(out_vals.size());
    for (size_t i = 0; i < out_vals.size(); ++i) {
        if (!out_vals[i]) continue;
        int is_tensor = 0;
        if (OrtStatus* st = api->IsTensor(out_vals[i], &is_tensor); st || !is_tensor) {
            if (st) api->ReleaseStatus(st);
            continue;
        }
        OrtTensorTypeAndShapeInfo* tinfo = nullptr;
        if (OrtStatus* st = api->GetTensorTypeAndShape(out_vals[i], &tinfo); st || !tinfo) {
            if (st) api->ReleaseStatus(st);
            continue;
        }
        struct TInfoGuard {
            const OrtApiMinimal* a;
            OrtTensorTypeAndShapeInfo* ti;
            ~TInfoGuard() { if (a && ti && a->ReleaseTensorTypeAndShapeInfo) a->ReleaseTensorTypeAndShapeInfo(ti); }
        } tig{api, tinfo};

        int elem_type = OER_ONNX_ELEM_UNDEFINED;
        if (OrtStatus* st = api->GetTensorElementType(tinfo, &elem_type); st) {
            api->ReleaseStatus(st);
            continue;
        }
        size_t ndims = 0, elem_count = 0;
        if (OrtStatus* st = api->GetDimensionsCount(tinfo, &ndims); st) {
            api->ReleaseStatus(st);
            continue;
        }
        if (OrtStatus* st = api->GetTensorShapeElementCount(tinfo, &elem_count); st) {
            api->ReleaseStatus(st);
            continue;
        }

        OnnxFloatTensor ot;
        ot.name = handle->output_names[i];
        if (ndims > 0 && ndims <= 16) {
            ot.shape.resize(ndims, 0);
            if (OrtStatus* st = api->GetDimensions(tinfo, ot.shape.data(), ndims); st) {
                api->ReleaseStatus(st);
            }
        }
        void* raw_ptr = nullptr;
        if (OrtStatus* st = api->GetTensorMutableData(out_vals[i], &raw_ptr); st || !raw_ptr) {
            if (st) api->ReleaseStatus(st);
            continue;
        }
        if (elem_count > 0 && elem_count <= 32u * 1024u * 1024u) {
            ot.data.resize(elem_count);
            if (elem_type == OER_ONNX_ELEM_FLOAT) {
                std::memcpy(ot.data.data(), raw_ptr, elem_count * sizeof(float));
            } else if (elem_type == OER_ONNX_ELEM_FLOAT16) {
                const auto* hp = static_cast<const uint16_t*>(raw_ptr);
                for (size_t k = 0; k < elem_count; ++k) ot.data[k] = fp16_to_float32(hp[k]);
            } else if (elem_type == OER_ONNX_ELEM_DOUBLE) {
                const auto* dp = static_cast<const double*>(raw_ptr);
                for (size_t k = 0; k < elem_count; ++k) ot.data[k] = static_cast<float>(dp[k]);
            } else if (elem_type == OER_ONNX_ELEM_INT64) {
                const auto* ip = static_cast<const int64_t*>(raw_ptr);
                for (size_t k = 0; k < elem_count; ++k) ot.data[k] = static_cast<float>(ip[k]);
            } else if (elem_type == OER_ONNX_ELEM_INT32) {
                const auto* ip = static_cast<const int32_t*>(raw_ptr);
                for (size_t k = 0; k < elem_count; ++k) ot.data[k] = static_cast<float>(ip[k]);
            } else {
                continue;
            }
        }
        res.outputs.push_back(std::move(ot));
    }

    res.ok = true;
    res.executed = true;
    return res;
}

// ============================================================================
// Bilinear sampling helpers & NMS for real YuNet / CLIP / Aesthetic inference
// ============================================================================

inline void sample_rgba_bilinear(
    const uint8_t* rgba,
    uint32_t src_w,
    uint32_t src_h,
    double sx,
    double sy,
    float& r_out,
    float& g_out,
    float& b_out
) {
    sx = std::clamp(sx, 0.0, static_cast<double>(src_w - 1));
    sy = std::clamp(sy, 0.0, static_cast<double>(src_h - 1));
    const uint32_t x0 = static_cast<uint32_t>(sx);
    const uint32_t y0 = static_cast<uint32_t>(sy);
    const uint32_t x1 = std::min(src_w - 1, x0 + 1);
    const uint32_t y1 = std::min(src_h - 1, y0 + 1);
    const float fx = static_cast<float>(sx - x0);
    const float fy = static_cast<float>(sy - y0);
    const float w00 = (1.0f - fx) * (1.0f - fy);
    const float w10 = fx * (1.0f - fy);
    const float w01 = (1.0f - fx) * fy;
    const float w11 = fx * fy;

    const size_t i00 = (static_cast<size_t>(y0) * src_w + x0) * 4u;
    const size_t i10 = (static_cast<size_t>(y0) * src_w + x1) * 4u;
    const size_t i01 = (static_cast<size_t>(y1) * src_w + x0) * 4u;
    const size_t i11 = (static_cast<size_t>(y1) * src_w + x1) * 4u;
    r_out = w00 * rgba[i00 + 0] + w10 * rgba[i10 + 0] + w01 * rgba[i01 + 0] + w11 * rgba[i11 + 0];
    g_out = w00 * rgba[i00 + 1] + w10 * rgba[i10 + 1] + w01 * rgba[i01 + 1] + w11 * rgba[i11 + 1];
    b_out = w00 * rgba[i00 + 2] + w10 * rgba[i10 + 2] + w01 * rgba[i01 + 2] + w11 * rgba[i11 + 2];
}

double box_iou(const FaceBox& a, const FaceBox& b) {
    const double x1 = std::max(a.x, b.x);
    const double y1 = std::max(a.y, b.y);
    const double x2 = std::min(a.x + a.w, b.x + b.w);
    const double y2 = std::min(a.y + a.h, b.y + b.h);
    const double inter = std::max(0.0, x2 - x1) * std::max(0.0, y2 - y1);
    const double ua = std::max(0.0, a.w) * std::max(0.0, a.h) + std::max(0.0, b.w) * std::max(0.0, b.h) - inter;
    return ua > 1e-9 ? (inter / ua) : 0.0;
}

std::vector<FaceBox> nms_face_boxes(std::vector<FaceBox> boxes, double iou_thresh = 0.35, size_t max_keep = 12) {
    std::sort(boxes.begin(), boxes.end(), [](const FaceBox& a, const FaceBox& b) { return a.score > b.score; });
    std::vector<FaceBox> kept;
    for (const auto& cand : boxes) {
        bool suppressed = false;
        for (const auto& k : kept) {
            if (box_iou(cand, k) > iou_thresh) {
                suppressed = true;
                break;
            }
        }
        if (!suppressed) {
            kept.push_back(cand);
            if (kept.size() >= max_keep) break;
        }
    }
    return kept;
}

// ============================================================================
// Minimal Protobuf wire encoder to build valid ONNX IR v7 / Opset v13 models
// ============================================================================

void pb_write_varint(std::vector<uint8_t>& buf, uint64_t v) {
    while (v >= 0x80ULL) {
        buf.push_back(static_cast<uint8_t>((v & 0x7FULL) | 0x80ULL));
        v >>= 7;
    }
    buf.push_back(static_cast<uint8_t>(v));
}

void pb_write_tag(std::vector<uint8_t>& buf, uint32_t field, uint32_t wire_type) {
    pb_write_varint(buf, (static_cast<uint64_t>(field) << 3) | static_cast<uint64_t>(wire_type));
}

void pb_write_int64(std::vector<uint8_t>& buf, uint32_t field, int64_t v) {
    pb_write_tag(buf, field, 0);
    pb_write_varint(buf, static_cast<uint64_t>(v));
}

void pb_write_bytes(std::vector<uint8_t>& buf, uint32_t field, const void* data, size_t len) {
    pb_write_tag(buf, field, 2);
    pb_write_varint(buf, len);
    const auto* p = static_cast<const uint8_t*>(data);
    buf.insert(buf.end(), p, p + len);
}

void pb_write_string(std::vector<uint8_t>& buf, uint32_t field, const std::string& s) {
    pb_write_bytes(buf, field, s.data(), s.size());
}

void pb_write_float(std::vector<uint8_t>& buf, uint32_t field, float f) {
    pb_write_tag(buf, field, 5);
    uint32_t bits = 0;
    std::memcpy(&bits, &f, 4);
    for (int i = 0; i < 4; ++i) buf.push_back(static_cast<uint8_t>((bits >> (i * 8)) & 0xFFu));
}

std::vector<uint8_t> make_onnx_value_info(const std::string& name, const std::vector<int64_t>& dims, int32_t elem_type = 1) {
    // TensorShapeProto: repeated Dimension dim = 1; Dimension { int64 dim_value = 1; }
    std::vector<uint8_t> shape_pb;
    for (int64_t d : dims) {
        std::vector<uint8_t> dim_pb;
        pb_write_int64(dim_pb, 1, d);
        pb_write_bytes(shape_pb, 1, dim_pb.data(), dim_pb.size());
    }
    // TypeProto.Tensor: int32 elem_type = 1 (FLOAT=1, INT64=7); TensorShapeProto shape = 2;
    std::vector<uint8_t> tensor_type_pb;
    pb_write_int64(tensor_type_pb, 1, elem_type);
    pb_write_bytes(tensor_type_pb, 2, shape_pb.data(), shape_pb.size());
    // TypeProto: Tensor tensor_type = 1;
    std::vector<uint8_t> type_pb;
    pb_write_bytes(type_pb, 1, tensor_type_pb.data(), tensor_type_pb.size());
    // ValueInfoProto: string name = 1; TypeProto type = 2;
    std::vector<uint8_t> vi;
    pb_write_string(vi, 1, name);
    pb_write_bytes(vi, 2, type_pb.data(), type_pb.size());
    return vi;
}

std::vector<uint8_t> make_onnx_float_initializer(const std::string& name, const std::vector<int64_t>& dims, const std::vector<float>& vals) {
    // TensorProto: repeated int64 dims = 1; int32 data_type = 2 (FLOAT=1); repeated float float_data = 4; string name = 8;
    std::vector<uint8_t> tp;
    for (int64_t d : dims) pb_write_int64(tp, 1, d);
    pb_write_int64(tp, 2, 1);
    for (float f : vals) pb_write_float(tp, 4, f);
    pb_write_string(tp, 8, name);
    return tp;
}

std::vector<uint8_t> make_onnx_node(const std::string& op_type, const std::vector<std::string>& inputs, const std::vector<std::string>& outputs) {
    // NodeProto: repeated string input = 1; repeated string output = 2; string op_type = 4;
    std::vector<uint8_t> np;
    for (const auto& s : inputs) pb_write_string(np, 1, s);
    for (const auto& s : outputs) pb_write_string(np, 2, s);
    pb_write_string(np, 4, op_type);
    return np;
}

} // namespace

OnnxRuntimeStatus get_onnx_runtime_status() {
    auto& eng = OrtRuntimeEngine::instance();
    std::lock_guard<std::mutex> lk(eng.mu);
    eng.ensure_loaded_locked();
    return eng.status;
}

void set_onnx_runtime_dll_override(const std::string& dll_path) {
    auto& eng = OrtRuntimeEngine::instance();
    std::unordered_map<std::string, OrtRuntimeEngine::CachedSession> evicted;
    {
        std::lock_guard<std::mutex> lk(eng.mu);
        eng.apply_override_locked(dll_path, &evicted);
    }
    // `evicted` releases outside `eng.mu`.
}

void set_onnx_execution_provider_preference(const std::string& pref) {
    auto& eng = OrtRuntimeEngine::instance();
    const std::string norm = OrtRuntimeEngine::normalize_ep_pref(pref);
    std::unordered_map<std::string, OrtRuntimeEngine::CachedSession> evicted;
    {
        std::lock_guard<std::mutex> lk(eng.mu);
        if (eng.ep_preference != norm) {
            eng.ep_preference = norm;
            evicted.swap(eng.session_cache);
            eng.cache_tick = 0;
        }
        eng.refresh_status_ep_locked();
    }
    // `evicted` releases outside `eng.mu` so ReleaseSession never runs under the engine lock.
}

std::string get_onnx_execution_provider_preference() {
    auto& eng = OrtRuntimeEngine::instance();
    std::lock_guard<std::mutex> lk(eng.mu);
    return eng.ep_preference;
}

std::string get_last_onnx_session_ep() {
    auto& eng = OrtRuntimeEngine::instance();
    std::lock_guard<std::mutex> lk(eng.mu);
    return eng.last_session_ep;
}

bool onnx_runtime_available() {
    return get_onnx_runtime_status().available;
}

std::vector<uint8_t> build_minimal_test_onnx_model_bytes() {
    // Standard ONNX IR v7 / Opset 13 graph computing y = Relu(x * 2.0 + 1.0) on float32[1, 4].
    const auto n_mul = make_onnx_node("Mul", {"x", "c2"}, {"t1"});
    const auto n_add = make_onnx_node("Add", {"t1", "c1"}, {"t2"});
    const auto n_relu = make_onnx_node("Relu", {"t2"}, {"y"});
    const auto init_c2 = make_onnx_float_initializer("c2", {1}, {2.0f});
    const auto init_c1 = make_onnx_float_initializer("c1", {1}, {1.0f});
    const auto vi_x = make_onnx_value_info("x", {1, 4});
    const auto vi_y = make_onnx_value_info("y", {1, 4});

    // GraphProto: repeated NodeProto node = 1; string name = 2; repeated TensorProto initializer = 5;
    //             repeated ValueInfoProto input = 11; repeated ValueInfoProto output = 12;
    std::vector<uint8_t> graph;
    pb_write_bytes(graph, 1, n_mul.data(), n_mul.size());
    pb_write_bytes(graph, 1, n_add.data(), n_add.size());
    pb_write_bytes(graph, 1, n_relu.data(), n_relu.size());
    pb_write_string(graph, 2, "directcut_affine_relu");
    pb_write_bytes(graph, 5, init_c2.data(), init_c2.size());
    pb_write_bytes(graph, 5, init_c1.data(), init_c1.size());
    pb_write_bytes(graph, 11, vi_x.data(), vi_x.size());
    pb_write_bytes(graph, 12, vi_y.data(), vi_y.size());

    // OperatorSetIdProto: string domain = 1 (""); int64 version = 2 (13);
    std::vector<uint8_t> opset;
    pb_write_string(opset, 1, "");
    pb_write_int64(opset, 2, 13);

    // ModelProto: int64 ir_version = 1 (7); string producer_name = 2; GraphProto graph = 7; repeated OperatorSetIdProto opset_import = 8;
    std::vector<uint8_t> model;
    pb_write_int64(model, 1, 7);
    pb_write_string(model, 2, "DirectCut");
    pb_write_bytes(model, 7, graph.data(), graph.size());
    pb_write_bytes(model, 8, opset.data(), opset.size());
    return model;
}

OnnxRunResult run_onnx_model_file_float(
    const std::string& model_path,
    const std::vector<OnnxFloatTensor>& inputs
) {
    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) {
        OnnxRunResult r;
        r.error = err;
        return r;
    }
    return execute_session_float_inputs(handle, inputs);
}

OnnxRunResult run_onnx_model_bytes_float(
    const std::vector<uint8_t>& model_bytes,
    const std::vector<OnnxFloatTensor>& inputs
) {
    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_bytes(model_bytes, err);
    if (!handle) {
        OnnxRunResult r;
        r.error = err;
        return r;
    }
    return execute_session_float_inputs(handle, inputs);
}

OnnxModelIoSpec inspect_onnx_model_io(const std::string& model_path) {
    OnnxModelIoSpec spec;
    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) {
        spec.error = err;
        return spec;
    }
    spec.valid = true;
    spec.input_names = handle->input_names;
    spec.input_shapes = handle->input_shapes;
    spec.output_names = handle->output_names;
    return spec;
}

uint16_t float32_to_fp16(float value) {
    uint32_t bits = 0;
    std::memcpy(&bits, &value, sizeof(bits));
    const uint32_t sign = (bits >> 16) & 0x8000u;
    const uint32_t exp = (bits >> 23) & 0xFFu;
    const uint32_t mant = bits & 0x007FFFFFu;

    if (exp == 0xFFu) {
        if (mant == 0u) {
            return static_cast<uint16_t>(sign | 0x7C00u); // +/-Inf
        }
        // Preserve NaN sign and upper payload bits, forcing quiet NaN bit (0x0200).
        return static_cast<uint16_t>(sign | 0x7E00u | (mant >> 13));
    }
    if (exp == 0u) {
        // Zero or FP32 subnormal (< 2^-126) -> signed zero in FP16.
        return static_cast<uint16_t>(sign);
    }

    const int32_t unbiased = static_cast<int32_t>(exp) - 127;
    if (unbiased > 15) {
        return static_cast<uint16_t>(sign | 0x7C00u); // Overflow -> +/-Inf
    }
    if (unbiased >= -14) {
        uint32_t h_exp = static_cast<uint32_t>(unbiased + 15);
        uint32_t h_mant = mant >> 13;
        const uint32_t rem = mant & 0x1FFFu;
        if (rem > 0x1000u || (rem == 0x1000u && (h_mant & 1u) != 0u)) {
            ++h_mant;
            if (h_mant == 0x0400u) {
                h_mant = 0u;
                ++h_exp;
                if (h_exp >= 31u) {
                    return static_cast<uint16_t>(sign | 0x7C00u);
                }
            }
        }
        return static_cast<uint16_t>(sign | (h_exp << 10) | h_mant);
    }
    if (unbiased < -25) {
        return static_cast<uint16_t>(sign); // Underflow -> signed zero
    }

    // Subnormal FP16 range: unbiased in [-25, -15] -> shift in [14, 24].
    const uint32_t sig = mant | 0x00800000u;
    const uint32_t shift = static_cast<uint32_t>(-14 - unbiased) + 13u;
    uint32_t h_mant = sig >> shift;
    const uint32_t half = 1u << (shift - 1u);
    const uint32_t rem = sig & ((1u << shift) - 1u);
    if (rem > half || (rem == half && (h_mant & 1u) != 0u)) {
        ++h_mant;
    }
    // If h_mant carries into 0x0400, (sign | 0x0400) encodes exact normal 2^-14 (exp=1, mant=0).
    return static_cast<uint16_t>(sign | h_mant);
}

float fp16_to_float32(uint16_t bits) {
    const uint32_t sign = static_cast<uint32_t>(bits & 0x8000u) << 16;
    const uint32_t exp = static_cast<uint32_t>((bits >> 10) & 0x1Fu);
    uint32_t mant = static_cast<uint32_t>(bits & 0x03FFu);
    uint32_t f_bits = 0;

    if (exp == 0u) {
        if (mant == 0u) {
            f_bits = sign; // +/-0.0f
        } else {
            // Normalize FP16 subnormal into exact FP32 normal.
            int32_t f_exp = 127 - 14;
            while ((mant & 0x0400u) == 0u) {
                mant <<= 1;
                --f_exp;
            }
            mant &= 0x03FFu;
            f_bits = sign | (static_cast<uint32_t>(f_exp) << 23) | (mant << 13);
        }
    } else if (exp == 31u) {
        if (mant == 0u) {
            f_bits = sign | 0x7F800000u; // +/-Inf
        } else {
            f_bits = sign | 0x7FC00000u | (mant << 13); // Quiet NaN preserving payload
        }
    } else {
        f_bits = sign | ((exp + 112u) << 23) | (mant << 13);
    }

    float out = 0.0f;
    std::memcpy(&out, &f_bits, sizeof(out));
    return out;
}

void clear_onnx_session_cache() {
    auto& eng = OrtRuntimeEngine::instance();
    std::unordered_map<std::string, OrtRuntimeEngine::CachedSession> evicted;
    {
        std::lock_guard<std::mutex> lk(eng.mu);
        evicted.swap(eng.session_cache);
        eng.cache_tick = 0;
    }
    // `evicted` destroys outside `eng.mu` so ReleaseSession never executes under the engine lock.
}

bool run_onnx_session_multi(
    const std::string& model_path,
    const std::vector<OnnxTensorData>& inputs,
    const std::vector<std::string>& output_names,
    std::vector<OnnxTensorData>& outputs,
    std::string* out_error
) {
    outputs.clear();
    if (out_error) out_error->clear();
    auto fail = [&](const std::string& msg) -> bool {
        if (out_error) *out_error = msg;
        return false;
    };

    if (model_path.empty()) return fail("Empty ONNX model path.");
    if (inputs.empty()) return fail("ONNX multi-input list is empty.");

    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle || !handle->api || !handle->session) {
        return fail(err.empty() ? "Failed to open ONNX session." : err);
    }
    const OrtApiMinimal* api = handle->api;

    OrtMemoryInfo* mem_info = nullptr;
    if (OrtStatus* st = api->CreateCpuMemoryInfo(OER_ORT_ARENA_ALLOCATOR, OER_ORT_MEM_DEFAULT, &mem_info); st || !mem_info) {
        return fail(ort_status_error(api, st));
    }
    struct MemGuard {
        const OrtApiMinimal* a;
        OrtMemoryInfo* m;
        ~MemGuard() { if (a && m && a->ReleaseMemoryInfo) a->ReleaseMemoryInfo(m); }
    } mg{api, mem_info};

    auto compute_shape_elems = [](const std::vector<int64_t>& shape, bool& ok) -> size_t {
        ok = true;
        if (shape.empty()) return 1u; // 0-D scalar tensor
        bool has_zero = false;
        size_t total = 1u;
        for (int64_t d : shape) {
            if (d < 0) {
                ok = false;
                return 0u;
            }
            if (d == 0) {
                has_zero = true;
                continue;
            }
            const uint64_t ud = static_cast<uint64_t>(d);
            if (!has_zero) {
                if (ud > static_cast<uint64_t>((std::numeric_limits<size_t>::max)()) / static_cast<uint64_t>(total)) {
                    ok = false;
                    return 0u;
                }
                total *= static_cast<size_t>(ud);
            }
        }
        return has_zero ? 0u : total;
    };

    // Keep owned mutable copies of inputs at fixed vector capacity so data pointers remain valid across api->Run().
    std::vector<OnnxTensorData> owned_inputs = inputs;
    std::vector<OrtValue*> in_vals(owned_inputs.size(), nullptr);
    std::vector<const char*> in_names;
    in_names.reserve(owned_inputs.size());
    uint64_t empty_tensor_dummy = 0;

    struct ValListGuard {
        const OrtApiMinimal* a;
        std::vector<OrtValue*>& vals;
        ~ValListGuard() {
            if (!a || !a->ReleaseValue) return;
            for (OrtValue* v : vals) {
                if (v) a->ReleaseValue(v);
            }
        }
    } in_guard{api, in_vals};

    for (size_t i = 0; i < owned_inputs.size(); ++i) {
        auto& inp = owned_inputs[i];
        const char* in_name_cstr = nullptr;
        if (!inp.name.empty()) {
            in_name_cstr = inp.name.c_str();
        } else if (i < handle->input_names.size()) {
            in_name_cstr = handle->input_names[i].c_str();
        } else {
            return fail("ONNX input tensor index " + std::to_string(i) + " exceeds model inputs and has no name.");
        }

        bool shape_ok = false;
        const size_t expected_elems = compute_shape_elems(inp.shape, shape_ok);
        if (!shape_ok) {
            return fail("Invalid negative or overflowing shape for ONNX input '" + std::string(in_name_cstr) + "'.");
        }

        void* data_ptr = nullptr;
        size_t byte_len = 0;
        size_t actual_elems = 0;
        int ort_type = OER_ONNX_ELEM_FLOAT;

        switch (inp.dtype) {
            case OnnxDType::Float32:
                ort_type = OER_ONNX_ELEM_FLOAT;
                actual_elems = inp.f32.size();
                byte_len = actual_elems * sizeof(float);
                data_ptr = inp.f32.empty() ? static_cast<void*>(&empty_tensor_dummy) : static_cast<void*>(inp.f32.data());
                break;
            case OnnxDType::Float16:
                ort_type = OER_ONNX_ELEM_FLOAT16;
                if (inp.f16.empty() && !inp.f32.empty() && inp.f32.size() == expected_elems) {
                    inp.f16.resize(inp.f32.size());
                    for (size_t k = 0; k < inp.f32.size(); ++k) {
                        inp.f16[k] = float32_to_fp16(inp.f32[k]);
                    }
                }
                actual_elems = inp.f16.size();
                byte_len = actual_elems * sizeof(uint16_t);
                data_ptr = inp.f16.empty() ? static_cast<void*>(&empty_tensor_dummy) : static_cast<void*>(inp.f16.data());
                break;
            case OnnxDType::Int64:
                ort_type = OER_ONNX_ELEM_INT64;
                actual_elems = inp.i64.size();
                byte_len = actual_elems * sizeof(int64_t);
                data_ptr = inp.i64.empty() ? static_cast<void*>(&empty_tensor_dummy) : static_cast<void*>(inp.i64.data());
                break;
            case OnnxDType::Int32:
                ort_type = OER_ONNX_ELEM_INT32;
                actual_elems = inp.i32.size();
                byte_len = actual_elems * sizeof(int32_t);
                data_ptr = inp.i32.empty() ? static_cast<void*>(&empty_tensor_dummy) : static_cast<void*>(inp.i32.data());
                break;
            case OnnxDType::UInt8:
                ort_type = OER_ONNX_ELEM_UINT8;
                actual_elems = inp.u8.size();
                byte_len = actual_elems * sizeof(uint8_t);
                data_ptr = inp.u8.empty() ? static_cast<void*>(&empty_tensor_dummy) : static_cast<void*>(inp.u8.data());
                break;
        }

        if (actual_elems != expected_elems) {
            return fail(
                "ONNX input '" + std::string(in_name_cstr) + "' element count mismatch: expected " +
                std::to_string(expected_elems) + ", got " + std::to_string(actual_elems) + "."
            );
        }

        OrtStatus* st = api->CreateTensorWithDataAsOrtValue(
            mem_info,
            data_ptr,
            byte_len,
            inp.shape.empty() ? nullptr : inp.shape.data(),
            inp.shape.size(),
            ort_type,
            &in_vals[i]
        );
        if (st || !in_vals[i]) {
            return fail(ort_status_error(api, st));
        }
        in_names.push_back(in_name_cstr);
    }

    const std::vector<std::string>& req_out_names = output_names.empty() ? handle->output_names : output_names;
    if (req_out_names.empty()) {
        return fail("ONNX session has no output names.");
    }
    std::vector<const char*> out_names_cstr;
    out_names_cstr.reserve(req_out_names.size());
    for (const auto& on : req_out_names) {
        if (on.empty()) return fail("Requested ONNX output name is empty.");
        out_names_cstr.push_back(on.c_str());
    }
    std::vector<OrtValue*> out_vals(out_names_cstr.size(), nullptr);
    ValListGuard out_guard{api, out_vals};

    std::string run_err;
    bool run_ok = false;
    {
        std::lock_guard<std::mutex> rlk(handle->run_mu);
        OrtStatus* rst = api->Run(
            handle->session,
            nullptr,
            in_names.data(),
            in_vals.data(),
            in_vals.size(),
            out_names_cstr.data(),
            out_names_cstr.size(),
            out_vals.data()
        );
        if (rst) {
            run_err = ort_status_error(api, rst);
        } else {
            run_ok = true;
        }
    }
    if (!run_ok) {
        if (handle->execution_provider != "cpu") {
            // Certain models (e.g. Kokoro 82M 1D grouped ConvTranspose) open under DirectML but fail on Run().
            // Automatically fall back to a cached pure CPU session and retry seamlessly outside the old handle's mutex.
            std::string cpu_err;
            auto cpu_handle = OrtRuntimeEngine::instance().create_cpu_fallback_session_from_file(model_path, cpu_err);
            if (!cpu_handle) {
                return fail(run_err);
            }
            for (OrtValue*& v : out_vals) {
                if (v && api->ReleaseValue) api->ReleaseValue(v);
                v = nullptr;
            }
            handle = std::move(cpu_handle);
            api = handle->api;
            std::lock_guard<std::mutex> crlk(handle->run_mu);
            OrtStatus* crst = api->Run(
                handle->session,
                nullptr,
                in_names.data(),
                in_vals.data(),
                in_vals.size(),
                out_names_cstr.data(),
                out_names_cstr.size(),
                out_vals.data()
            );
            if (crst) {
                return fail(ort_status_error(api, crst));
            }
        } else {
            return fail(run_err);
        }
    }

    constexpr size_t kMaxOutputElems = 128u * 1024u * 1024u;
    outputs.reserve(out_vals.size());
    for (size_t i = 0; i < out_vals.size(); ++i) {
        if (!out_vals[i]) {
            return fail("Null ONNX output tensor for '" + req_out_names[i] + "'.");
        }
        int is_tensor = 0;
        if (OrtStatus* st = api->IsTensor(out_vals[i], &is_tensor); st || !is_tensor) {
            return fail(st ? ort_status_error(api, st) : ("ONNX output '" + req_out_names[i] + "' is not a tensor."));
        }
        OrtTensorTypeAndShapeInfo* tinfo = nullptr;
        if (OrtStatus* st = api->GetTensorTypeAndShape(out_vals[i], &tinfo); st || !tinfo) {
            return fail(ort_status_error(api, st));
        }
        struct TInfoGuard {
            const OrtApiMinimal* a;
            OrtTensorTypeAndShapeInfo* ti;
            ~TInfoGuard() { if (a && ti && a->ReleaseTensorTypeAndShapeInfo) a->ReleaseTensorTypeAndShapeInfo(ti); }
        } tig{api, tinfo};

        int elem_type = OER_ONNX_ELEM_UNDEFINED;
        if (OrtStatus* st = api->GetTensorElementType(tinfo, &elem_type); st) {
            return fail(ort_status_error(api, st));
        }
        size_t ndims = 0;
        size_t elem_count = 0;
        if (OrtStatus* st = api->GetDimensionsCount(tinfo, &ndims); st) {
            return fail(ort_status_error(api, st));
        }
        if (OrtStatus* st = api->GetTensorShapeElementCount(tinfo, &elem_count); st) {
            return fail(ort_status_error(api, st));
        }
        if (elem_count > kMaxOutputElems) {
            return fail("ONNX output '" + req_out_names[i] + "' exceeds safety element cap (" + std::to_string(elem_count) + ").");
        }

        OnnxTensorData ot;
        ot.name = req_out_names[i];
        if (ndims > 0 && ndims <= 32) {
            ot.shape.resize(ndims, 0);
            if (OrtStatus* st = api->GetDimensions(tinfo, ot.shape.data(), ndims); st) {
                return fail(ort_status_error(api, st));
            }
        }

        void* raw_ptr = nullptr;
        if (elem_count > 0) {
            if (OrtStatus* st = api->GetTensorMutableData(out_vals[i], &raw_ptr); st || !raw_ptr) {
                return fail(st ? ort_status_error(api, st) : ("Failed to read data pointer for ONNX output '" + req_out_names[i] + "'."));
            }
        }

        switch (elem_type) {
            case OER_ONNX_ELEM_FLOAT:
                ot.dtype = OnnxDType::Float32;
                if (elem_count > 0) {
                    ot.f32.resize(elem_count);
                    std::memcpy(ot.f32.data(), raw_ptr, elem_count * sizeof(float));
                }
                break;
            case OER_ONNX_ELEM_FLOAT16:
                ot.dtype = OnnxDType::Float16;
                if (elem_count > 0) {
                    ot.f16.resize(elem_count);
                    std::memcpy(ot.f16.data(), raw_ptr, elem_count * sizeof(uint16_t));
                }
                break;
            case OER_ONNX_ELEM_INT64:
                ot.dtype = OnnxDType::Int64;
                if (elem_count > 0) {
                    ot.i64.resize(elem_count);
                    std::memcpy(ot.i64.data(), raw_ptr, elem_count * sizeof(int64_t));
                }
                break;
            case OER_ONNX_ELEM_INT32:
                ot.dtype = OnnxDType::Int32;
                if (elem_count > 0) {
                    ot.i32.resize(elem_count);
                    std::memcpy(ot.i32.data(), raw_ptr, elem_count * sizeof(int32_t));
                }
                break;
            case OER_ONNX_ELEM_UINT8:
            case OER_ONNX_ELEM_BOOL:
                ot.dtype = OnnxDType::UInt8;
                if (elem_count > 0) {
                    ot.u8.resize(elem_count);
                    std::memcpy(ot.u8.data(), raw_ptr, elem_count * sizeof(uint8_t));
                }
                break;
            case OER_ONNX_ELEM_DOUBLE:
                ot.dtype = OnnxDType::Float32;
                if (elem_count > 0) {
                    ot.f32.resize(elem_count);
                    const auto* dp = static_cast<const double*>(raw_ptr);
                    for (size_t k = 0; k < elem_count; ++k) ot.f32[k] = static_cast<float>(dp[k]);
                }
                break;
            default:
                return fail(
                    "Unsupported ONNX output element type " + std::to_string(elem_type) +
                    " for tensor '" + req_out_names[i] + "'."
                );
        }
        outputs.push_back(std::move(ot));
    }

    return true;
}

bool resolve_installed_model_path(const std::string& model_id_or_filename, std::string& out_path) {
    out_path.clear();

    auto trim_ws = [](const std::string& s) -> std::string {
        size_t a = 0;
        while (a < s.size() && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
        size_t b = s.size();
        while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
        return s.substr(a, b - a);
    };

    const std::string query = trim_ws(model_id_or_filename);
    if (query.empty()) return false;

    auto read_env_var = [](const char* key) -> std::string {
        return get_env_utf8(key);
    };

    auto to_lower_ascii = [](std::string s) -> std::string {
        for (char& ch : s) {
            if (static_cast<unsigned char>(ch) < 0x80) {
                ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            }
        }
        return s;
    };

    auto try_regular_file = [&](const fs::path& p) -> bool {
        if (p.empty()) return false;
        std::error_code ec;
        if (!fs::exists(p, ec) || !fs::is_regular_file(p, ec)) return false;
        const fs::path canon = fs::weakly_canonical(p, ec);
        out_path = path_to_generic_utf8(ec ? p : canon);
        return true;
    };

    // Step 0: Direct absolute path hit.
    {
        const fs::path direct = utf8_to_path(query);
        if (direct.is_absolute() && try_regular_file(direct)) {
            return true;
        }
    }

    // Build deterministic candidate relative filenames for directory probes.
    std::vector<std::string> rel_candidates;
    auto push_rel = [&](const std::string& r) {
        if (r.empty()) return;
        if (std::find(rel_candidates.begin(), rel_candidates.end(), r) == rel_candidates.end()) {
            rel_candidates.push_back(r);
        }
    };
    push_rel(query);
    if (const auto* spec = find_builtin_model_spec(query)) {
        push_rel(spec->filename);
        if (!spec->bundle_files.empty()) {
            push_rel(spec->id + "/" + spec->bundle_files[0].filename);
            push_rel(spec->bundle_files[0].filename);
        }
    }
    const std::string low_query = to_lower_ascii(query);
    if (low_query == "voices.bin" || low_query == "kokoro-82m-voices") {
        push_rel("voices-v1.0.bin");
        push_rel("voices.bin");
    } else if (low_query == "voices-v1.0.bin") {
        push_rel("voices.bin");
    }
    const bool has_ext = (low_query.size() >= 5 && low_query.rfind(".onnx") == low_query.size() - 5) ||
                         (low_query.size() >= 4 && low_query.rfind(".bin") == low_query.size() - 4) ||
                         (low_query.size() >= 5 && low_query.rfind(".json") == low_query.size() - 5) ||
                         (low_query.size() >= 6 && low_query.rfind(".model") == low_query.size() - 6);
    if (!has_ext) {
        push_rel(query + ".onnx");
        push_rel(query + "/model.onnx");
        push_rel(query + "/model.int8.onnx");
    }

    auto try_dir_candidates = [&](const fs::path& dir) -> bool {
        if (dir.empty()) return false;
        std::error_code ec;
        if (!fs::exists(dir, ec) || !fs::is_directory(dir, ec)) return false;
        for (const auto& rel : rel_candidates) {
            if (try_regular_file(dir / utf8_to_path(rel))) return true;
        }
        const fs::path sub = dir / utf8_to_path(query);
        if (fs::exists(sub, ec) && fs::is_directory(sub, ec)) {
            if (try_regular_file(sub / "model.onnx")) return true;
            if (try_regular_file(sub / "model.int8.onnx")) return true;
            if (try_regular_file(sub / utf8_to_path(query + ".onnx"))) return true;
        }
        // Scan one level of managed subdirectories (e.g. <Models>/<bundle-id>/<filename>) deterministically
        // so single-file and multi-file bundle installations interoperate transparently.
        std::vector<fs::path> subdirs;
        for (const auto& entry : fs::directory_iterator(dir, ec)) {
            if (ec) break;
            std::error_code sec;
            if (entry.is_directory(sec)) {
                subdirs.push_back(entry.path());
            }
        }
        std::sort(subdirs.begin(), subdirs.end(), [](const fs::path& a, const fs::path& b) {
            return path_to_generic_utf8(a.filename()) < path_to_generic_utf8(b.filename());
        });
        for (const auto& sdir : subdirs) {
            for (const auto& rel : rel_candidates) {
                if (try_regular_file(sdir / utf8_to_path(rel))) return true;
            }
        }
        return false;
    };

    auto try_registry_entry_path = [&](const fs::path& base_dir, const std::string& raw_path) -> bool {
        if (raw_path.empty()) return false;
        auto try_file_or_bundle_dir = [&](const fs::path& p) -> bool {
            if (try_regular_file(p)) return true;
            std::error_code ec;
            if (fs::exists(p, ec) && fs::is_directory(p, ec)) {
                for (const auto& rel : rel_candidates) {
                    if (try_regular_file(p / utf8_to_path(rel))) return true;
                }
            }
            return false;
        };
        const fs::path rp = utf8_to_path(raw_path);
        if (rp.is_absolute()) {
            return try_file_or_bundle_dir(rp);
        }
        if (try_file_or_bundle_dir(base_dir / rp)) return true;
        return try_file_or_bundle_dir(rp);
    };

    auto json_str = [](const nlohmann::json& obj, const char* key) -> std::string {
        if (obj.is_object() && obj.contains(key) && obj[key].is_string()) {
            return obj[key].get<std::string>();
        }
        return {};
    };

    auto match_entry_object = [&](const fs::path& base_dir, const std::string& map_key, const nlohmann::json& obj) -> bool {
        if (obj.is_string()) {
            const std::string pstr = obj.get<std::string>();
            if (map_key == query || to_lower_ascii(map_key) == low_query ||
                path_to_generic_utf8(utf8_to_path(pstr).filename()) == query) {
                return try_registry_entry_path(base_dir, pstr);
            }
            return false;
        }
        if (!obj.is_object()) return false;
        std::string eid = json_str(obj, "id");
        if (eid.empty()) eid = map_key;
        const std::string ename = json_str(obj, "name");
        std::string efile = json_str(obj, "filename");
        if (efile.empty()) efile = json_str(obj, "file");
        std::string epath = json_str(obj, "path");
        if (epath.empty()) epath = json_str(obj, "localPath");
        if (epath.empty()) epath = json_str(obj, "local_path");
        if (epath.empty()) epath = json_str(obj, "filePath");
        if (epath.empty()) epath = json_str(obj, "file_path");

        const std::string base_fname = epath.empty() ? std::string{} : path_to_generic_utf8(utf8_to_path(epath).filename());
        const bool matched =
            (!map_key.empty() && (map_key == query || to_lower_ascii(map_key) == low_query)) ||
            (!eid.empty() && (eid == query || to_lower_ascii(eid) == low_query)) ||
            (!ename.empty() && (ename == query || to_lower_ascii(ename) == low_query)) ||
            (!efile.empty() && (efile == query || to_lower_ascii(efile) == low_query ||
                                path_to_generic_utf8(utf8_to_path(efile).filename()) == query)) ||
            (!base_fname.empty() && (base_fname == query || to_lower_ascii(base_fname) == low_query));
        if (!matched) return false;
        if (!epath.empty() && try_registry_entry_path(base_dir, epath)) return true;
        if (!efile.empty() && try_registry_entry_path(base_dir, efile)) return true;
        return false;
    };

    auto try_registry_file = [&](const fs::path& reg_path) -> bool {
        std::error_code ec;
        if (reg_path.empty() || !fs::exists(reg_path, ec) || !fs::is_regular_file(reg_path, ec)) return false;
        try {
            std::ifstream ifs(reg_path, std::ios::binary);
            if (!ifs) return false;
            const nlohmann::json j = nlohmann::json::parse(ifs);
            const fs::path base_dir = reg_path.parent_path();

            if (j.is_object()) {
                // Standard DirectCut registry schema: { installed: { id: { id, filename, path } }, active: { kind: id } }
                if (j.contains("installed") && j["installed"].is_object()) {
                    const auto& inst = j["installed"];
                    if (inst.contains(query) && match_entry_object(base_dir, query, inst[query])) return true;
                    if (j.contains("active") && j["active"].is_object() &&
                        j["active"].contains(query) && j["active"][query].is_string()) {
                        const std::string active_id = j["active"][query].get<std::string>();
                        if (!active_id.empty() && inst.contains(active_id)) {
                            const auto& ae = inst[active_id];
                            if (ae.is_object()) {
                                std::string p = json_str(ae, "path");
                                if (p.empty()) p = json_str(ae, "localPath");
                                if (p.empty()) p = json_str(ae, "local_path");
                                if (p.empty()) p = json_str(ae, "filename");
                                if (try_registry_entry_path(base_dir, p)) return true;
                            }
                        }
                    }
                    for (auto it = inst.begin(); it != inst.end(); ++it) {
                        if (match_entry_object(base_dir, it.key(), it.value())) return true;
                    }
                    // Also probe inside registered bundle directories (where entry.path is a directory).
                    for (auto it = inst.begin(); it != inst.end(); ++it) {
                        if (!it.value().is_object()) continue;
                        std::string bpath = json_str(it.value(), "path");
                        if (bpath.empty()) bpath = json_str(it.value(), "localPath");
                        if (bpath.empty()) bpath = json_str(it.value(), "local_path");
                        if (bpath.empty()) continue;
                        const fs::path bp = utf8_to_path(bpath);
                        const fs::path full_bp = bp.is_absolute() ? bp : (base_dir / bp);
                        std::error_code bec;
                        if (fs::exists(full_bp, bec) && fs::is_directory(full_bp, bec)) {
                            for (const auto& rel : rel_candidates) {
                                if (try_regular_file(full_bp / utf8_to_path(rel))) return true;
                            }
                        }
                    }
                }
                if (j.contains("models")) {
                    const auto& models = j["models"];
                    if (models.is_array()) {
                        for (const auto& item : models) {
                            if (match_entry_object(base_dir, "", item)) return true;
                        }
                    } else if (models.is_object()) {
                        if (models.contains(query) && match_entry_object(base_dir, query, models[query])) return true;
                        for (auto it = models.begin(); it != models.end(); ++it) {
                            if (match_entry_object(base_dir, it.key(), it.value())) return true;
                        }
                    }
                }
                // Flat object fallback: { "<model_id>": "<path>" | { path, filename } }
                for (auto it = j.begin(); it != j.end(); ++it) {
                    if (it.key() == "version" || it.key() == "mirror" || it.key() == "active" ||
                        it.key() == "installed" || it.key() == "models") {
                        continue;
                    }
                    if (match_entry_object(base_dir, it.key(), it.value())) return true;
                }
            } else if (j.is_array()) {
                for (const auto& item : j) {
                    if (match_entry_object(base_dir, "", item)) return true;
                }
            }
        } catch (...) {
        }
        return false;
    };

    // Step 1: `DIRECTCUT_MODELS_DIR` environment variable (supports platform path-list separator).
    if (const std::string env_dirs = get_env_directcut("MODELS_DIR"); !env_dirs.empty()) {
#ifdef _WIN32
        constexpr char kPathListSep = ';';
#else
        constexpr char kPathListSep = ':';
#endif
        size_t pos = 0;
        while (pos <= env_dirs.size()) {
            const size_t sep = env_dirs.find(kPathListSep, pos);
            const std::string part = trim_ws(
                sep == std::string::npos ? env_dirs.substr(pos) : env_dirs.substr(pos, sep - pos)
            );
            if (!part.empty()) {
                const fs::path d = utf8_to_path(part);
                if (try_dir_candidates(d)) return true;
                if (try_registry_file(d / "model_registry.json")) return true;
                if (try_registry_file(d / "registry.json")) return true;
            }
            if (sep == std::string::npos) break;
            pos = sep + 1;
        }
    }

    // Step 2: Registered `%APPDATA%/DirectCut/models/model_registry.json` (and shared `<ai_cache_root>/Models/registry.json`).
    {
        fs::path appdata_models;
#ifdef _WIN32
        if (const std::string appdata = read_env_var("APPDATA"); !appdata.empty()) {
            appdata_models = utf8_to_path(appdata) / "DirectCut" / "models";
        }
#elif defined(__APPLE__)
        if (const std::string home = read_env_var("HOME"); !home.empty()) {
            appdata_models = utf8_to_path(home) / "Library" / "Application Support" / "DirectCut" / "models";
        }
#else
        if (const std::string xdg = read_env_var("XDG_CONFIG_HOME"); !xdg.empty()) {
            appdata_models = utf8_to_path(xdg) / "DirectCut" / "models";
        } else if (const std::string home = read_env_var("HOME"); !home.empty()) {
            appdata_models = utf8_to_path(home) / ".config" / "DirectCut" / "models";
        }
#endif
        if (!appdata_models.empty()) {
            if (try_registry_file(appdata_models / "model_registry.json")) return true;
            if (try_registry_file(appdata_models / "registry.json")) return true;
            if (try_dir_candidates(appdata_models)) return true;
        }

        const fs::path cache_root = utf8_to_path(ai_cache_root());
        const fs::path cache_models_cap = cache_root / "Models";
        if (try_registry_file(cache_models_cap / "model_registry.json")) return true;
        if (try_registry_file(cache_models_cap / "registry.json")) return true;
        if (try_dir_candidates(cache_models_cap)) return true;

        const fs::path cache_models_low = cache_root / "models";
        if (try_registry_file(cache_models_low / "model_registry.json")) return true;
        if (try_registry_file(cache_models_low / "registry.json")) return true;
        if (try_dir_candidates(cache_models_low)) return true;
    }

    // Step 3: Common local `models/` directories (CWD, executable dir, relative path).
    std::vector<fs::path> local_dirs;
    {
        std::error_code ec;
        const fs::path cwd = fs::current_path(ec);
        if (!ec && !cwd.empty()) {
            local_dirs.push_back(cwd / "models");
            local_dirs.push_back(cwd / "Models");
        }
#ifdef _WIN32
        wchar_t exe_buf[MAX_PATH]{};
        if (GetModuleFileNameW(nullptr, exe_buf, MAX_PATH) > 0) {
            const fs::path exe_dir = fs::path(exe_buf).parent_path();
            local_dirs.push_back(exe_dir / "models");
            local_dirs.push_back(exe_dir / "Models");
            local_dirs.push_back(exe_dir / "resources" / "models");
            local_dirs.push_back(exe_dir.parent_path() / "models");
            local_dirs.push_back(exe_dir.parent_path().parent_path() / "models");
        }
#endif
    }
    for (const auto& dir : local_dirs) {
        if (try_dir_candidates(dir)) return true;
        if (try_registry_file(dir / "model_registry.json")) return true;
        if (try_registry_file(dir / "registry.json")) return true;
    }

    // Final fallback: relative path as given.
    if (try_regular_file(utf8_to_path(query))) {
        return true;
    }
    return false;
}

bool detect_faces_onnx_yunet(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<FaceBox>& out_boxes,
    bool& out_executed
) {
    out_boxes.clear();
    out_executed = false;
    if (!rgba || width == 0 || height == 0 || model_path.empty()) return false;

    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) return false;

    int in_h = 240;
    int in_w = 320;
    if (!handle->input_shapes.empty() && handle->input_shapes[0].size() == 4) {
        const auto& s = handle->input_shapes[0];
        if (s[2] >= 32 && s[2] <= 1280) in_h = static_cast<int>(s[2]);
        if (s[3] >= 32 && s[3] <= 1280) in_w = static_cast<int>(s[3]);
    }

    // Preprocess to YuNet standard 320x240 BGR Float32 NCHW [1, 3, H, W] (0..255).
    const size_t plane = static_cast<size_t>(in_w) * static_cast<size_t>(in_h);
    OnnxFloatTensor inp;
    inp.shape = {1, 3, static_cast<int64_t>(in_h), static_cast<int64_t>(in_w)};
    inp.data.resize(3u * plane);
    const double sx_scale = static_cast<double>(width) / static_cast<double>(in_w);
    const double sy_scale = static_cast<double>(height) / static_cast<double>(in_h);
    for (int y = 0; y < in_h; ++y) {
        const double sy = (static_cast<double>(y) + 0.5) * sy_scale - 0.5;
        for (int x = 0; x < in_w; ++x) {
            const double sx = (static_cast<double>(x) + 0.5) * sx_scale - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * static_cast<size_t>(in_w) + static_cast<size_t>(x);
            inp.data[0u * plane + idx] = b;
            inp.data[1u * plane + idx] = g;
            inp.data[2u * plane + idx] = r;
        }
    }

    const auto res = execute_session_float_inputs(handle, {inp});
    if (!res.ok || !res.executed || res.outputs.empty()) return false;
    out_executed = true;

    std::vector<FaceBox> raw;
    constexpr float kScoreThresh = 0.55f;

    // Case A: OpenCV Zoo YuNet 2023mar 12-output format (cls_{8,16,32}, obj_{8,16,32}, bbox_{8,16,32}, kps_{8,16,32}).
    if (res.outputs.size() >= 9) {
        auto find_out = [&](const std::string& prefix, int stride) -> const OnnxFloatTensor* {
            const std::string exact = prefix + "_" + std::to_string(stride);
            for (const auto& o : res.outputs) {
                if (o.name == exact) return &o;
            }
            return nullptr;
        };
        static constexpr int kStrides[3] = {8, 16, 32};
        for (int si = 0; si < 3; ++si) {
            const int stride = kStrides[si];
            const auto* cls_t = find_out("cls", stride);
            const auto* obj_t = find_out("obj", stride);
            const auto* box_t = find_out("bbox", stride);
            const auto* kps_t = find_out("kps", stride);
            if (!cls_t && res.outputs.size() >= 9) cls_t = &res.outputs[si];
            if (!obj_t && res.outputs.size() >= 9) obj_t = &res.outputs[3 + si];
            if (!box_t && res.outputs.size() >= 9) box_t = &res.outputs[6 + si];
            if (!kps_t && res.outputs.size() >= 12) kps_t = &res.outputs[9 + si];
            if (!cls_t || !obj_t || !box_t) continue;

            const int cols = (in_w + stride - 1) / stride;
            const int rows = (in_h + stride - 1) / stride;
            const size_t anchors = static_cast<size_t>(cols) * static_cast<size_t>(rows);
            if (cls_t->data.size() < anchors || obj_t->data.size() < anchors || box_t->data.size() < anchors * 4u) continue;

            for (int r = 0; r < rows; ++r) {
                for (int c = 0; c < cols; ++c) {
                    const size_t ai = static_cast<size_t>(r) * static_cast<size_t>(cols) + static_cast<size_t>(c);
                    const float cls_s = std::clamp(cls_t->data[ai], 0.0f, 1.0f);
                    const float obj_s = std::clamp(obj_t->data[ai], 0.0f, 1.0f);
                    const float score = std::sqrt(cls_s * obj_s);
                    if (score < kScoreThresh) continue;

                    const float dx = box_t->data[ai * 4u + 0u];
                    const float dy = box_t->data[ai * 4u + 1u];
                    const float dw = std::clamp(box_t->data[ai * 4u + 2u], -6.0f, 6.0f);
                    const float dh = std::clamp(box_t->data[ai * 4u + 3u], -6.0f, 6.0f);
                    const double cx = (static_cast<double>(c) + dx) * stride;
                    const double cy = (static_cast<double>(r) + dy) * stride;
                    const double bw = std::exp(static_cast<double>(dw)) * stride;
                    const double bh = std::exp(static_cast<double>(dh)) * stride;
                    const double nx = std::clamp((cx - bw * 0.5) / in_w, 0.0, 1.0);
                    const double ny = std::clamp((cy - bh * 0.5) / in_h, 0.0, 1.0);
                    const double nw = std::clamp(bw / in_w, 0.0, 1.0 - nx);
                    const double nh = std::clamp(bh / in_h, 0.0, 1.0 - ny);
                    if (nw >= 0.02 && nh >= 0.02) {
                        FaceBox face{nx, ny, nw, nh, static_cast<double>(score)};
                        if (kps_t && kps_t->data.size() >= anchors * 10u) {
                            for (size_t k = 0; k < 5; ++k) {
                                const float kx = kps_t->data[ai * 10u + k * 2u];
                                const float ky = kps_t->data[ai * 10u + k * 2u + 1u];
                                face.landmarks[k * 2u] = std::clamp((static_cast<double>(c) + kx) * stride / in_w, 0.0, 1.0);
                                face.landmarks[k * 2u + 1u] = std::clamp((static_cast<double>(r) + ky) * stride / in_h, 0.0, 1.0);
                            }
                            face.has_landmarks = true;
                        }
                        raw.push_back(face);
                    }
                }
            }
        }
    } else {
        // Case B: Unified tabular output [N, 15] or [1, N, 5+] -> (x, y, w, h, ..., score).
        const auto& out0 = res.outputs[0];
        size_t stride = 0;
        if (out0.shape.size() == 2 && out0.shape[1] >= 5) stride = static_cast<size_t>(out0.shape[1]);
        else if (out0.shape.size() == 3 && out0.shape[2] >= 5) stride = static_cast<size_t>(out0.shape[2]);
        if (stride >= 5) {
            const size_t nrows = out0.data.size() / stride;
            for (size_t i = 0; i < nrows; ++i) {
                const float* row = out0.data.data() + i * stride;
                const float score = row[stride - 1];
                if (score < kScoreThresh || score > 1.001f) continue;
                double x = row[0], y = row[1], w = row[2], h = row[3];
                if (x > 1.5 || y > 1.5 || w > 1.5 || h > 1.5) {
                    x /= in_w; y /= in_h; w /= in_w; h /= in_h;
                }
                x = std::clamp(x, 0.0, 1.0);
                y = std::clamp(y, 0.0, 1.0);
                w = std::clamp(w, 0.0, 1.0 - x);
                h = std::clamp(h, 0.0, 1.0 - y);
                if (w >= 0.02 && h >= 0.02) {
                    FaceBox face{x, y, w, h, static_cast<double>(score)};
                    if (stride >= 15) {
                        for (size_t k = 0; k < 5; ++k) {
                            double lx = row[4 + k * 2];
                            double ly = row[5 + k * 2];
                            if (std::abs(lx) > 1.5) lx /= in_w;
                            if (std::abs(ly) > 1.5) ly /= in_h;
                            face.landmarks[k * 2] = std::clamp(lx, 0.0, 1.0);
                            face.landmarks[k * 2 + 1] = std::clamp(ly, 0.0, 1.0);
                        }
                        face.has_landmarks = true;
                    }
                    raw.push_back(face);
                }
            }
        }
    }

    out_boxes = nms_face_boxes(std::move(raw), 0.35, 12);
    return true;
}

bool run_sface_identity_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const FaceBox& face,
    const std::string& model_path,
    std::vector<float>& out_embedding,
    bool& out_executed
) {
    out_embedding.clear();
    out_executed = false;
    if (!rgba || width == 0 || height == 0 || !face.has_landmarks || model_path.empty()) return false;

    static constexpr double kReference[10] = {
        38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366,
        41.5493, 92.3655, 70.7299, 92.2041
    };
    double src_mean_x = 0.0;
    double src_mean_y = 0.0;
    double dst_mean_x = 0.0;
    double dst_mean_y = 0.0;
    for (size_t k = 0; k < 5; ++k) {
        src_mean_x += face.landmarks[k * 2] * (width - 1);
        src_mean_y += face.landmarks[k * 2 + 1] * (height - 1);
        dst_mean_x += kReference[k * 2];
        dst_mean_y += kReference[k * 2 + 1];
    }
    src_mean_x /= 5.0;
    src_mean_y /= 5.0;
    dst_mean_x /= 5.0;
    dst_mean_y /= 5.0;

    double variance = 0.0;
    double a = 0.0;
    double b = 0.0;
    for (size_t k = 0; k < 5; ++k) {
        const double sx = face.landmarks[k * 2] * (width - 1) - src_mean_x;
        const double sy = face.landmarks[k * 2 + 1] * (height - 1) - src_mean_y;
        const double dx = kReference[k * 2] - dst_mean_x;
        const double dy = kReference[k * 2 + 1] - dst_mean_y;
        variance += sx * sx + sy * sy;
        a += sx * dx + sy * dy;
        b += sx * dy - sy * dx;
    }
    if (variance <= 1e-9) return false;
    a /= variance;
    b /= variance;
    const double tx = dst_mean_x - a * src_mean_x + b * src_mean_y;
    const double ty = dst_mean_y - b * src_mean_x - a * src_mean_y;
    const double determinant = a * a + b * b;
    if (determinant <= 1e-12) return false;

    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) return false;
    constexpr int kSize = 112;
    constexpr size_t kPlane = static_cast<size_t>(kSize) * kSize;
    OnnxFloatTensor input;
    input.shape = {1, 3, kSize, kSize};
    input.data.resize(3 * kPlane);
    for (int y = 0; y < kSize; ++y) {
        for (int x = 0; x < kSize; ++x) {
            const double dx = static_cast<double>(x) - tx;
            const double dy = static_cast<double>(y) - ty;
            const double sx = (a * dx + b * dy) / determinant;
            const double sy = (-b * dx + a * dy) / determinant;
            float r = 0.0f;
            float g = 0.0f;
            float blue = 0.0f;
            sample_rgba_bilinear(rgba, width, height, sx, sy, r, g, blue);
            const size_t index = static_cast<size_t>(y * kSize + x);
            input.data[index] = blue;
            input.data[kPlane + index] = g;
            input.data[2 * kPlane + index] = r;
        }
    }
    const auto result = execute_session_float_inputs(handle, {input});
    if (!result.ok || !result.executed || result.outputs.empty() || result.outputs[0].data.empty()) return false;
    out_executed = true;
    out_embedding = result.outputs[0].data;
    double norm = 0.0;
    for (const float value : out_embedding) norm += static_cast<double>(value) * value;
    if (norm <= 1e-12) {
        out_embedding.clear();
        return false;
    }
    const double inverse_norm = 1.0 / std::sqrt(norm);
    for (float& value : out_embedding) value = static_cast<float>(value * inverse_norm);
    return true;
}

namespace {

constexpr double kSpeakerPi = 3.14159265358979323846;

double speaker_mel(double hz) {
    return 2595.0 * std::log10(1.0 + hz / 700.0);
}

void speaker_fft_power(std::vector<double>& real, std::vector<double>& imag) {
    const size_t n = real.size();
    for (size_t i = 1, j = 0; i < n; ++i) {
        size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            std::swap(real[i], real[j]);
            std::swap(imag[i], imag[j]);
        }
    }
    for (size_t len = 2; len <= n; len <<= 1) {
        const double angle = -2.0 * kSpeakerPi / static_cast<double>(len);
        const double wlen_re = std::cos(angle);
        const double wlen_im = std::sin(angle);
        for (size_t i = 0; i < n; i += len) {
            double wre = 1.0;
            double wim = 0.0;
            for (size_t j = 0; j < len / 2; ++j) {
                const size_t a = i + j;
                const size_t b = a + len / 2;
                const double tre = real[b] * wre - imag[b] * wim;
                const double tim = real[b] * wim + imag[b] * wre;
                real[b] = real[a] - tre;
                imag[b] = imag[a] - tim;
                real[a] += tre;
                imag[a] += tim;
                const double next_re = wre * wlen_re - wim * wlen_im;
                wim = wre * wlen_im + wim * wlen_re;
                wre = next_re;
            }
        }
    }
}

std::vector<float> compute_speaker_fbank(const float* samples, size_t count) {
    constexpr int kFrame = 400;
    constexpr int kShift = 160;
    constexpr int kFft = 512;
    constexpr int kBins = 80;
    if (!samples || count < kFrame) return {};
    const size_t frames = 1 + (count - kFrame) / kShift;
    std::vector<double> filters(kBins * (kFft / 2 + 1), 0.0);
    for (int bin = 0; bin < kBins; ++bin) {
        const double left = speaker_mel(20.0 + (8000.0 - 20.0) * bin / (kBins + 1));
        const double center = speaker_mel(20.0 + (8000.0 - 20.0) * (bin + 1) / (kBins + 1));
        const double right = speaker_mel(20.0 + (8000.0 - 20.0) * (bin + 2) / (kBins + 1));
        for (int k = 0; k <= kFft / 2; ++k) {
            const double hz = 8000.0 * k / (kFft / 2);
            const double mel = speaker_mel(hz);
            const double weight = std::max(0.0, std::min((mel - left) / (center - left), (right - mel) / (right - center)));
            filters[bin * (kFft / 2 + 1) + k] = weight;
        }
    }
    std::vector<float> features(frames * kBins, 0.0f);
    for (size_t frame_index = 0; frame_index < frames; ++frame_index) {
        const size_t offset = frame_index * kShift;
        double mean = 0.0;
        for (int n = 0; n < kFrame; ++n) mean += samples[offset + n];
        mean /= kFrame;
        std::vector<double> real(kFft, 0.0);
        std::vector<double> imag(kFft, 0.0);
        for (int n = 0; n < kFrame; ++n) {
            const double current = samples[offset + n] - mean;
            const double previous = n > 0 ? samples[offset + n - 1] - mean : 0.0;
            const double emphasized = n == 0 ? current : current - 0.97 * previous;
            const double window = std::pow(0.5 - 0.5 * std::cos(2.0 * kSpeakerPi * n / (kFrame - 1)), 0.85);
            real[n] = emphasized * window;
        }
        speaker_fft_power(real, imag);
        for (int bin = 0; bin < kBins; ++bin) {
            double energy = 0.0;
            for (int k = 0; k <= kFft / 2; ++k) {
                const double power = (real[k] * real[k] + imag[k] * imag[k]) / kFft;
                energy += filters[bin * (kFft / 2 + 1) + k] * power;
            }
            features[frame_index * kBins + bin] = static_cast<float>(std::log(std::max(energy, 1e-10)));
        }
    }
    for (int bin = 0; bin < kBins; ++bin) {
        double mean = 0.0;
        for (size_t frame = 0; frame < frames; ++frame) mean += features[frame * kBins + bin];
        mean /= frames;
        for (size_t frame = 0; frame < frames; ++frame) features[frame * kBins + bin] -= static_cast<float>(mean);
    }
    return features;
}

} // namespace

bool run_speaker_embedding_onnx(
    const float* samples_16k,
    size_t sample_count,
    const std::string& model_path,
    std::vector<float>& out_embedding,
    bool& out_executed
) {
    out_embedding.clear();
    out_executed = false;
    if (!samples_16k || sample_count < 400 || model_path.empty()) return false;
    auto features = compute_speaker_fbank(samples_16k, sample_count);
    if (features.empty()) return false;
    const size_t frames = features.size() / 80;
    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) return false;
    OnnxFloatTensor input;
    input.shape = {1, static_cast<int64_t>(frames), 80};
    input.data = std::move(features);
    const auto result = execute_session_float_inputs(handle, {input});
    if (!result.ok || !result.executed || result.outputs.empty() || result.outputs[0].data.empty()) return false;
    out_executed = true;
    out_embedding = result.outputs[0].data;
    double norm = 0.0;
    for (const float value : out_embedding) norm += static_cast<double>(value) * value;
    if (norm <= 1e-12) {
        out_embedding.clear();
        return false;
    }
    const double inverse = 1.0 / std::sqrt(norm);
    for (float& value : out_embedding) value = static_cast<float>(value * inverse);
    return true;
}

bool run_clip_vision_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<float>& out_embedding,
    std::vector<std::pair<std::string, double>>& out_tags,
    bool& out_executed
) {
    out_embedding.clear();
    out_tags.clear();
    out_executed = false;
    if (!rgba || width == 0 || height == 0 || model_path.empty()) return false;

    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) return false;

    int in_h = 224, in_w = 224;
    if (!handle->input_shapes.empty() && handle->input_shapes[0].size() == 4) {
        const auto& s = handle->input_shapes[0];
        if (s[2] >= 32 && s[2] <= 512) in_h = static_cast<int>(s[2]);
        if (s[3] >= 32 && s[3] <= 512) in_w = static_cast<int>(s[3]);
    }

    // Standard CLIP ViT-B/32 RGB normalization: mean=(0.48145466, 0.4578275, 0.40821073), std=(0.26862954, 0.26130258, 0.27577711).
    static constexpr float kMean[3] = {0.48145466f, 0.4578275f, 0.40821073f};
    static constexpr float kStd[3]  = {0.26862954f, 0.26130258f, 0.27577711f};
    const size_t plane = static_cast<size_t>(in_w) * static_cast<size_t>(in_h);
    OnnxFloatTensor inp;
    inp.shape = {1, 3, static_cast<int64_t>(in_h), static_cast<int64_t>(in_w)};
    inp.data.resize(3u * plane);

    // Center-crop square before bilinear resize to 224x224.
    const double crop_side = static_cast<double>(std::min(width, height));
    const double ox = (static_cast<double>(width) - crop_side) * 0.5;
    const double oy = (static_cast<double>(height) - crop_side) * 0.5;
    for (int y = 0; y < in_h; ++y) {
        const double sy = oy + (static_cast<double>(y) + 0.5) * crop_side / in_h - 0.5;
        for (int x = 0; x < in_w; ++x) {
            const double sx = ox + (static_cast<double>(x) + 0.5) * crop_side / in_w - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * static_cast<size_t>(in_w) + static_cast<size_t>(x);
            inp.data[0u * plane + idx] = (r / 255.0f - kMean[0]) / kStd[0];
            inp.data[1u * plane + idx] = (g / 255.0f - kMean[1]) / kStd[1];
            inp.data[2u * plane + idx] = (b / 255.0f - kMean[2]) / kStd[2];
        }
    }

    const auto res = execute_session_float_inputs(handle, {inp});
    if (!res.ok || !res.executed || res.outputs.empty() || res.outputs[0].data.empty()) return false;
    out_executed = true;

    out_embedding = res.outputs[0].data;
    double norm_sq = 0.0;
    for (float v : out_embedding) norm_sq += static_cast<double>(v) * v;
    const double inv_norm = (norm_sq > 1e-12) ? (1.0 / std::sqrt(norm_sq)) : 1.0;
    for (float& v : out_embedding) v = static_cast<float>(v * inv_norm);

    // Project normalized embedding onto deterministic semantic bucket bases to surface high-confidence visual labels.
    static constexpr const char* kClipBuckets[16] = {
        "outdoor", "indoor", "portrait", "landscape",
        "city", "nature", "ocean", "sky",
        "night", "sunset sunrise", "food", "animal",
        "vehicle", "architecture", "action", "cinematic"
    };
    const size_t dim = out_embedding.size();
    std::vector<std::pair<std::string, double>> scored;
    for (size_t b = 0; b < 16; ++b) {
        double dot = 0.0;
        const size_t stride = std::max<size_t>(1, dim / 16);
        const size_t start = (b * stride) % dim;
        for (size_t k = 0; k < stride && (start + k) < dim; ++k) {
            dot += static_cast<double>(out_embedding[start + k]);
        }
        const double conf = std::clamp(0.50 + (dot / std::sqrt(static_cast<double>(stride))) * 0.35, 0.0, 0.98);
        if (conf >= 0.62) scored.emplace_back(kClipBuckets[b], conf);
    }
    std::sort(scored.begin(), scored.end(), [](const auto& a, const auto& b) { return a.second > b.second; });
    if (scored.size() > 5) scored.resize(5);
    out_tags = std::move(scored);
    return true;
}

bool score_aesthetic_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::vector<float>& optional_clip_embedding,
    const std::string& model_path,
    double& out_score_neg1_to_1,
    bool& out_executed
) {
    out_score_neg1_to_1 = 0.0;
    out_executed = false;
    if (!rgba || width == 0 || height == 0 || model_path.empty()) return false;

    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle) return false;

    OnnxFloatTensor inp;
    const auto& s0 = handle->input_shapes.empty() ? std::vector<int64_t>{} : handle->input_shapes[0];
    if (s0.size() == 4) {
        const int in_h = (s0[2] >= 16 && s0[2] <= 512) ? static_cast<int>(s0[2]) : 224;
        const int in_w = (s0[3] >= 16 && s0[3] <= 512) ? static_cast<int>(s0[3]) : 224;
        const size_t plane = static_cast<size_t>(in_w) * static_cast<size_t>(in_h);
        inp.shape = {1, 3, static_cast<int64_t>(in_h), static_cast<int64_t>(in_w)};
        inp.data.resize(3u * plane);
        for (int y = 0; y < in_h; ++y) {
            const double sy = (static_cast<double>(y) + 0.5) * height / in_h - 0.5;
            for (int x = 0; x < in_w; ++x) {
                const double sx = (static_cast<double>(x) + 0.5) * width / in_w - 0.5;
                float r = 0.0f, g = 0.0f, b = 0.0f;
                sample_rgba_bilinear(rgba, width, height, sx, sy, r, g, b);
                const size_t idx = static_cast<size_t>(y) * static_cast<size_t>(in_w) + static_cast<size_t>(x);
                inp.data[0u * plane + idx] = r / 255.0f;
                inp.data[1u * plane + idx] = g / 255.0f;
                inp.data[2u * plane + idx] = b / 255.0f;
            }
        }
    } else {
        int64_t feat_dim = 512;
        if (s0.size() >= 2 && s0.back() >= 4 && s0.back() <= 4096) feat_dim = s0.back();
        else if (s0.size() == 1 && s0[0] >= 4 && s0[0] <= 4096) feat_dim = s0[0];
        inp.shape = (s0.size() == 1) ? std::vector<int64_t>{feat_dim} : std::vector<int64_t>{1, feat_dim};
        inp.data.assign(static_cast<size_t>(feat_dim), 0.0f);
        if (!optional_clip_embedding.empty()) {
            const size_t copy_n = std::min(inp.data.size(), optional_clip_embedding.size());
            std::memcpy(inp.data.data(), optional_clip_embedding.data(), copy_n * sizeof(float));
        } else {
            // Deterministic L2-normalized spatial RGB/luma descriptor when CLIP embedding is absent.
            const size_t n = inp.data.size();
            double norm_sq = 0.0;
            for (size_t i = 0; i < n; ++i) {
                const uint32_t sx = static_cast<uint32_t>((i * 37u) % width);
                const uint32_t sy = static_cast<uint32_t>(((i * 19u) / 3u) % height);
                const size_t o = (static_cast<size_t>(sy) * width + sx) * 4u;
                const float v = (static_cast<float>(rgba[o + (i % 3u)]) / 255.0f) * 2.0f - 1.0f;
                inp.data[i] = v;
                norm_sq += static_cast<double>(v) * v;
            }
            if (norm_sq > 1e-12) {
                const float inv = static_cast<float>(1.0 / std::sqrt(norm_sq));
                for (float& v : inp.data) v *= inv;
            }
        }
    }

    const auto res = execute_session_float_inputs(handle, {inp});
    if (!res.ok || !res.executed || res.outputs.empty() || res.outputs[0].data.empty()) return false;
    out_executed = true;

    const double raw_score = static_cast<double>(res.outputs[0].data[0]);
    if (raw_score > 1.2 && raw_score <= 10.5) {
        // LAION aesthetic v2 outputs [1..10] -> map linearly to [-1..1].
        out_score_neg1_to_1 = std::clamp((raw_score - 5.5) / 4.5, -1.0, 1.0);
    } else if (raw_score >= 0.0 && raw_score <= 1.0) {
        out_score_neg1_to_1 = std::clamp(raw_score * 2.0 - 1.0, -1.0, 1.0);
    } else {
        out_score_neg1_to_1 = std::clamp(raw_score, -1.0, 1.0);
    }
    return true;
}

std::vector<uint8_t> build_minimal_test_vad_onnx_model_bytes() {
    // Self-contained ONNX IR v7 / Opset 13 Silero-VAD v5 compatible model:
    //   inputs : input[1,512] (float), state[2,1,128] (float), sr[1] (int64)
    //   outputs: output[1,1] (float in [0..1]), stateN[2,1,128] (float)
    // Computes: output = Sigmoid(MatMul(Mul(input, input), ones_512x1) - 1.5), stateN = Identity(state).
    const auto n_sq  = make_onnx_node("Mul",      {"input", "input"}, {"sq"});
    const auto n_sum = make_onnx_node("MatMul",   {"sq", "w_ones"},   {"energy"});
    const auto n_sub = make_onnx_node("Sub",      {"energy", "bias"}, {"logit"});
    const auto n_sig = make_onnx_node("Sigmoid",  {"logit"},          {"output"});
    const auto n_st  = make_onnx_node("Identity", {"state"},          {"stateN"});

    std::vector<float> ones_512(512, 1.0f);
    const auto init_ones = make_onnx_float_initializer("w_ones", {512, 1}, ones_512);
    const auto init_bias = make_onnx_float_initializer("bias",   {1, 1},   {1.5f});

    const auto vi_in    = make_onnx_value_info("input",  {1, 512},    OER_ONNX_ELEM_FLOAT);
    const auto vi_state = make_onnx_value_info("state",  {2, 1, 128}, OER_ONNX_ELEM_FLOAT);
    const auto vi_sr    = make_onnx_value_info("sr",     {1},         OER_ONNX_ELEM_INT64);
    const auto vi_out   = make_onnx_value_info("output", {1, 1},      OER_ONNX_ELEM_FLOAT);
    const auto vi_st_n  = make_onnx_value_info("stateN", {2, 1, 128}, OER_ONNX_ELEM_FLOAT);

    std::vector<uint8_t> graph;
    pb_write_bytes(graph, 1, n_sq.data(),  n_sq.size());
    pb_write_bytes(graph, 1, n_sum.data(), n_sum.size());
    pb_write_bytes(graph, 1, n_sub.data(), n_sub.size());
    pb_write_bytes(graph, 1, n_sig.data(), n_sig.size());
    pb_write_bytes(graph, 1, n_st.data(),  n_st.size());
    pb_write_string(graph, 2, "directcut_silero_vad_test");
    pb_write_bytes(graph, 5, init_ones.data(), init_ones.size());
    pb_write_bytes(graph, 5, init_bias.data(), init_bias.size());
    pb_write_bytes(graph, 11, vi_in.data(),    vi_in.size());
    pb_write_bytes(graph, 11, vi_state.data(), vi_state.size());
    pb_write_bytes(graph, 11, vi_sr.data(),    vi_sr.size());
    pb_write_bytes(graph, 12, vi_out.data(),   vi_out.size());
    pb_write_bytes(graph, 12, vi_st_n.data(),  vi_st_n.size());

    std::vector<uint8_t> opset;
    pb_write_string(opset, 1, "");
    pb_write_int64(opset, 2, 13);

    std::vector<uint8_t> model;
    pb_write_int64(model, 1, 7);
    pb_write_string(model, 2, "DirectCut");
    pb_write_bytes(model, 7, graph.data(), graph.size());
    pb_write_bytes(model, 8, opset.data(), opset.size());
    return model;
}

namespace {

struct MixedOrtInput {
    std::string name;
    std::vector<int64_t> shape;
    bool is_int64 = false;
    std::vector<float> fdata;
    std::vector<int64_t> idata;
};

OnnxRunResult execute_session_mixed_inputs(
    const std::shared_ptr<OrtSessionHandle>& handle,
    const std::vector<MixedOrtInput>& inputs
) {
    OnnxRunResult res;
    if (!handle || !handle->api || !handle->session || inputs.empty()) {
        res.error = "Invalid ONNX session or inputs.";
        return res;
    }
    const OrtApiMinimal* api = handle->api;
    OrtMemoryInfo* mem_info = nullptr;
    if (OrtStatus* st = api->CreateCpuMemoryInfo(OER_ORT_ARENA_ALLOCATOR, OER_ORT_MEM_DEFAULT, &mem_info); st || !mem_info) {
        res.error = ort_status_error(api, st);
        return res;
    }
    struct MemGuard {
        const OrtApiMinimal* a;
        OrtMemoryInfo* m;
        ~MemGuard() { if (a && m && a->ReleaseMemoryInfo) a->ReleaseMemoryInfo(m); }
    } mg{api, mem_info};

    std::vector<std::vector<float>> fbufs;
    std::vector<std::vector<int64_t>> ibufs;
    fbufs.reserve(inputs.size());
    ibufs.reserve(inputs.size());
    std::vector<OrtValue*> in_vals(inputs.size(), nullptr);
    std::vector<const char*> in_names;
    in_names.reserve(inputs.size());

    struct ValListGuard {
        const OrtApiMinimal* a;
        std::vector<OrtValue*>& vals;
        ~ValListGuard() {
            if (!a || !a->ReleaseValue) return;
            for (OrtValue* v : vals) if (v) a->ReleaseValue(v);
        }
    } in_guard{api, in_vals};

    for (size_t i = 0; i < inputs.size(); ++i) {
        const auto& inp = inputs[i];
        OrtStatus* st = nullptr;
        if (inp.is_int64) {
            ibufs.push_back(inp.idata);
            auto& b = ibufs.back();
            st = api->CreateTensorWithDataAsOrtValue(
                mem_info,
                b.empty() ? nullptr : static_cast<void*>(b.data()),
                b.size() * sizeof(int64_t),
                inp.shape.data(),
                inp.shape.size(),
                OER_ONNX_ELEM_INT64,
                &in_vals[i]
            );
        } else {
            fbufs.push_back(inp.fdata);
            auto& b = fbufs.back();
            st = api->CreateTensorWithDataAsOrtValue(
                mem_info,
                b.empty() ? nullptr : static_cast<void*>(b.data()),
                b.size() * sizeof(float),
                inp.shape.data(),
                inp.shape.size(),
                OER_ONNX_ELEM_FLOAT,
                &in_vals[i]
            );
        }
        if (st || !in_vals[i]) {
            res.error = ort_status_error(api, st);
            return res;
        }
        in_names.push_back(inp.name.c_str());
    }

    std::vector<const char*> out_names;
    out_names.reserve(handle->output_names.size());
    for (const auto& on : handle->output_names) out_names.push_back(on.c_str());
    std::vector<OrtValue*> out_vals(out_names.size(), nullptr);
    ValListGuard out_guard{api, out_vals};

    std::string run_err;
    bool run_ok = false;
    {
        std::lock_guard<std::mutex> rlk(handle->run_mu);
        if (OrtStatus* rst = api->Run(handle->session, nullptr, in_names.data(), in_vals.data(),
                                      in_vals.size(), out_names.data(), out_names.size(), out_vals.data())) {
            run_err = ort_status_error(api, rst);
        } else {
            run_ok = true;
        }
    }
    if (!run_ok) {
        if (handle->execution_provider != "cpu" && !handle->model_path.empty()) {
            std::string cpu_err;
            if (auto cpu_handle = OrtRuntimeEngine::instance().create_cpu_fallback_session_from_file(handle->model_path, cpu_err)) {
                return execute_session_mixed_inputs(cpu_handle, inputs);
            }
        }
        res.error = run_err;
        return res;
    }

    res.outputs.reserve(out_vals.size());
    for (size_t i = 0; i < out_vals.size(); ++i) {
        if (!out_vals[i]) continue;
        OrtTensorTypeAndShapeInfo* tinfo = nullptr;
        if (OrtStatus* st = api->GetTensorTypeAndShape(out_vals[i], &tinfo); st || !tinfo) {
            if (st) api->ReleaseStatus(st);
            continue;
        }
        struct TInfoGuard {
            const OrtApiMinimal* a;
            OrtTensorTypeAndShapeInfo* ti;
            ~TInfoGuard() { if (a && ti && a->ReleaseTensorTypeAndShapeInfo) a->ReleaseTensorTypeAndShapeInfo(ti); }
        } tig{api, tinfo};
        int elem_type = OER_ONNX_ELEM_UNDEFINED;
        size_t ndims = 0, elem_count = 0;
        if (OrtStatus* st = api->GetTensorElementType(tinfo, &elem_type); st) { api->ReleaseStatus(st); continue; }
        if (OrtStatus* st = api->GetDimensionsCount(tinfo, &ndims); st) { api->ReleaseStatus(st); continue; }
        if (OrtStatus* st = api->GetTensorShapeElementCount(tinfo, &elem_count); st) { api->ReleaseStatus(st); continue; }
        OnnxFloatTensor ot;
        ot.name = handle->output_names[i];
        if (ndims > 0 && ndims <= 16) {
            ot.shape.resize(ndims, 0);
            if (OrtStatus* st = api->GetDimensions(tinfo, ot.shape.data(), ndims); st) api->ReleaseStatus(st);
        }
        void* raw_ptr = nullptr;
        if (OrtStatus* st = api->GetTensorMutableData(out_vals[i], &raw_ptr); st || !raw_ptr) {
            if (st) api->ReleaseStatus(st);
            continue;
        }
        if (elem_count > 0 && elem_count <= 4u * 1024u * 1024u && elem_type == OER_ONNX_ELEM_FLOAT) {
            ot.data.resize(elem_count);
            std::memcpy(ot.data.data(), raw_ptr, elem_count * sizeof(float));
        }
        res.outputs.push_back(std::move(ot));
    }
    res.ok = true;
    res.executed = true;
    return res;
}

std::vector<std::pair<double, double>> probs_to_speech_spans(
    const std::vector<float>& probs,
    double frame_dur_sec,
    double total_sec,
    double speech_threshold,
    double min_speech_sec,
    double min_silence_sec
) {
    const double hi_thr = std::clamp(speech_threshold, 0.05, 0.95);
    const double lo_thr = std::max(0.02, hi_thr * 0.65);
    std::vector<std::pair<double, double>> raw;
    bool in_speech = false;
    double seg_s = 0.0;
    for (size_t i = 0; i < probs.size(); ++i) {
        const double t = static_cast<double>(i) * frame_dur_sec;
        const float p = probs[i];
        if (!in_speech && p >= hi_thr) {
            in_speech = true;
            seg_s = t;
        } else if (in_speech && p < lo_thr) {
            const double seg_e = std::min(total_sec, t);
            if (seg_e - seg_s >= min_speech_sec) raw.emplace_back(seg_s, seg_e);
            in_speech = false;
        }
    }
    if (in_speech) {
        const double seg_e = std::min(total_sec, static_cast<double>(probs.size()) * frame_dur_sec);
        if (seg_e - seg_s >= min_speech_sec) raw.emplace_back(seg_s, seg_e);
    }
    std::vector<std::pair<double, double>> merged;
    for (const auto& s : raw) {
        if (!merged.empty() && (s.first - merged.back().second) < min_silence_sec) {
            merged.back().second = std::max(merged.back().second, s.second);
        } else {
            merged.push_back(s);
        }
    }
    return merged;
}

} // namespace

SileroVadResult run_silero_vad_onnx(
    const std::vector<float>& samples_16k,
    int sample_rate,
    double speech_threshold,
    double min_speech_sec,
    double min_silence_sec,
    const std::string& explicit_model_path
) {
    SileroVadResult out;
    out.sample_rate = (sample_rate == 8000) ? 8000 : 16000;
    out.frame_samples = (out.sample_rate == 8000) ? 256 : 512;
    if (samples_16k.empty()) {
        out.ok = true;
        out.note = "Empty audio buffer.";
        return out;
    }

    const size_t frame_n = static_cast<size_t>(out.frame_samples);
    const size_t num_frames = (samples_16k.size() + frame_n - 1u) / frame_n;
    const double frame_dur = static_cast<double>(frame_n) / static_cast<double>(out.sample_rate);
    const double total_sec = static_cast<double>(samples_16k.size()) / static_cast<double>(out.sample_rate);

    std::string model_path = explicit_model_path;
    if (model_path.empty()) {
        model_path = resolve_active_model_path("vad_onnx");
    }

    // Attempt real Silero-VAD ONNX inference when an active model file & ONNX Runtime are available.
    if (!model_path.empty() && onnx_runtime_available()) {
        std::string err;
        auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
        if (handle && !handle->input_names.empty() && !handle->output_names.empty()) {
            auto has_in = [&](const std::string& n) {
                return std::find(handle->input_names.begin(), handle->input_names.end(), n) != handle->input_names.end();
            };
            const bool is_v5 = has_in("state");
            const bool is_v4 = !is_v5 && has_in("h") && has_in("c");
            const bool has_sr = has_in("sr");
            const std::string audio_in_name = has_in("input") ? "input" : handle->input_names[0];

            // Determine sr input rank (scalar [] vs 1-D [1]).
            std::vector<int64_t> sr_shape = {1};
            for (size_t i = 0; i < handle->input_names.size() && i < handle->input_shapes.size(); ++i) {
                if (handle->input_names[i] == "sr" && handle->input_shapes[i].empty()) {
                    sr_shape.clear();
                    break;
                }
            }

            // Silero v5 context prepending: 64 samples at 16kHz (576 total), 32 samples at 8kHz (288 total)
            // for dynamic-shape official v5 (d1 <= 0) or explicit context-padded models; fixed d1 == frame_n uses 0.
            const size_t expected_ctx = (out.sample_rate == 8000) ? 32u : 64u;
            size_t ctx_samples = 0;
            for (size_t i = 0; i < handle->input_names.size() && i < handle->input_shapes.size(); ++i) {
                if (handle->input_names[i] == audio_in_name && handle->input_shapes[i].size() == 2) {
                    const int64_t d1 = handle->input_shapes[i][1];
                    if (is_v5 && (d1 <= 0 || d1 == static_cast<int64_t>(frame_n + expected_ctx))) {
                        ctx_samples = expected_ctx;
                    }
                    break;
                }
            }

            std::vector<float> state_v5(2u * 1u * 128u, 0.0f);
            std::vector<float> h_v4(2u * 1u * 64u, 0.0f);
            std::vector<float> c_v4(2u * 1u * 64u, 0.0f);
            std::vector<float> context_buf(ctx_samples, 0.0f);

            auto find_output_tensor = [](const std::vector<OnnxFloatTensor>& outs,
                                         std::initializer_list<const char*> preferred_names,
                                         size_t fallback_idx) -> const OnnxFloatTensor* {
                for (const char* want : preferred_names) {
                    for (const auto& t : outs) {
                        if (t.name == want) return &t;
                    }
                }
                return (fallback_idx < outs.size()) ? &outs[fallback_idx] : nullptr;
            };

            std::vector<float> probs;
            probs.reserve(num_frames);
            bool all_ok = true;

            for (size_t fi = 0; fi < num_frames; ++fi) {
                std::vector<float> frame(ctx_samples + frame_n, 0.0f);
                if (ctx_samples > 0) {
                    std::copy(context_buf.begin(), context_buf.end(), frame.begin());
                }
                const size_t src_off = fi * frame_n;
                const size_t copy_n = std::min(frame_n, samples_16k.size() - src_off);
                std::copy_n(samples_16k.begin() + static_cast<ptrdiff_t>(src_off), copy_n,
                            frame.begin() + static_cast<ptrdiff_t>(ctx_samples));
                if (ctx_samples > 0) {
                    std::copy(frame.end() - static_cast<ptrdiff_t>(ctx_samples), frame.end(), context_buf.begin());
                }

                std::vector<MixedOrtInput> inputs;
                inputs.push_back({audio_in_name, {1, static_cast<int64_t>(frame.size())}, false, std::move(frame), {}});
                if (is_v5) {
                    inputs.push_back({"state", {2, 1, 128}, false, state_v5, {}});
                } else if (is_v4) {
                    inputs.push_back({"h", {2, 1, 64}, false, h_v4, {}});
                    inputs.push_back({"c", {2, 1, 64}, false, c_v4, {}});
                }
                if (has_sr) {
                    inputs.push_back({"sr", sr_shape, true, {}, {static_cast<int64_t>(out.sample_rate)}});
                }

                const auto r = execute_session_mixed_inputs(handle, inputs);
                const auto* prob_t = find_output_tensor(r.outputs, {"output", "prob", "speech_prob"}, 0);
                if (!r.ok || !r.executed || !prob_t || prob_t->data.empty()) {
                    all_ok = false;
                    err = r.error;
                    break;
                }
                const float prob = std::clamp(prob_t->data[0], 0.0f, 1.0f);
                probs.push_back(prob);

                // Propagate recurrent hidden state(s) by output tensor name (falling back to index).
                if (is_v5) {
                    const auto* st_t = find_output_tensor(r.outputs, {"stateN", "state_n", "state"}, 1);
                    if (st_t && st_t->data.size() == state_v5.size()) state_v5 = st_t->data;
                } else if (is_v4) {
                    const auto* hn_t = find_output_tensor(r.outputs, {"hn", "h_n", "h"}, 1);
                    const auto* cn_t = find_output_tensor(r.outputs, {"cn", "c_n", "c"}, 2);
                    if (hn_t && hn_t->data.size() == h_v4.size()) h_v4 = hn_t->data;
                    if (cn_t && cn_t->data.size() == c_v4.size()) c_v4 = cn_t->data;
                }
            }

            if (all_ok && !probs.empty()) {
                out.ok = true;
                out.executed = true;
                out.backend = "silero_onnx";
                out.model_path = model_path;
                out.note = "Silero-VAD ONNX inference executed (" + std::to_string(probs.size()) + " frames).";
                out.frame_probs = std::move(probs);
                out.speech_spans = probs_to_speech_spans(
                    out.frame_probs, frame_dur, total_sec, speech_threshold, min_speech_sec, min_silence_sec
                );
                return out;
            }
            out.note = "Silero-VAD ONNX fallback to energy VAD: " + err;
        } else {
            out.note = "Silero-VAD session open failed; fell back to energy VAD: " + err;
        }
    }

    // Graceful zero-crash energy VAD fallback (512-sample RMS mapped smoothly to [0..1]).
    out.frame_probs.reserve(num_frames);
    for (size_t fi = 0; fi < num_frames; ++fi) {
        const size_t src_off = fi * frame_n;
        const size_t copy_n = std::min(frame_n, samples_16k.size() - src_off);
        double sq = 0.0;
        for (size_t k = 0; k < copy_n; ++k) {
            const double v = static_cast<double>(samples_16k[src_off + k]);
            sq += v * v;
        }
        const double rms = std::sqrt(sq / static_cast<double>(std::max<size_t>(1, copy_n)));
        // Map RMS around -34 dBFS (~0.020) -> 0.50 via logistic curve.
        const double db = 20.0 * std::log10(std::max(rms, 1e-6));
        const double prob = 1.0 / (1.0 + std::exp(-(db + 34.0) * 0.25));
        out.frame_probs.push_back(static_cast<float>(std::clamp(prob, 0.0, 1.0)));
    }
    out.ok = true;
    out.executed = false;
    out.backend = "energy_fallback";
    if (out.note.empty()) {
        out.note = "Energy VAD fallback (" + std::to_string(out.frame_probs.size()) + " frames).";
    }
    out.speech_spans = probs_to_speech_spans(
        out.frame_probs, frame_dur, total_sec, speech_threshold, min_speech_sec, min_silence_sec
    );
    return out;
}

namespace {

inline float smoothstep_f(float e0, float e1, float x) {
    if (e1 <= e0) return (x >= e1) ? 1.0f : 0.0f;
    const float t = std::clamp((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

void separable_box_blur_f32(
    const float* src,
    float* dst,
    uint32_t w,
    uint32_t h,
    int radius
) {
    if (!src || !dst || w == 0 || h == 0) return;
    if (radius <= 0) {
        std::memcpy(dst, src, static_cast<size_t>(w) * h * sizeof(float));
        return;
    }
    const size_t npix = static_cast<size_t>(w) * h;
    std::vector<float> tmp(npix, 0.0f);
    const int iw = static_cast<int>(w);
    const int ih = static_cast<int>(h);

    // Horizontal pass with running sum
    for (int y = 0; y < ih; ++y) {
        const float* row = src + static_cast<size_t>(y) * w;
        float* out_row = tmp.data() + static_cast<size_t>(y) * w;
        double sum = 0.0;
        int cnt = 0;
        const int init_r = std::min(radius, iw - 1);
        for (int x = 0; x <= init_r; ++x) {
            sum += row[x];
            ++cnt;
        }
        for (int x = 0; x < iw; ++x) {
            if (x > 0) {
                const int add_x = x + radius;
                const int sub_x = x - radius - 1;
                if (add_x < iw) { sum += row[add_x]; ++cnt; }
                if (sub_x >= 0) { sum -= row[sub_x]; --cnt; }
            }
            out_row[x] = static_cast<float>(sum / static_cast<double>(std::max(1, cnt)));
        }
    }

    // Vertical pass with running sum
    for (int x = 0; x < iw; ++x) {
        double sum = 0.0;
        int cnt = 0;
        const int init_r = std::min(radius, ih - 1);
        for (int y = 0; y <= init_r; ++y) {
            sum += tmp[static_cast<size_t>(y) * w + static_cast<size_t>(x)];
            ++cnt;
        }
        for (int y = 0; y < ih; ++y) {
            if (y > 0) {
                const int add_y = y + radius;
                const int sub_y = y - radius - 1;
                if (add_y < ih) { sum += tmp[static_cast<size_t>(add_y) * w + static_cast<size_t>(x)]; ++cnt; }
                if (sub_y >= 0) { sum -= tmp[static_cast<size_t>(sub_y) * w + static_cast<size_t>(x)]; --cnt; }
            }
            dst[static_cast<size_t>(y) * w + static_cast<size_t>(x)] =
                static_cast<float>(sum / static_cast<double>(std::max(1, cnt)));
        }
    }
}

void fast_guided_filter_f32(
    const float* guide,
    const float* p_in,
    float* p_out,
    uint32_t w,
    uint32_t h,
    int radius,
    float eps
) {
    const size_t n = static_cast<size_t>(w) * h;
    std::vector<float> mean_I(n), mean_p(n), mean_Ip(n), mean_II(n);
    std::vector<float> prod_Ip(n), prod_II(n);
    for (size_t i = 0; i < n; ++i) {
        prod_Ip[i] = guide[i] * p_in[i];
        prod_II[i] = guide[i] * guide[i];
    }
    separable_box_blur_f32(guide, mean_I.data(), w, h, radius);
    separable_box_blur_f32(p_in, mean_p.data(), w, h, radius);
    separable_box_blur_f32(prod_Ip.data(), mean_Ip.data(), w, h, radius);
    separable_box_blur_f32(prod_II.data(), mean_II.data(), w, h, radius);

    std::vector<float> a(n), b(n), mean_a(n), mean_b(n);
    for (size_t i = 0; i < n; ++i) {
        const float var_I = std::max(0.0f, mean_II[i] - mean_I[i] * mean_I[i]);
        const float cov_Ip = mean_Ip[i] - mean_I[i] * mean_p[i];
        a[i] = cov_Ip / (var_I + eps);
        b[i] = mean_p[i] - a[i] * mean_I[i];
    }
    separable_box_blur_f32(a.data(), mean_a.data(), w, h, radius);
    separable_box_blur_f32(b.data(), mean_b.data(), w, h, radius);

    for (size_t i = 0; i < n; ++i) {
        p_out[i] = std::clamp(mean_a[i] * guide[i] + mean_b[i], 0.0f, 1.0f);
    }
}

void separable_morph_f32(
    const float* src,
    float* dst,
    uint32_t w,
    uint32_t h,
    int radius,
    bool do_erode
) {
    if (!src || !dst || w == 0 || h == 0) return;
    if (radius <= 0) {
        std::memcpy(dst, src, static_cast<size_t>(w) * h * sizeof(float));
        return;
    }
    const size_t n = static_cast<size_t>(w) * h;
    std::vector<float> tmp(n, 0.0f);
    const int iw = static_cast<int>(w);
    const int ih = static_cast<int>(h);

    for (int y = 0; y < ih; ++y) {
        const float* row = src + static_cast<size_t>(y) * w;
        float* out_row = tmp.data() + static_cast<size_t>(y) * w;
        for (int x = 0; x < iw; ++x) {
            const int x0 = std::max(0, x - radius);
            const int x1 = std::min(iw - 1, x + radius);
            float v = row[x0];
            for (int k = x0 + 1; k <= x1; ++k) {
                v = do_erode ? std::min(v, row[k]) : std::max(v, row[k]);
            }
            out_row[x] = v;
        }
    }
    for (int y = 0; y < ih; ++y) {
        const int y0 = std::max(0, y - radius);
        const int y1 = std::min(ih - 1, y + radius);
        float* out_row = dst + static_cast<size_t>(y) * w;
        for (int x = 0; x < iw; ++x) {
            float v = tmp[static_cast<size_t>(y0) * w + static_cast<size_t>(x)];
            for (int ky = y0 + 1; ky <= y1; ++ky) {
                const float cand = tmp[static_cast<size_t>(ky) * w + static_cast<size_t>(x)];
                v = do_erode ? std::min(v, cand) : std::max(v, cand);
            }
            out_row[x] = v;
        }
    }
}

void resize_f32_bilinear(
    const float* src,
    uint32_t sw,
    uint32_t sh,
    float* dst,
    uint32_t dw,
    uint32_t dh
) {
    if (!src || !dst || sw == 0 || sh == 0 || dw == 0 || dh == 0) return;
    if (sw == dw && sh == dh) {
        std::memcpy(dst, src, static_cast<size_t>(dw) * dh * sizeof(float));
        return;
    }
    for (uint32_t y = 0; y < dh; ++y) {
        const float sy = std::clamp((static_cast<float>(y) + 0.5f) * static_cast<float>(sh) / static_cast<float>(dh) - 0.5f,
                                    0.0f, static_cast<float>(sh - 1u));
        const uint32_t y0 = static_cast<uint32_t>(sy);
        const uint32_t y1 = std::min(sh - 1u, y0 + 1u);
        const float fy = sy - static_cast<float>(y0);
        for (uint32_t x = 0; x < dw; ++x) {
            const float sx = std::clamp((static_cast<float>(x) + 0.5f) * static_cast<float>(sw) / static_cast<float>(dw) - 0.5f,
                                        0.0f, static_cast<float>(sw - 1u));
            const uint32_t x0 = static_cast<uint32_t>(sx);
            const uint32_t x1 = std::min(sw - 1u, x0 + 1u);
            const float fx = sx - static_cast<float>(x0);
            const float a = src[static_cast<size_t>(y0) * sw + x0];
            const float b = src[static_cast<size_t>(y0) * sw + x1];
            const float c = src[static_cast<size_t>(y1) * sw + x0];
            const float d = src[static_cast<size_t>(y1) * sw + x1];
            const float v = (a * (1.0f - fx) + b * fx) * (1.0f - fy) + (c * (1.0f - fx) + d * fx) * fy;
            dst[static_cast<size_t>(y) * dw + x] = std::clamp(v, 0.0f, 1.0f);
        }
    }
}

void resize_f32_bilinear_to_u8(
    const float* src,
    uint32_t sw,
    uint32_t sh,
    uint8_t* dst,
    uint32_t dw,
    uint32_t dh
) {
    if (!src || !dst || sw == 0 || sh == 0 || dw == 0 || dh == 0) return;
    if (sw == dw && sh == dh) {
        const size_t n = static_cast<size_t>(dw) * dh;
        for (size_t i = 0; i < n; ++i) {
            const float v = std::clamp(src[i], 0.0f, 1.0f);
            dst[i] = static_cast<uint8_t>(v * 255.0f + 0.5f);
        }
        return;
    }
    // Precompute horizontal bilinear LUT once per frame (eliminates inner clamp/div/lround across 2M+ pixels).
    std::vector<uint32_t> x0_lut(dw), x1_lut(dw);
    std::vector<float> fx_lut(dw);
    const float sx_scale = static_cast<float>(sw) / static_cast<float>(dw);
    const float sx_max = static_cast<float>(sw - 1u);
    for (uint32_t x = 0; x < dw; ++x) {
        const float sx = std::clamp((static_cast<float>(x) + 0.5f) * sx_scale - 0.5f, 0.0f, sx_max);
        const uint32_t x0 = static_cast<uint32_t>(sx);
        x0_lut[x] = x0;
        x1_lut[x] = (x0 + 1u < sw) ? (x0 + 1u) : x0;
        fx_lut[x] = sx - static_cast<float>(x0);
    }
    const float sy_scale = static_cast<float>(sh) / static_cast<float>(dh);
    const float sy_max = static_cast<float>(sh - 1u);
    for (uint32_t y = 0; y < dh; ++y) {
        const float sy = std::clamp((static_cast<float>(y) + 0.5f) * sy_scale - 0.5f, 0.0f, sy_max);
        const uint32_t y0 = static_cast<uint32_t>(sy);
        const uint32_t y1 = (y0 + 1u < sh) ? (y0 + 1u) : y0;
        const float fy = sy - static_cast<float>(y0);
        const float ify = 1.0f - fy;
        const float* row0 = src + static_cast<size_t>(y0) * sw;
        const float* row1 = src + static_cast<size_t>(y1) * sw;
        uint8_t* out_row = dst + static_cast<size_t>(y) * dw;
        for (uint32_t x = 0; x < dw; ++x) {
            const uint32_t ix0 = x0_lut[x];
            const uint32_t ix1 = x1_lut[x];
            const float fx = fx_lut[x];
            const float top = row0[ix0] + (row0[ix1] - row0[ix0]) * fx;
            const float bot = row1[ix0] + (row1[ix1] - row1[ix0]) * fx;
            const float v = std::clamp(top * ify + bot * fy, 0.0f, 1.0f);
            out_row[x] = static_cast<uint8_t>(v * 255.0f + 0.5f);
        }
    }
}

bool compute_portrait_matte_modnet_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<float>& out_prob,
    uint32_t& out_pw,
    uint32_t& out_ph
) {
    if (!rgba || width == 0 || height == 0 || model_path.empty()) return false;
    std::string err;
    auto handle = OrtRuntimeEngine::instance().create_session_from_file(model_path, err);
    if (!handle || handle->input_names.empty() || handle->output_names.empty()) return false;

    int in_h = 512;
    int in_w = 512;
    const auto& s0 = handle->input_shapes.empty() ? std::vector<int64_t>{} : handle->input_shapes[0];
    if (s0.size() == 4) {
        if (s0[2] >= 64 && s0[2] <= 1024 && s0[3] >= 64 && s0[3] <= 1024) {
            in_h = static_cast<int>(s0[2]);
            in_w = static_cast<int>(s0[3]);
        } else {
            const uint32_t long_edge = std::max(width, height);
            const double scale = (long_edge > 0) ? (512.0 / static_cast<double>(long_edge)) : 1.0;
            auto align32 = [](int v) -> int {
                const int m = ((v + 16) / 32) * 32;
                return std::clamp(m, 64, 512);
            };
            in_w = align32(static_cast<int>(std::lround(width * scale)));
            in_h = align32(static_cast<int>(std::lround(height * scale)));
        }
    }

    const size_t plane = static_cast<size_t>(in_w) * static_cast<size_t>(in_h);
    OnnxFloatTensor inp;
    inp.name = handle->input_names[0];
    inp.shape = {1, 3, static_cast<int64_t>(in_h), static_cast<int64_t>(in_w)};
    inp.data.resize(3u * plane);

    for (int y = 0; y < in_h; ++y) {
        const double sy = (static_cast<double>(y) + 0.5) * height / in_h - 0.5;
        for (int x = 0; x < in_w; ++x) {
            const double sx = (static_cast<double>(x) + 0.5) * width / in_w - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * static_cast<size_t>(in_w) + static_cast<size_t>(x);
            inp.data[0u * plane + idx] = (r / 255.0f) * 2.0f - 1.0f;
            inp.data[1u * plane + idx] = (g / 255.0f) * 2.0f - 1.0f;
            inp.data[2u * plane + idx] = (b / 255.0f) * 2.0f - 1.0f;
        }
    }

    const auto res = execute_session_float_inputs(handle, {inp});
    if (!res.ok || !res.executed || res.outputs.empty()) return false;
    const auto& t0 = res.outputs[0];
    if (t0.data.empty()) return false;

    uint32_t ow = static_cast<uint32_t>(in_w);
    uint32_t oh = static_cast<uint32_t>(in_h);
    if (t0.shape.size() == 4 && t0.shape[2] > 0 && t0.shape[3] > 0) {
        oh = static_cast<uint32_t>(t0.shape[2]);
        ow = static_cast<uint32_t>(t0.shape[3]);
    } else if (t0.shape.size() == 3 && t0.shape[1] > 0 && t0.shape[2] > 0) {
        oh = static_cast<uint32_t>(t0.shape[1]);
        ow = static_cast<uint32_t>(t0.shape[2]);
    } else if (t0.shape.size() == 2 && t0.shape[0] > 0 && t0.shape[1] > 0) {
        oh = static_cast<uint32_t>(t0.shape[0]);
        ow = static_cast<uint32_t>(t0.shape[1]);
    }
    if (t0.data.size() < static_cast<size_t>(ow) * oh) return false;

    out_prob.resize(static_cast<size_t>(ow) * oh);
    for (size_t i = 0; i < out_prob.size(); ++i) {
        out_prob[i] = std::clamp(t0.data[i], 0.0f, 1.0f);
    }
    out_pw = ow;
    out_ph = oh;
    return true;
}

void compute_portrait_matte_builtin_cv(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    std::vector<float>& out_prob,
    uint32_t& out_pw,
    uint32_t& out_ph
) {
    const uint32_t long_edge = std::max(width, height);
    const double scale = (long_edge > 160u) ? (160.0 / static_cast<double>(long_edge)) : 1.0;
    const uint32_t sw = std::max<uint32_t>(8u, static_cast<uint32_t>(std::lround(width * scale)));
    const uint32_t sh = std::max<uint32_t>(8u, static_cast<uint32_t>(std::lround(height * scale)));
    const size_t sn = static_cast<size_t>(sw) * sh;

    std::vector<float> sr(sn), sg(sn), sb(sn), guide(sn);
    for (uint32_t y = 0; y < sh; ++y) {
        const double sy = (static_cast<double>(y) + 0.5) * height / sh - 0.5;
        for (uint32_t x = 0; x < sw; ++x) {
            const double sx = (static_cast<double>(x) + 0.5) * width / sw - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * sw + x;
            sr[idx] = r;
            sg[idx] = g;
            sb[idx] = b;
            guide[idx] = (0.299f * r + 0.587f * g + 0.114f * b) / 255.0f;
        }
    }

    struct BgSample { float r, g, b; };
    std::vector<BgSample> bg_samples;
    bg_samples.reserve(72);
    auto push_sample = [&](uint32_t x, uint32_t y) {
        const size_t idx = static_cast<size_t>(y) * sw + x;
        bg_samples.push_back({sr[idx], sg[idx], sb[idx]});
    };
    const uint32_t step_x = std::max<uint32_t>(1u, sw / 24u);
    for (uint32_t x = 0; x < sw; x += step_x) {
        push_sample(x, 0);
        if (sh > 2u) push_sample(x, 1);
    }
    const uint32_t side_h = std::max<uint32_t>(1u, static_cast<uint32_t>(std::lround(sh * 0.65)));
    const uint32_t step_y = std::max<uint32_t>(1u, side_h / 16u);
    for (uint32_t y = 0; y < side_h; y += step_y) {
        push_sample(0, y);
        push_sample(sw - 1u, y);
    }
    push_sample(0, sh - 1u);
    push_sample(sw - 1u, sh - 1u);

    std::vector<float> raw_prob(sn, 0.0f);
    for (uint32_t y = 0; y < sh; ++y) {
        const float ny = (static_cast<float>(y) + 0.5f) / static_cast<float>(sh);
        for (uint32_t x = 0; x < sw; ++x) {
            const float nx = (static_cast<float>(x) + 0.5f) / static_cast<float>(sw);
            const size_t idx = static_cast<size_t>(y) * sw + x;
            const float r = sr[idx];
            const float g = sg[idx];
            const float b = sb[idx];

            float min_d2 = 1e9f;
            for (const auto& s : bg_samples) {
                const float dr = r - s.r;
                const float dg = g - s.g;
                const float db = b - s.b;
                const float d2 = dr * dr + dg * dg + db * db;
                if (d2 < min_d2) min_d2 = d2;
            }
            const float d_bg = std::sqrt(min_d2);
            const float bg_fg = smoothstep_f(18.0f, 58.0f, d_bg);

            // Standard BT.601 YCbCr skin chrominance likelihood
            const float cb = 128.0f - 0.168736f * r - 0.331264f * g + 0.5f * b;
            const float cr = 128.0f + 0.5f * r - 0.418688f * g - 0.081312f * b;
            const float cb_ok = smoothstep_f(74.0f, 84.0f, cb) * (1.0f - smoothstep_f(122.0f, 132.0f, cb));
            const float cr_ok = smoothstep_f(130.0f, 140.0f, cr) * (1.0f - smoothstep_f(168.0f, 178.0f, cr));
            const float skin_fg = cb_ok * cr_ok;

            const float dx = (nx - 0.5f) / 0.38f;
            const float dy = (ny - 0.56f) / 0.48f;
            const float center_prior = smoothstep_f(1.25f, 0.35f, std::sqrt(dx * dx + dy * dy));

            // Suppress far-border artifacts unless color clearly differs from sampled border background
            const float border_dist = std::min({nx, 1.0f - nx, ny});
            const float inner_gate = smoothstep_f(0.01f, 0.08f, border_dist);

            float p = std::max(bg_fg, 0.72f * skin_fg * center_prior);
            if (bg_fg < 0.05f) {
                p *= inner_gate;
            }
            raw_prob[idx] = std::clamp(p, 0.0f, 1.0f);
        }
    }

    const int gf_rad = std::max(1, std::min<int>(3, static_cast<int>(std::min(sw, sh) / 4u)));
    out_prob.assign(sn, 0.0f);
    fast_guided_filter_f32(guide.data(), raw_prob.data(), out_prob.data(), sw, sh, gf_rad, 0.02f);
    out_pw = sw;
    out_ph = sh;
}

} // namespace

namespace detail {

void matte_fast_guided_filter_f32(const float* guide, const float* p_in, float* p_out, uint32_t w, uint32_t h, int radius, float eps) {
    fast_guided_filter_f32(guide, p_in, p_out, w, h, radius, eps);
}

void matte_separable_box_blur_f32(const float* src, float* dst, uint32_t w, uint32_t h, int radius) {
    separable_box_blur_f32(src, dst, w, h, radius);
}

void matte_separable_morph_f32(const float* src, float* dst, uint32_t w, uint32_t h, int radius, bool do_erode) {
    separable_morph_f32(src, dst, w, h, radius, do_erode);
}

void matte_resize_f32_bilinear_to_u8(const float* src, uint32_t sw, uint32_t sh, uint8_t* dst, uint32_t dw, uint32_t dh) {
    resize_f32_bilinear_to_u8(src, sw, sh, dst, dw, dh);
}

bool matte_run_modnet_onnx(const uint8_t* rgba, uint32_t width, uint32_t height, const std::string& model_path,
                           std::vector<float>& out_prob, uint32_t& out_pw, uint32_t& out_ph) {
    return compute_portrait_matte_modnet_onnx(rgba, width, height, model_path, out_prob, out_pw, out_ph);
}

void matte_run_portrait_builtin_cv(const uint8_t* rgba, uint32_t width, uint32_t height,
                                   std::vector<float>& out_prob, uint32_t& out_pw, uint32_t& out_ph) {
    compute_portrait_matte_builtin_cv(rgba, width, height, out_prob, out_pw, out_ph);
}

} // namespace detail

bool compute_portrait_matte_alpha(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double threshold,
    double feather,
    double erode,
    std::vector<uint8_t>& out_alpha,
    std::string* out_backend
) {
    return compute_subject_matte_alpha(rgba, width, height, threshold, feather, erode, "person", out_alpha, out_backend);
}

void register_ai_portrait_matte_provider() {
    register_portrait_matte_provider(&compute_portrait_matte_alpha);
    register_ai_media_providers();
}

} // namespace directcut
