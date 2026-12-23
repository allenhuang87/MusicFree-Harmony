---
name: rn-harmony-port
description: 把现有的 React Native 应用（通常只有 Android / iOS 实现）移植到鸿蒙 HarmonyOS 的操作手册，基于 React Native for OpenHarmony（RNOH）。当用户要求把 React Native 项目“移植到鸿蒙 / 适配鸿蒙 / 出鸿蒙包 / 支持 HarmonyOS / 打 HAP”，或在鸿蒙移植过程中排查启动失败、白屏、图标不显示、原生模块找不到、编译或签名安装报错时，应使用本技能。适用于使用 RNOH 运行时的 JavaScript / TypeScript 项目；不适用于 Flutter、纯 ArkUI 应用或 uni-app。
agent_created: true
---

# React Native 应用移植鸿蒙

把 React Native 应用移植到 HarmonyOS。运行时使用 React Native for OpenHarmony（RNOH）。原则：业务代码尽量不改，替换运行时、三方库的原生实现和自有原生模块。

把移植拆成六个阶段并依次推进，每个阶段都有明确的完成判据。开始前先读 `references/known-issues.md` 了解已经确认的坑，避免重复踩坑。

## 阶段 0：可行性评估

先评估再动手。运行 `scripts/survey_deps.py` 生成依赖盘点报告：

```bash
python scripts/survey_deps.py /path/to/project
```

完成以下判断，并把结论写入报告：

1. 把每个依赖归入四类之一：纯 JS；有鸿蒙移植版；没有移植版；应用自有原生模块。
2. 对每个有移植版的库，记录移植版声明配套的原包版本（`peerDependencies`），并把它作为应使用的版本。
3. 取所有移植版支持的 React Native 版本的交集，确定 React Native 与 RNOH 的版本基线。交集为空时停止并报告，列出冲突的库。
4. 区分原生模块中的必需项与可选项：用 `getEnforcing` 获取的是必需项，用 `TurboModuleRegistry.get` 获取的是可选项。

依据 `references/versions-and-deps.md` 确定版本与接入方式。

## 阶段 1：搭建工程

1. 新建独立工程，保持上游代码零改动，以便后续合并上游更新。
2. 安装 RNOH 运行时 `@react-native-oh/react-native-harmony` 与命令行工具 `@react-native-oh/react-native-harmony-cli`。安装依赖时加 `--legacy-peer-deps`。
3. 用 `npx rnoh-cli init -v <版本>` 生成鸿蒙原生工程，并把生成的 `harmony/` 目录放入项目。不要安装名为 `react-native-harmony-cli` 的占位包。
4. 在 Windows 上把工程放在短路径下（构建工具限制路径不超过 259 个字符）。

## 阶段 2：JS 层适配

目标：类型检查 0 错误，单元测试通过。

处理鸿蒙上没有的库时，用包名映射把原包名指向替代实现，不修改业务代码。映射必须同时写入四处配置：`metro.config.js`、`babel.config.js`、`tsconfig.json`、`jest.config.js`。只改其中一处会出现开发正常而测试或类型检查报错的情况。注意被映射的库可能被其他三方库间接引用。

处理 API 版本差异时，先把依赖降级到移植版配套的版本，再编写兼容层。替换 API 后必须运行单元测试：只改名称而不改调用形式会造成静默失效（例如 `runOnJS(fn)` 只返回函数，需写成 `runOnJS(fn)(args)`）。

判断平台时使用统一的常量，不直接比较 `Platform.OS === 'harmony'`（类型定义中不含该值）。做法见 `references/versions-and-deps.md`。

## 阶段 3：接入有原生代码的三方库

鸿蒙移植版是附加包，与原包同时安装，JS 代码仍来自原包。

先运行自动链接（`npm run harmony:link` 或等价命令）并编译。编译报找不到包类或头文件时，改为手动接入。手动接入需同步修改四处：原生依赖声明（`harmony/oh-package.json5`）、ArkTS 包登记（`ets/PackageProvider.ets`）、C++ 编译列表（`cpp/CMakeLists.txt`）、C++ 包登记（`cpp/PackageProvider.cpp`）。同时把该库加入自动链接排除列表。排除列表有两处，必须保持一致：`package.json` 中 `harmony:link` 脚本的参数，以及 `harmony/entry/hvigorfile.ts` 的 `excludeNpmPackages`。

