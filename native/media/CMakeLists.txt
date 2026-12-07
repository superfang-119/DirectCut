add_library(openeditroom_media STATIC
    src/media_probe.cpp
    src/hw_decoder.cpp
    src/scrub_cache.cpp
    src/text_renderer.cpp
    src/media_exporter.cpp
)

target_include_directories(openeditroom_media PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(openeditroom_media PUBLIC
    openeditroom_core
    openeditroom_gpu
    openeditroom_audio
    ffmpeg_libs
)

if(WIN32)
    target_link_libraries(openeditroom_media PRIVATE gdiplus)
elseif(APPLE)
    target_link_libraries(openeditroom_media PRIVATE "-framework CoreText" "-framework CoreGraphics" "-framework CoreFoundation")
else()
    find_package(Freetype QUIET)
    if(Freetype_FOUND)
        target_link_libraries(openeditroom_media PRIVATE Freetype::Freetype)
        target_compile_definitions(openeditroom_media PRIVATE OPENEDITROOM_HAS_FREETYPE=1)
    endif()
endif()

if(MSVC)
    target_compile_options(openeditroom_media PRIVATE /W4 /utf-8 /EHsc /wd4244)
else()
    target_compile_options(openeditroom_media PRIVATE -Wall -Wextra)
endif()
