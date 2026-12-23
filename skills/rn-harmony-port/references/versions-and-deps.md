# 版本配套与依赖处理

## 包名对照

| 用途 | 包名 | 说明 |
|---|---|---|
| RNOH 运行时 | `@react-native-oh/react-native-harmony` | React Native 的鸿蒙实现 |
| 命令行工具 | `@react-native-oh/react-native-harmony-cli` | 可执行命令为 `rnoh-cli` |
| 社区移植版 | `@react-native-oh-tpl/<原包名>` | 常见前缀 |
| 社区移植版 | `@react-native-ohos/<原包名>` | 另一种前缀，部分库使用 |

npm 上的 `react-native-harmony-cli` 是防抢注的占位包，不要安装。

查询某个库是否存在移植版：

```bash
npm view @react-native-oh-tpl/<原包名> version
npm view @react-native-ohos/<原包名> version
```

## 移植版的性质

移植版是附加包，不是替换包。它与原包同时安装：JS 代码来自原包，移植版只提供鸿蒙上的原生实现。

移植版的 `peerDependencies` 声明了它配套的原包版本。把它作为应使用的版本：

```bash
npm view @react-native-ohos/react-native-reanimated@<版本> peerDependencies
```

移植版更新后，配套的原包版本也会变化。不同版本的移植版可能要求不同的 React Native 版本，因此版本要成组确定。不要照搬其他项目中记录的版本号，每次都重新查询。

移植版安装后，包根目录下的 `compatibility.json` 列出它支持的 React Native 版本范围：

```bash
cat node_modules/@react-native-ohos/react-native-reanimated/compatibility.json
```

部分移植版只提供原生部分，JS 实现仍依赖原包（其 `src` 目录文件很少）。不能把 JS 的引用直接改为指向移植版。

## 确定 React Native 版本基线

1. 列出所有有移植版的依赖。
2. 读取每个移植版的 `compatibility.json`，得到它支持的 React Native 版本范围。
3. 取所有范围的交集。
4. 在交集内选择 RNOH 有对应版本的 React Native 版本。

基线由移植版的适配进度决定，而不是由框架的最新版本决定。上游项目使用的 React Native 版本高于交集时，需要把上游代码降级到基线版本。

交集为空时，列出冲突的库并报告，不继续执行。

参考基线（MusicFree-Harmony，2026-12）：

| 组件 | 版本 |
|---|---|
| React Native | 0.82.1 |
| RNOH 运行时 | 0.82.36 |
| RNOH 命令行工具 | 0.82.30 |
| React | 19.1.1（必须与 `react-native` 自带的渲染器版本完全一致） |
| Reanimated / Worklets | 4.2.1 / 0.7.1（移植版 4.0.2 / 1.0.1） |
| Gesture Handler | 2.14.1（移植版 2.14.16） |
| Screens | 4.8.0（移植版 4.8.1-rc.3） |
| SVG | 15.0.0（移植版 15.0.1-8） |
| FlashList | 1.6.3 |

这些版本只说明当时的搭配关系，使用前重新核对。

## React 与渲染器的版本必须一致

`react` 的版本必须与 `react-native` 自带的 `react-native-renderer` 版本完全相同。不一致时运行期会报 `Incompatible React versions`。降级 React 时，把 `react-test-renderer` 一并降级到同一版本。

## 安装 npm 依赖

```bash
npm install <包>@<版本> --legacy-peer-deps
```

移植版与原包之间、各导航库之间的 peer 声明经常冲突，安装时加 `--legacy-peer-deps`。

## 没有移植版的库

截至 2026-12，以下库没有鸿蒙移植版，需要替代实现或功能降级：

- `react-native-mmkv`（依赖 Nitro Modules）
- `react-native-nitro-modules`
- `@shopify/react-native-skia`
- `@react-native-community/netinfo`
- `expo-*` 系列

处理方式按优先级排列：

1. 用 React Native 内置能力替代。
2. 编写接口一致的替代实现，通过包名映射接入。
3. 功能降级，并在界面上说明。

## 包名映射

用包名映射把原包名指向替代实现，业务代码不改。映射写入四处配置，缺一不可：

