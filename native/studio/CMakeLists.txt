# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

find_program(NODE_EXECUTABLE NAMES node node.exe REQUIRED)
set(HISTORY_EXAMPLE_JSON "${CMAKE_SOURCE_DIR}/../apps/desktop/src/shared/historyFilmExample.json")
set(HISTORY_EXAMPLE_SCRIPT "${CMAKE_SOURCE_DIR}/../scripts/codegen-history-example.mjs")
set(HISTORY_EXAMPLE_HEADER "${CMAKE_CURRENT_BINARY_DIR}/generated/history_film_example.hpp")
add_custom_command(
    OUTPUT "${HISTORY_EXAMPLE_HEADER}"
    COMMAND "${NODE_EXECUTABLE}" "${HISTORY_EXAMPLE_SCRIPT}" --output "${HISTORY_EXAMPLE_HEADER}"
    DEPENDS "${HISTORY_EXAMPLE_JSON}" "${HISTORY_EXAMPLE_SCRIPT}"
    VERBATIM
)
add_custom_target(directstudio_history_example_header DEPENDS "${HISTORY_EXAMPLE_HEADER}")

add_library(directstudio_core_lib STATIC
    src/studio_types.cpp
    src/studio_model.cpp
    src/prompt_compiler.cpp
    src/studio_audit.cpp
    src/studio_templates.cpp
    src/studio_features.cpp
    src/studio_canvas_audit.cpp
    src/studio_character_consistency.cpp
    src/character_identity_audit.cpp
    src/studio_script_breakdown.cpp
    src/studio_history_film.cpp
    src/studio_extensions.cpp
    src/studio_providers.cpp
    src/studio_series_bible.cpp
    src/take_ranker.cpp
    src/blocking_and_sizzle.cpp
    src/kitty_preview.cpp
    src/tela_runtime.cpp
    src/directcut_bridge.cpp
)

add_dependencies(directstudio_core_lib directstudio_history_example_header)

target_include_directories(directstudio_core_lib
    PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include"
    PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated"
)

target_link_libraries(directstudio_core_lib PUBLIC
    directcut_core_lib
    directcut_ai
    nlohmann_json
)

if(WIN32)
    target_link_libraries(directstudio_core_lib PUBLIC
        winhttp
        ws2_32
    )
endif()

if(MSVC)
    target_compile_options(directstudio_core_lib PRIVATE /W4 /utf-8 /EHsc)
else()
    target_compile_options(directstudio_core_lib PRIVATE -Wall -Wextra)
endif()
