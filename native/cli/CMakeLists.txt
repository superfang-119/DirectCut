add_executable(directcut-cli
    src/main.cpp
)

target_link_libraries(directcut-cli PRIVATE
    directcut_core_lib
    directcut_gpu
    directcut_audio
    directcut_media
    directcut_ai
    directcut_mcp
)

if(MSVC)
    target_compile_options(directcut-cli PRIVATE /W4 /utf-8 /EHsc)
elseif(APPLE)
    set_target_properties(directcut-cli PROPERTIES BUILD_RPATH "@loader_path" INSTALL_RPATH "@loader_path")
elseif(UNIX)
    set_target_properties(directcut-cli PROPERTIES BUILD_RPATH "\$ORIGIN" INSTALL_RPATH "\$ORIGIN")
endif()

# Copy wgpu_native, FFmpeg LGPL DLLs, and WGSL shaders next to the binary.
add_custom_command(TARGET directcut-cli POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        $<TARGET_FILE:wgpu_native>
        $<TARGET_FILE_DIR:directcut-cli>
    COMMAND ${CMAKE_COMMAND} -E copy_directory
        "${CMAKE_CURRENT_SOURCE_DIR}/../gpu/shaders"
        "$<TARGET_FILE_DIR:directcut-cli>/shaders"
)

if(WIN32 AND FFMPEG_RUNTIME_DLLS)
    add_custom_command(TARGET directcut-cli POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            ${FFMPEG_RUNTIME_DLLS}
            $<TARGET_FILE_DIR:directcut-cli>
    )
endif()