| 配置文件 | 写法 | 作用范围 |
|---|---|---|
| `metro.config.js` | `resolver.resolveRequest` 中替换模块名 | 打包 |
| `babel.config.js` | `module-resolver` 插件的 `alias` | 类型检查、Jest 转换 |
| `tsconfig.json` | `compilerOptions.paths` | 编辑器、类型检查 |
| `jest.config.js` | `moduleNameMapper` | 单元测试（Jest 不读取 `tsconfig` 的 `paths`） |

`metro.config.js` 中的写法示例（与鸿蒙的打包配置链式组合）：

```js
const PACKAGE_ALIASES = {
    'react-native-mmkv': './src/infra/kv/index',
    '@react-native-community/netinfo': './src/infra/netinfo/index',
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
    const resolve = upstreamResolveRequest ?? context.resolveRequest;
    const target = PACKAGE_ALIASES[moduleName] ?? moduleName;
    return resolve(context, target, platform);
};
```

被映射的库可能被其他三方库间接引用。例如 `@tanstack/query-core` 引用了 netinfo。只修改自己的代码而不做映射时，这些库会在启动时崩溃。

## 包内单个模块的替换

需要替换某个库内部的单个文件时，在解析器中按“解析后的文件路径”匹配并改指向替代实现。键写包内相对路径，值以 `./` 开头时表示工程内文件，否则表示另一个包内模块：

```js
const MODULE_FILE_ALIASES = {
    'react-native-gesture-handler/src/getShadowNodeFromRef.ts':
        './src/infra/gestureHandler/getShadowNodeFromRef',
    'react-native-drawer-layout/lib/module/views/GestureHandler.js':
        'react-native-drawer-layout/lib/module/views/GestureHandlerNative.js',
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
    const resolve = upstreamResolveRequest ?? context.resolveRequest;
    const target = PACKAGE_ALIASES[moduleName] ?? moduleName;
    let resolved = resolve(context, target, platform);
    if (resolved.type === 'sourceFile') {
        const filePath = resolved.filePath.replace(/\\/g, '/');
        const hit = Object.keys(MODULE_FILE_ALIASES)
            .find(key => filePath.endsWith(`/node_modules/${key}`));
        if (hit !== undefined) {
            const to = MODULE_FILE_ALIASES[hit];
            resolved = resolve(
                context,
                to.startsWith('./') ? path.resolve(__dirname, to) : to,
                platform,
            );
        }
    }
    return resolved;
};
```

键的路径必须是 Metro 实际加载的文件。包的 `package.json` 中 `exports` 字段指向预编译产物（如 `lib/module/`）时，Metro 不加载 `src/` 下的文件，键要写预编译产物的路径。

验证映射是否生效：打包时加 `--sourcemap-output`，然后读取 source map 的 `sources` 字段，确认目标文件在列表中、被替换的文件不在列表中。不要通过直接调用 `resolveRequest` 来验证，鸿蒙的打包配置不调用传入的回退函数。

## 平台判断

React Native 的类型定义中 `Platform.OS` 不含 `'harmony'`。直接比较会导致类型检查报错。在鸿蒙上 `Platform.OS` 的实际值是 `'harmony'`。在项目中封装统一的常量：

```ts
// src/infra/device.ts
export type Os = 'android' | 'ios' | 'harmony';
export const os = Platform.OS as string as Os;
export const isHarmony = os === 'harmony';
```

## API 版本差异的兼容层

上游代码使用较新版本的 API 而移植版只支持较旧版本时：

1. 把依赖降级到移植版配套的版本。
2. 用旧版 API 实现缺失的接口，集中放在一个文件中。
3. 运行单元测试。

已确认的差异：

| 上游写法 | 移植版配套版本的写法 | 说明 |
|---|---|---|
| Reanimated 4 的 `scheduleOnRN(fn, args)` | `runOnJS(fn)(args)` | `runOnJS(fn)` 只返回函数，不直接执行。无参数的调用写成 `runOnJS(fn)()` |
| Gesture Handler 3 的 Hook（`usePanGesture` 等） | 2.14 的对象式 API | 编写兼容层实现这些 Hook |
| FlashList 2 的属性 | 1.x 的属性 | 按 1.x 的接口调整 |

批量替换 API 后用脚本扫描源码，确认没有遗漏的旧写法。在 Git Bash 下用 `grep -E` 匹配含 `$`、`\w` 的表达式不可靠，可能出现漏报。这类扫描改用 Node 脚本。
