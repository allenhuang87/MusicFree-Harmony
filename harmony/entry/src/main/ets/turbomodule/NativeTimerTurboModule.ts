/**
 * NativeTimer 的鸿蒙实现（替代实现，非存根）
 *
 * 上游语义：由原生 Looper 驱动的后台定时，绕开 RN 在后台对 JS 定时器的节流。
 * 鸿蒙上暂未接入原生定时线程，这里用 ArkTS 的 setTimeout 实现——定时由系统事件循环持有，
 * JS 线程繁忙时不会像 JS 定时器那样被完全饿死，但进程进入深度休眠时会暂停。
 *
 * 该模块是启动路径上的强制依赖（infra/timer.ts 以 getEnforcing 获取并在模块加载时注册事件），
 * 缺少它应用会启动失败，因此必须提供。
 */
import { TurboModule } from '@rnoh/react-native-openharmony/ts';
import type { TurboModuleContext } from '@rnoh/react-native-openharmony/ts';

export class NativeTimerTurboModule extends TurboModule {
  public static readonly NAME = 'NativeTimer';
  /** 定时 id → 系统定时器句柄 */
  private timers: Map<number, number> = new Map();

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  setTimeout(timerId: number, ms: number): void {
    this.clearTimeout(timerId);
    const handle = setTimeout(() => {
      this.timers.delete(timerId);
      // JS 规格里的事件名是 onTimerFire。按 RN Codegen 的约定，on 前缀在原生侧会被去掉
      // （对照：react-native-screens 在 JS 里声明 onAppear，原生事件名为 appear），故这里发 timerFire。
      // 注意：此事件名尚未在真机上验证。若定时到点后 JS 侧收不到回调，应首先核对这里与
      // RNOH 运行时实际派发 / 监听的事件名是否一致。
      this.ctx.rnInstance.emitDeviceEvent('timerFire', { id: timerId });
    }, ms);
    this.timers.set(timerId, handle);
  }

  clearTimeout(timerId: number): void {
    const handle = this.timers.get(timerId);
    if (handle !== undefined) {
      clearTimeout(handle);
      this.timers.delete(timerId);
    }
  }

  /**
   * 事件订阅的登记口。RNOH 0.82 的 ArkTS TurboModule 不支持 Codegen 的事件属性写法
   * （JS 侧 NativeTimer.onTimerFire 为 undefined），JS 侧回退到 NativeEventEmitter，
   * 它订阅 / 退订时会调用这两个方法。事件由 emitDeviceEvent 直接派发，这里无需登记。
   */
  addListener(_eventName: string): void {
  }

  removeListeners(_count: number): void {
  }

  __onDestroy__() {
    super.__onDestroy__();
    this.timers.forEach(handle => clearTimeout(handle));
    this.timers.clear();
  }
}
