import { hapTasks } from '@ohos/hvigor-ohos-plugin';
import { createRNOHModulePlugin } from '@rnoh/hvigor-plugin';

export default {
  system: hapTasks,
  plugins: [
    createRNOHModulePlugin({
      codegen: {
        // MusicFree 自研 TurboModule 的 JS 契约，由 codegen-harmony 生成 ArkTS / C++ 胶水代码
        rnohModulePath: './oh_modules/@rnoh/react-native-openharmony',
      },
      autolinking: {
        // react-native-gesture-handler 的 ArkTS 包类继承自旧基类 RNPackage，无法进入自动生成的
        // RNOHPackage[]，因此排除出自动链接，改在原生工程中手动接入
        //（见 ets/PackageProvider.ets、cpp/PackageProvider.cpp、cpp/CMakeLists.txt）。
        // 配置写在这里，可保证无论由谁触发构建（CI、DevEco Studio、插件的 sync 任务），
        // 自动链接的行为都一致。
        excludeNpmPackages: ['@react-native-oh-tpl/react-native-gesture-handler'],
      },
    }),
  ],
};
