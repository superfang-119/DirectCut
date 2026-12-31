# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

add_library(directcut_ai STATIC
    src/beat_and_quality.cpp
    src/identity_metrics.cpp
    src/media_intelligence.cpp
    src/model_registry.cpp
    src/onnx_runtime_runner.cpp
    src/sherpa_asr.cpp
    src/magic_fastpath.cpp
    src/silence_cutter.cpp
    src/speaker_identity.cpp
    src/script_transcript_edit.cpp
    src/vision_multicam.cpp
    src/video_enhance_stabilize.cpp
    src/spleeter_separator.cpp
    src/neural_tts.cpp
    src/slimsam_segmenter.cpp
)

target_include_directories(directcut_ai PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_include_directories(directcut_ai PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/../../third_party/sherpa-onnx/include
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
