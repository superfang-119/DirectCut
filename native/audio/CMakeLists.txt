add_library(openeditroom_audio STATIC
    src/audio_mixer.cpp
    src/audio_engine.cpp
    src/audio_mastering.cpp
)

target_include_directories(openeditroom_audio PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(openeditroom_audio PUBLIC
    openeditroom_core
    miniaudio_headers
)

if(WIN32)
    target_link_libraries(openeditroom_audio PRIVATE ole32 mmdevapi avrt)
elseif(APPLE)
    target_link_libraries(openeditroom_audio PRIVATE "-framework CoreAudio" "-framework AudioToolbox" "-framework CoreFoundation")
else()
    target_link_libraries(openeditroom_audio PRIVATE pthread dl m)
endif()

if(MSVC)
    target_compile_options(openeditroom_audio PRIVATE /W4 /utf-8 /EHsc /wd4244 /wd4456)
endif()
