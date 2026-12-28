import { TurboModuleRegistry, type TurboModule } from 'react-native';

export interface Spec extends TurboModule {
    /** 开关：关掉时原生立即还原会话元数据并清除歌词键 */
    setEnabled(enabled: boolean): void;
    /**
     * 当前曲（platform + id）的当前句；line 为 null 表示此刻无可显示的行
     * 按换句推送、fire-and-forget；原生只对身份相同的当前曲生效
     */
    setLine(platform: string, id: string, line: string | null): void;
    /**
     * 当前曲（platform + id）的整首歌词：行级 LRC，时间戳已按偏移校正；null 表示没有带时间轴的词
     * 歌词或偏移变化时推送、fire-and-forget；原生只对身份相同的当前曲生效
     */
    setWholeLyric(platform: string, id: string, lrc: string | null): void;
    /**
     * 系统桌面歌词（HarmonyOS）：enabled 为总开关，locked 为锁定态（禁止拖动与操作歌词窗口）
     * 歌词内容沿用 setWholeLyric 推来的整首 LRC，不单独下发；Android 无此功能，忽略该调用
     */
    setDesktopLyric(enabled: boolean, locked: boolean): void;
}

// Android / HarmonyOS：用 get（iOS 无此模块，getEnforcing 在 import 期即抛）
export default TurboModuleRegistry.get<Spec>('NativeSessionLyric');
