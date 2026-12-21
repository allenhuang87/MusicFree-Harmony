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
 *   路径相对本文件所在的工程根目录
 */
const PACKAGE_ALIASES = {
    '@dr.pogodin/react-native-fs': 'react-native-fs',
    'react-native-mmkv': './src/infra/kv/index',
    '@react-native-community/netinfo': './src/infra/netinfo/index',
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

// 链式：包名映射 -> 上游解析器 -> dev 剔除
const upstreamResolveRequest = harmony.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
    const resolve = upstreamResolveRequest ?? context.resolveRequest;
    const target = PACKAGE_ALIASES[moduleName] ?? moduleName;
    const resolved = resolve(context, target, platform);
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
