/**
 * NativeSystem 的鸿蒙实现。
 *
 * 这些是 JS 侧需要的「OS 门与动作」：退出应用、沉浸式系统栏、存储卷枚举、以及若干 Android 特有的权限门。
 * Android 特有的概念在鸿蒙上按「最接近的语义」处理，原则是：不阻塞流程、不崩溃、不假装拥有权限。
 *   - 电池优化白名单：鸿蒙无对应概念，视为已豁免（与 iOS 一致）
 *   - 全文件访问：鸿蒙应用只能访问自己的沙箱目录与用户授权的文件，没有 Android 的
 *     MANAGE_EXTERNAL_STORAGE；返回 false，让 JS 侧走「申请授权」的分支
 *   - 悬浮窗（显示在其他应用上层）：需要系统级权限，普通应用不可用；返回 false
 *   - 存储卷：鸿蒙不向应用暴露多卷，返回应用文件目录所在的内部存储这一个卷
 *   - 沉浸式系统栏：用 window.setWindowSystemBarEnable([]) / setWindowLayoutFullScreen 实现
 */

import { TurboModule, type TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeSystem } from '../codegen/generated/turboModules/NativeSystem';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';
import { connection } from '@kit.NetworkKit';

type Spec = NativeSystem.Spec;
type StorageVolumeInfo = NativeSystem.StorageVolumeInfo;

/** getNetworkBearerType 的约定返回值（见 src/native/specs/NativeSystem.ts） */
const NO_NETWORK = -1;
const UNKNOWN_NETWORK = -2;

export class NativeSystemTurboModule extends TurboModule implements Spec {
  public static readonly NAME = 'NativeSystem';

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  /**
   * 当前默认网络的承载类型，供「仅 Wi-Fi 下载」等计费策略判断。
   * @react-native-community/netinfo 在鸿蒙上没有移植版，故把这一判断收在本模块。
   * 同步读取：取默认网络句柄 → 读其能力里的 bearerTypes。
   */
  getNetworkBearerType(): number {
    try {
      if (!connection.hasDefaultNetSync()) {
        return NO_NETWORK;
      }
      const netHandle = connection.getDefaultNetSync();
      const capabilities = connection.getNetCapabilitiesSync(netHandle);
      const bearerTypes = capabilities.bearerTypes;
      if (bearerTypes === undefined || bearerTypes === null || bearerTypes.length === 0) {
        return UNKNOWN_NETWORK;
      }
      return bearerTypes[0];
    } catch (e) {
      return UNKNOWN_NETWORK;
    }
  }

  /** 退出应用：结束当前 Ability（JS 侧注释说明 iOS 是 no-op；鸿蒙上可以真正退出） */
  exitApp(): void {
    this.ctx.uiAbilityContext.terminateSelf().catch((e: BusinessError) => {
      console.error(`[NativeSystem] terminateSelf 失败 ${e.code}: ${e.message}`);
    });
  }

  async isIgnoringBatteryOptimizations(): Promise<boolean> {
    return true;
  }

  async requestIgnoreBatteryOptimizations(): Promise<void> {}

  async isAllFilesAccessGranted(): Promise<boolean> {
    return false;
  }

  async requestAllFilesAccess(): Promise<void> {
    // 鸿蒙没有对应的设置页可跳转；保持 resolve，由 JS 侧在授权失败时走文件选择器等替代路径
  }

  async getStorageVolumes(): Promise<StorageVolumeInfo[]> {
    // 应用文件目录所在的外部存储根目录；鸿蒙应用不可枚举其它卷
    const volume: StorageVolumeInfo = {
      path: '/storage/media/local',
      name: '',
      isPrimary: true,
      isRemovable: false,
      isMounted: true,
    };
    return [volume];
  }

  async canDrawOverlays(): Promise<boolean> {
    return false;
  }

  async openOverlaySettings(): Promise<void> {}

  async setImmersiveSystemBars(enabled: boolean): Promise<void> {
    try {
      const mainWindow = await window.getLastWindow(this.ctx.uiAbilityContext);
      if (enabled) {
        // 隐藏状态栏与导航栏，内容延伸到屏幕边缘（用户从边缘滑出的栏只作临时覆盖）
        await mainWindow.setWindowLayoutFullScreen(true);
        await mainWindow.setWindowSystemBarEnable([]);
      } else {
        await mainWindow.setWindowSystemBarEnable(['status', 'navigation']);
        await mainWindow.setWindowLayoutFullScreen(false);
      }
    } catch (e) {
      // 取不到窗口（如 Ability 未在前台）时忽略，不影响其它功能
    }
  }
}
