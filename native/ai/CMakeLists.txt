add_library(openeditroom_ai STATIC
    src/beat_and_quality.cpp
    src/media_intelligence.cpp
    src/model_registry.cpp
    src/onnx_runtime_runner.cpp
    src/magic_fastpath.cpp
    src/silence_cutter.cpp
)

target_include_directories(openeditroom_ai PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_link_libraries(openeditroom_ai PUBLIC
    openeditroom_core
    openeditroom_media
    ffmpeg_libs
    nlohmann_json
)

if(MSVC)
    target_compile_options(openeditroom_ai PRIVATE /W4 /utf-8 /EHsc)
endif()
