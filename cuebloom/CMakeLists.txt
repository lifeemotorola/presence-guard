cmake_minimum_required(VERSION 3.28...3.30)
include("${CMAKE_CURRENT_SOURCE_DIR}/cmake/common/bootstrap.cmake" NO_POLICY_SCOPE)
project(${_name} VERSION ${_version})

option(ENABLE_FRONTEND_API "Use OBS frontend API" ON)
option(ENABLE_QT "Use Qt" ON)
include(compilerconfig)
include(defaults)
include(helpers)

find_package(libobs REQUIRED)
find_package(obs-frontend-api REQUIRED)
find_package(Qt6 REQUIRED COMPONENTS Core Widgets)
add_library(${CMAKE_PROJECT_NAME} MODULE)
target_include_directories(${CMAKE_PROJECT_NAME} PRIVATE src)
target_link_libraries(${CMAKE_PROJECT_NAME} PRIVATE OBS::libobs OBS::obs-frontend-api Qt6::Core Qt6::Widgets)
target_compile_features(${CMAKE_PROJECT_NAME} PRIVATE cxx_std_17)
if(MSVC)
  target_compile_options(${CMAKE_PROJECT_NAME} PRIVATE /utf-8)
endif()
target_sources(
  ${CMAKE_PROJECT_NAME}
  PRIVATE
    src/plugin-main.cpp
    src/rundown.cpp
    src/rundown.hpp
    src/storage.cpp
    src/storage.hpp
    src/cue-dock.cpp
    src/cue-dock.hpp
)
set_target_properties_plugin(${CMAKE_PROJECT_NAME} PROPERTIES OUTPUT_NAME ${_name})

option(BUILD_CUEBLOOM_TESTS "Build UI tests and test-only real OBS driver" OFF)
if(BUILD_CUEBLOOM_TESTS)
  add_executable(cuebloom-ui-tests tests/ui-tests.cpp src/rundown.cpp src/storage.cpp src/cue-dock.cpp)
  target_include_directories(cuebloom-ui-tests PRIVATE src)
  target_compile_features(cuebloom-ui-tests PRIVATE cxx_std_17)
  target_link_libraries(cuebloom-ui-tests PRIVATE Qt6::Core Qt6::Widgets)
  if(MSVC)
    target_compile_options(cuebloom-ui-tests PRIVATE /utf-8)
  endif()
  add_library(obs-cuebloom-test-driver MODULE tests/real-obs-driver.cpp)
  target_link_libraries(obs-cuebloom-test-driver PRIVATE OBS::libobs OBS::obs-frontend-api Qt6::Core Qt6::Widgets)
  target_compile_features(obs-cuebloom-test-driver PRIVATE cxx_std_17)
  if(MSVC)
    target_compile_options(obs-cuebloom-test-driver PRIVATE /utf-8)
  endif()
  set_target_properties(obs-cuebloom-test-driver PROPERTIES PREFIX "")
endif()
