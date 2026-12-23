// 鸿蒙版 Metro 配置：在 RNOH 官方模板基础上保留 MusicFree 的三项约定，并加入鸿蒙依赖映射
//   1. .svg 作为源码模块编译成 RN 组件（图标体系）
//   2. release 包（--dev false）把 src/dev/ 诊断代码替换为空模块
//   3. 识别 harmony 平台（createHarmonyMetroConfig）
//   4. 包名映射：鸿蒙上不可用的库指向可用的替代实现，源码无需改动
const { mergeConfig, getDefaultConfig } = require('@react-native/metro-config');
const {
    createHarmonyMetroConfig,
} = require('@react-native-oh/react-native-harmony/metro.config');

/**
 * 原包名 -> 鸿蒙版实际使用的模块
 * - @dr.pogodin/react-native-fs 是经典 react-native-fs 的维护版，接口一致；
 *   鸿蒙移植版基于 react-native-fs，故直接映射过去
 * - react-native-mmkv 依赖 Nitro Modules，鸿蒙上无移植版；
 *   映射到自写的替代实现（src/infra/kv），接口与 MMKV 4.x 一致
 * - @react-native-community/netinfo 只有 iOS / Android 原生实现，鸿蒙无移植版，原生模块缺失会在求值期抛错；
 *   映射到空实现（src/infra/netinfo）。本工程的网络判断走 src/infra/network，不依赖该库
 * - react-native-gesture-handler/getShadowNodeFromRef 是该库内部的一个模块（GestureDetector 引用它做
 *   开发期检查）：原实现从渲染器入口模块上直接取 findHostInstance_DEPRECATED，鸿蒙的打包没有启用
 *   Metro 的依赖互操作层，取到的是 undefined，挂载时抛 TypeError 并让整个应用进入错误兜底页。
 *   映射到返回 null 的安全实现（src/infra/gestureHandler），GestureDetector 随之跳过该项检查。
 *   注意键是模块名而不是包名：手势库源码里写的是相对路径 ../../getShadowNodeFromRef，
 *   解析后落在包内 src 下，故在解析器里按「包名 + 子路径」匹配
 *   路径相对本文件所在的工程根目录
 */
const PACKAGE_ALIASES = {
    '@dr.pogodin/react-native-fs': 'react-native-fs',
    'react-native-mmkv': './src/infra/kv/index',
    '@react-native-community/netinfo': './src/infra/netinfo/index',
};

/** 包内的单个模块 -> 替代实现：键为「包内相对路径（正斜杠）」，值为工程内的文件或另一个包内模块 */
const MODULE_FILE_ALIASES = {
    'react-native-gesture-handler/src/getShadowNodeFromRef.ts':
        './src/infra/gestureHandler/getShadowNodeFromRef',
    // react-native-drawer-layout 按平台选手势实现：.android / .ios 都转到手势库，其余平台（鸿蒙也在此列）
    // 落到 GestureHandler —— 一个给不支持手势库的平台准备的空壳（GestureDetector 只渲染子元素，
    // Gesture 为 undefined）。结果是抽屉无法通过滑动打开。鸿蒙有手势库，故改用与 Android 相同的原生实现。
    // 该包的入口由 package.json 的 exports 指向预编译产物，故键值都用 lib/module 下的路径
    'react-native-drawer-layout/lib/module/views/GestureHandler.js':
        'react-native-drawer-layout/lib/module/views/GestureHandlerNative.js',
};

const defaultConfig = getDefaultConfig(__dirname);

// SVG 作源码模块：react-native-svg-transformer 把 .svg 编译成 RN 组件
const config = {
    transformer: {
        getTransformOptions: async () => ({
            transform: {
                experimentalImportSupport: false,
                inlineRequires: true,
            },
        }),
        babelTransformerPath: require.resolve('react-native-svg-transformer'),
    },
    resolver: {
        assetExts: defaultConfig.resolver.assetExts.filter(
            ext => ext !== 'svg',
        ),
        sourceExts: [...defaultConfig.resolver.sourceExts, 'svg'],
    },
};

const harmony = createHarmonyMetroConfig({
    reactNativeHarmonyPackageName: '@react-native-oh/react-native-harmony',
});

const path = require('path');

// 链式：包名映射 -> 上游解析器 -> 包内单模块替换 -> dev 剔除
const upstreamResolveRequest = harmony.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
    const resolve = upstreamResolveRequest ?? context.resolveRequest;
    const target = PACKAGE_ALIASES[moduleName] ?? moduleName;
    let resolved = resolve(context, target, platform);
    if (resolved.type === 'sourceFile') {
        // 上游已把相对引用解析成具体文件；若它正是被替换的包内模块，改指向工程内的替代实现
        const filePath = resolved.filePath.replace(/\\/g, '/');
        const hit = Object.keys(MODULE_FILE_ALIASES).find(key =>
            filePath.endsWith(`/node_modules/${key}`),
        );
        if (hit !== undefined) {
            // 以 ./ 开头的目标是工程内的文件（相对本文件）；否则是另一个包内的模块，按包路径解析
            const to = MODULE_FILE_ALIASES[hit];
            const request = to.startsWith('./')
                ? path.resolve(__dirname, to)
                : to;
            resolved = resolve(context, request, platform);
        }
    }
    if (
        !context.dev &&
        resolved.type === 'sourceFile' &&
        resolved.filePath.replace(/\\/g, '/').includes('/src/dev/')
    ) {
        return { type: 'empty' };
    }
    return resolved;
};

module.exports = mergeConfig(defaultConfig, harmony, config);
