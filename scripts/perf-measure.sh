#!/usr/bin/env bash
#
# 在真机上测量已安装的「我的音乐」（鸿蒙版）的性能：冷启动耗时、内存占用、包体积。
#
# 用法（在仓库根目录执行）：
#   bash scripts/perf-measure.sh              # 使用默认 HAP 路径，测量 3 轮
#   bash scripts/perf-measure.sh <hap路径> 5   # 指定 HAP，测量 5 轮
#   ROUNDS=3 bash scripts/perf-measure.sh --no-install   # 只测已装的包，不重新安装
#
# 测什么、怎么测：
#   - 冷启动耗时：强停 → 启动 → 从设备日志取两个时间戳之差。
#     起点 RNAbility created（原生 Ability 创建），终点 JS_BUNDLE_EXECUTION_FINISH（JS 包执行完毕）。
#     两个时间戳都来自设备日志，用手机自己的时钟，不受电脑与手机时钟差的影响。
#   - 内存：启动稳定后与播放中各采样多次，取中位数。单次读数波动可达十几 MB，单样本不可信。
#   - 包体积：直接读 HAP 文件大小。
#
# 依赖：hdc（DevEco Studio 自带）。路径可用环境变量 HDC 覆盖。
set -euo pipefail

# ---------- 参数 ----------
HAP=""
ROUNDS="${ROUNDS:-3}"
DO_INSTALL=1
for arg in "$@"; do
  case "$arg" in
    --no-install) DO_INSTALL=0 ;;
    [0-9]*) ROUNDS="$arg" ;;
    *) HAP="$arg" ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HAP="${HAP:-$ROOT/harmony/entry/build/default/outputs/default/entry-default-signed.hap}"

# 包名与 Ability 名以工程配置为准（AppScope/app.json5、entry/src/main/module.json5），不写死在逻辑里
BUNDLE="$(grep -oE '"bundleName"\s*:\s*"[^"]+"' "$ROOT/harmony/AppScope/app.json5" | head -1 | sed -E 's/.*"([^"]+)"$/\1/')"
ABILITY="$(grep -B2 -A2 '"srcEntry"' "$ROOT/harmony/entry/src/main/module.json5" | grep -oE '"name"\s*:\s*"[^"]+"' | head -1 | sed -E 's/.*"([^"]+)"$/\1/')"
if [ -z "$BUNDLE" ] || [ -z "$ABILITY" ]; then
  echo "错误：无法从工程配置中读出 bundleName 或 Ability 名" >&2
  exit 1
fi

# ---------- hdc ----------
if [ -n "${HDC:-}" ]; then
  :
elif command -v hdc >/dev/null 2>&1; then
  HDC="hdc"
else
  for candidate in "/d/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe" \
                   "${DEVECO_SDK_HOME:-/nonexistent}/default/openharmony/toolchains/hdc.exe" \
                   "/c/Program Files/Huawei/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe"; do
    if [ -x "$candidate" ]; then HDC="$candidate"; break; fi
  done
fi
if [ -z "${HDC:-}" ] || [ ! -x "$HDC" ]; then
  echo "错误：找不到 hdc，请用环境变量 HDC 指定路径" >&2
  exit 1
fi

# Git Bash 会把 /data/... 这类路径转成 Windows 路径，hdc 命令里要禁止这个转换
shell() { MSYS_NO_PATHCONV=1 "$HDC" shell "$@" 2>/dev/null; }

echo "hdc       : $HDC"
echo "包名      : $BUNDLE"
echo "Ability   : $ABILITY"
echo "HAP       : $HAP"
echo

# ---------- 设备与安装 ----------
TARGETS="$(MSYS_NO_PATHCONV=1 "$HDC" list targets 2>/dev/null | grep -v '^\[Empty\]' | grep -v '^\s*$' | wc -l | tr -d ' ')"
if [ "$TARGETS" != "1" ]; then
  echo "错误：需要且只能有 1 台设备连接，当前检测到 $TARGETS 台" >&2
  exit 1
fi
echo "设备      : $(MSYS_NO_PATHCONV=1 "$HDC" list targets 2>/dev/null | head -1 | tr -d '\r')"

if [ "$DO_INSTALL" = "1" ]; then
  if [ ! -f "$HAP" ]; then
    echo "错误：找不到 HAP：$HAP" >&2
    echo "先构建，或用 --no-install 只测已安装的包" >&2
    exit 1
  fi
  # hdc 把绝对路径与当前目录拼接，这里切到 HAP 所在目录用相对路径
  HAP_DIR="$(dirname "$HAP")"; HAP_NAME="$(basename "$HAP")"
  echo -n "安装      : "
  (cd "$HAP_DIR" && MSYS_NO_PATHCONV=1 "$HDC" install "$HAP_NAME" 2>&1 | grep -oE 'install bundle successfully|\[Fail\].*' | head -1)
fi

