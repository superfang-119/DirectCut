# Built via cmake-js when OPENEDITROOM_BUILD_ADDON=ON
set(NODE_ADDON_API_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../node_modules/node-addon-api")
if(NOT EXISTS "${NODE_ADDON_API_DIR}/napi.h")
    execute_process(
        COMMAND node -p "require('path').resolve(require('node-addon-api').include_dir)"
        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../.."
        OUTPUT_VARIABLE NODE_ADDON_API_DIR
        OUTPUT_STRIP_TRAILING_WHITESPACE
    )
endif()

add_library(openeditroom_addon SHARED
    src/addon.cpp
    ${CMAKE_JS_SRC}
)

set_target_properties(openeditroom_addon PROPERTIES
    PREFIX ""
    SUFFIX ".node"
    OUTPUT_NAME "openeditroom_core"
)

target_include_directories(openeditroom_addon PRIVATE
    ${CMAKE_JS_INC}
    "${NODE_ADDON_API_DIR}"
)

target_compile_definitions(openeditroom_addon PRIVATE
    NAPI_VERSION=8
    NAPI_CPP_EXCEPTIONS
)

target_link_libraries(openeditroom_addon PRIVATE
    ${CMAKE_JS_LIB}
    openeditroom_core
    openeditroom_gpu
    openeditroom_audio
    openeditroom_media
    openeditroom_ai
    openeditroom_mcp
)

if(MSVC)
    target_compile_options(openeditroom_addon PRIVATE /W4 /utf-8 /EHsc)
elseif(APPLE)
    set_target_properties(openeditroom_addon PROPERTIES BUILD_RPATH "@loader_path" INSTALL_RPATH "@loader_path")
elseif(UNIX)
    set_target_properties(openeditroom_addon PROPERTIES BUILD_RPATH "\$ORIGIN" INSTALL_RPATH "\$ORIGIN")
endif()

# Place runtime DLLs & WGSL shaders alongside openeditroom_core.node
add_custom_command(TARGET openeditroom_addon POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        $<TARGET_FILE:wgpu_native>
        $<TARGET_FILE_DIR:openeditroom_addon>
    COMMAND ${CMAKE_COMMAND} -E copy_directory
        "${CMAKE_CURRENT_SOURCE_DIR}/../gpu/shaders"
        "$<TARGET_FILE_DIR:openeditroom_addon>/shaders"
)

if(WIN32 AND FFMPEG_RUNTIME_DLLS)
    add_custom_command(TARGET openeditroom_addon POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            ${FFMPEG_RUNTIME_DLLS}
            $<TARGET_FILE_DIR:openeditroom_addon>
    )
endif()
