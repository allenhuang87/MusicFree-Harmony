#!/usr/bin/env bash
#
# 一键构建鸿蒙 HAP，并可选安装到已连接的设备。
#
# 用法（在仓库根目录执行）：
#   bash scripts/build-harmony.sh                   # 构建 release
#   bash scripts/build-harmony.sh debug             # 构建 debug
#   bash scripts/build-harmony.sh release install   # 构建并安装
#   bash scripts/build-harmony.sh codegen           # 只重新生成胶水代码，不构建
#
# 胶水代码（TurboModule 与组件的 ArkTS / C++ 声明）是生成产物，不入库。
#   - 改动了 src/native/specs 下的 TurboModule 声明后，执行一次 `codegen`：
#     它先生成 TurboModule 胶水，再补回被覆盖的 react-native-screens 组件胶水。
#     screens 的鸿蒙移植版没有 codegen 配置，每次 codegen 都会把它自带的胶水覆盖掉，
#     不补回会编译报 "Property 'RNSScreen' does not exist"。
#   - 平时构建不需要重新生成，直接构建即可。
#   构建时 hvigor 插件不会自动运行 codegen（见 harmony/entry/hvigorfile.ts），
#   所以 DevEco Studio 与本脚本的行为一致。
#
# 产物：harmony/entry/build/default/outputs/default/entry-default-signed.hap
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODE="release"
DO_INSTALL=0
DO_CODEGEN_ONLY=0
for arg in "$@"; do
  case "$arg" in
    debug|release) MODE="$arg" ;;
    install) DO_INSTALL=1 ;;
    codegen) DO_CODEGEN_ONLY=1 ;;
    *) echo "未知参数：$arg（可用：debug | release | install | codegen）" >&2; exit 1 ;;
  esac
done

# ---------- 定位 DevEco Studio 的工具链 ----------
DEVECO="${DEVECO_STUDIO_HOME:-}"
if [ -z "$DEVECO" ]; then
  for c in "/d/DevEco Studio" "/c/Program Files/Huawei/DevEco Studio" "${DEVECO_SDK_HOME:-/nonexistent}/.."; do
    [ -x "$c/tools/hvigor/bin/hvigorw" ] && DEVECO="$c" && break
  done
fi
if [ -z "$DEVECO" ] || [ ! -x "$DEVECO/tools/hvigor/bin/hvigorw" ]; then
  echo "错误：找不到 DevEco Studio，请用环境变量 DEVECO_STUDIO_HOME 指定安装目录" >&2
  exit 1
fi
export PATH="$DEVECO/tools/node/bin:$DEVECO/tools/hvigor/bin:$DEVECO/jbr/bin:$PATH"
export JAVA_HOME="$(cd "$DEVECO/jbr" && pwd -W 2>/dev/null || echo "$DEVECO/jbr")"
export DEVECO_SDK_HOME="$(cd "$DEVECO/sdk" && pwd -W 2>/dev/null || echo "$DEVECO/sdk")"
HDC="$DEVECO/sdk/default/openharmony/toolchains/hdc.exe"
HAP="$ROOT/harmony/entry/build/default/outputs/default/entry-default-signed.hap"
BUILD_LOG="$ROOT/.build-out.txt"

# ---------- 可选：重新生成胶水代码 ----------
if [ "$DO_CODEGEN_ONLY" = "1" ]; then
  echo "==> 生成 TurboModule 胶水代码"
  npm run harmony:codegen --silent 2>&1 | grep -E 'Generated|rror' | tail -1
  echo "==> 补回 react-native-screens 的组件胶水"
  npm run harmony:restore-screens-glue --silent 2>&1 | grep -E '共处理|错误' | tail -1
  echo "==> 完成"
  exit 0
fi

echo "==> 构建：mode=$MODE install=$DO_INSTALL"
echo "    DevEco Studio: $DEVECO"

