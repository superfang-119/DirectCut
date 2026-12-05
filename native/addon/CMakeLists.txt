# Built via cmake-js when OPENEDITROOM_BUILD_ADDON=ON
add_library(openeditroom_addon SHARED
    src/addon.cpp
    ${CMAKE_JS_SRC}
)

set_target_properties(openeditroom_addon PROPERTIES
    PREFIX ""
    SUFFIX ".node"
    OUTPUT_NAME "openeditroom_core"
)

target_include_directories(openeditroom_addon PRIVATE
    ${CMAKE_JS_INC}
)

target_compile_definitions(openeditroom_addon PRIVATE NAPI_VERSION=8)

target_link_libraries(openeditroom_addon PRIVATE
    ${CMAKE_JS_LIB}
    openeditroom_core
    openeditroom_gpu
)

if(MSVC)
    target_compile_options(openeditroom_addon PRIVATE /W4 /utf-8 /EHsc)
endif()
