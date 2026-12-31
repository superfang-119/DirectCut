# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

# Built via cmake-js when DIRECTCUT_BUILD_ADDON=ON
set(NODE_ADDON_API_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../node_modules/node-addon-api")
if(NOT EXISTS "${NODE_ADDON_API_DIR}/napi.h")
    execute_process(
        COMMAND node -p "require('path').resolve(require('node-addon-api').include_dir)"
        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../.."
        OUTPUT_VARIABLE NODE_ADDON_API_DIR
        OUTPUT_STRIP_TRAILING_WHITESPACE
    )
endif()

add_library(directcut_addon SHARED
    src/addon.cpp
    ${CMAKE_JS_SRC}
)

set_target_properties(directcut_addon PROPERTIES
    PREFIX ""
    SUFFIX ".node"
    OUTPUT_NAME "directcut_core"
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/$<CONFIG>"
    LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/$<CONFIG>"
)

target_include_directories(directcut_addon PRIVATE
    ${CMAKE_JS_INC}
    "${NODE_ADDON_API_DIR}"
)

target_compile_definitions(directcut_addon PRIVATE
    NAPI_VERSION=8
    NAPI_CPP_EXCEPTIONS
)

target_link_libraries(directcut_addon PRIVATE
    ${CMAKE_JS_LIB}
    directcut_core_lib
    directcut_gpu
    directcut_audio
    directcut_media
    directcut_ai
    directcut_mcp
)

if(MSVC)
    target_compile_options(directcut_addon PRIVATE /W4 /utf-8 /EHsc)
elseif(APPLE)
    set_target_properties(directcut_addon PROPERTIES BUILD_RPATH "@loader_path" INSTALL_RPATH "@loader_path")
elseif(UNIX)
    set_target_properties(directcut_addon PROPERTIES BUILD_RPATH "\$ORIGIN" INSTALL_RPATH "\$ORIGIN")
endif()

# Place runtime DLLs & WGSL shaders alongside directcut_core.node
add_custom_command(TARGET directcut_addon POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        $<TARGET_FILE:wgpu_native>
        $<TARGET_FILE_DIR:directcut_addon>
    COMMAND ${CMAKE_COMMAND} -E copy_directory
        "${CMAKE_CURRENT_SOURCE_DIR}/../gpu/shaders"
        "$<TARGET_FILE_DIR:directcut_addon>/shaders"
)

if(WIN32 AND FFMPEG_RUNTIME_DLLS)
    add_custom_command(TARGET directcut_addon POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            ${FFMPEG_RUNTIME_DLLS}
            $<TARGET_FILE_DIR:directcut_addon>
    )
endif()
