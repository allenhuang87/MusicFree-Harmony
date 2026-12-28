/**
 * MusicFree 自研的 TurboModule 在 RNOH 上的登记处。
 *
 * 模块的 C++ / ArkTS 接口由 codegen-harmony 依据 src/native/specs 生成（见 codegen/generated），
 * 这里负责「按名字把 JS 的调用接到具体的 ArkTS 实现」。
 *
 * 两类登记：
 * - 已实现：MusicFreeKv（键值存储）、NativeTimer（定时）、NativeAudioEngine（音频播放，基于 AVPlayer）、
 *   NativeSystem（退出应用、沉浸式系统栏、网络类型等 OS 门与动作）、NativeSharedStorage（文件另存 / 路径还原）、
 *   NativeSessionLyric（车机 / 蓝牙歌词，写入媒体会话元数据）。
 * - 存根（鸿蒙版尚未实现，模块存在但功能不可用）：NativeAppWidget、NativeArchive、NativeAudioTags、
 *   NativeDownloadEngine、NativeFloatingLyric、NativeMediaLibrary、NativeMediaScanner。
 *   见 ./turbomodule/UnimplementedStubTurboModules.ts 的说明——只要有 codegen 包装的模块都必须有 ArkTS 实现，
 *   否则 JS 取模块时 RNOH 会抛出致命错误，应用无法启动。
 *
 * 新增原生模块时：先在 src/native/specs 下写声明（codegen 据此生成 C++ 包装），再在下方 createTurboModule
 * 中按名字返回实现类，并在 MODULE_NAMES 中登记。
 */
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import { TurboModulesFactory } from '@rnoh/react-native-openharmony/ts';
import type { TurboModule, TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import { KvTurboModule } from './turbomodule/KvTurboModule';
import { NativeTimerTurboModule } from './turbomodule/NativeTimerTurboModule';
import { NativeAudioEngineTurboModule } from './turbomodule/NativeAudioEngineTurboModule';
import { NativeSystemTurboModule } from './turbomodule/NativeSystemTurboModule';
import { NativeDownloadEngineTurboModule } from './turbomodule/NativeDownloadEngineTurboModule';
import { NativeSharedStorageTurboModule } from './turbomodule/NativeSharedStorageTurboModule';
import { NativeMediaScannerTurboModule } from './turbomodule/NativeMediaScannerTurboModule';
import { SessionLyricTurboModule } from './turbomodule/SessionLyricTurboModule';
import {
  NativeAppWidgetTurboModule,
  NativeArchiveTurboModule,
  NativeAudioTagsTurboModule,
  NativeFloatingLyricTurboModule,
  NativeMediaLibraryTurboModule,
} from './turbomodule/UnimplementedStubTurboModules';

/** 本工程登记的全部 TurboModule 名字（须与 src/native/specs 下的声明一一对应） */
const MODULE_NAMES: string[] = [
  KvTurboModule.NAME,
  NativeTimerTurboModule.NAME,
  NativeAudioEngineTurboModule.NAME,
  NativeSystemTurboModule.NAME,
  NativeSharedStorageTurboModule.NAME,
  NativeAppWidgetTurboModule.NAME,
  NativeArchiveTurboModule.NAME,
  NativeAudioTagsTurboModule.NAME,
  NativeDownloadEngineTurboModule.NAME,
  NativeFloatingLyricTurboModule.NAME,
  NativeMediaLibraryTurboModule.NAME,
  NativeMediaScannerTurboModule.NAME,
  SessionLyricTurboModule.NAME,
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
      case NativeMediaScannerTurboModule.NAME:
        return new NativeMediaScannerTurboModule(this.ctx);
      case SessionLyricTurboModule.NAME:
        return new SessionLyricTurboModule(this.ctx);
      // —— 以下为存根：鸿蒙版尚未实现 ——
      case NativeAppWidgetTurboModule.NAME:
        return new NativeAppWidgetTurboModule(this.ctx);
      case NativeArchiveTurboModule.NAME:
        return new NativeArchiveTurboModule(this.ctx);
      case NativeAudioTagsTurboModule.NAME:
        return new NativeAudioTagsTurboModule(this.ctx);
      case NativeDownloadEngineTurboModule.NAME:
        return new NativeDownloadEngineTurboModule(this.ctx);
      case NativeFloatingLyricTurboModule.NAME:
        return new NativeFloatingLyricTurboModule(this.ctx);
      case NativeMediaLibraryTurboModule.NAME:
        return new NativeMediaLibraryTurboModule(this.ctx);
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
