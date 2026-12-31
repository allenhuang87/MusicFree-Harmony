# MusicFree for HarmonyOS

MusicFree 的鸿蒙移植版。基于 [React Native for OpenHarmony（RNOH）](https://gitcode.com/CPF-RN) 运行现有的 React Native 业务代码，原生能力由 `harmony/` 下的 ArkTS / C++ 工程提供。

本工程独立于上游的 MusicFree 仓库，不修改上游代码。上游的说明文档见 [UPSTREAM-readme.md](./UPSTREAM-readme.md)。

## 当前状态

**V1.0.2（2026-12-31）：已在真机上完成播放、后台保活、锁屏 / 控制中心控制、桌面歌词与下载等核心能力的验证。** 完整变更见 [changelog.md](./changelog.md) 的 `[1.0.2]` 段。

| 工程 | 状态 |
|---|---|
| 工程结构与依赖（RN 0.82.1 + RNOH 0.82.36） | 完成 |
| JS 层适配（类型检查 0 错误；3596 个单元测试通过） | 完成 |
| JS 包生成（`hermes_bundle.hbc`） | 完成，`scripts/build-harmony.sh` 在原生构建前自动打包 |
| 三方库的原生接入（15 个鸿蒙移植版） | 完成；导航、图标、手势、抽屉、网络图片均已在真机验证 |
| 原生模块的接口层（13 个 TurboModule 契约的胶水代码） | 完成，由 codegen 生成 |
| 键值存储（替代 react-native-mmkv）、后台定时 | 已实现并验证 |
| 音频引擎（NativeAudioEngine，基于系统 AVPlayer） | 已实现并在真机验证：在线播放、暂停 / 续播 / 跳转、倍率、音量、双槽预载与无缝切歌、进度上报、音频焦点、音频并发与打断恢复 |
| 后台持续播放与媒体会话（AVSession） | 已实现并验证：音频播放长时任务 + 已激活会话，退到后台 / 锁屏后持续播放；蓝牙断开自动暂停；锁屏 / 控制中心播放、暂停、上一首、下一首、进度拖动 |
| 桌面歌词、锁屏卡片歌词、车机与蓝牙歌词 | 已实现并验证：系统桌面歌词（API 23+）及关闭同步，卡片「当前歌词句 / 歌手 - 歌名」，车机与蓝牙歌词元数据 |
| 专辑封面 | 已实现并验证：媒体中心与锁屏卡片显示本地 / 网络封面 |
| 下载引擎、本地音乐 | 已实现并验证：下载可用，本地音乐可从手机添加歌曲 |
| 系统接口（退出应用、沉浸式系统栏等）、共享存储（文件另存 / 路径还原） | 已实现（鸿蒙上的对应语义） |

移植过程中的做法与问题排查记录见 [docs/harmony-porting-guide.md](./docs/harmony-porting-guide.md)。

### 播放能力的范围

在线播放一首歌的完整链路（插件解析音源 → 原生播放），以及下载、本地音乐添加、桌面歌词、锁屏 / 控制中心控制与封面显示，均已在 V1.0.2 实现。

当前仍**不支持**的能力：

- 本地音乐全盘扫描与媒体库（当前支持从手机手动添加歌曲）
- 音频标签编辑、音效链 / 均衡器
- 其他系统能力降级见下方「与 Android / iOS 版的功能差异」

应用启动时的 4 个强制依赖（音频引擎、定时器、系统接口、共享存储，JS 侧以 `getEnforcing` 获取）均已提供真实实现；其余模块 JS 侧按可选依赖处理，缺失时不会导致崩溃。

## 版本配套

| 组件 | 版本 |
|---|---|
| React Native | 0.82.1 |
| RNOH 运行时 / CLI | 0.82.36 / 0.82.30 |
| React | 19.1.1（须与 React Native 0.82.1 自带的渲染器版本一致） |
| Reanimated / Worklets | 4.2.1 / 0.7.1（鸿蒙移植版 4.0.2 / 1.0.1） |
| Gesture Handler | 2.14.1（上游为 3.5；鸿蒙移植版 2.14.16） |
| FlashList | 1.6.3（上游为 2.x） |
| Screens | 4.8.0（鸿蒙移植版 4.8.1-rc.3；React Navigation 7 要求 4.0 以上） |

上游 MusicFree 使用 React Native 0.88.1。本工程的版本基线由**鸿蒙三方库移植版的适配进度**决定，而不是由 RNOH 框架本身的最新版本决定：截至 2026-12，Reanimated、Keyboard Controller 等库的鸿蒙移植版最高支持到 RNOH 0.82 版本线，因此选择 0.82 作为基线。

## 与 Android / iOS 版的功能差异

以下能力因鸿蒙缺少对应的库而降级或暂不可用：

| 功能 | 在鸿蒙上的表现 |
|---|---|
| 弹窗背景模糊 | 改为半透明遮罩，没有模糊效果 |
| 图片缓存 | 只有内存缓存，重启后重新加载 |
| 分享图片 / 文件 | 暂不可用，会提示操作失败 |
| 保存图片到相册 | 暂不可用 |
| 自定义主题背景图 | 暂不可用，会提示保存失败 |
| 深链导入音效包 | 可用，但改为下载完成后检查大小（不再边下边中止） |
| 歌单拖拽排序 | 可用，改用普通组件渲染，不再是 Skia 自绘 |

## 目录结构

```
.
├── src/                 React Native 业务代码（与上游基本一致，含鸿蒙适配）
│   ├── infra/kv/        键值存储：react-native-mmkv 的替代实现
│   ├── infra/gestureCompat.ts   Gesture Handler 3 的 Hook 在 2.14 上的实现
│   ├── native/          与原生模块的桥接
│   └── types/harmony.d.ts       鸿蒙移植版库的类型补充
├── harmony/             鸿蒙原生工程（ArkTS / C++），用 DevEco Studio 打开
└── package.json
```

## 编译

需要 [DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/)（建议 6.0.2 及以上）和 HarmonyOS SDK API 13 及以上（最低兼容版本为 API 13，目标版本为 API 20）。

```bash
npm install

# 1. 自动链接三方库，生成原生包注册表（RNOHPackagesFactory 等，这些文件不入库）
#    react-native-gesture-handler 与 react-native-screens 已排除出自动链接、改为手动接入，原因见 harmony/entry/hvigorfile.ts 中的注释
npm run harmony:link

# 2. 生成原生模块的胶水代码（依据 src/native/specs 下的 TurboModule 契约）
npm run harmony:codegen

# 3. 生成 JS 包（输出到 harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc）
npm run bundle:harmony

# 4. 安装原生依赖后，应用对三方库源码的修正（见下方说明）
cd harmony && ohpm install --all && cd ..
npm run harmony:apply-compat

# 5. 用 DevEco Studio 打开 harmony/ 目录，配置签名后编译
```

第 1 步不能省略：它生成的三个文件被 `.gitignore` 排除，直接克隆仓库后原生工程无法编译。

第 2 步生成的胶水代码同样不入库。正常构建时 RNOH 的 hvigor 插件会自动执行这一步；但如果构建时设置了环境变量 `RNOH_SKIP_CODEGEN=1`（原因见 `harmony/entry/hvigorfile.ts` 中的注释），这一步会被跳过，此时**修改了 `src/native/specs` 下的 TurboModule 声明（新增方法、改参数或返回类型）之后必须手动重新执行**，否则旧胶水里没有新方法，JS 调用时会静默失败、不报错。

**关于第 4 步**：`react-native-svg` 与 `react-native-safe-area-context` 的鸿蒙移植版自带的 C/C++ 源码在当前 RNOH 版本上无法直接编译，`harmony/entry/src/main/cpp/compat/oh_modules/` 下存放了这些文件的修正副本（每个文件的改动原因见其头部注释）。`npm run harmony:apply-compat` 会把它们复制覆盖到 `harmony/oh_modules/` 中对应的路径。每次重新安装原生依赖（`ohpm install`，或用 DevEco Studio 同步依赖）之后都需要重新执行；若三方库升级后路径变化，脚本会直接报错而不是静默跳过。GitHub Actions 的云端编译执行的也是同一个脚本。

也可以在 GitHub 仓库的 Actions 页面查看云端构建的结果，产物为未签名的 HAP。

## 说明

- `react-native-mmkv`、Expo 系列模块、`@shopify/react-native-skia` 在鸿蒙上没有可用的移植版，分别由自写实现、React Native 内置能力或功能降级替代。
- 部分单元测试在鸿蒙版中标记为不适用（`it.skip`），原因是它们验证的行为依赖鸿蒙不具备的能力（例如二进制响应的流式读取）。每处都有注释说明。
- Gesture Handler 的鸿蒙移植版是 2.14，上游使用的 3.x 新增 Hook（`usePanGesture` 等）由 `src/infra/gestureCompat.ts` 提供等价实现。
- 15 个鸿蒙移植版中只有 3 个支持自动链接（Gesture Handler、Screens、Keyboard Controller），其余 12 个在原生工程中手动接入，涉及三处：`harmony/entry/oh-package.json5`（依赖声明）、`harmony/entry/src/main/ets/PackageProvider.ets`（ArkTS 侧）、`harmony/entry/src/main/cpp/CMakeLists.txt` 与 `PackageProvider.cpp`（C++ 侧）。新增此类库时三处需同步修改。
- 完整测试套件默认以 2 个 worker 运行（`jest.config.js` 中的 `maxWorkers`）。原因是 `legacyDownload.batch.test.ts` 有一个处理 1.2 万个文件的性能用例，自设 30 秒上限，正常情况下约 17 秒；若机器同时有较重负载（例如 worker 过多），它可能被拖过上限而误报失败。单独运行它或在空闲机器上运行则不受影响。

## 许可证

与上游一致，采用 [AGPL-3.0](./LICENSE)。
