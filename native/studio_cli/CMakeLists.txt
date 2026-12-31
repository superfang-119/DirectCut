# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

add_executable(directstudio-cli
    src/main.cpp
)

target_link_libraries(directstudio-cli PRIVATE
    directstudio_core_lib
    directstudio_mcp_lib
)

if(MSVC)
    target_compile_options(directstudio-cli PRIVATE /W4 /utf-8 /EHsc)
elseif(APPLE)
    set_target_properties(directstudio-cli PROPERTIES BUILD_RPATH "@loader_path" INSTALL_RPATH "@loader_path")
elseif(UNIX)
    set_target_properties(directstudio-cli PROPERTIES BUILD_RPATH "\$ORIGIN" INSTALL_RPATH "\$ORIGIN")
endif()

add_custom_command(TARGET directstudio-cli POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        $<TARGET_FILE:wgpu_native>
        $<TARGET_FILE_DIR:directstudio-cli>
    COMMAND ${CMAKE_COMMAND} -E copy_directory
        "${CMAKE_CURRENT_SOURCE_DIR}/../gpu/shaders"
        "$<TARGET_FILE_DIR:directstudio-cli>/shaders"
)

if(WIN32 AND FFMPEG_RUNTIME_DLLS)
    add_custom_command(TARGET directstudio-cli POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            ${FFMPEG_RUNTIME_DLLS}
            $<TARGET_FILE_DIR:directstudio-cli>
    )
endif()
