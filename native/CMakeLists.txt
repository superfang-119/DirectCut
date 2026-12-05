cmake_minimum_required(VERSION 3.24)
project(OpenEditroomNative VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(OPENEDITROOM_BUILD_CLI "Build headless openeditroom-cli (--selftest / --mcp)" ON)
option(OPENEDITROOM_BUILD_ADDON "Build Electron Node-API addon (openeditroom_core.node)" OFF)

set(OPENEDITROOM_THIRD_PARTY "${CMAKE_CURRENT_SOURCE_DIR}/../third_party")

# nlohmann/json header-only library
if(NOT EXISTS "${OPENEDITROOM_THIRD_PARTY}/nlohmann/json.hpp")
    message(FATAL_ERROR "Missing third_party/nlohmann/json.hpp. Run: pwsh -File scripts/fetch-deps.ps1")
endif()

add_library(nlohmann_json INTERFACE)
target_include_directories(nlohmann_json INTERFACE "${OPENEDITROOM_THIRD_PARTY}")

# wgpu-native prebuilt library
set(WGPU_ROOT "${OPENEDITROOM_THIRD_PARTY}/wgpu-native")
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

add_subdirectory(core)
add_subdirectory(gpu)

if(OPENEDITROOM_BUILD_CLI)
    add_subdirectory(cli)
endif()

if(OPENEDITROOM_BUILD_ADDON)
    add_subdirectory(addon)
endif()
