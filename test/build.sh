#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

# 在编译处模拟失败，校验 SDK 开关和 EXIT 清理，不使用本机 SDK 或签名工具。
for version in 15.4 26.0 27.1; do
  result="$(
    xcrun() {
      [[ "$*" == "--sdk macosx --show-sdk-version" ]] || exit 2
      echo "$version"
    }
    swiftc() {
      echo "$*"
      exit 42
    }
    set -- "$PWD/build/mock-$$.app"
    source desktop/build.sh
  )" && exit 1 || status=$?
  [[ "$status" == 42 ]]
  case "$version" in
    15.*) [[ "$result" != *"-D MACOS_26_SDK"* ]] ;;
    *) [[ "$result" == *"-D MACOS_26_SDK"* ]] ;;
  esac
  output="${result##* -o }"
  [[ "$output" == */context-lens-build.*/ContextLens && ! -e "${output%/*}" ]]
  echo "SDK $version 编译参数和失败清理通过"
done
