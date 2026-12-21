/**
 * 鸿蒙版尚未实现的原生模块的存根实现。
 *
 * 为什么需要这些存根：
 *   RNOH 查找 TurboModule 的流程是「C++ 侧按 codegen 名单创建对象 → 向 ArkTS 工厂要实例」。
 * 这些模块在 src/native/specs 下有声明，codegen 为它们生成了 C++ 包装，所以 C++ 侧认识它们；
 * 但鸿蒙原生侧没有对应功能。此时 JS 用 `TurboModuleRegistry.get()` 取模块，**不会返回 null，而是直接抛出
 * 致命错误**「Couldn't find Turbo Module on the ArkTs side」，应用启动随之失败
 * （上游的设计假设是「原生缺席时 get() 返回 null」，这在 iOS 上成立，在 RNOH 上不成立）。
 *
 * 存根的职责只是让模块「存在」：各方法不提供实际功能——异步方法返回被拒绝的 Promise（错误码
 * E_UNSUPPORTED），同步方法为空操作。上层据此把功能视为不支持，不会向用户展示入口：
 *   - 桌面小部件 / 车机浏览树 / 车机歌词 / 桌面歌词：JS 侧以 Platform.OS === 'android' 守卫，鸿蒙上不调用
 *   - 下载引擎 / 本地音乐扫描：JS 侧的 isXxxSupported 已同时排除鸿蒙
 *   - 归档 / 音频标签：JS 侧在调用时经 required() 守卫报 unsupported
 *
 * 实现某个模块时，用真实实现替换对应的存根类并保持 NAME 不变；登记处见 ../MusicFreePackage.ets。
 */
import { TurboModule } from '@rnoh/react-native-openharmony/ts';
import type { TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeAppWidget } from '../codegen/generated/turboModules/NativeAppWidget';
import type { NativeArchive } from '../codegen/generated/turboModules/NativeArchive';
import type { NativeAudioTags } from '../codegen/generated/turboModules/NativeAudioTags';
import type { NativeDownloadEngine } from '../codegen/generated/turboModules/NativeDownloadEngine';
import type { NativeFloatingLyric } from '../codegen/generated/turboModules/NativeFloatingLyric';
import type { NativeMediaLibrary } from '../codegen/generated/turboModules/NativeMediaLibrary';
import type { NativeMediaScanner } from '../codegen/generated/turboModules/NativeMediaScanner';
import type { NativeSessionLyric } from '../codegen/generated/turboModules/NativeSessionLyric';

/** 带 E_UNSUPPORTED 错误码的拒绝：RNOH 会把 Error.code 原样传给 JS（ArkTS 不允许交叉类型断言，故用子类） */
class UnsupportedError extends Error {
  readonly code: string;

  constructor(message: string) {
    super(message);
    this.code = 'E_UNSUPPORTED';
  }
}

/** 存根基类：提供统一的「不支持」错误与事件订阅空实现 */
abstract class UnsupportedTurboModule extends TurboModule {
  /** 模块名，用于拼接「不支持」的错误信息 */
  protected abstract getModuleName(): string;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  protected reject<T>(method: string): Promise<T> {
    return Promise.reject(new UnsupportedError(`${this.getModuleName()}.${method} 在鸿蒙版中尚未实现`));
  }

  // —— 事件订阅：RNOH 约定原生模块提供这两个方法；存根不产生任何事件 ——
  addListener(_eventName: string): void {}

  removeListeners(_count: number): void {}
}

export class NativeAppWidgetTurboModule extends UnsupportedTurboModule implements NativeAppWidget.Spec {
  public static readonly NAME = 'NativeAppWidget';
  protected getModuleName(): string {
    return NativeAppWidgetTurboModule.NAME;
  }

  getBackgroundStyle(): Promise<string> {
    return this.reject('getBackgroundStyle');
  }

  setBackgroundStyle(_style: string): Promise<void> {
    return this.reject('setBackgroundStyle');
  }

  setFavorite(_platform: string, _id: string, _favorited: boolean): void {}

  setLyricLines(_platform: string, _id: string, _current: string, _next: string): void {}

  hasLyricWidget(): Promise<boolean> {
    return this.reject('hasLyricWidget');
  }

  consumeNowPlayingRequest(): Promise<boolean> {
    return this.reject('consumeNowPlayingRequest');
  }
}

export class NativeArchiveTurboModule extends UnsupportedTurboModule implements NativeArchive.Spec {
  public static readonly NAME = 'NativeArchive';
  protected getModuleName(): string {
    return NativeArchiveTurboModule.NAME;
  }

  list(_zipPath: string, _maxEntries: number): Promise<NativeArchive.ArchiveEntry[]> {
    return this.reject('list');
  }

