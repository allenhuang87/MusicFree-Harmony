# React Native 应用移植鸿蒙：从 MusicFree 移植总结出的操作指南

> 本文基于把开源音乐应用 MusicFree（React Native 0.88）移植到 HarmonyOS 的完整过程整理。  
> 文中的版本号、命令、报错信息均来自实际操作记录，可作为其他 React Native 应用移植鸿蒙时的操作参考。  
> 整理日期：2026-12-23。鸿蒙生态的库版本迭代较快，动手前请以当时的最新版本为准。

---

## 一、结论先行

**React Native 应用可以移植到鸿蒙，而且业务代码基本不用重写。** 移植的核心是替换“地基”：把 React Native 的运行时换成鸿蒙版（RNOH），把依赖的三方库换成鸿蒙移植版，把 Android/iOS 原生模块用 ArkTS 重写。

移植 MusicFree 的工作量分布大致如下：

| 部分      | 工作内容                          | 占比（估） |
| ------- | ----------------------------- | ----- |
| JS 层适配  | 处理鸿蒙上没有的库、降级的 API 版本          | 约 30% |
| 原生模块重写  | 用 ArkTS 实现原有 Android/iOS 原生模块 | 约 40% |
| 原生工程与构建 | 建工程、接入三方库、编译、签名、云端 CI         | 约 15% |
| 运行期问题排查 | 白屏、崩溃、组件不显示等                  | 约 15% |

有三个认识决定了移植能否顺利进行，建议在动手前先理解：

1. **版本基线由三方库决定，而不是由框架决定。** 能用哪个版本的 React Native，取决于你需要的三方库的鸿蒙移植版支持到哪一版。
2. **三方库要分三类处理。** 有鸿蒙移植版的、没有移植版需要替代的、既有 JS 又有原生代码且需要手工接入的。分类清楚了，工作量才估得准。
3. **“能编译”和“能运行”之间还有一段距离。** 我们遇到的大部分难题（白屏、图标不显示、抽屉打不开）都出现在编译通过之后。

---

## 二、移植前：先做可行性评估

动手之前花半天做评估，可以避免走进死胡同。评估要回答三个问题。

### 2.1 应用依赖的库，在鸿蒙上有没有替代

把 `package.json` 的依赖逐个分类：

| 类别           | 说明               | 处理方式             | MusicFree 中的例子                            |
| ------------ | ---------------- | ---------------- | ----------------------------------------- |
| A. 纯 JS 库    | 不含原生代码           | 直接可用             | react-navigation、jotai、zustand            |
| B. 有鸿蒙移植版    | 社区已适配            | 安装“附加包”，JS 代码不改  | svg、screens、reanimated、gesture-handler、fs |
| C. 没有移植版     | 原生部分无法使用         | 找替代实现，或自己写，或降级功能 | mmkv、netinfo、skia、Expo 系列                 |
| D. 应用自己的原生模块 | Android/iOS 原生代码 | 用 ArkTS 重写       | 音频引擎、下载、媒体库                               |

查询某个库有没有鸿蒙移植版，在 npm 上搜索 `@react-native-oh-tpl/<原包名>` 或 `@react-native-ohos/<原包名>`。也可以用下面这条命令直接查：

```bash
npm view @react-native-oh-tpl/react-native-svg version
```

**移植版是“附加包”，不是“替换包”。** 它需要和原包同时安装：JS 代码仍然来自原包，移植版只提供鸿蒙上的原生实现。移植版的 `peerDependencies` 会声明它配套的原包版本，**这个版本就是你应该使用的版本**：

```bash
# 查看移植版配套的原包版本（以自己实际安装的版本为准，不要照搬别人的输出）
npm view @react-native-ohos/react-native-reanimated@<版本> peerDependencies
```

> 注意：移植版更新后，它配套的原包版本也会变化。同名的库，不同版本的移植版可能要求不同的 React Native 版本，所以版本要成组地确定。

### 2.2 应用的原生模块有多少、哪些是必需的

React Native 应用调用原生能力都集中在少数几个文件里。找到它们，逐个判断“启动是否必需”：

```bash
# 找出所有原生模块的声明文件
find src -path "*native/specs*" -name "*.ts"

# 区分“必需”和“可选”：getEnforcing 取不到会崩溃，get 取不到返回 null
grep -rn "getEnforcing" src/native/specs
grep -rn "TurboModuleRegistry.get(" src/native/specs
```

把原生模块分成两批：**启动和核心功能必需的**（必须实现），以及**周边功能用到的**（可以先提供空实现，后续再补）。MusicFree 的 13 个原生模块中，启动必需的只有 5 个，在线播放相关的也只在这 5 个之内，其余 8 个都推迟了。

### 2.3 用哪个版本的 React Native

这一点在 2.1 的基础上确定：

