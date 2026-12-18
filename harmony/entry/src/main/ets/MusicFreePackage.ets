/**
 * MusicFree 自研的 TurboModule 在 RNOH 上的登记处。
 *
 * 模块的 C++ / ArkTS 接口由 codegen-harmony 依据 src/native/specs 生成（见 codegen/generated），
 * 这里只负责「按名字把 JS 的调用接到具体的 ArkTS 实现」。
 *
 * 当前登记的实现分两类：
 * - 已实现：MusicFreeKv（键值存储）、NativeTimer（定时，替代实现）；
 * - 存根：NativeAudioEngine / NativeSystem / NativeSharedStorage —— 模块存在但功能未实现。
 *   它们是启动路径上的强制依赖（JS 侧以 getEnforcing 获取），缺少会使应用启动崩溃。
 *
 * 新增原生模块时：在下方 createTurboModule 中按名字返回实现类，并在 MODULE_NAMES 中登记。
 */
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import { TurboModulesFactory } from '@rnoh/react-native-openharmony/ts';
import type { TurboModule, TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import { KvTurboModule } from './turbomodule/KvTurboModule';
import { NativeTimerTurboModule } from './turbomodule/NativeTimerTurboModule';
import { NativeAudioEngineTurboModule } from './turbomodule/NativeAudioEngineTurboModule';
import {
  NativeSharedStorageTurboModule,
  NativeSystemTurboModule,
} from './turbomodule/UnimplementedStubTurboModules';

/** 本工程登记的全部 TurboModule 名字 */
const MODULE_NAMES: string[] = [
  KvTurboModule.NAME,
  NativeTimerTurboModule.NAME,
  NativeAudioEngineTurboModule.NAME,
  NativeSystemTurboModule.NAME,
  NativeSharedStorageTurboModule.NAME,
];

class MusicFreeTurboModulesFactory extends TurboModulesFactory {
  createTurboModule(name: string): TurboModule | null {
    switch (name) {
      case KvTurboModule.NAME:
        return new KvTurboModule(this.ctx);
      case NativeTimerTurboModule.NAME:
        return new NativeTimerTurboModule(this.ctx);
      case NativeAudioEngineTurboModule.NAME:
        return new NativeAudioEngineTurboModule(this.ctx);
      case NativeSystemTurboModule.NAME:
        return new NativeSystemTurboModule(this.ctx);
      case NativeSharedStorageTurboModule.NAME:
        return new NativeSharedStorageTurboModule(this.ctx);
      default:
        return null;
    }
  }

  hasTurboModule(name: string): boolean {
    return MODULE_NAMES.includes(name);
  }
}

export class MusicFreePackage extends RNOHPackage {
  createTurboModulesFactory(ctx: TurboModuleContext): TurboModulesFactory {
    return new MusicFreeTurboModulesFactory(ctx);
  }
}
