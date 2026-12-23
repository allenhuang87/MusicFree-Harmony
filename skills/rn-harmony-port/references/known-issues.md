# 已知问题与修法

按现象检索。每一条包含：现象、原因、修法、线索。“已否定的假设”记录了实测无效的方向，不要重复尝试。

以下问题均在 MusicFree-Harmony（RN 0.82.1 + RNOH 0.82.36）上确认。版本更新后可能已修复，动手前核对当前版本的源码。

## 启动失败

### 安装失败，错误码 9568289

- **现象**：安装失败，日志为 `grant request permissions failed`，并指出某个权限名。
- **原因**：`module.json5` 中声明了非 normal 级别的权限。
- **修法**：删除该权限声明。
- **线索**：`ohos.permission.FILE_ACCESS_MANAGER` 是 system_basic 级别。

### Couldn't find Turbo Module on the ArkTs side

- **现象**：启动失败或进入错误页，日志为 `Couldn't find Turbo Module on the ArkTs side, name: '<模块名>'`。
- **原因**：两种可能。该模块没有接口声明文件；或有接口声明但没有 ArkTS 实现或未在工厂登记。
- **修法**：先在 `src/native/specs/` 下确认该模块的声明文件存在。存在时检查 ArkTS 实现与工厂登记。
- **注意**：用 `TurboModuleRegistry.get()` 获取的“可选”模块同样会触发，不会返回 null。

### Couldn't create bindings between ETS and CPP. libRNOHApp is undefined

- **现象**：在模拟器上启动后立即退出。
- **原因**：产物中没有 x86_64 架构的原生库。
- **修法**：在 `build-profile.json5` 的 `abiFilters` 中加入 `x86_64`，清理原生构建缓存后重新编译。
- **线索**：解压安装包查看 `libs/x86_64/` 目录的内容。

### 启动后立即退出，无 JS 异常

- **现象**：进程启动后很快消失，日志中没有 JS 异常。
- **原因**：依赖的某个原生模块加载失败，或 JS 包与原生代码不配套。
- **排查**：读取崩溃日志；核对安装包内的 JS 包是否为最新生成。

### NativeModule.XXX is null

- **现象**：日志为 `<库名>: NativeModule.XXX is null`。
- **原因**：该库没有鸿蒙移植版，原生部分不存在。
- **修法**：通过包名映射指向替代实现。映射写入四处配置。
- **注意**：引用该库的可能是其他三方库。

## 文件与存储

这一类问题在模拟器上往往不出现，到真机上使用文件相关功能时才暴露。

### 应用的文件根目录为空字符串

- **现象**：应用能启动，配置也能保存，但所有“写成文件”的操作都失败（保存插件、下载、导出等）。上层通常只显示一个笼统的失败提示（如“无效的文件”）。应用沙箱的 `files/` 目录始终为空。
- **原因**：项目用 `NativeModules.RNFSManager` 的常量（如 `FileSandBoxPath`）来取文件目录。鸿蒙移植版的 JS 代码改为通过 `TurboModuleRegistry.get(...)` 获取原生模块，`NativeModules.RNFSManager` 是 `undefined`。
- **判别**：沙箱里只有 `preferences/` 下的文件（系统首选项接口写入成功），`files/` 为空。
- **修法**：使用文件系统模块导出的 `DocumentDirectoryPath`（移植版 2.20.0-0.1.14 起已导出）。不要依赖 `NativeModules`。
- **注意**：项目里针对“旧版移植版不导出某常量”而写的变通代码，升级移植版后要重新核对是否仍然需要。

### 文件选择器不显示任何文件

- **现象**：选择器显示“仅显示应用需要的文件格式”和“没有文件”，即使手机上确实有相应类型的文件。
- **原因**：鸿蒙移植版把 `type` 参数当作**文件后缀名列表**（`fileSuffixFilters`）传给系统选择器，而不是 MIME 类型。传入 `*/*`、`image/*`、`application/json` 等写法时，没有文件能匹配。
- **修法**：在应用的封装层把 MIME 类型换成带点的文件后缀（`.json`、`.js`、`.png` 等）。“不限类型”时**不传 `type`**（不传即不过滤）。
- **注意**：多个功能共用同一个封装（备份恢复、选择图片等），在封装层统一处理。

### 选择文件后报 TypeError: undefined is not a function

