add_library(directcut_core_lib STATIC
    src/room_io.cpp
    src/editor_model.cpp
    src/color_grade.cpp
    src/keyframes.cpp
    src/fcpxml_exporter.cpp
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
