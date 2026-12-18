module.exports = {
    // RN 0.82 的 Jest 预设内置于 react-native 包（独立的 @react-native/jest-preset 自 0.85 才开始发布）
    preset: 'react-native',
    // CI runner 核数少，个别重渲染用例冷启动会超过默认 5s
    testTimeout: 15000,
    // 限制并行度：legacyDownload.batch.test.ts 有一个处理 1.2 万个文件的性能用例（自设 30 秒上限），
    // 正常约 17 秒；机器同时负载较重（例如 worker 过多）时可能被拖过上限而误报失败
    maxWorkers: '2',
    // 鸿蒙版的包名映射（与 metro.config.js / babel.config.js / tsconfig.json 保持一致）：
    // Jest 不读 tsconfig paths，也不走 Metro，故需在此显式指定
    // react-native-mmkv -> 自写的替代实现；@dr.pogodin/react-native-fs -> 鸿蒙移植版所基于的 react-native-fs
    moduleNameMapper: {
        '^react-native-mmkv$': '<rootDir>/src/infra/kv/index',
        '^@dr\\.pogodin/react-native-fs$': 'react-native-fs',
    },
    // 预设只放行 `react-native/`、`@react-native*`；下列包发 ESM 源码，需一并转译
    // react-native-url-polyfill：utils/url 的 WHATWG 解析器；uuid：备份临时文件名；jotai：3.x 起只发 ESM
    // @react-navigation/routers：离页用例用真实 StackRouter 落栈状态
    // webdav：插件沙箱契约测试加载其 react-native 入口（ESM 构建）
    // markdown-it-cjk-friendly 及其依赖 get-east-asian-width：Markdown 解析层（只发 ESM）
    // react-native-fs：入口 FS.common.js 是带 Flow 类型标注的源码，须先经 Babel 转换
    //   （鸿蒙版经 moduleNameMapper 把 @dr.pogodin/react-native-fs 指到它；被 jest.mock 替换的用例不受影响）
    transformIgnorePatterns: [
        'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation/routers|react-native-url-polyfill|react-native-fs|uuid|jotai|webdav|markdown-it-cjk-friendly|get-east-asian-width)/)',
    ],
};