1. 列出 B 类依赖（有鸿蒙移植版的库）。
2. 查每个移植版支持的 React Native 版本范围。移植版安装后，包的根目录下有一个 `compatibility.json`，列出了它支持的 React Native 版本：

```bash
# 查看已安装的移植版支持哪些 React Native 版本
cat node_modules/@react-native-ohos/react-native-reanimated/compatibility.json
```

1. 取所有库支持范围的**交集**，再选 RNOH 支持该版本的版本。

以 MusicFree 为例：上游使用 React Native 0.88.1，但 Reanimated 等库的鸿蒙移植版最高支持到 0.82 版本线，所以最终基线定为 **React Native 0.82.1 + RNOH 0.82.36**，并把上游代码降级到这个版本。

> **经验**：如果交集为空（某个必需的库没有支持任何可用版本的移植版），就需要先考虑替代方案，或者评估自己写原生实现的工作量。

---

## 三、分阶段操作步骤

### 阶段 1：搭建工程

**建议独立建工程，不要在原 Android/iOS 工程里改。** MusicFree-Harmony 是一个独立的仓库，上游代码零改动，这样以后可以持续合并上游的更新。

```bash
# 1. 克隆原项目到新目录
git clone <原项目地址> MyApp-Harmony && cd MyApp-Harmony

# 2. 安装 RNOH 运行时和命令行工具（版本见 2.3）
npm install @react-native-oh/react-native-harmony@<版本> --legacy-peer-deps
npm install -D @react-native-oh/react-native-harmony-cli@<版本> --legacy-peer-deps

# 3. 新建鸿蒙原生工程（在当前目录下创建 harmony/）
npx rnoh-cli init -v <版本>
```

`init` 命令的 `-v` 参数指定 RNOH 的版本，`-t` 参数可以指定其他的模板包。它是**新建**一个工程：对已有的项目，一种做法是先在一个空目录里执行，再把生成的 `harmony/` 目录复制到自己的项目中，并根据应用修改包名、应用名称和图标。

安装依赖时通常要加 `--legacy-peer-deps`，因为移植版和原包之间、各导航库之间的 peer 声明经常有冲突。

需要留意的几个命名：

| 用途       | 包名                                              | 说明                 |
| -------- | ----------------------------------------------- | ------------------ |
| RNOH 运行时 | `@react-native-oh/react-native-harmony`         | React Native 的鸿蒙实现 |
| 命令行工具    | `@react-native-oh/react-native-harmony-cli`     | 命令为 `rnoh-cli`     |
| 社区移植版    | `@react-native-oh-tpl/*`、`@react-native-ohos/*` | 两种前缀都存在            |

npm 上的 `react-native-harmony-cli` 是一个防抢注的占位包，不要安装。

### 阶段 2：JS 层适配

这一阶段的目标是：**让类型检查和单元测试通过**。这是成本最低的验证手段，大部分适配问题在这一步就能暴露。

**（1）处理没有移植版的库**

对于被业务代码直接引用、或被其他三方库间接引用的库，用“包名映射”的方式替换：在打包配置里把原包名指向替代实现，业务代码一行不改。

```js
// metro.config.js
const PACKAGE_ALIASES = {
    // 原包名: 替代实现的路径
    'react-native-mmkv': './src/infra/kv/index',
    '@react-native-community/netinfo': './src/infra/netinfo/index',
};
```

映射需要在多处保持一致，只改一处会出现“开发正常、测试报错”之类的问题：

| 配置文件                                  | 作用                                |
| ------------------------------------- | --------------------------------- |
| `metro.config.js`                     | 打包时生效                             |
| `babel.config.js`（module-resolver 插件） | 类型检查、Jest 转换时生效                   |
| `tsconfig.json`（`paths`）              | 编辑器与类型检查识别路径                      |
| `jest.config.js`（`moduleNameMapper`）  | 单元测试生效（Jest 不读取 tsconfig 的 paths） |

替代实现的接口要与原库一致，这样其他依赖它的三方库也能正常工作。例如 `@tanstack/query-core` 内部会引用 netinfo，如果只改自己的代码而不做映射，这个库就会在启动时崩溃。

**（2）处理 API 版本差异**

上游代码如果用了较新版本库的 API，而鸿蒙移植版只支持较旧的版本，就需要写一个兼容层。先降级依赖，再补齐缺失的 API：

```bash
# 例：Gesture Handler 上游用 3.x，鸿蒙移植版配套的是 2.14.1
npm install react-native-gesture-handler@2.14.1 --legacy-peer-deps
```

然后用旧版 API 实现新版才有的接口，集中放在一个文件里（如 `src/infra/gestureCompat.ts`）。

> **踩坑：改名不等于改用法。** Reanimated 4 的 `scheduleOnRN(fn, args)` 是直接执行的；Reanimated 3 的 `runOnJS(fn)` **只返回一个函数**，必须写成 `runOnJS(fn)(args)`。批量替换时只改了名字，结果 20 处调用静默失效，不报错但功能全丢了。替换 API 后一定要跑单元测试。

