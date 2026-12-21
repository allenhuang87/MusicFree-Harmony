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

type Spec = NativeSystem.Spec;
type StorageVolumeInfo = NativeSystem.StorageVolumeInfo;

export class NativeSystemTurboModule extends TurboModule implements Spec {
  public static readonly NAME = 'NativeSystem';

  constructor(ctx: TurboModuleContext) {
    super(ctx);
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
