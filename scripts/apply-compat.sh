#!/usr/bin/env bash
# 把 entry/src/main/cpp/compat/oh_modules/ 下的三方库源码修正副本复制覆盖到 harmony/oh_modules 中对应的路径。
#
# 部分鸿蒙移植版的三方库自带的 C/C++ 源码在当前 RNOH 版本上无法编译，且无法通过头文件搜索路径覆盖
# （库内部用引号形式 #include 引用自己的头文件，会先命中库目录中的原文件）。修正副本按 oh_modules 中的
# 相对路径存放在 compat/oh_modules/ 下，由本脚本在 ohpm install 之后、编译之前复制过去。
# 每个修正文件的改动原因见其头部注释。
#
# 用法（在仓库根目录执行）：npm run harmony:apply-compat
# 须在 ohpm install（或用 DevEco Studio 同步依赖）之后执行；每次重新安装依赖后都需要重新执行。
set -euo pipefail

harmony_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../harmony" && pwd)"
src="$harmony_dir/entry/src/main/cpp/compat/oh_modules"
count=0

while IFS= read -r -d '' f; do
  rel="${f#"$src"/}"
  dest="$harmony_dir/oh_modules/$rel"
  if [ ! -f "$dest" ]; then
    echo "错误：compat 目标不存在，可能三方库已升级或路径已变化：$dest" >&2
    echo "请核对 $src 下的修正文件是否仍然需要。" >&2
    exit 1
  fi
  # 内容相同则不复制：无条件覆盖会刷新修正文件的时间戳，其中 7 个是 C++ 源码，
  # 会让 CMake 认为原生代码有变而重新编译 svg / safe-area 等库（一次十几分钟）。
  if cmp -s "$f" "$dest"; then
    continue
  fi
  cp "$f" "$dest"
  echo "已应用：$rel"
  count=$((count + 1))
done < <(find "$src" -type f -print0)

echo "共应用 $count 个修正文件（内容有变化的才复制）。"
