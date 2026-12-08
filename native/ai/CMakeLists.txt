add_library(directcut_ai STATIC
    src/beat_and_quality.cpp
    src/media_intelligence.cpp
    src/model_registry.cpp
    src/onnx_runtime_runner.cpp
    src/magic_fastpath.cpp
    src/silence_cutter.cpp
    src/script_transcript_edit.cpp
    src/vision_multicam.cpp
)

target_include_directories(directcut_ai PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_link_libraries(directcut_ai PUBLIC
    directcut_core_lib
    directcut_media
    ffmpeg_libs
    nlohmann_json
)

if(MSVC)
    target_compile_options(directcut_ai PRIVATE /W4 /utf-8 /EHsc)
endif()