ArkTS 侧与 C++ 侧的包类名常常不同，要分别到库源码中核对，不按包名推断。核对方法见 `references/native-wiring.md`。

部分库在两侧各有包类且作用不同（如 react-native-svg：ArkTS 侧提供功能模块，C++ 侧提供组件属性定义与组件工厂）。只登记一侧会导致组件能创建但无法显示。接入后运行 `scripts/check_native_wiring.py` 核对。

移植版的 C++ 源码无法编译时，把修正后的文件副本放入工程的 `compat/` 目录，并用脚本在安装依赖后覆盖。不直接修改依赖目录。覆盖脚本在内容相同时跳过复制，避免触发不必要的重新编译。

## 阶段 4：重写自有原生模块

每个 TurboModule 必须三层齐全：接口声明（`src/native/specs/NativeXxx.ts`）、ArkTS 实现、ArkTS 工厂登记。接口声明文件必须以 `TurboModuleRegistry.get<Spec>('模块名')` 结尾，模块名必须是字符串字面量。

`src/native/specs` 中的每个模块都必须有 ArkTS 实现，包括代码中按可选方式获取的模块。在 RNOH 上，有接口声明而缺少 ArkTS 实现会导致取模块时直接崩溃，不会返回 null。暂不实现的模块提供空实现，并同步修改 JS 侧的功能支持判断。

编写 ArkTS 时遵守它与 TypeScript 的差异，清单见 `references/arkts-rules.md`。

事件通知：上游使用 `module.onXxx(callback)` 时，改为优先使用原方式、缺失时回退到 `NativeEventEmitter`，并在 ArkTS 实现中提供 `addListener` 与 `removeListeners`。

用 `scripts/check_turbo_modules.py` 核对三层是否齐全。

## 阶段 5：构建、签名与安装

每次构建按顺序执行：安装 npm 依赖、自动链接、生成胶水代码、生成 JS 包、安装原生依赖（`ohpm install --all`）、应用源码修正、编译。完整命令见 `references/build-and-debug.md`。

每次构建都要确认：

- 改动过 JS 代码后必须重新执行 JS 打包。鸿蒙工程的编译不会重新打包 JS，而是直接使用已有的 `hermes_bundle.hbc`。用 `scripts/verify_package.py` 确认安装包内的 JS 包与最新生成的一致。
- 自动链接与胶水代码生成的产物不纳入版本管理，新克隆的工程必须先执行这两步。
- 在 `harmony/build-profile.json5` 的 `abiFilters` 中同时声明 `arm64-v8a` 与 `x86_64`，否则产物无法在模拟器上运行。
- `module.json5` 中只声明 normal 级别的权限。声明更高级别的权限会导致安装失败。
- 鸿蒙手机上可能已安装同包名的安卓应用，需要时修改包名。修改包名后重新签名。
- 应用显示名取自 `EntryAbility_label` 等资源项，不是 `app_name`。显示名与图标属于原生资源，修改后需重新编译。

## 阶段 6：设备验证与排查

用 `scripts/verify_package.py` 安装应用并执行基础验证：冷启动、JS 异常计数、页面元素清单、截图。操作命令与日志查看方法见 `references/build-and-debug.md`。

排查界面问题时按以下顺序进行，每一步以实测结果为依据：

1. 截图确认现象。
2. 导出界面元素树（`uitest dumpLayout`），确认屏幕上的实际元素与位置。
3. 查看日志中的 `JS exception`、`Couldn't find ...`、`not found` 等条目。
4. 确认设备上运行的是最新代码（JS 包是否已重新生成并打入安装包）。
5. 对照 `references/known-issues.md` 中的已知问题。

先测量，再修改。为某个假设添加诊断并实测验证之后，才能把它认定为原因。放弃某个假设时记录下来，避免重复尝试。定位完成后，把诊断用的代码全部移除。

向用户报告时说明：已验证的内容、未验证的内容（例如真机、需要精确手势的操作），以及仍未解决的问题。

## 操作约束

- 模拟器运行期间不执行编译。编译完成后再启动模拟器。
- 不执行会批量删除文件的清理操作（如构建工具的 clean）。需要清理时，删除具体的中间产物目录。
- 不把直接修改 `oh_modules` 或 `node_modules` 中的文件作为最终方案。修正以副本加脚本的方式保存在工程内。
- 提交前移除所有诊断代码。
