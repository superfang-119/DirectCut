add_library(openeditroom_core STATIC
    src/room_io.cpp
    src/editor_model.cpp
    src/color_grade.cpp
    src/fcpxml_exporter.cpp
    src/project_health.cpp
)

target_include_directories(openeditroom_core PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(openeditroom_core PUBLIC nlohmann_json)

if(MSVC)
    target_compile_options(openeditroom_core PRIVATE /W4 /utf-8 /EHsc)
else()
    target_compile_options(openeditroom_core PRIVATE -Wall -Wextra)
endif()
