# 原生接入：三方库与 TurboModule

鸿蒙原生工程位于 `harmony/`，包含 ArkTS（界面与功能模块）和 C++（React 运行时与三方库的原生代码）两部分。

## 一、三方库的两种接入方式

| 方式 | 适用条件 | 操作 |
|---|---|---|
| 自动链接 | 移植版配置完整，包类名能被工具识别 | 运行自动链接命令 |
| 手动接入 | 自动链接识别失败 | 在四处手工登记，并加入排除列表 |

自动链接命令（项目 `package.json` 中的脚本名可能不同）：

```bash
npm run harmony:link
```

自动链接的产物 `harmony/entry/src/main/cpp/RNOHPackagesFactory.h` 不纳入版本管理。查看它可知当前有哪些库走了自动链接：

```bash
cat harmony/entry/src/main/cpp/RNOHPackagesFactory.h
```

### 改为手动接入的判据

运行自动链接并编译后，出现以下任一情况时改为手动接入：

- 生成的注册表引用了不存在的头文件或包类名。
- 编译报找不到某个库的包类。

已确认需要手动接入的原因：

1. 移植版的配置中没有声明包类名，工具按包名猜测，结果与真实类名不符。
2. ArkTS 侧与 C++ 侧的包类名不同。
3. ArkTS 包类继承自旧基类，无法进入自动生成的列表。

### 手动接入的四处登记

| 位置 | 作用 |
|---|---|
| `harmony/oh-package.json5` | 声明原生依赖（注意是 `harmony/` 下的这一份，不是 `entry/` 下的） |
| `harmony/entry/src/main/ets/PackageProvider.ets` | 登记 ArkTS 侧的包类 |
| `harmony/entry/src/main/cpp/CMakeLists.txt` | 用 `add_subdirectory` 把库的 C++ 源码加入编译，并链接到应用目标 |
| `harmony/entry/src/main/cpp/PackageProvider.cpp` | 登记 C++ 侧的包类 |

同时把该库加入自动链接排除列表。排除列表有两处，内容必须一致：

- `package.json` 中 `harmony:link` 脚本的 `--exclude-npm-packages` 参数。
- `harmony/entry/hvigorfile.ts` 中的 `excludeNpmPackages`。

只改一处时，IDE 同步与命令行构建的结果会不一致。

### 核对包类名

不按包名推断包类名。分别到库源码中核对两侧的名字。

库的源码在 `.har` 文件中，`.har` 是 gzip 压缩的 tar 包：

```bash
mkdir -p /tmp/lib && tar -xzf <库路径>/harmony/<名称>.har -C /tmp/lib
# 解包后的内容位于 /tmp/lib/package/
```

- ArkTS 包类：查看 `index.ets` 的导出，以及 `src/main/ets/` 下继承 `RNPackage` 或 `RNOHPackage` 的类。
- C++ 包类：查看 `src/main/cpp/` 下 `class XxxPackage : public Package` 所在的文件，同时记下它所在的命名空间。
- CMake 目标名：查看库的 `src/main/cpp/CMakeLists.txt` 中的 `add_library`。

已安装的依赖解包后位于 `harmony/oh_modules/<包名>/`，可直接查看。

两侧名字不同的例子（react-native-gesture-handler）：

| 侧 | 类名 |
|---|---|
| ArkTS | `ReactNativeOhTplReactNativeGestureHandlerPackage` |
| C++ | `rnoh::RnohReactNativeHarmonyGestureHandlerPackage` |
| CMake 目标 | `rnoh_gesture_handler` |

### 两侧都有包类的库

部分库在 ArkTS 侧与 C++ 侧各有一个包类，作用不同。只登记一侧时组件能创建但无法正常工作。

react-native-svg：

| 侧 | 类名 | 提供的内容 |
|---|---|---|
| ArkTS | `SvgPackage` | 3 个 TurboModule |
| C++ | `rnoh::SVGPackage` | 组件的属性绑定（`createComponentJSIBinderByName`）与组件工厂 |

只登记 ArkTS 侧时，图标组件全部不显示，日志中出现 `Couldn't find ComponentJSIBinder for: RNSVG...`，应用不报其他错误。

判断库是否有 C++ 包类：在库的 `src/main/cpp/` 下搜索 `: public Package`。有则两侧都要登记。

## 二、移植版 C++ 源码无法编译时的处理

移植版针对旧版 RNOH 编写时，部分写法在新版中不合法。

不直接修改依赖目录中的文件（重新安装依赖后修改会丢失）。做法：

1. 在工程内建立 `harmony/entry/src/main/cpp/compat/oh_modules/` 目录，目录结构镜像 `oh_modules` 中的相对路径。
2. 把修正后的文件放入对应位置，并在文件开头注释中写明修改原因。
3. 用脚本在安装原生依赖之后、编译之前，把这些文件复制覆盖到 `oh_modules` 中的对应位置。

脚本要求：

