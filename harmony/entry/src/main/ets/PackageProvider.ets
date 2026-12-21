/**
 * 原生包注册表：把三方库与 MusicFree 自研的 TurboModule 一并交给 RNOH。
 *
 * 三方库分两类：
 * 1. autolinking 收集的库（其 package.json 带 harmony.autolinking 配置）：
 *    由 RNOH 的 hvigor 插件在构建时生成 ./RNOHPackagesFactory（该文件不入库）。
 * 2. 手动接入的库：在下方手动实例化。它们的原生依赖声明在上级目录的 oh-package.json5，
 *    C++ 侧的链接见 cpp/CMakeLists.txt 的 manual_link_libraries。
 *    新增此类库时三处需同步修改。
 *
 * 注意：
 * - react-native-linear-gradient 是纯 C++ 实现（ArkTS 入口为空），只在 C++ 侧接入。
 * - react-native-gesture-handler 的包类继承自旧基类 RNPackage（而非 RNOHPackage），
 *   无法放进自动链接生成的 RNOHPackage[]，因此也改为手动接入，并用 --exclude-npm-packages 排除出自动链接。
 * - react-native-screens 的 package.json 没有声明包类名，自动链接猜测的类名与库中真实类名不符，
 *   因此也改为手动接入，并用 --exclude-npm-packages 排除出自动链接。
 *
 * 返回类型为 RNPackage[]：它是 RNOHPackage 的基类，可同时容纳上述两类的包。
 */

import type { RNPackage, RNPackageContext } from '@rnoh/react-native-openharmony';
import { createRNOHPackages as createRNOHPackagesAutolinking } from './RNOHPackagesFactory';
import ReactNativeOhTplReactNativeGestureHandlerPackage from '@react-native-oh-tpl/react-native-gesture-handler';
import RNOHScreensPackage from '@react-native-oh-tpl/react-native-screens';
import { ReanimatedPackage } from '@react-native-ohos/react-native-reanimated';
import { ReanimatedWorkletPackage } from '@react-native-ohos/react-native-worklets';
import { RNDeviceInfoPackage } from '@react-native-oh-tpl/react-native-device-info';
// 该库的 main 入口（Index.ets）是空文件，包类经 ts.ts 转出，须按路径导入
import { DocumentPickerPackage } from '@react-native-oh-tpl/react-native-document-picker/ts';
import { FsPackage } from '@react-native-oh-tpl/react-native-fs';
import { RNKeepAwakePackage } from '@react-native-oh-tpl/react-native-keep-awake';
import { ViewPagerPackage } from '@react-native-oh-tpl/react-native-pager-view';
import { PermissionsPackage } from '@react-native-oh-tpl/react-native-permissions';
import { SafeAreaViewPackage } from '@react-native-oh-tpl/react-native-safe-area-context';
import { SvgPackage } from '@react-native-oh-tpl/react-native-svg';
import { MusicFreePackage } from './MusicFreePackage';

export function getRNOHPackages(ctx: RNPackageContext): RNPackage[] {
  return [
    // 1. autolinking 收集的三方库
    ...createRNOHPackagesAutolinking(ctx),
    // 2. 手动接入的三方库
    new ReactNativeOhTplReactNativeGestureHandlerPackage(ctx),
    new RNOHScreensPackage(ctx),
    new ReanimatedPackage(ctx),
    new ReanimatedWorkletPackage(ctx),
    new SvgPackage(ctx),
    new SafeAreaViewPackage(ctx),
    new ViewPagerPackage(ctx),
    new FsPackage(ctx),
    new RNKeepAwakePackage(ctx),
    new RNDeviceInfoPackage(ctx),
    new DocumentPickerPackage(ctx),
    new PermissionsPackage(ctx),
    // MusicFree 自研模块（键值存储、定时等）
    new MusicFreePackage(ctx),
  ];
}
