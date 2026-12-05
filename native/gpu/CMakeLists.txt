add_library(openeditroom_gpu STATIC
    src/wgpu_compositor.cpp
)

target_include_directories(openeditroom_gpu PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(openeditroom_gpu PUBLIC
    openeditroom_core
    wgpu_native
)

if(MSVC)
    target_compile_options(openeditroom_gpu PRIVATE /W4 /utf-8 /EHsc)
else()
    target_compile_options(openeditroom_gpu PRIVATE -Wall -Wextra)
endif()