- **现象**：在文件选择器里选中文件、点击完成后，出现红色报错条。
- **原因**：读取文件的流程引入了某个按需加载的模块，该模块在加载时调用了 Codegen 的事件属性（如 `NativeXxx.onEvent(cb)`）。这种写法在 RNOH 0.82 上不可用，属性为 `undefined`。
- **定位**：用 source map 还原报错位置，并对照打包后的原文确认。
- **修法**：改为优先使用事件属性、缺失时回退到 `NativeEventEmitter`（事件名去掉 `on` 前缀）。原生实现需提供 `addListener` 与 `removeListeners`。
- **注意**：同一个问题可能分散在多个模块里（音频引擎、定时器等）。全局搜索 `NativeXxx.onEvent(` 形式的事件订阅，逐个核对。此类模块平时不加载，普通的启动验证发现不了。

### 排查提示：区分“已修复”与“暂时未触发”

搜索事件订阅写法时，会找到一些目前不会出错的位置：它们位于平台判断（如 `if (os !== 'android') return`）或功能可用性判断之后，在鸿蒙上不会执行到。这些位置不需要立即修改，但要记录下来——日后在鸿蒙上实现对应功能时，这些订阅需要改用上面“选择文件后报 TypeError”一条中的方式。不要把它们当作已修复。

## 界面显示

### 整屏空白，应用不报错

- **现象**：应用稳定运行，没有 JS 异常，屏幕全白。
- **排查**：导出界面元素树。全白时节点很少（只有状态栏文字）；正常时有一百个以上。再确认页面容器之下是否有内容。
- **原因一**：导航库（react-native-screens）在 `RNSScreenStack` 中有一个条件：首个导航器且顶部安全区为 0 时不渲染 `Navigation` 组件。应用使用沉浸式状态栏时该条件恒成立。
- **修法一**：用修正副本覆盖该文件，去掉条件，始终渲染 `Navigation`。
- **原因二**：screens 4.x 新增了组件 `RNSScreenContentWrapper`（页面内容的直接容器）。移植版 4.8.1-rc.3 的 `componentBuilder` 函数中有该组件的分支，但注册表 `createWrappedCustomRNComponentBuilderByComponentNameMap()` 中没有登记它。组件不会被实例化，页面内容插槽为空。
- **修法二**：在注册表末尾补上 `.set(RNSScreenContentWrapper.NAME, wrapBuilder(componentBuilder))`。
- **线索**：日志中该组件的“创建节点”请求已发出，但组件的 `aboutToAppear` 从未执行。
- **已否定的假设**：内容插槽的尺寸为 0（实测尺寸正常、位置为 0）；`NavDestination` 内容未渲染（对照元素可见）；C++ 侧未插入子节点（插入返回成功）；ArkTS 与 C++ 侧的内容对象不是同一个（是同一个）。

> 对照实验的注意事项：在页面组件中添加一个带尺寸的兄弟 `ContentSlot` 会让页面内容出现在屏幕底部，容易被误判为尺寸问题。`Navigation` 组件会覆盖同级内容，对照用的插槽不能放在 `RNSScreenStack` 的根容器中。

### 网络图片不显示，没有报错

- **现象**：应用内的网络图片（封面、缩略图等）全部显示为占位图，日志中没有 JS 异常。应用自带的本地图片不受影响。
- **判别**：应用的 `cache/rn_image_cache/` 目录存在但始终为空，说明图片从未被下载过；系统日志中图片组件反复报 `image error code=401`（参数错误），且没有任何下载进度。
- **原因**：鸿蒙版的 `Image` 组件只接受**对象形式**的网络地址（`{uri: '...'}`）。传入纯字符串时，`ImageSourceUtils.getImageSourcesFromImageProps` 的最后一个分支把字符串原样返回，交给原生后变成 `[{}]`（空对象），系统图片组件因地址为空而拒绝加载。安卓与 iOS 上字符串形式可用，所以问题只在鸿蒙出现。
- **修法**：在应用封装 `Image` 的地方，把字符串地址整理成 `{uri}`：
  ```ts
  const normalized = typeof source === 'string' ? {uri: source} : source;
  ```
  在封装层统一处理，所有调用方一并修复。
- **排查方法**：在 JS 与原生的边界上测量，再决定往哪一侧追。需要区分“JS 传出的值已经不对”与“原生解析时丢失”时，在 `RawPropsParser::preparse` 中打印取到的原始值（`jsi::dynamicFromValue(runtime, value)`）。字符串形式显示为 `[{}]`，对象形式显示为 `[{"uri":...}]`，一次对照即可分清。
- **已否定的假设**：插件不提供封面地址（在电脑上运行插件得到空字段，但电脑环境与真机不同，结果不可信）；`Animated.Image` 包装丢失属性（用普通 `Image` 做对照，结果相同）；原生解析器不支持 `uri` 字段名（解析器同时接受 `uri` 与 `url`）。
- **注意**：应用内有些图片位本来就没有地址，系统组件对它们同样报 `401`，属正常现象，不影响显示。判断图片是否显示以截图为准：应用自身的图片节点不出现在界面元素树中。

