# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
cmake_minimum_required(VERSION 3.22.1)
project(noobot_android LANGUAGES C CXX)
add_library(noobot_pty SHARED terminal_pty.cpp)
set(BUILD_TESTING OFF CACHE BOOL "Disable upstream test targets")
set(BUILD_SHARED_LIBS OFF)
add_subdirectory("${NOOBOT_BORINGSSL}" boring EXCLUDE_FROM_ALL)
add_library(noobot_adb_pairing SHARED pairing.cpp)
target_link_libraries(noobot_adb_pairing PRIVATE crypto)
target_compile_options(noobot_adb_pairing PRIVATE -fvisibility=hidden)
target_link_options(noobot_adb_pairing PRIVATE -Wl,--exclude-libs,ALL -Wl,--gc-sections)
if(NOT NOOBOT_OUTPUT_ROOT)
    message(FATAL_ERROR "Missing NOOBOT_OUTPUT_ROOT")
endif()
set(NOOBOT_OUTPUT "${NOOBOT_OUTPUT_ROOT}/${CMAKE_BUILD_TYPE}/${ANDROID_ABI}")

if(NOT DEFINED NOOBOT_NODE_RUNTIME_ROOT OR NOT EXISTS "${NOOBOT_NODE_RUNTIME_ROOT}/include/node/node_api.h")
    message(FATAL_ERROR "Set NOOBOT_ANDROID_RUNTIME_HOME to a Node Android runtime containing include/node/node_api.h and arm64-v8a/libnode.so")
endif()

set(NOOBOT_ABI_ROOT "${NOOBOT_NODE_RUNTIME_ROOT}/arm64-v8a")
if(NOT EXISTS "${NOOBOT_ABI_ROOT}/libnode.so")
    message(FATAL_ERROR "Missing ${NOOBOT_ABI_ROOT}/libnode.so")
endif()

add_library(node SHARED IMPORTED GLOBAL)
set_target_properties(node PROPERTIES IMPORTED_LOCATION "${NOOBOT_ABI_ROOT}/libnode.so")

add_library(noobot_bridge SHARED "${CMAKE_CURRENT_LIST_DIR}/bridge.c")
target_link_libraries(noobot_bridge PRIVATE node android log)
set_target_properties(noobot_bridge PROPERTIES OUTPUT_NAME bridge)

add_executable(noobot_node "${CMAKE_CURRENT_LIST_DIR}/node-cli.c")
target_link_libraries(noobot_node PRIVATE node android log)
set_target_properties(noobot_node PROPERTIES
    OUTPUT_NAME "libnoobot_node.so"
    RUNTIME_OUTPUT_DIRECTORY "${NOOBOT_OUTPUT}"
)

add_library(noobot_publish MODULE "${CMAKE_CURRENT_LIST_DIR}/publish.c")
target_include_directories(noobot_publish PRIVATE "${NOOBOT_NODE_RUNTIME_ROOT}/include/node")
target_link_libraries(noobot_publish PRIVATE node)
set_target_properties(noobot_publish PROPERTIES
    PREFIX ""
    OUTPUT_NAME "publish"
    SUFFIX ".node"
    LIBRARY_OUTPUT_DIRECTORY "${NOOBOT_OUTPUT}"
)
