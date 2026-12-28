/**
 * NativeSessionLyric 的鸿蒙实现（车机 / 蓝牙歌词）。
 *
 * JS 侧（core/sessionLyric）在开关打开时把当前句与整首歌词推送过来；本模块只负责把它们存进
 * SessionLyricState，由播放引擎在更新媒体会话元数据时读取并写入 AVSession。
 *
 * 与 Android 版的差异：Android 往媒体会话元数据的 extras 里写一组私有键（ucar.media.metadata.*），
 * 鸿蒙的 AVMetadata 没有自定义字段，改为使用系统的两个标准字段——singleLyricText（当前句）与 lyric（整首）；
 * 同时沿用 Android 的做法，把当前句写进标题，供只读标题的车机使用。写入规则见 NativeAudioEngineTurboModule。
 *
 * 本模块的方法都是同步的空操作返回（fire-and-forget），不抛错：歌词只是附加信息，任何失败都不应影响播放。
 */
import { TurboModule } from '@rnoh/react-native-openharmony/ts';
import type { TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeSessionLyric } from '../codegen/generated/turboModules/NativeSessionLyric';
import { SessionLyricState } from './SessionLyricState';

export class SessionLyricTurboModule extends TurboModule implements NativeSessionLyric.Spec {
  public static readonly NAME = 'NativeSessionLyric';

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  setEnabled(enabled: boolean): void {
    SessionLyricState.setEnabled(enabled);
  }

  setLine(platform: string, id: string, line: string | null): void {
    SessionLyricState.setLine(platform, id, line);
  }

  setWholeLyric(platform: string, id: string, lrc: string | null): void {
    SessionLyricState.setWholeLyric(platform, id, lrc);
  }

  setDesktopLyric(enabled: boolean, locked: boolean): void {
    SessionLyricState.setDesktopLyric(enabled, locked);
  }
}