### 所有图标不显示

- **现象**：图标位置是空白。按钮仍在原位并可点击。应用不报错。
- **原因**：react-native-svg 的 C++ 包类未登记。只登记 ArkTS 侧时，组件能创建，但属性绑定缺失。
- **修法**：在 `cpp/PackageProvider.cpp` 中登记 `rnoh::SVGPackage`。
- **线索**：日志为 `Couldn't find ComponentJSIBinder for: RNSVGSvgView`、`RNSVGGroup`、`RNSVGPath` 等。
- **已否定的假设**：SVG 库未接入（原生库已在包内，ArkTS 包已登记）；compat 修正影响了绘制逻辑（修正只涉及编译问题）。

> 图标由自定义绘制节点合成绘制，界面元素树中不会出现 SVG 节点。判断图标是否显示以截图为准。

### 顶部或整页空白，但其他页面正常

- **排查**：对比“React 树中有哪些组件”与“界面元素树中有哪些节点”。二者不一致时，找到未出现在屏幕上的那一层组件，确认它的 ArkTS 实现是否被实例化。
- **常见原因**：该组件在移植版的注册表中缺失（见“整屏空白”原因二）；移植版的 ArkTS 组件依赖的鸿蒙全局函数不存在。

## 音频与视频

### 调用播放后没有反应，也没有报错

- **现象**：点击歌曲后界面没有变化，没有进入播放页，也没有出现播放条。调用处的错误被忽略（例如 `player.play(item).catch(() => {})`），界面上看不到任何提示。
- **定位**：为播放引擎加日志，记录状态迁移、错误码和加载失败的原因。移植初期自己实现的播放引擎往往没有日志，真机上失败时无从判断停在哪一步。
- **原因**：设置音频地址后立即调用 `prepare()`。此时播放器仍处于 `idle` 状态，系统拒绝该操作：`AVPlayer 错误 5400102: The current state is idle. Prepare operation only supports stopped/initialized`。
- **修法**：设置地址后，先等待播放器进入 `initialized` 状态，再调用 `prepare()`。
- **说明**：`AVPlayer` 是由事件驱动的状态机（`idle → initialized → prepared → playing`）。每一步操作都只在特定状态下合法，操作之间必须等待状态变化完成，不能连续调用。
- **验证播放是否真的进行**：查看系统日志中的播放进度是否在推进（`JsGetCurrenTime Out, state playing, time N`），以及是否有音频帧输出（`DoRenderFrame`）。

## 交互与手势

### 抽屉只能通过按钮打开，滑动无效

- **现象**：点击菜单按钮可以打开抽屉，从边缘滑动没有反应。
- **原因**：react-native-drawer-layout 按平台选择手势实现。`.android` 与 `.ios` 文件转到手势库，其余平台使用通用文件 `GestureHandler`。该文件是不支持手势库时的空实现（`GestureDetector` 只渲染子元素，`Gesture` 为 `undefined`）。鸿蒙不属于前两种平台。
- **修法**：在 `metro.config.js` 中把通用文件映射到原生实现：

```js
'react-native-drawer-layout/lib/module/views/GestureHandler.js':
    'react-native-drawer-layout/lib/module/views/GestureHandlerNative.js',
```

- **注意**：键必须是 Metro 实际加载的路径。该包的入口由 `exports` 指向 `lib/module/`，写成 `src/` 下的路径不会生效。映射未生效时的现象是重新打包后 JS 包大小不变。
- **排查其他库的同类问题**：在库中搜索 `.android.` 与 `.ios.` 文件。存在平台专用文件时，检查对应的通用文件是否为空实现。

### TypeError: undefined is not a function（间歇出现）

- **现象**：应用进入错误页。冷启动有时正常。
- **定位**：读取应用内保存的错误记录，得到组件堆栈。堆栈中相邻的组件名不一定是出错的组件，以还原后的源码位置为准。
- **原因**：react-native-gesture-handler 2.14.1 的 `getShadowNodeFromRef` 写的是：

```ts
require('react-native/Libraries/Renderer/shims/ReactFabric').findHostInstance_DEPRECATED
```

  鸿蒙的打包配置没有启用 Metro 的依赖互操作层。该模块的导出是 `{ __esModule, default }`，直接读取属性得到 `undefined`。`require` 不抛异常，原实现中的 `try/catch` 不生效。`GestureDetector` 挂载时调用该函数才出错。
