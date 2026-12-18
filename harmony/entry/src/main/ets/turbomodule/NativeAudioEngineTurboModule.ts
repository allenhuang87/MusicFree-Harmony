/**
 * NativeAudioEngine 的存根：模块存在，但不播放任何音频。
 *
 * 这是 MusicFree 最核心的原生模块（播放、缓存、音效链）。JS 侧用 TurboModuleRegistry.getEnforcing
 * 获取它，原生侧缺少同名模块会导致应用启动崩溃，因此必须提供本存根——它让应用能够启动并显示界面。
 * 真正的鸿蒙播放引擎尚未实现；实现后用真实类替换本文件中的类，保持 NAME 不变。
 *
 * 各方法的行为：
 * - getEngineVersion（同步）：返回明确的「未实现」标记，不抛错，避免仅查询版本就使调用方崩溃；
 * - 其余异步方法：返回被拒绝的 Promise，由调用方已有的错误处理提示用户；
 * - 其余同步方法：不产生任何效果（它们是事件回执 / 参数下发，没有有意义的失败路径可回报）。
 */
import { TurboModule } from '@rnoh/react-native-openharmony/ts';
import type { TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeAudioEngine } from '../../codegen/generated/turboModules/NativeAudioEngine';

type Spec = NativeAudioEngine.Spec;
type AudioItem = NativeAudioEngine.AudioItem;
type AudioSource = NativeAudioEngine.AudioSource;
type SetupOptions = NativeAudioEngine.SetupOptions;
type Progress = NativeAudioEngine.Progress;
type CustomNotificationButtons = NativeAudioEngine.CustomNotificationButtons;
type FxStats = NativeAudioEngine.FxStats;

const MODULE_NAME = 'NativeAudioEngine';
/** 未实现时返回的引擎版本；不应与任何真实引擎版本号相同 */
export const UNIMPLEMENTED_ENGINE_VERSION = 'unimplemented-harmony';

export class NativeAudioEngineTurboModule extends TurboModule implements Spec {
  public static readonly NAME = MODULE_NAME;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  getEngineVersion(): string {
    return UNIMPLEMENTED_ENGINE_VERSION;
  }

  private reject(method: string): Promise<never> {
    return Promise.reject(new Error(`${MODULE_NAME}.${method} 尚未在鸿蒙版中实现`));
  }

  setup(_options: SetupOptions): Promise<void> {
    return this.reject('setup');
  }

  ackProgress(_deliveryId: number): void {}

  provideSource(_requestId: number, _source: AudioSource | null): void {}

  setAudio(_item: AudioItem, _autoPlay: boolean, _next: AudioItem | null, _keepIntent: boolean): Promise<void> {
    return this.reject('setAudio');
  }

  setNext(_next: AudioItem | null): Promise<void> {
    return this.reject('setNext');
  }

  play(): Promise<void> {
    return this.reject('play');
  }

  pause(): Promise<void> {
    return this.reject('pause');
  }

  stop(): Promise<void> {
    return this.reject('stop');
  }

  seekTo(_seconds: number): Promise<void> {
    return this.reject('seekTo');
  }

  setRate(_rate: number): Promise<void> {
    return this.reject('setRate');
  }

  getRate(): Promise<number> {
    return this.reject('getRate');
  }

  setVolume(_volume: number): Promise<void> {
    return this.reject('setVolume');
  }

  setMixWithOthers(_enabled: boolean): void {}

  getProgress(): Promise<Progress> {
    return this.reject('getProgress');
  }

  getState(): Promise<string> {
    return this.reject('getState');
  }

  getPlayWhenReady(): Promise<boolean> {
    return this.reject('getPlayWhenReady');
  }

  updateMeta(_item: AudioItem): Promise<void> {
    return this.reject('updateMeta');
  }

  reset(): Promise<void> {
    return this.reject('reset');
  }

  setCustomNotificationButtons(_buttons: CustomNotificationButtons): void {}

  getCacheSize(): Promise<number> {
    return this.reject('getCacheSize');
  }

  clearCache(): Promise<void> {
    return this.reject('clearCache');
  }

  removeCache(_item: AudioItem): Promise<void> {
    return this.reject('removeCache');
  }

  fxSetChain(_chainJson: string): Promise<void> {
    return this.reject('fxSetChain');
  }

  fxSetParam(_nodeId: string, _param: string, _value: number): void {}

  fxGetStats(): Promise<FxStats> {
    return this.reject('fxGetStats');
  }

  fxGetBuiltins(): Promise<string> {
    return this.reject('fxGetBuiltins');
  }
}
