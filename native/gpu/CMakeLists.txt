add_library(openeditroom_gpu STATIC
    src/wgpu_compositor.cpp
    src/shared_frame_ring.cpp
)

target_include_directories(openeditroom_gpu PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

target_link_libraries(openeditroom_gpu PUBLIC
    openeditroom_core
    wgpu_native
)

if(UNIX AND NOT APPLE)
    target_link_libraries(openeditroom_gpu PRIVATE rt ${CMAKE_DL_LIBS})
elseif(APPLE)
    target_link_libraries(openeditroom_gpu PRIVATE ${CMAKE_DL_LIBS})
endif()

if(MSVC)
    target_compile_options(openeditroom_gpu PRIVATE /W4 /utf-8 /EHsc)
else()
    target_compile_options(openeditroom_gpu PRIVATE -Wall -Wextra)
endif()
