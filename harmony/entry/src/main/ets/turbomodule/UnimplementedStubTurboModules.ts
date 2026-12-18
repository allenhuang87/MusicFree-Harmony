/**
 * 尚未在鸿蒙上实现的原生模块的存根。
 *
 * 这些模块是启动路径上的强制依赖：JS 侧用 TurboModuleRegistry.getEnforcing 获取它们，
 * 原生侧若找不到同名模块，应用会在启动时崩溃。存根让模块「存在」，使应用能够启动；
 * 各方法不提供实际功能，而是明确报告未实现——异步方法返回被拒绝的 Promise，
 * 同步方法抛出错误。调用方已有的错误处理会据此提示用户。
 *
 * 实现某个模块时，用真实实现替换对应的存根类，并保持类名与 NAME 不变。
 */
import { TurboModule } from '@rnoh/react-native-openharmony/ts';
import type { TurboModuleContext } from '@rnoh/react-native-openharmony/ts';

/** 生成「未实现」错误；message 与 JS 侧可读的形式保持一致 */
function notImplemented(moduleName: string, method: string): Error {
  return new Error(`${moduleName}.${method} 尚未在鸿蒙版中实现`);
}

/** 基类：提供统一的错误构造 */
abstract class StubTurboModule extends TurboModule {
  protected abstract readonly stubName: string;

  protected unsupported(method: string): Error {
    return notImplemented(this.stubName, method);
  }

  protected reject(method: string): Promise<never> {
    return Promise.reject(this.unsupported(method));
  }
}

export class NativeSystemTurboModule extends StubTurboModule {
  public static readonly NAME = 'NativeSystem';
  protected readonly stubName = NativeSystemTurboModule.NAME;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  exitApp(): void {
    throw this.unsupported('exitApp');
  }

  isIgnoringBatteryOptimizations(): Promise<boolean> {
    return this.reject('isIgnoringBatteryOptimizations');
  }

  requestIgnoreBatteryOptimizations(): Promise<void> {
    return this.reject('requestIgnoreBatteryOptimizations');
  }

  isAllFilesAccessGranted(): Promise<boolean> {
    return this.reject('isAllFilesAccessGranted');
  }

  requestAllFilesAccess(): Promise<void> {
    return this.reject('requestAllFilesAccess');
  }

  getStorageVolumes(): Promise<object[]> {
    return this.reject('getStorageVolumes');
  }

  canDrawOverlays(): Promise<boolean> {
    return this.reject('canDrawOverlays');
  }

  openOverlaySettings(): Promise<void> {
    return this.reject('openOverlaySettings');
  }

  setImmersiveSystemBars(_enabled: boolean): void {
    throw this.unsupported('setImmersiveSystemBars');
  }
}

export class NativeSharedStorageTurboModule extends StubTurboModule {
  public static readonly NAME = 'NativeSharedStorage';
  protected readonly stubName = NativeSharedStorageTurboModule.NAME;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  saveToDownloads(_sourcePath: string, _fileName: string, _mimeType: string): Promise<string> {
    return this.reject('saveToDownloads');
  }

  findReadableFilePath(_fileLocation: string): Promise<string> {
    return this.reject('findReadableFilePath');
  }

  findDisplayName(_fileLocation: string): Promise<string> {
    return this.reject('findDisplayName');
  }
}