**（3）平台判断**

|                                              |           |           |                                                                 |
| -------------------------------------------- | --------- | --------- | --------------------------------------------------------------- |
| React Native 的类型定义里 `Platform.OS` 只有 \`'ios' | 'android' | 'windows' | 'web'`，直接写 `Platform.OS === 'harmony'\` 类型检查会报错。建议在项目里统一封装一个常量： |

```ts
// src/infra/device.ts
export const os = Platform.OS as string;  // 在鸿蒙上实际值为 'harmony'
export const isHarmony = os === 'harmony';
```

**（4）验证**

```bash
npx tsc --noEmit     # 类型检查，目标 0 错误
npm test             # 单元测试
```

### 阶段 3：接入有原生代码的三方库

JS 层通过之后，接下来让这些库的原生部分在鸿蒙工程里可用。鸿蒙移植版分为两种接入方式：

| 接入方式 | 条件                    | 需要做的事                        |
| ---- | --------------------- | ---------------------------- |
| 自动链接 | 移植版的配置完整、包类名能被工具正确识别  | 运行 `npm run harmony:link` 即可 |
| 手动接入 | 自动链接识别失败（配置缺失或包类名对不上） | 在 4 处手工登记                    |

**判断方法**：运行自动链接后编译，如果报“找不到某个包的头文件”或“未定义的包类名”，说明这个库需要手动接入。

**手动接入需要同步修改 4 处**（以 react-native-screens 为例）：

| 位置                                               | 作用             |
| ------------------------------------------------ | -------------- |
| `harmony/oh-package.json5`                       | 声明原生依赖         |
| `harmony/entry/src/main/ets/PackageProvider.ets` | 登记 ArkTS 侧的包类  |
| `harmony/entry/src/main/cpp/CMakeLists.txt`      | 把库的 C++ 源码加入编译 |
| `harmony/entry/src/main/cpp/PackageProvider.cpp` | 登记 C++ 侧的包类    |

同时要把这个库加入自动链接的排除列表，这个列表有两处，必须保持一致：

- `package.json` 中 `harmony:link` 脚本的 `--exclude-npm-packages` 参数
- `harmony/entry/hvigorfile.ts` 中的 `excludeNpmPackages`

**为什么有的库必须手动接入**，我们遇到了三种情况：

1. **配置里没有写包类名**，工具只能按包名去猜，猜出来的名字和库里真实的名字不一致（react-native-screens）。
2. **ArkTS 侧和 C++ 侧的包类名不同**，容易把一侧的名字误用到另一侧（react-native-gesture-handler：ArkTS 侧叫 `ReactNativeOhTplReactNativeGestureHandlerPackage`，C++ 侧叫 `RnohReactNativeHarmonyGestureHandlerPackage`）。
3. **ArkTS 包类继承的是旧基类**，无法进入自动生成的列表（react-native-gesture-handler）。

手动接入时，两个名字都要到库的源码里核对，不要凭包名推断。库的源码在 `.har` 文件里，它其实是一个压缩包：

```bash
# 解包查看 .har 中的源码
tar -xzf node_modules/@react-native-oh-tpl/react-native-screens/harmony/screens.har -C /tmp/screens
# ArkTS 包类：查看 index.ets 的导出
# C++ 包类：查看 src/main/cpp/ 下 "class XxxPackage : public Package" 所在的文件和命名空间
```

> **踩坑：有些库需要两侧都登记。** react-native-svg 在 ArkTS 侧和 C++ 侧各有一个包类，作用不同：ArkTS 侧只提供功能模块，**组件的属性定义和组件工厂在 C++ 侧**。如果只登记 ArkTS 一侧，图标组件能创建但拿不到属性，结果是**所有图标都不显示**，而应用不报任何错。日志里的线索是 `Couldn't find ComponentJSIBinder for: RNSVG...`。

### 阶段 4：重写应用自己的原生模块

这一步是工作量的主体。React Native 用 **TurboModule** 机制调用原生代码，在鸿蒙上一个模块要可用，需要**三层齐全**：

| 层           | 内容                  | 位置                                                         |
| ----------- | ------------------- | ---------------------------------------------------------- |
| 1. 接口声明     | 用 TypeScript 写的模块契约 | `src/native/specs/NativeXxx.ts`                            |
| 2. ArkTS 实现 | 用 ArkTS 写的功能实现      | `harmony/entry/src/main/ets/turbomodule/XxxTurboModule.ts` |
| 3. 工厂登记     | 在 ArkTS 的包类里按名字返回实现 | `harmony/entry/src/main/ets/MusicFreePackage.ets`          |

其中第 1 层会由工具（codegen）自动生成 C++ 侧的胶水代码。

**操作步骤：**

```bash
# 1. 编写接口声明 src/native/specs/NativeXxx.ts
# 2. 根据声明生成胶水代码
npm run harmony:codegen
# 3. 编写 ArkTS 实现，并在包类中登记
```