- 目标文件不存在时直接报错退出，不静默跳过。库升级后路径变化时能及时发现修正失效。
- 源文件与目标文件内容相同时不复制。无条件覆盖会刷新文件时间戳，使 CMake 认为原生代码有变化而重新编译相关库（一次十几分钟）。
- 本地构建与 CI 共用同一个脚本。

用 `target_include_directories(... BEFORE ...)` 覆盖头文件的做法有局限：库内部用引号 `#include "foo.h"` 引用自己目录下的头文件时，编译器先在当前文件所在目录查找，搜索路径不参与。这种方式只对用尖括号引用的头文件有效。`PRIVATE` 的搜索路径也不会传递给依赖该库的目标。

已确认需要修正的文件类型：

| 问题 | 原因 |
|---|---|
| `use of undeclared identifier 'NativeNodeApi'` | 使用了 `NativeNodeApi` 但没有引入声明它的头文件 |
| `unknown type name 'Float'` | 使用了未限定的类型名 |
| `butter::map` 无效 | 生成代码中的标识符在新版中应为 `std::unordered_map` |
| `adopt` 的签名不匹配 | 新版中 `ComponentDescriptor::adopt` 的参数类型已变化 |
| x86_64 链接报 `incompatible with elf_x86_64` | 库的构建脚本把搜索目录写死为 ARM64。改为按架构变量 `OHOS_ARCH` 选择目录 |

## 三、TurboModule 的三层结构

| 层 | 内容 | 位置 |
|---|---|---|
| 1 | 接口声明（TypeScript） | `src/native/specs/NativeXxx.ts` |
| 2 | ArkTS 实现 | `harmony/entry/src/main/ets/turbomodule/XxxTurboModule.ts` |
| 3 | ArkTS 工厂登记 | `harmony/entry/src/main/ets/` 下的包类（`createTurboModule` 方法） |

第 1 层经 codegen 工具生成 C++ 侧的胶水代码与名单：

```bash
npm run harmony:codegen
```

### RNOH 查找模块的顺序

1. C++ 侧按 codegen 生成的名单（`cpp/generated/RNOHGeneratedPackage.h`）创建模块对象。
2. 之后向 ArkTS 工厂请求实现。

由此得出两条规则：

- 没有接口声明的模块，ArkTS 工厂收不到请求，JS 侧抛出致命错误。
- 有接口声明但没有 ArkTS 实现的模块，同样在 JS 侧抛出致命错误。

第二条意味着 `TurboModuleRegistry.get()` 在 RNOH 上不保证返回 null。上游代码用 `get()` 获取可选模块并依赖 null 降级的写法，在 RNOH 上会导致崩溃。

### 接口声明的硬性要求

- 文件以 `TurboModuleRegistry.get<Spec>('模块名')` 结尾。不满足时 codegen 报 `Unused NativeModule spec`。
- 模块名是字符串字面量，不接受变量。
- 其他文件需要模块类型时用 `import type` 引用。运行时导入该文件的默认导出会发起原生请求。

### 可选模块的空实现

为每个有接口声明但暂不实现的模块提供 ArkTS 空实现，并在工厂中登记。空实现的约定：

- 异步方法：返回拒绝的 Promise，错误码表明不支持。
- 同步方法：不执行任何操作，返回类型要求的默认值。
- 提供 `addListener` 与 `removeListeners` 方法。

提供空实现后，JS 侧用“模块是否存在”判断功能是否可用的逻辑会得出错误的结论。同步修改这些判断，使其同时检查平台。

### 事件通知

上游按 Codegen 约定声明事件（`Native.onStateChange(cb)`）时，RNOH 0.82 的 ArkTS TurboModule 不支持该约定，对应属性为 `undefined`。

处理方式：JS 侧优先使用原方式，属性缺失时回退到 `NativeEventEmitter`。回退时：

- 事件名去掉 `on` 前缀。
- ArkTS 实现提供 `addListener` 与 `removeListeners`（内容可为空）。

## 四、核对命令

```bash
# C++ 侧名单中是否包含某模块
grep -c '"NativeXxx"' harmony/entry/src/main/cpp/generated/RNOHGeneratedPackage.h

# ArkTS 侧生成的接口
ls harmony/entry/src/main/ets/codegen/generated/turboModules/

# ArkTS 工厂中的登记
grep -n 'createTurboModule' harmony/entry/src/main/ets/*.ets
```

实现类名与模块名可能不同（例如模块 `MusicFreeKv` 的实现类是 `KvTurboModule`），检索时同时检查两者。

用 `scripts/check_turbo_modules.py` 一次核对全部模块的三层。

## 五、权限

鸿蒙权限分为 normal、system_basic、system_core 三个级别。普通应用只能在 `module.json5` 中声明 normal 级别（或经 ACL 开放的）权限。

声明了更高级别的权限时，运行期不会拒绝授权，而是安装直接失败（错误码 9568289，日志为 `grant request permissions failed`）。

参照安卓权限添加鸿蒙权限时先核对级别。例如 `ohos.permission.FILE_ACCESS_MANAGER` 是 system_basic 级别，普通应用不能声明。
