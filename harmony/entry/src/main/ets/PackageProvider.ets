/**
 * 原生包注册表：把三方库与 MusicFree 自研的 TurboModule 一并交给 RNOH。
 *
 * 三方库分两类：
 * 1. autolinking 收集的库（其 package.json 带 harmony.autolinking 配置）：
 *    由 RNOH 的 hvigor 插件在构建时生成 ./RNOHPackagesFactory（该文件不入库）。
 * 2. 未提供 autolinking 配置的库：在下方手动实例化。它们的原生依赖声明在
 *    entry/oh-package.json5，C++ 侧的链接见 cpp/CMakeLists.txt 的 manual_link_libraries。
 *    新增此类库时三处需同步修改。
 *
 * 注意：react-native-linear-gradient 是纯 C++ 实现（ArkTS 入口为空），只在 C++ 侧接入。
 */

import type { RNPackageContext, RNOHPackage } from '@rnoh/react-native-openharmony';
import { createRNOHPackages as createRNOHPackagesAutolinking } from './RNOHPackagesFactory';
import { ReanimatedPackage } from '@react-native-ohos/react-native-reanimated';
import { ReanimatedWorkletPackage } from '@react-native-ohos/react-native-worklets';
import { RNDeviceInfoPackage } from '@react-native-oh-tpl/react-native-device-info';
import { DocumentPickerPackage } from '@react-native-oh-tpl/react-native-document-picker';
import { FsPackage } from '@react-native-oh-tpl/react-native-fs';
import { RNKeepAwakePackage } from '@react-native-oh-tpl/react-native-keep-awake';
import { ViewPagerPackage } from '@react-native-oh-tpl/react-native-pager-view';
import { PermissionsPackage } from '@react-native-oh-tpl/react-native-permissions';
import { SafeAreaViewPackage } from '@react-native-oh-tpl/react-native-safe-area-context';
import { SvgPackage } from '@react-native-oh-tpl/react-native-svg';
import { FlashListPackage } from './FlashListPackage';
import { MusicFreePackage } from './MusicFreePackage';

export function getRNOHPackages(ctx: RNPackageContext): RNOHPackage[] {
  return [
    // 1. autolinking 收集的三方库
    ...createRNOHPackagesAutolinking(ctx),
    // 2. 手动接入的三方库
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
    new FlashListPackage(ctx),
    // MusicFree 自研模块（键值存储等）
    new MusicFreePackage(ctx),
  ];
}