**接口声明的两条硬性规定**（由 codegen 工具强制要求）：

- 文件必须以 `TurboModuleRegistry.get<Spec>('模块名')` 结尾。
- 模块名必须是**字符串字面量**，不能是变量。

**为什么三层缺一不可**：RNOH 查找模块时，先根据接口声明生成的名单在 C++ 侧创建对象，**然后**才去问 ArkTS 工厂。没有接口声明的模块，ArkTS 工厂永远收不到请求，JS 侧直接抛出致命错误。

> **重要规律：可选模块也必须有实现。** 很多项目用 `TurboModuleRegistry.get()` 获取“可选”模块，取不到就当 null 处理。这在 iOS/Android 上成立，**在 RNOH 上不成立**：只要模块有接口声明，C++ 侧就认识这个名字，此时如果 ArkTS 侧给不出实现，取模块时就会崩溃，`get()` 来不及返回 null。
>
> 所以 `src/native/specs` 里的**每一个**模块都必须有 ArkTS 实现。暂时不想实现的模块，提供一个空实现即可（异步方法返回“不支持”，同步方法什么都不做）。

**核对三层是否齐全**，可以用下面的命令：

```bash
# C++ 侧的名单（由 codegen 生成）
grep -c '"NativeXxx"' harmony/entry/src/main/cpp/generated/RNOHGeneratedPackage.h
# ArkTS 侧的接口
ls harmony/entry/src/main/ets/codegen/generated/turboModules/
# ArkTS 工厂里的登记
grep -c 'XxxTurboModule' harmony/entry/src/main/ets/MusicFreePackage.ets
```

**事件通知的写法有差异。** 上游如果使用 `module.onXxx(callback)` 这种写法接收原生事件，在 RNOH 0.82 上不可用，要改为 `NativeEventEmitter`，并在 ArkTS 实现里提供 `addListener` / `removeListeners` 两个方法（空实现即可）。

**用 ArkTS 写原生实现时**，有几条与 TypeScript 不同的限制，提前了解可以少走弯路：

| 限制                      | 说明                | 做法                         |
| ----------------------- | ----------------- | -------------------------- |
| `.ts` 文件不能引用 `.ets` 文件  | 反向可以              | 不含界面语法的工具类用 `.ts`          |
| 赋给变量的函数必须写返回类型          | `(x) => {...}` 报错 | 写成 `(x: T): void => {...}` |
| 不允许交叉类型断言               | `x as A & B` 报错   | 定义子类 `class X extends A`   |
| `import type` 引入的只能当类型用 | 取其中的常量会报错         | 需要常量时用普通 `import`          |
| 界面构建函数里不能访问实例成员         | 报错                | 改用传参                       |

### 阶段 5：编译、签名与安装

**（1）每次构建的完整步骤**

```bash
# ① 安装 npm 依赖
npm install --legacy-peer-deps

# ② 自动链接三方库，生成原生包注册表
npm run harmony:link

# ③ 生成原生模块的胶水代码
npm run harmony:codegen

# ④ 生成 JS 包
npm run bundle:harmony

# ⑤ 安装原生依赖
cd harmony && ohpm install --all && cd ..

# ⑥ 应用对三方库源码的修正（如有）
npm run harmony:apply-compat

# ⑦ 编译（用 DevEco Studio 打开 harmony/ 目录编译，或使用命令行）
```

其中 ②③ 生成的文件不纳入版本管理，**新克隆的仓库必须先执行这两步**，否则原生工程无法编译。

> **最重要的提醒：鸿蒙工程编译时不会重新打包 JS。** 第 ⑦ 步直接使用第 ④ 步产出的 `hermes_bundle.hbc`。**改了任何 JS 代码，都必须重新执行 `npm run bundle:harmony`**，否则装到设备上的还是旧代码。我们在排查问题时曾在这个环节浪费了大量时间：改了代码、重新编译、安装，结果问题依旧——因为设备上运行的始终是一天前的 JS。
>
> 同理，应用的显示名称和图标属于原生资源，文案属于 JS 包，两者修改后分别需要重新编译和重新打包。

**（2）模拟器需要额外一种架构**

DevEco Studio 默认根据当前连接的设备决定编译哪些 CPU 架构。如果一直在真机上调试，产物里就只有 ARM 架构，装到模拟器上会启动即退出，报 `libRNOHApp is undefined`。在 `harmony/build-profile.json5` 中明确写上两种架构：

```json5
"buildOption": {
  "externalNativeOptions": {
    "abiFilters": ["arm64-v8a", "x86_64"]
  }
}
```

修改后需要在 DevEco Studio 中执行一次 **Build > Clean Project**，清除旧的原生构建缓存。

**（3）签名**