  readText(_zipPath: string, _entry: string, _maxBytes: number): Promise<string> {
    return this.reject('readText');
  }

  extract(_zipPath: string, _entry: string, _destDir: string, _maxBytes: number): Promise<NativeArchive.ExtractedEntry> {
    return this.reject('extract');
  }

  create(_destPath: string, _entries: NativeArchive.ArchiveSource[]): Promise<void> {
    return this.reject('create');
  }
}

export class NativeAudioTagsTurboModule extends UnsupportedTurboModule implements NativeAudioTags.Spec {
  public static readonly NAME = 'NativeAudioTags';
  protected getModuleName(): string {
    return NativeAudioTagsTurboModule.NAME;
  }

  readTags(_fileLocation: string): Promise<NativeAudioTags.AudioTagSnapshot> {
    return this.reject('readTags');
  }

  readTagsBatch(_fileLocations: string[]): Promise<NativeAudioTags.AudioTagSnapshot[]> {
    return this.reject('readTagsBatch');
  }

  writeTags(_fileLocation: string, _patch: NativeAudioTags.AudioTagPatch): Promise<NativeAudioTags.AudioTagSnapshot> {
    return this.reject('writeTags');
  }

  extractPrimaryCover(_fileLocation: string, _destPath: string): Promise<NativeAudioTags.CoverExtractResult> {
    return this.reject('extractPrimaryCover');
  }
}

export class NativeDownloadEngineTurboModule extends UnsupportedTurboModule implements NativeDownloadEngine.Spec {
  public static readonly NAME = 'NativeDownloadEngine';
  protected getModuleName(): string {
    return NativeDownloadEngineTurboModule.NAME;
  }

  setup(_options: NativeDownloadEngine.DownloadSetupOptions): Promise<void> {
    return this.reject('setup');
  }

  start(_request: NativeDownloadEngine.DownloadRequest): Promise<NativeDownloadEngine.StartAck> {
    return this.reject('start');
  }

  pause(_taskId: string): Promise<void> {
    return this.reject('pause');
  }

  cancel(_taskId: string): Promise<void> {
    return this.reject('cancel');
  }

  getActiveTasks(): Promise<NativeDownloadEngine.ActiveDownload[]> {
    return this.reject('getActiveTasks');
  }

  getUnackedCompletions(): Promise<NativeDownloadEngine.CompletionReceipt[]> {
    return this.reject('getUnackedCompletions');
  }

  ackCompletion(_taskId: string): void {}

  setNotificationContext(_context: NativeDownloadEngine.NotificationContext): void {}

  cleanupOrphans(_downloadRoot: string, _liveStagingKeys: string[]): Promise<number> {
    return this.reject('cleanupOrphans');
  }
}

export class NativeFloatingLyricTurboModule extends UnsupportedTurboModule implements NativeFloatingLyric.Spec {
  public static readonly NAME = 'NativeFloatingLyric';
  protected getModuleName(): string {
    return NativeFloatingLyricTurboModule.NAME;
  }

  show(_config: NativeFloatingLyric.FloatingLyricConfig): Promise<void> {
    return this.reject('show');
  }

  hide(): Promise<void> {
    return this.reject('hide');
  }

  update(_config: NativeFloatingLyric.FloatingLyricConfig): Promise<void> {
    return this.reject('update');
  }

  setLine(_original: string, _translation: string | null): void {}

  setPlaying(_playing: boolean): void {}
}

export class NativeMediaLibraryTurboModule extends UnsupportedTurboModule implements NativeMediaLibrary.Spec {
  public static readonly NAME = 'NativeMediaLibrary';
  protected getModuleName(): string {
    return NativeMediaLibraryTurboModule.NAME;
  }

  setList(_listId: string, _entries: NativeMediaLibrary.MediaLibraryEntry[]): void {}

  completePlayRequest(_requestId: number, _slotId: number): void {}
}

export class NativeMediaScannerTurboModule extends UnsupportedTurboModule implements NativeMediaScanner.Spec {
  public static readonly NAME = 'NativeMediaScanner';
  protected getModuleName(): string {
    return NativeMediaScannerTurboModule.NAME;
  }

  startScan(_options: NativeMediaScanner.ScanOptions): void {}

  cancelScan(_scanId: number): void {}
}

export class NativeSessionLyricTurboModule extends UnsupportedTurboModule implements NativeSessionLyric.Spec {
  public static readonly NAME = 'NativeSessionLyric';
  protected getModuleName(): string {
    return NativeSessionLyricTurboModule.NAME;
  }

  setEnabled(_enabled: boolean): void {}

  setLine(_platform: string, _id: string, _line: string | null): void {}
}
