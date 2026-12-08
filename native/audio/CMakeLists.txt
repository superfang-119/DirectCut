add_library(directcut_audio STATIC
    src/audio_mixer.cpp
    src/audio_engine.cpp
    src/audio_mastering.cpp
)

target_include_directories(directcut_audio PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(directcut_audio PUBLIC
    directcut_core_lib
    miniaudio_headers
)

if(WIN32)
    target_link_libraries(directcut_audio PRIVATE ole32 mmdevapi avrt)
elseif(APPLE)
    target_link_libraries(directcut_audio PRIVATE "-framework CoreAudio" "-framework AudioToolbox" "-framework CoreFoundation")
else()
    target_link_libraries(directcut_audio PRIVATE pthread dl m)
endif()

if(MSVC)
    target_compile_options(directcut_audio PRIVATE /W4 /utf-8 /EHsc /wd4244 /wd4456)
endif()