# ---------- 工具函数 ----------
# 设备日志的时间戳（hilog 的第 2 个字段）格式为 HH:MM:SS.mmm，转成毫秒便于相减
ts_to_ms() {
  local t="$1" h m s ms
  h="$(echo "$t" | cut -c1-2)"; m="$(echo "$t" | cut -c4-5)"
  s="$(echo "$t" | cut -c7-8)"; ms="$(echo "$t" | cut -c10-12)"
  echo $(( (10#$h * 3600 + 10#$m * 60 + 10#$s) * 1000 + 10#$ms ))
}
median() { printf '%s\n' "$@" | sort -n | awk '{a[NR]=$1} END{print (NR%2) ? a[(NR+1)/2] : int((a[NR/2]+a[NR/2+1])/2)}'; }
mem_total_kb() { shell "hidumper --mem $1" | grep -E '^\s*Total\s+[0-9]' | head -1 | awk '{print $2}' || echo 0; }
app_pid() { shell "pidof $BUNDLE" | tr -d '\r\n ' || true; }

# ---------- 包信息 ----------
echo
echo "===== 包信息 ====="
HAP_SIZE_MB="$( [ -f "$HAP" ] && awk -v b="$(stat -c%s "$HAP")" 'BEGIN{printf "%.1f", b/1048576}' || echo "?")"
echo "HAP 体积  : ${HAP_SIZE_MB:-?} MB"
echo "已装版本  : $(shell "bm dump -n $BUNDLE" | grep -oE '"versionName"\s*:\s*"[^"]+"' | head -1 | sed -E 's/.*"([^"]+)"$/\1/')"
echo "系统版本  : $(shell "param get const.product.software.version" | tr -d '\r')"
echo "API 版本  : $(shell "param get const.ohos.apiversion" | tr -d '\r')"

# ---------- 冷启动耗时 ----------
echo
echo "===== 冷启动耗时（$ROUNDS 轮）====="
echo "测量区间：RNAbility created → JS_BUNDLE_EXECUTION_FINISH（设备日志时间戳）"
STARTS=()
for i in $(seq 1 "$ROUNDS"); do
  shell "aa force-stop $BUNDLE" >/dev/null || true
  sleep 3   # 等进程完全退出与系统回收，保证每轮都是冷启动
  shell "hilog -r" >/dev/null 2>&1 || true
  shell "aa start -a $ABILITY -b $BUNDLE" >/dev/null
  # 轮询等待终点信号，最多 30 秒。grep 没匹配到会返回非零，必须兜底，否则 set -e 会终止脚本
  END_TS=""
  for _ in $(seq 1 60); do
    END_TS="$(shell "hilog -x" | grep 'JS_BUNDLE_EXECUTION_FINISH' | head -1 | awk '{print $2}' || true)"
    [ -n "$END_TS" ] && break
    sleep 0.5
  done
  START_TS="$(shell "hilog -x" | grep 'RNAbility created' | head -1 | awk '{print $2}' || true)"
  if [ -z "$START_TS" ] || [ -z "$END_TS" ]; then
    echo "第 $i 轮：未捕获到启动信号，跳过"
    continue
  fi
  MS=$(( $(ts_to_ms "$END_TS") - $(ts_to_ms "$START_TS") ))
  STARTS+=("$MS")
  echo "第 $i 轮：${MS} ms"
done
if [ "${#STARTS[@]}" -gt 0 ]; then
  echo "中位数   : $(median "${STARTS[@]}") ms（最小 $(printf '%s\n' "${STARTS[@]}" | sort -n | head -1)，最大 $(printf '%s\n' "${STARTS[@]}" | sort -n | tail -1)）"
fi

# ---------- 内存 ----------
echo
echo "===== 内存占用（每项采样 3 次取中位数）====="
sleep 8   # 等启动后的初始化稳定
PID="$(app_pid)"
if [ -z "$PID" ]; then
  echo "警告：应用进程不存在，跳过内存测量"
else
  IDLE=()
  for _ in 1 2 3; do IDLE+=("$(mem_total_kb "$PID")"); sleep 2; done
  echo "启动空闲  : $(median "${IDLE[@]}") kB（约 $(( $(median "${IDLE[@]}") / 1024 )) MB）"

  # 点一次播放键进入播放状态（坐标对应底部播放条右侧的播放按钮，1216x2688 分辨率）
  shell "uinput -T -c 975 2496" >/dev/null 2>&1 || true
  sleep 15  # 等解码器、音频会话、歌词都进入稳定状态
  PID="$(app_pid)"   # 进程可能已被系统重建
  if [ -n "$PID" ]; then
    PLAY=()
    for _ in 1 2 3; do PLAY+=("$(mem_total_kb "$PID")"); sleep 2; done
    echo "播放中    : $(median "${PLAY[@]}") kB（约 $(( $(median "${PLAY[@]}") / 1024 )) MB）"
  else
    echo "播放中    : 进程不存在，跳过"
  fi
fi

echo
echo "测量完成。注意：内存单次读数波动可达十几 MB，请以中位数为准，并保持对比双方测量条件一致。"