- 调试用自动签名即可：DevEco Studio 中 **File > Project Structure > Signing Configs**，勾选 **Automatically generate signature**，登录华为账号。
- **签名证书与包名绑定。** 修改包名后必须重新做一次自动签名，否则安装失败。
- 发布到应用市场需要申请正式的证书和 Profile，流程以华为官方文档为准。

**（4）包名、应用名与权限**

- 鸿蒙手机可以运行安卓应用。如果用户的手机上已经装了安卓版，**鸿蒙版要使用不同的包名**，否则会冲突。
- 鸿蒙的权限分为三个级别，普通应用只能在 `module.json5` 中声明 `normal` 级别的权限。声明了更高级别的权限（例如 `ohos.permission.FILE_ACCESS_MANAGER`）**不会在运行时被拒绝，而是导致安装直接失败**，报错码 9568289。添加权限前先核对级别。
- **桌面图标下显示的应用名**取自 `harmony/entry/src/main/resources/base/element/string.json` 中的 `EntryAbility_label`。`AppScope` 下的 `app_name` 看起来像是应用名，但它不是桌面名称，只改它不会生效。


**（5）安装与启动**

```bash
hdc install -r <包名>.hap                       # 安装
hdc shell aa start -a EntryAbility -b <包名>    # 启动（设备需处于解锁状态）
```

**（6）长路径问题**

Windows 上构建工具对工程路径长度有限制（不超过 259 个字符）。如果工程放在很深的目录下，编译会报错 00306001，且与系统的长路径设置无关。**把工程放在尽量短的路径下**，例如 `D:\myapp`。

### 阶段 6：在设备上调试

**（1）常用命令**

```bash
hdc list targets                                # 查看已连接的设备
hdc shell hilog -r                               # 清空日志
hdc shell hilog -x | grep -E "JS exception"      # 查看日志（JS 异常）
hdc shell uitest dumpLayout -p /data/local/tmp/layout.json   # 导出屏幕上的元素树
hdc file recv /data/local/tmp/layout.json ./     # 取回文件（建议在 PowerShell 中执行）
hdc shell snapshot_display -f /data/local/tmp/s.jpeg         # 截屏
```

崩溃日志在设备的 `/data/log/faultlog/faultlogger/` 目录下，文件名包含应用包名。

> **提示**：JS 中的 `console.log` 输出**不会**出现在设备日志里。需要输出诊断信息时，可以把它写入界面上（例如显示一个错误页）或保存到应用的存储中。

**（2）排查“界面不对”问题的顺序**

编译通过、应用能启动之后，最常遇到的是各种显示问题。推荐按下面的顺序排查，每一步都有明确的判据：

| 步骤 | 做什么         | 判断                                             |
| -- | ----------- | ---------------------------------------------- |
| 1  | 截屏看画面       | 是空白、部分缺失，还是显示了错误页                              |
| 2  | 导出元素树       | 屏幕上实际有哪些元素、在什么位置                               |
| 3  | 查日志中的报错     | `JS exception`、`Couldn't find ...`、`not found` |
| 4  | 确认设备上的代码是新的 | 核对安装包里的 JS 包是否为最新生成                            |

第 4 步经常被忽略。确认方法：

```bash
# 安装包里的 JS 包与最新生成的文件是否一致
unzip -p app.hap resources/rawfile/hermes_bundle.hbc > /tmp/in.hap.hbc
cmp /tmp/in.hap.hbc harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc
```

**（3）定位 JS 报错的位置**

Release 包里的报错堆栈是压缩后的行列号，需要对照 source map 才能知道对应源码的哪一行：

```bash
# 打包时额外输出 source map
npx react-native bundle-harmony --dev false --js-engine hermes \
  --bundle-output /tmp/out.harmony.js --sourcemap-output /tmp/out.harmony.js.map
```

然后用 source map 库查询行列号对应的源码位置。

**（4）应用自己记录的错误**

如果应用有全局的错误处理（例如显示“应用遇到了问题”的页面），它通常会把错误详情保存下来。这些记录比日志更完整，包含出错的组件调用链。它们存放在应用的私有目录下：

```
/data/app/el2/100/base/<包名>/haps/entry/preferences/
```

把文件取回本地查看。需要注意两点：这类文件是 XML 格式，其中的引号等字符是转义过的；堆栈里与出错位置相邻的组件名，不一定是出错的那个组件，要以还原后的源码位置为准。

---

## 四、运行期问题排查实录

这一节记录移植过程中实际遇到的问题、现象和解决办法，按“现象 → 原因 → 解决”的格式整理，方便遇到类似问题时对照。

### 4.1 启动失败类

**问题 1：安装失败，报错 9568289**

- **现象**：`hdc install` 失败，日志显示 `grant request permissions failed`。
- **原因**：`module.json5` 中声明了 `ohos.permission.FILE_ACCESS_MANAGER`，这是系统级权限，普通应用声明它会导致安装失败。
- **解决**：删除该权限声明。该权限是参照安卓的“所有文件访问”添加的，实际代码中并未使用。