- **修法**：
  1. 新建替代实现，`getShadowNodeFromRef` 返回 `null`。
  2. 在 `metro.config.js` 中把原文件映射到替代实现。
  3. 紧随其后调用的 `global.isFormsStackingContext` 在鸿蒙上也不存在。在 JS 入口的装配阶段安装一个返回 `true` 的实现。
- **说明**：该函数只用于开发期的一项检查（提示子视图可能被扁平化），不参与手势的挂接与识别。跳过它不影响手势功能。
- **版本**：这不是版本搭配错误。移植版 2.14.16 只提供原生部分，其 `peerDependencies` 声明配套的 JS 就是 2.14.1。

## 版本与依赖

### Incompatible React versions

- **现象**：日志为 `Incompatible React versions: The "react" and "react-native-renderer" packages must have the exact same version`。
- **原因**：`react` 与 `react-native` 自带的 `react-native-renderer` 版本不同。
- **修法**：把 `react` 与 `react-test-renderer` 改为与渲染器相同的版本。

### right operand of 'in' is not an object

- **现象**：应用顶部出现开发期报错条。
- **原因**：导航库（`@react-navigation/native-stack` 7.x、`@react-navigation/drawer` 7.x）要求 `react-native-screens` 4.0 以上，而项目使用的移植版基于 3.x。
- **修法**：升级 `react-native-screens` 到 4.x，并使用配套的移植版。
- **说明**：报错条显示的堆栈位于 React 内部的辅助函数中，不是出错位置。按堆栈逐帧查找无法定位，从依赖的版本要求入手。

### Turbo Module 'Xxx' not found

- **现象**：日志为 `Turbo Module '<名称>' not found` 与 `Couldn't provide turbo module "<名称>"`。
- **原因**：JS 代码引用的原生模块在鸿蒙上没有实现。
- **排查**：先确认安装包内的 JS 包是最新生成的。JS 包过旧时，其中引用的模块可能与当前原生代码不配套。
- **修法**：为该模块提供实现，或通过包名映射替换引用它的库。

### Couldn't find ComponentJSIBinder for: <名称>

- **现象**：日志中出现该条目。
- **原因**：名为 `RNSVG...` 等组件名时，该库的 C++ 包未登记（见“所有图标不显示”）。名为 `getConstants` 时，是某个旧式模块读取常量，与组件显示无关。

## 编译与构建

### 移植版的 C++ 源码编译失败

- **现象**：`use of undeclared identifier`、`unknown type name 'Float'`、`butter::map`、函数签名不匹配等。
- **原因**：移植版针对旧版 RNOH 编写。
- **修法**：修正副本加覆盖脚本。见 `native-wiring.md`。

### x86_64 链接报 incompatible with elf_x86_64

- **原因**：库的构建脚本把库搜索目录写死为 ARM64。
- **修法**：改用构建工具提供的架构变量 `OHOS_ARCH` 选择目录。`CMAKE_SYSTEM_PROCESSOR` 在该环境中没有值。

### 自动链接生成的注册表引用了不存在的类

- **现象**：编译报找不到头文件或类名。
- **原因**：移植版未声明包类名，工具按包名猜测。
- **修法**：改为手动接入，并加入排除列表。

### Failed to delete the file（编译收尾阶段）或错误 00308018（签名步骤）

- **原因**：构建工具的清理操作删除多个文件时被安全软件或运行环境拦截。
- **修法**：删除日志中指出的中间产物目录（位于 `entry/build/` 下），然后重新编译。不执行 clean。

### 错误 00306001

- **原因**：工程路径超过 259 个字符。
- **修法**：把工程复制到短路径下。创建目录链接无效（构建工具会解析为真实路径）。

### 应用名没有变化

- **原因**：修改的是 `AppScope` 下的 `app_name`，而桌面名称取自 `entry/src/main/resources/base/element/string.json` 中的 `EntryAbility_label`。
- **修法**：修改 `EntryAbility_label`，重新编译。

## 调试中的常见误判

- **改了代码但现象不变**：先确认 JS 包已重新生成并打入安装包。
- **自动化滑动没有效果**：模拟器左侧区域被系统手势占用。改用界面按钮触发，或在真机上验证。
- **界面元素树中没有图标节点**：SVG 图标不会出现在元素树中，以截图为准。
- **截图看起来被裁切**：查看工具显示的是缩放后的图片。真实分辨率以截图文件为准，元素位置以元素树中的坐标为准。
- **开机状态判断**：`param get bootevent.boot.completed` 的输出末尾带空格，比较前去除空白。
