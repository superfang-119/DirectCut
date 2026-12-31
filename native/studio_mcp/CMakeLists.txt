# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

add_library(directstudio_mcp_lib STATIC
    src/studio_mcp_schemas.cpp
    src/studio_mcp_engine.cpp
    src/studio_mcp_byoa_drama.cpp
    src/studio_mcp_features.cpp
    src/studio_mcp_history.cpp
    src/studio_mcp_render_qa.cpp
    src/studio_mcp_transport.cpp
)

target_include_directories(directstudio_mcp_lib PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(directstudio_mcp_lib PUBLIC
    directstudio_core_lib
    nlohmann_json
)

if(WIN32)
    target_link_libraries(directstudio_mcp_lib PUBLIC
        winhttp
        ws2_32
    )
endif()

if(MSVC)
    target_compile_options(directstudio_mcp_lib PRIVATE /W4 /utf-8 /EHsc)
else()
    target_compile_options(directstudio_mcp_lib PRIVATE -Wall -Wextra)
endif()