**问题 2：启动后提示找不到原生模块**

- **现象**：界面显示 `Couldn't find Turbo Module on the ArkTs side, name: 'MusicFreeKv'`。
- **原因**：这个模块是后来手工添加的，没有写接口声明。没有接口声明，RNOH 就不会把请求转给 ArkTS 侧。
- **解决**：补上 `src/native/specs/NativeKv.ts`，并重新生成胶水代码。

**问题 3：启动时提示找不到可选模块**

- **现象**：`Couldn't find Turbo Module on the ArkTs side, name: 'NativeAppWidget'`。
- **原因**：应用用“可选”的方式获取这个模块，原本预期取不到就跳过。但 RNOH 上，只要模块有接口声明，取不到实现就会崩溃。
- **解决**：为所有有接口声明的模块提供 ArkTS 实现，暂不实现的提供空实现。同时修改 JS 侧的“是否支持”判断，避免空实现被误认为功能可用。

**问题 4：应用启动后直接退出**

- **现象**：在模拟器上启动后立即退出，崩溃日志为 `Couldn't create bindings between ETS and CPP. libRNOHApp is undefined`。
- **原因**：安装包里只有 ARM 架构的原生库，没有模拟器需要的 x86_64 架构。
- **解决**：在 `build-profile.json5` 的 `abiFilters` 中加入 `"x86_64"`，清理后重新编译。

### 4.2 界面显示类

**问题 5：整屏空白**

这是排查时间最长的一个问题，先后排除了六七种猜测，最后定位到两个原因。

- **现象**：应用不报错、稳定运行，但整屏空白。
- **原因一**：导航库在特定条件下不渲染页面容器。应用的首页使用了沉浸式状态栏，而库中有一个判断“顶部安全区不为 0 才渲染”的逻辑，在这种条件下永远不成立。
- **解决一**：修正该判断，始终渲染页面容器。
- **原因二**：导航库 4.x 版本新增了一个组件，但鸿蒙移植版的组件注册表里漏了它。查不到注册信息，这个组件就永远不会被创建，页面内容无处显示。
- **解决二**：在注册表中补上该组件。
- **定位方法**：对比“React 认为界面上有什么”和“屏幕上实际有什么”。导出元素树后发现页面容器下面是空的，再逐个确认各组件是否被创建，最终发现有一个组件“创建请求发出了，但初始化从未执行”。

> **教训**：排查显示问题时，**先测量，再下结论**。我们曾根据现象推测是“容器尺寸为 0”，改了几轮都不见效，实际测量后发现尺寸完全正常。花十分钟加一条诊断日志，往往比凭推测改一小时代码更有效。

**问题 6：所有图标都不显示**

- **现象**：界面上的图标全是空白，按钮还在原来的位置、也能点击，只是看不见。插件管理页的“添加”按钮因此“消失”了。
- **原因**：react-native-svg 需要在 ArkTS 和 C++ 两侧各登记一个包类，之前只登记了 ArkTS 一侧。组件能创建，但拿不到属性，无法绘制。
- **解决**：在 `PackageProvider.cpp` 中补上 C++ 侧的登记。
- **线索**：日志中有 `Couldn't find ComponentJSIBinder for: RNSVGSvgView`、`RNSVGPath` 等条目。

**问题 7：抽屉菜单打不开**

- **现象**：点击菜单按钮可以打开抽屉，但从屏幕边缘滑动没有反应。
- **原因**：实现抽屉的库（react-native-drawer-layout）为不同平台提供了不同的实现，安卓和 iOS 使用真正的手势库，**其他平台使用一个空实现**。鸿蒙不属于这两种平台，所以落到了空实现上。
- **解决**：在打包配置中，把这个空实现替换为安卓使用的那个实现。

### 4.3 文件与存储类

这一组问题很有代表性：它们在模拟器上完全没有出现，应用能启动、界面正常，直到在真机上使用“安装插件”这个功能时才暴露出来。而且三个问题叠在一起，表象完全相同。

**问题 8：安装插件时提示“无效的插件文件”**

这是排查时间最长的一个问题。插件地址本身是有效的，手机网络也正常，但无论从网络安装还是从本地文件安装，都报同一个错误。

- **现象**：插件管理页点击“添加”，安装失败，提示“无效的插件文件”。
- **排查过程**：应用的错误提示把多种失败原因都归为“无效”，从界面无法判断是哪一步出了问题。于是在安装流程的各个环节加入记录，在真机上逐段测量，得到下面的事实：
  1. 网络下载正常：拿到了完整的插件源码，49 万多字符。
  2. 插件编译正常：成功识别出平台名、版本号和 14 项功能。
  3. 把源码保存成文件时失败。
