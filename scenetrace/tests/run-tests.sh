#!/usr/bin/env bash
# Portable model tests: no OBS or Qt installation is needed.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build_tests
"${CXX:-g++}" -std=c++17 -Wall -Wextra -Werror -pedantic ${CXXFLAGS:-} -Isrc \
  src/trace-core.cpp tests/core-test.cpp -o build_tests/trace-core-test
./build_tests/trace-core-test
