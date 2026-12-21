module.exports = {
    // 鸿蒙版用标准 RN 预设（原工程的 babel-preset-expo 依赖 Expo 运行时，鸿蒙上不可用）
    presets: ['module:@react-native/babel-preset'],
    plugins: [
        // 路径别名 @/* -> src/*（与 tsconfig paths 对齐）；另含鸿蒙依赖的包名映射
        [
            'module-resolver',
            {
                alias: {
                    '^@/(.+)': './src/\\1',
                    // 与 metro.config.js 的 PACKAGE_ALIASES 保持一致
                    '@dr.pogodin/react-native-fs$': 'react-native-fs',
                    '^react-native-mmkv$': './src/infra/kv/index',
                    '@react-native-community/netinfo$': './src/infra/netinfo/index',
                },
            },
        ],
        // 部分第三方库发的是 ESM 源码（如 htmlparser2 的 `export * from`），标准 RN 预设不含这类转换；
        // 原工程的 Expo 预设自带，换成标准预设后需显式补上
        '@babel/plugin-transform-export-namespace-from',
        // worklets 插件必须放最后（Reanimated 4 依赖；鸿蒙移植版同样基于 worklets）
        'react-native-worklets/plugin',
    ],
};
