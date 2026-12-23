# 构建、安装与调试

## 一、构建步骤

每次构建按顺序执行：

```bash
npm install --legacy-peer-deps            # ① npm 依赖
npm run harmony:link                      # ② 自动链接三方库，生成原生包注册表
npm run harmony:codegen                   # ③ 由接口声明生成胶水代码
npm run bundle:harmony                    # ④ 生成 JS 包（hermes_bundle.hbc）
cd harmony && ohpm install --all && cd .. # ⑤ 原生依赖
npm run harmony:apply-compat              # ⑥ 应用对三方库源码的修正
# ⑦ 编译
```

脚本名以项目 `package.json` 为准。②③ 的产物不纳入版本管理，新克隆的工程必须先执行。

### JS 包不会随原生编译重新生成

鸿蒙工程的编译直接使用 `harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc`，构建日志中显示 `[bundler] skipped`。改动 JS 代码后必须重新执行第 ④ 步。

改动未生效时的检查顺序：

1. `hermes_bundle.hbc` 的修改时间是否晚于最近一次 JS 改动。
2. 安装包内的 JS 包是否与该文件一致（见下文“核对安装包”）。

显示名称、图标属于原生资源，文案属于 JS 包。修改后分别需要重新编译与重新打包。

### 命令行编译（Windows，DevEco Studio 自带工具链）

在 PowerShell 中执行。路径按 DevEco Studio 的实际安装位置调整：

```powershell
$D = 'D:\DevEco Studio'
$env:Path = "$D\tools\node;$D\tools\hvigor\bin;$D\tools\ohpm\bin;$D\sdk\default\openharmony\toolchains;" + $env:Path
$env:JAVA_HOME = "$D\jbr"
$env:DEVECO_SDK_HOME = "$D\sdk"
$env:HOS_SDK_HOME = "$D\sdk"
$env:OHOS_NDK_HOME = "$D\sdk\default\openharmony"
$env:RNOH_SKIP_CODEGEN = '1'     # 跳过构建插件内置的 codegen（已由第 ③ 步手动执行）
Set-Location <工程>\harmony
& hvigorw.bat assembleHap --mode module -p product=default -p buildMode=debug --no-daemon
```

- 只改 ArkTS 或 JS 时编译约 1–2 分钟；原生代码有变化时 10–20 分钟。
- 不执行 `hvigorw clean`。它会批量删除文件。需要清理时删除具体的中间产物目录。
- 编译收尾阶段若报 `Failed to delete the file: ...\intermediates\libs\default` 或签名步骤报 00308018，原因是构建工具的清理操作被拦截。删除日志中指出的那个中间产物目录后重新编译。
- 构建工具限制工程路径不超过 259 个字符（错误 00306001），与系统的长路径设置无关。把工程复制到短路径下。

判定编译结果以日志中的 `BUILD SUCCESSFUL` / `BUILD FAILED` 和安装包的时间戳为准。

### 产物位置

- 安装包：`harmony/entry/build/default/outputs/default/entry-default-signed.hap`
- JS 包：`harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc`

### 编译架构

在 `harmony/build-profile.json5` 中声明：

```json5
"buildOption": {
  "externalNativeOptions": {
    "abiFilters": ["arm64-v8a", "x86_64"]
  }
}
```

不声明时，IDE 按当前连接的设备决定编译哪些架构。只在真机上调试过的工程，产物中没有 x86_64 的原生库，安装到模拟器后启动即退出。

修改此项后，旧的原生构建缓存中没有新增架构的产物，需要清理原生构建缓存后重新编译。

### 云端 CI

华为官方命令行工具需要登录后下载，CI 无法自动获取。可使用社区整理的命令行工具包（如 GitHub 上的 `ErBWs/ohos-sdk`），在 workflow 中下载并缓存。

CI 的步骤与本地相同：②③④⑤⑥，然后执行 `hvigorw assembleHap`。CI 环境没有沙箱限制，可在编译前执行 clean。产物为未签名的 HAP。

## 二、签名、包名与权限

### 签名

- 调试：在 DevEco Studio 中打开 `File > Project Structure > Signing Configs`，勾选 `Automatically generate signature`。
- 签名证书与包名绑定。修改包名后重新执行自动签名。
- 发布：按华为官方流程申请证书与 Profile。

### 包名

- 包名在 `harmony/AppScope/app.json5` 中声明。
- 鸿蒙手机可以运行安卓应用。设备上已安装同包名的安卓应用时，鸿蒙版安装失败。此时为鸿蒙版使用不同的包名。

### 应用显示名与图标

- 桌面图标下的名称取自 `EntryAbility_label`（`harmony/entry/src/main/resources/base/element/string.json`）。`AppScope` 下的 `app_name` 不是桌面名称。
- 图标文件：`entry/src/main/resources/base/media/` 下的 `foreground.png`、`background.png`（分层图标）、`startIcon.png`，以及 `AppScope/resources/base/media/app_icon.png`。替换时保持与原文件相同的尺寸。

### 权限

见 `native-wiring.md` 的“权限”一节。

## 三、设备操作

以下命令中 `hdc` 位于 `<DevEco Studio>\sdk\default\openharmony\toolchains\hdc.exe`。

### 模拟器

