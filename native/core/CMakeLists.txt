# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

add_library(directcut_core_lib STATIC
    src/room_io.cpp
    src/caption_style_v31_io.cpp
    src/capcut_import.cpp
    src/capcut_export.cpp
    src/capcut_crypto.cpp
    src/capcut_common.cpp
    src/capcut_effect_registry.cpp
    src/capcut_phase_a.cpp
    src/capcut_phase_b.cpp
    src/editor_plugin.cpp
    src/editor_model.cpp
    src/color_grade.cpp
    src/keyframes.cpp
    src/clip_motion.cpp
    src/fcpxml_exporter.cpp
    src/interchange_exporter.cpp
    src/project_health.cpp
)

target_include_directories(directcut_core_lib PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(directcut_core_lib PUBLIC nlohmann_json)

if(MSVC)
    target_compile_options(directcut_core_lib PRIVATE /W4 /utf-8 /EHsc)
else()
    target_compile_options(directcut_core_lib PRIVATE -Wall -Wextra)
endif()