# ---------- 1. 胶水代码是否存在 ----------
# 首次克隆、或清理过生成目录时，TurboModule 胶水可能不存在，编译会报找不到模块
GLUE_DIR="$ROOT/harmony/entry/src/main/ets/codegen/generated/turboModules"
if [ ! -f "$GLUE_DIR/ts.ts" ]; then
  echo "==> 胶水代码不存在，先生成"
  npm run harmony:codegen --silent 2>&1 | grep -E 'Generated|rror' | tail -1
  npm run harmony:restore-screens-glue --silent 2>&1 | grep -E '共处理|错误' | tail -1
fi

# ---------- 1.5 打包 JS ----------
# hvigor 只编译原生代码，不会重新打包 JS。HAP 里的 JS 包（hermes_bundle.hbc）是 bundle:harmony 的产物，
# 不先打包的话，JS 侧的改动不会进入 HAP，装到手机上的仍是旧的 JS
echo "==> 打包 JS"
BUNDLE="$ROOT/harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc"
BUNDLE_BEFORE="$(stat -c %Y "$BUNDLE" 2>/dev/null || echo 0)"
npm run bundle:harmony --silent > "$ROOT/.bundle-out.txt" 2>&1 || true
if ! grep -q 'Created' "$ROOT/.bundle-out.txt"; then
  echo "JS 打包失败，错误摘要（完整日志见 $ROOT/.bundle-out.txt）：" >&2
  grep -iE 'error|rror:' "$ROOT/.bundle-out.txt" | grep -v 'warning:' | head -5 | cut -c1-200 >&2
  exit 1
fi
BUNDLE_AFTER="$(stat -c %Y "$BUNDLE" 2>/dev/null || echo 0)"
if [ "$BUNDLE_AFTER" -le "$BUNDLE_BEFORE" ]; then
  echo "错误：JS 打包报告成功，但 hermes_bundle.hbc 没有重新生成（$BUNDLE）" >&2
  exit 1
fi
echo "    JS 包：$(date -d @"$BUNDLE_AFTER" '+%H:%M:%S') 生成"

# ---------- 2. hvigor 构建 ----------
# 记下构建前的产物时间：构建报告成功时，要确认签名包确实是这一次生成的
BEFORE="$(stat -c %Y "$HAP" 2>/dev/null || echo 0)"

echo "==> hvigor 构建（$MODE）"
cd "$ROOT/harmony"
hvigorw assembleHap --mode module -p product=default -p buildMode="$MODE" --no-daemon > "$BUILD_LOG" 2>&1 || true
grep -E 'BUILD (SUCCESSFUL|FAILED)' "$BUILD_LOG" | tail -1
if ! grep -q 'BUILD SUCCESSFUL' "$BUILD_LOG"; then
  echo "构建失败，错误摘要（完整日志见 $BUILD_LOG）：" >&2
  grep -E 'Error Message|ERROR: Failed|SAFE_DELETE_BULK_CONFIRM_REQUIRED' "$BUILD_LOG" | head -4 | cut -c1-220 >&2
  exit 1
fi
AFTER="$(stat -c %Y "$HAP" 2>/dev/null || echo 0)"
if [ "$AFTER" -le "$BEFORE" ]; then
  echo "错误：构建报告成功，但签名包没有重新生成（$HAP）" >&2
  echo "可能是签名阶段没有执行；完整日志见 $BUILD_LOG" >&2
  exit 1
fi
echo "    产物：$HAP（$(awk -v b="$(stat -c%s "$HAP")" 'BEGIN{printf "%.1f", b/1048576}') MB）"
# 构建日志保留到下次构建时覆盖，不在这里删除：
# 某些环境（如由 AI 助手代为执行时）对文件删除有数量限制，删除动作本身会失败并中断后续的安装步骤
echo "    日志：$BUILD_LOG（JS 打包日志见 $ROOT/.bundle-out.txt）"

# ---------- 3. 安装 ----------
if [ "$DO_INSTALL" = "1" ]; then
  echo "==> 安装到设备"
  (cd "$(dirname "$HAP")" && MSYS_NO_PATHCONV=1 "$HDC" install "$(basename "$HAP")" 2>&1 | grep -oE 'install bundle successfully|\[Fail\].*' | head -1)
else
  echo "==> 跳过安装（需要时加 install 参数）"
fi
echo "==> 完成"
