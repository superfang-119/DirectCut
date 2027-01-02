# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

add_library(directcut_media STATIC
    src/media_probe.cpp
    src/hw_decoder.cpp
    src/scrub_cache.cpp
    src/proxy_manager.cpp
    src/text_renderer.cpp
    src/shape_renderer.cpp
    src/ffmpeg_filter.cpp
    src/ffmpeg_ass_and_staging.cpp
    src/media_exporter.cpp
    src/export_qa.cpp
    src/export_qa_v31.cpp
    src/safe_zone_overlay.cpp
)

target_include_directories(directcut_media PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(directcut_media PUBLIC
    directcut_core_lib
    directcut_gpu
    directcut_audio
    ffmpeg_libs
)

if(WIN32)
    target_link_libraries(directcut_media PRIVATE gdiplus d2d1 dwrite windowscodecs)
elseif(APPLE)
    target_link_libraries(directcut_media PRIVATE "-framework CoreText" "-framework CoreGraphics" "-framework CoreFoundation")
else()
    find_package(Freetype QUIET)
    if(Freetype_FOUND)
        target_link_libraries(directcut_media PRIVATE Freetype::Freetype)
        target_compile_definitions(directcut_media PRIVATE DIRECTCUT_HAS_FREETYPE=1)
    endif()
endif()

if(MSVC)
    target_compile_options(directcut_media PRIVATE /W4 /utf-8 /EHsc /wd4244)
else()
    target_compile_options(directcut_media PRIVATE -Wall -Wextra)
endif()
