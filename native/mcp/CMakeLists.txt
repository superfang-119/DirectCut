# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

add_library(directcut_mcp STATIC
    src/mcp_schemas.cpp
    src/mcp_engine.cpp
    src/mcp_tools_timeline.cpp
    src/mcp_tools_media_ai.cpp
    src/mcp_tools_effects_export.cpp
    src/mcp_tools_v190.cpp
    src/mcp_tools_v200.cpp
    src/mcp_tools_wave5.cpp
    src/mcp_tools_wave6.cpp
    src/mcp_tools_studio_bridge.cpp
    src/mcp_timeline_blueprint.cpp
    src/mcp_script_align.cpp
    src/mcp_tools_sound_library.cpp
    src/mcp_delivery_flashcard.cpp
    src/mcp_tools_export_qa.cpp
    src/mcp_transport.cpp
)

target_include_directories(directcut_mcp PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_link_libraries(directcut_mcp PUBLIC
    directcut_core_lib
    directstudio_mcp_lib
    directcut_gpu
    directcut_media
    directcut_ai
    nlohmann_json
)

if(WIN32)
    target_link_libraries(directcut_mcp PUBLIC ws2_32 shell32 user32)
endif()

if(MSVC)
    target_compile_options(directcut_mcp PRIVATE /W4 /utf-8 /EHsc)
endif()