- **原因**：应用的文件根目录取到的是一个**空字符串**。取路径的代码是针对早期版本的鸿蒙文件库写的，而这段时间里该库更新了访问原生模块的方式，旧写法取不到值。根目录为空，插件目录就变成了 `/plugins`——这是系统的根目录，应用无权在其中创建文件夹，保存自然失败。
- **解决**：改用文件库当前版本直接导出的目录常量。
- **教训**：应用在沙箱内的读写本来就不需要申请权限，所以这不是权限问题。判断方法是看应用写过哪些文件：通过系统接口保存的配置都成功了，而所有“写成文件”的操作全部失败——问题在文件写入这一环，而不是权限。

**问题 9：文件选择器里看不到任何文件**

- **现象**：选择“从本地文件安装”后，系统文件选择器显示“没有文件”，即使手机上确实有插件文件。
- **原因**：安卓和鸿蒙对“文件类型”参数的理解不同。应用传的是 MIME 类型（如 `application/json`、“不限类型”），而鸿蒙的文件选择器把这个参数当作**文件后缀名**来匹配，结果没有任何文件能匹配上。
- **解决**：在应用调用选择器的地方，把 MIME 类型转换成文件后缀名；不限制类型时，不传这个参数。

**问题 10：选中文件后应用报错**

- **现象**：在文件选择器里选中插件文件并确认后，应用顶部出现红色报错条。
- **原因**：读取文件的流程用到了一个“按需加载”的模块，它平时不会被加载。这个模块里有一行代码使用了安卓/iOS 特有的事件订阅写法，在鸿蒙上不可用。应用平时运行正常，是因为一直没有用到这个模块；选中文件后它第一次被加载，错误随即出现。
- **定位方法**：红色报错条里的位置是压缩后代码的行列号。用 source map 把它还原为源码位置，再对照压缩代码的原文确认。
- **解决**：把这行代码改为“优先使用原写法，不支持时改用另一种事件订阅方式”。项目的音频模块早先已经用同样的方式处理过，但这个模块被遗漏了。
- **教训**：同一类问题往往分散在多个模块里，修好一处不代表全部解决。修复后应该在全项目搜索相同的写法，逐个确认。

### 4.4 交互与手势类

**问题 11：操作时偶尔跳到错误页**

- **现象**：应用偶尔显示“应用遇到了问题”，错误为 `TypeError: undefined is not a function`。冷启动有时正常，有时出错。
- **原因**：手势库（react-native-gesture-handler）中的一段代码，从 React Native 的渲染器模块中直接读取一个函数。这种写法在安卓和 iOS 上可行，但在鸿蒙的打包配置下读到的是 `undefined`。
- **解决**：在打包配置中，把这一个文件替换为返回空值的安全实现。这段代码只用于开发期的一项检查，不影响手势功能。

### 4.5 版本与依赖类

**问题 12：顶部出现红色报错条**

- **现象**：应用顶部显示开发期的红色报错条，错误为 `right operand of 'in' is not an object`。
- **原因**：实际包含两个独立的问题。其一，React 与 React Native 的渲染器版本不一致（React 19.3.0，渲染器 19.1.1）。其二，导航库要求 `react-native-screens` 4.0 以上，而项目使用的是 3.34。
- **解决**：把 React 的版本改为与渲染器一致（19.1.1）；把 screens 升级到 4.8.0，并使用配套的鸿蒙移植版 4.8.1-rc.3。

### 4.6 编译与构建类

**问题 13：三方库的 C++ 源码编译失败**

- **现象**：react-native-svg、react-native-safe-area-context 的源码报编译错误，如 `use of undeclared identifier`、`unknown type name 'Float'`。
- **原因**：这些移植版是针对旧版 RNOH 编写的，部分写法在新版中不合法。
- **解决**：把修改后的文件副本放在工程自己的目录下，写一个脚本在安装依赖之后覆盖过去。不要直接修改依赖目录里的文件，因为重新安装依赖后修改会丢失。

**问题 14：模拟器架构下链接失败**

- **现象**：为 x86_64 架构编译时，链接器报 `incompatible with elf_x86_64`。
- **原因**：react-native-svg 的构建脚本里，库的搜索路径写死成了 ARM 架构的目录。
- **解决**：改为根据当前编译的架构选择对应的目录。构建工具提供的架构变量名是 `OHOS_ARCH`。

---

## 五、经验总结

回顾整个过程，有以下几条经验对其他移植项目同样适用。

**1. 先评估，再动手。** 花半天把依赖分类清楚，就能知道工作量在哪里、有没有走不通的风险。

**2. 用类型检查和单元测试驱动 JS 层适配。** 这一步成本低、反馈快，能发现大部分 API 不兼容的问题。

**3. 优先让应用启动起来。** 原生模块先保证“启动必需”的那些，其余的用空实现占位。应用能跑起来之后，再逐个补全功能，每一步都能看到进展。

