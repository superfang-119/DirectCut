cmake_minimum_required(VERSION 3.24)
project(DirectCutNative VERSION 2.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(WIN32)
    add_compile_definitions(NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
endif()

if(DEFINED OPENEDITROOM_BUILD_CLI AND NOT DEFINED DIRECTCUT_BUILD_CLI)
    set(DIRECTCUT_BUILD_CLI "${OPENEDITROOM_BUILD_CLI}" CACHE BOOL "Legacy alias for DIRECTCUT_BUILD_CLI" FORCE)
endif()
if(DEFINED OPENEDITROOM_BUILD_ADDON AND NOT DEFINED DIRECTCUT_BUILD_ADDON)
    set(DIRECTCUT_BUILD_ADDON "${OPENEDITROOM_BUILD_ADDON}" CACHE BOOL "Legacy alias for DIRECTCUT_BUILD_ADDON" FORCE)
endif()

option(DIRECTCUT_BUILD_CLI "Build headless directcut-cli (--selftest / --mcp)" ON)
option(DIRECTCUT_BUILD_ADDON "Build Electron Node-API addon (directcut_core.node)" OFF)

set(DIRECTCUT_THIRD_PARTY "${CMAKE_CURRENT_SOURCE_DIR}/../third_party")

# 1. nlohmann/json (MIT)
if(NOT EXISTS "${DIRECTCUT_THIRD_PARTY}/nlohmann/json.hpp")
    message(FATAL_ERROR "Missing third_party/nlohmann/json.hpp. Run: pwsh -File scripts/fetch-deps.ps1")
endif()
add_library(nlohmann_json INTERFACE)
target_include_directories(nlohmann_json INTERFACE "${DIRECTCUT_THIRD_PARTY}")

# 2. miniaudio single header (MIT)
if(NOT EXISTS "${DIRECTCUT_THIRD_PARTY}/miniaudio/miniaudio.h")
    message(FATAL_ERROR "Missing third_party/miniaudio/miniaudio.h. Run: pwsh -File scripts/fetch-deps.ps1")
endif()
add_library(miniaudio_headers INTERFACE)
target_include_directories(miniaudio_headers INTERFACE "${DIRECTCUT_THIRD_PARTY}/miniaudio")

# 3. wgpu-native prebuilt library (MIT / Apache-2.0)
set(WGPU_ROOT "${DIRECTCUT_THIRD_PARTY}/wgpu-native")
if(NOT EXISTS "${WGPU_ROOT}/include/webgpu/webgpu.h")
    message(FATAL_ERROR "Missing third_party/wgpu-native. Run: pwsh -File scripts/fetch-deps.ps1")
endif()
add_library(wgpu_native SHARED IMPORTED GLOBAL)
target_include_directories(wgpu_native INTERFACE "${WGPU_ROOT}/include")
if(WIN32)
    set_target_properties(wgpu_native PROPERTIES
        IMPORTED_IMPLIB "${WGPU_ROOT}/lib/wgpu_native.dll.lib"
        IMPORTED_LOCATION "${WGPU_ROOT}/lib/wgpu_native.dll"
    )
elseif(APPLE)
    set_target_properties(wgpu_native PROPERTIES
        IMPORTED_LOCATION "${WGPU_ROOT}/lib/libwgpu_native.dylib"
    )
else()
    set_target_properties(wgpu_native PROPERTIES
        IMPORTED_LOCATION "${WGPU_ROOT}/lib/libwgpu_native.so"
    )
endif()

# 4. FFmpeg 9.1 LGPL Shared SDK (GNU LGPL 2.1+) — prefers third_party/ffmpeg, falls back to pkg-config on macOS/Linux CI.
set(FFMPEG_ROOT "${DIRECTCUT_THIRD_PARTY}/ffmpeg")
add_library(ffmpeg_libs INTERFACE)
if(EXISTS "${FFMPEG_ROOT}/include/libavcodec/avcodec.h")
    target_include_directories(ffmpeg_libs INTERFACE "${FFMPEG_ROOT}/include")
    if(WIN32)
        target_link_libraries(ffmpeg_libs INTERFACE
            "${FFMPEG_ROOT}/lib/avformat.lib"
            "${FFMPEG_ROOT}/lib/avcodec.lib"
            "${FFMPEG_ROOT}/lib/avfilter.lib"
            "${FFMPEG_ROOT}/lib/avutil.lib"
            "${FFMPEG_ROOT}/lib/swscale.lib"
            "${FFMPEG_ROOT}/lib/swresample.lib"
        )
        file(GLOB FFMPEG_RUNTIME_DLLS "${FFMPEG_ROOT}/bin/*.dll")
    else()
        target_link_directories(ffmpeg_libs INTERFACE "${FFMPEG_ROOT}/lib")
        target_link_libraries(ffmpeg_libs INTERFACE avformat avcodec avfilter avutil swscale swresample)
    endif()
elseif(NOT WIN32)
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(FFMPEG REQUIRED libavformat libavcodec libavfilter libavutil libswscale libswresample)
    target_include_directories(ffmpeg_libs INTERFACE ${FFMPEG_INCLUDE_DIRS})
    target_link_directories(ffmpeg_libs INTERFACE ${FFMPEG_LIBRARY_DIRS})
    target_link_libraries(ffmpeg_libs INTERFACE ${FFMPEG_LIBRARIES})
else()
    message(FATAL_ERROR "Missing third_party/ffmpeg. Run: pwsh -File scripts/fetch-deps.ps1")
endif()

add_subdirectory(core)
add_subdirectory(gpu)
add_subdirectory(audio)
add_subdirectory(media)
add_subdirectory(ai)
add_subdirectory(mcp)

if(DIRECTCUT_BUILD_CLI)
    add_subdirectory(cli)
endif()

if(DIRECTCUT_BUILD_ADDON)
    add_subdirectory(addon)
endif()