1. 启动 hdc 服务：`hdc start`。
2. 启动模拟器：`Emulator.exe -start "<设备名>"`。`Emulator.exe` 位于 `<DevEco Studio>\tools\emulator\`。
3. 启动模拟器的进程必须持续运行。启动它的命令结束后，模拟器随之退出。由脚本启动时，把它放入持续运行的后台任务。
4. 开机约需 2 分钟。判断开机完成：

```bash
hdc shell "param get bootevent.boot.completed"     # 输出 true（末尾带空格）
```

模拟器占用约 4 GB 内存。模拟器运行期间不执行编译：内存不足时模拟器崩溃，编译进程停滞。

从自动化工具启动模拟器需要图形界面会话。无法启动时，请用户启动模拟器。

### 安装与启动

```bash
hdc list targets                                      # 已连接的设备
hdc install -r <安装包>.hap                           # 安装
hdc shell aa force-stop <包名>                        # 停止应用
hdc shell aa start -a EntryAbility -b <包名>          # 启动（设备需解锁）
hdc shell pidof <包名>                                # 进程是否存在
```

`hdc install -r` 保留应用数据。需要清空数据时先卸载应用。

## 四、调试

### 日志

```bash
hdc shell hilog -r                                        # 清空
hdc shell hilog -x | grep -E "JS exception"               # JS 异常（含堆栈）
hdc shell hilog -x | grep -E "Couldn't find|not found"    # 缺失的模块或组件
hdc shell hilog -x -P <pid>                               # 只看应用进程
```

- JS 中的 `console.log` 不写入 hilog。需要输出诊断信息时，写入界面或应用存储。
- 启动日志会被其他日志挤出缓冲区，复现问题前先清空日志。
- 崩溃日志位于 `/data/log/faultlog/faultlogger/`，文件名包含包名：

```bash
hdc shell "ls -lt /data/log/faultlog/faultlogger/ | grep <包名>"
hdc shell "cat /data/log/faultlog/faultlogger/<文件名>"
```

### 截图

```bash
hdc shell "snapshot_display -f /data/local/tmp/s.jpeg"
hdc file recv /data/local/tmp/s.jpeg <本地路径>
```

`hdc file recv` 的本地路径在 PowerShell 中执行。Git Bash 会改写以 `/` 开头的参数。

全白屏幕的截图约 60 KB。截图文件明显大于此值时，说明屏幕上有内容。

### 界面元素树

```bash
hdc shell "uitest dumpLayout -p /data/local/tmp/layout.json"
hdc shell "cat /data/local/tmp/layout.json" > layout.json
```

导出的 JSON 中每个节点包含 `attributes.type`、`attributes.text`、`attributes.bounds`（格式 `[左,上][右,下]`，单位为像素）和 `attributes.id`（RNOH 节点形如 `View(<tag>)@...`）。

用途：

- 确认屏幕上实际存在的元素及其位置，与 React 树对比。
- 查找可点击元素的坐标。点击坐标取自元素的实际 bounds，不按缩略图估算。
- 统计节点数量，作为页面是否完整显示的指标。

由 SVG 绘制的图标不会作为独立节点出现在元素树中。判断图标是否显示以截图为准。

### 点击与滑动

```bash
hdc shell "uinput -T -c <x> <y>"                                  # 点击
hdc shell "uinput -T -m <x1> <y1> <x2> <y2> <时长毫秒>"            # 滑动
hdc shell "uinput -K -d 2 -u 2"                                   # 返回键
```

模拟器屏幕左侧的一条区域被系统手势占用。从距左边缘 60 像素以内开始向右滑动会触发系统侧边栏或多任务。需要验证边缘滑动手势时，改用界面上的按钮触发同一功能，或请用户在真机上验证。

### 核对安装包

```bash
# JS 包是否为最新生成
unzip -p <安装包>.hap resources/rawfile/hermes_bundle.hbc > /tmp/in.hbc
cmp /tmp/in.hbc harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc
```

安装包内的两个文件用途不同，核对时不要混淆：

| 文件 | 内容 |
|---|---|
| `resources/rawfile/hermes_bundle.hbc` | JS 包（约 9 MB，文件头为 `c6 1f bc 03`） |
| `ets/modules.abc` | ArkTS 编译产物（文件头为 `PAND`） |

在 JS 包中查找某个标识符：

```bash
node_modules/react-native/sdks/hermesc/win64-bin/hermesc.exe -dump-bytecode <hbc文件> | grep <标识符>
```

### source map

发布包的报错堆栈是压缩后的行列号。定位源码位置时，在打包时额外输出 source map：

```bash
npx react-native bundle-harmony --dev false --js-engine hermes \
  --bundle-output /tmp/out.harmony.js --sourcemap-output /tmp/out.harmony.js.map
```

Hermes 字节码的行列号与这份未编译 JS 的行号一致。用 `source-map` 包查询对应的源码位置。解析脚本放在项目目录内运行，以便加载项目依赖的 `source-map`。

Hermes 报告的列号指向最近的外层表达式。压缩代码上结合 JS 文本判断。

### 应用内的错误记录

应用把运行期错误写入自己的存储。位置：

```
/data/app/el2/100/base/<包名>/haps/entry/preferences/
```

键值存储的文件为 XML 格式。其中的值经过 XML 转义，读取时还原 `&quot;`、`&lt;`、`&gt;`、`&amp;`。

## 五、进程与资源

编译停滞时检查编译进程：

```powershell
Get-Process -Name 'clang++','ninja','ld.lld' -ErrorAction SilentlyContinue |
  Select-Object Name, Id, CPU, StartTime
```

`ninja` 与 `clang++` 进程存在但 CPU 时间长时间不增长时，编译已停滞。结束这些进程后重新编译。两个 `ninja` 进程 CPU 时间很短属于正常情况（调度进程）。