**4. 给三方库的问题准备两种处理手段。** JS 层面的问题，用打包配置做“包名映射”或“单文件替换”，不改库的文件；C++ 源码的问题，用“修正副本 + 覆盖脚本”。两种方式都把修改保存在自己的工程里，重新安装依赖也不会丢失。

**5. 确认设备上运行的是新代码。** 改完代码后，先确认 JS 包已重新生成、安装包里的是最新版本，再去分析问题。

**6. 排查问题先测量，再推测。** 加日志、导出元素树、对比版本，用事实缩小范围。凭现象直接猜测原因，很容易在错误的方向上耗费时间。

**7. 改动要保留记录。** 每一处对三方库的修正，都在文件开头写清楚“为什么改、依据是什么”。移植周期长，过后很容易忘记当时的原因，甚至被过时的注释误导（问题 6 就是被一条错误的旧注释带偏的）。

**8. 模拟器上通过不等于真机上通过，一定要尽早上真机。** 文件读写、文件选择、网络这类与系统密切相关的功能，在模拟器上和真机上的表现可能不同。问题 8、9、10 在模拟器上完全没有出现，应用能启动、界面正常，直到在真机上使用“安装插件”才暴露出来。建议在应用能够启动之后，就尽快在真机上把核心功能走一遍。

**9. 面对笼统的错误提示，用逐段测量代替猜测。** “无效的插件文件”这一个提示，背后可能是下载失败、解析失败、保存失败等好几种原因。这次我先后猜测过“插件格式不对”“网络问题”“被误判为配置文件”，全都不对。有效的做法是在流程的每个环节记录下实际结果，在设备上跑一遍，让数据指出失败的具体环节。

---

## 附录：移植检查清单

**可行性评估**

- [ ] 依赖已分为四类：纯 JS、有移植版、无移植版、自有原生模块
- [ ] 已确认有移植版的库各自配套的原包版本
- [ ] 已确定 React Native 与 RNOH 的版本基线
- [ ] 已区分原生模块中的“必需”和“可选”

**JS 层**

- [ ] 类型检查 0 错误
- [ ] 单元测试通过
- [ ] 包名映射在打包、类型检查、测试各处配置一致
- [ ] 平台判断使用统一的常量
- [ ] 全项目已搜索事件订阅写法（`NativeXxx.onEvent(`），不支持的写法已处理或已确认不会在鸿蒙上执行
- [ ] 为适配旧版移植版而写的变通代码，在升级移植版后已重新核对

**原生层**

- [ ] 每个原生模块的三层齐全：接口声明、ArkTS 实现、工厂登记
- [ ] 有接口声明的模块都有 ArkTS 实现（包括可选模块）
- [ ] 手动接入的三方库已在 4 处登记，并已加入自动链接的排除列表
- [ ] 对三方库源码的修正已放入修正目录，并有覆盖脚本
- [ ] `module.json5` 中的权限均为普通级别
- [ ] `abiFilters` 包含 `arm64-v8a` 和 `x86_64`

**构建与安装**

- [ ] JS 代码有改动时，已重新执行 `npm run bundle:harmony`
- [ ] 新克隆的工程已执行自动链接和胶水代码生成
- [ ] 安装包内的 JS 包与最新生成的一致
- [ ] 修改包名后已重新签名

**运行验证**

- [ ] 冷启动正常，无 JS 异常
- [ ] 图标显示正常
- [ ] 页面跳转和返回正常
- [ ] 手势、抽屉等交互正常
- [ ] 应用能写入自己的文件目录（检查沙箱内是否生成了文件）
- [ ] 文件选择器能列出文件
- [ ] 核心业务流程可用
- [ ] 以上各项已在真机上验证（不只是模拟器）

---

## 附录二：配套的自动化检查

本文的流程已整理为一个可配套使用的技能包 `rn-harmony-port`，其中包含四个检查脚本，可以在移植的各个阶段直接运行：

| 脚本                       | 使用阶段  | 作用                                                        |
| ------------------------ | ----- | --------------------------------------------------------- |
| `survey_deps.py`         | 可行性评估 | 读取 `package.json`，把依赖分为纯 JS、有移植版、没有移植版、自有原生模块四类，并查询可用的移植版 |
| `check_turbo_modules.py` | 原生模块  | 核对每个原生模块的接口声明、C++ 名单、ArkTS 工厂登记三层是否齐全，并标出启动必需的模块          |
| `check_native_wiring.py` | 接入三方库 | 核对手动接入的库登记是否一致、两处排除列表是否相同、有 C++ 包类的库是否两侧都已登记              |
| `verify_package.py`      | 安装验证  | 核对安装包内的 JS 包是否为最新；安装、启动、检查日志异常、导出界面文字清单、截屏                |

每个脚本在发现问题时以非零状态退出，可以直接纳入构建流程。

---

*本文涉及的工程：[MusicFree-Harmony](https://github.com/allenhuang87/MusicFree-Harmony)。上游项目：[MusicFree](https://github.com/maotoumao/MusicFree)。*
