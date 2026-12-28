/**
 * 车机 / 蓝牙歌词原生桥适配层：包裹裸 codegen spec（`./specs/NativeSessionLyric`）。
 * 纯桥、无副作用；正式代码经 core/sessionLyric 用，禁直接 import `./specs`
 * Android / HarmonyOS：透传原生；其余平台为 no-op。缺模块（注册/打包错误）调用时抛错暴露、不静默
 */
import { Platform } from 'react-native';

import Native from './specs/NativeSessionLyric';

// RN 的类型定义只列了官方平台，鸿蒙由 RNOH 在运行时设置，故先转成 string 再比较（同 infra/device 的 os）
const supported =
    Platform.OS === 'android' || (Platform.OS as string) === 'harmony';

function requireNative(): NonNullable<typeof Native> {
    if (!Native) {
        throw new Error(
            'NativeSessionLyric 未注册：Android / HarmonyOS 期望存在此 TurboModule',
        );
    }
    return Native;
}

/** 会话歌词桥把手：Android / HarmonyOS 透传原生；其余平台 no-op */
export const sessionLyric = {
    setEnabled: (enabled: boolean): void => {
        if (supported) {
            requireNative().setEnabled(enabled);
        }
    },
    setLine: (platform: string, id: string, line: string | null): void => {
        if (supported) {
            requireNative().setLine(platform, id, line);
        }
    },
    setWholeLyric: (platform: string, id: string, lrc: string | null): void => {
        if (supported) {
            requireNative().setWholeLyric(platform, id, lrc);
        }
    },
    // 仅鸿蒙有系统桌面歌词；Android 的实现没有这个方法，不能调
    setDesktopLyric: (enabled: boolean, locked: boolean): void => {
        if ((Platform.OS as string) === 'harmony') {
            requireNative().setDesktopLyric(enabled, locked);
        }
    },
};
