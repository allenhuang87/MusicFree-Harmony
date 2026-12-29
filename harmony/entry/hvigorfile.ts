import { hapTasks } from '@ohos/hvigor-ohos-plugin';
import { createRNOHModulePlugin } from '@rnoh/hvigor-plugin';

/**
 * 是否运行 hvigor 插件内置的 codegen 步骤（**默认不运行**）。
 *
 * 关闭的原因：插件每次构建前自动运行 `react-native codegen-harmony`，而 react-native-screens 的鸿蒙移植版
 * 没有 codegen 配置，这次运行会把它自带的组件胶水覆盖掉，ArkTS 随即报
 * "Property 'RNSScreen' does not exist"（详见 scripts/restore-screens-glue.sh）。
 * 另外，codegen 清理旧产物时的批量删除在部分构建环境下会被拦截。
 *
 * 因此胶水代码改为手动维护：按顺序执行
 *   npm run harmony:codegen               # 生成 TurboModule 胶水
 *   npm run harmony:restore-screens-glue  # 补回被覆盖的 screens 组件胶水
 * 之后即可正常构建（DevEco Studio 与命令行均可，无需再设环境变量）。
 * 只有在改动了 src/native/specs 下的 TurboModule 声明后才需要重新执行上面两步。
 *
 * 如确需让插件在构建时自动运行 codegen，设置环境变量 RNOH_RUN_CODEGEN=1。
 */
const runCodegen = process.env.RNOH_RUN_CODEGEN === '1';

export default {
  system: hapTasks,
  plugins: [
    createRNOHModulePlugin({
      codegen: runCodegen
        ? {
            // MusicFree 自研 TurboModule 的 JS 契约，由 codegen-harmony 生成 ArkTS / C++ 胶水代码
            rnohModulePath: './oh_modules/@rnoh/react-native-openharmony',
          }
        : null,
      autolinking: {
        // 以下两个库排除出自动链接，改在原生工程中手动接入
        //（见 ets/PackageProvider.ets、cpp/PackageProvider.cpp、cpp/CMakeLists.txt）：
        // - react-native-gesture-handler：其 ArkTS 包类继承自旧基类 RNPackage，无法进入自动生成的 RNOHPackage[]。
        // - react-native-screens：其 package.json 未声明包类名，自动链接猜测的类名与库中真实类名不符。
        // 配置写在这里，可保证无论由谁触发构建（CI、DevEco Studio、插件的 sync 任务），
        // 自动链接的行为都一致。
        excludeNpmPackages: [
          '@react-native-oh-tpl/react-native-gesture-handler',
          '@react-native-oh-tpl/react-native-screens',
        ],
      },
    }),
  ],
};
