#!/usr/bin/env bash
# Portable rundown model tests; no OBS or Qt installation required.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build_tests
"${CXX:-g++}" -std=c++17 -Wall -Wextra -Werror -pedantic ${CXXFLAGS:-} -Isrc \
  src/rundown.cpp tests/rundown-test.cpp -o build_tests/rundown-test
./build_tests/rundown-test
