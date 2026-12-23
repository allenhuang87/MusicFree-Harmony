#!/usr/bin/env bash
#
# 恢复 react-native-screens 在 RNOH 运行时目录中的组件胶水代码。
#
# 背景：screens 的鸿蒙移植版是一个只有原生代码的 .har 包，没有 package.json，也就没有
# codegenConfig。react-native codegen-harmony 因此无法发现它的组件契约：它不会生成 RNS* 组件
# 文件，并且每次运行都会把运行时目录里的两个汇总文件（components/ts.ts、turboModules/ts.ts）
# 重写为不含 RNS* 的版本。结果 RNSScreen 等组件在 RNC 命名空间中不存在，ArkTS 编译报
# “Property 'RNSScreen' does not exist on type 'typeof import(...)'”。
#
# 以下步骤之后都需要重新执行本脚本：
#   - npm run harmony:link
#   - npm run harmony:codegen
#   - 未设置 RNOH_SKIP_CODEGEN=1 时的 hvigor 构建（插件会在构建前运行 codegen）
#
# 做法：RNS* 的组件与 TurboModule 定义都取自 screens 移植版自带的 generated 目录（随 .har
# 发布，任何克隆中都有，与 codegen 生成的版本仅头部注释不同）；两个汇总文件在 codegen 写出的
# 内容之后追加 RNS* 的导出行。
#
# 用法（在仓库根目录执行）：bash scripts/restore-screens-glue.sh
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
runtime_rel="oh_modules/@rnoh/react-native-openharmony/generated"
screens_rel="oh_modules/@react-native-oh-tpl/react-native-screens/src/main/ets/generated"
dst="$root/harmony/$runtime_rel"
src="$root/harmony/$screens_rel"

if [ ! -d "$dst" ]; then
  echo "错误：找不到运行时的生成目录：$dst" >&2
  echo "请先执行 npm run harmony:link。" >&2
  exit 1
fi
if [ ! -d "$src/components" ]; then
  echo "错误：找不到 screens 移植版自带的生成目录：$src" >&2
  echo "请先安装原生依赖（ohpm install）。" >&2
  exit 1
fi

# 需要补回的模块。组件汇总文件只导出组件；RNSModule 是 TurboModule，归入另一个汇总文件。
components=(
  RNSFullWindowOverlay
  RNSModalScreen
  RNSScreen
  RNSScreenContainer
  RNSScreenNavigationContainer
  RNSScreenStack
  RNSScreenStackHeaderConfig
  RNSScreenStackHeaderSubview
  RNSSearchBar
)
turbo_modules=(RNSModule)

restored=0

# 1. 复制生成文件（内容相同则跳过）。组件与 TurboModule 的定义都随 .har 发布，
#    分别位于移植版 generated 目录下的 components/ 与 turboModules/。
copy_from_har() {
  local group="$1"; shift
  local name rel
  for name in "$@"; do
    rel="$group/$name.ts"
    if [ ! -f "$src/$rel" ]; then
      echo "错误：screens 移植版中没有 $rel，它可能已升级，请核对本脚本的模块列表。" >&2
      exit 1
    fi
    if ! cmp -s "$src/$rel" "$dst/$rel"; then
      cp "$src/$rel" "$dst/$rel"
      echo "已恢复：$rel"
      restored=$((restored + 1))
    fi
  done
}
copy_from_har components "${components[@]}"
copy_from_har turboModules "${turbo_modules[@]}"

# 2. 在汇总文件末尾追加缺失的导出行（保留 codegen 已写出的其他导出）
add_exports() {
  local agg="$1"; shift
  local file="$dst/$agg/ts.ts"
  local name line
  for name in "$@"; do
    line="export * from \"./$name\""
    if ! grep -qxF "$line" "$file"; then
      # 汇总文件以换行结尾时直接追加；否则先补一个换行
      [ -n "$(tail -c 1 "$file")" ] && echo >> "$file"
      echo "$line" >> "$file"
      echo "已在 $agg/ts.ts 中追加：$line"
      restored=$((restored + 1))
    fi
  done
}
add_exports components "${components[@]}"
add_exports turboModules "${turbo_modules[@]}"

# 3. 校验：两个汇总文件引用的每个模块都能解析到真实文件
for agg in components turboModules; do
  while IFS= read -r line; do
    name="${line#*from \"./}"
    name="${name%%\"*}"
    if [ ! -f "$dst/$agg/$name.ts" ]; then
      echo "错误：$agg/ts.ts 引用的 $name.ts 不存在。" >&2
      exit 1
    fi
  done < <(grep '^export \*' "$dst/$agg/ts.ts")
done

echo "共处理 $restored 处；汇总文件引用的模块均可解析。"
