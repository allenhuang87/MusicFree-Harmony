/**
 * 剪贴板：复制纯文本（歌曲 ID / 作者 / 专辑等）
 * 鸿蒙版：改用 RN 自带的 Clipboard（expo-clipboard 无鸿蒙移植版）
 */
import { Clipboard } from 'react-native';

/** 复制纯文本到系统剪贴板 */
export async function copyText(text: string): Promise<void> {
    Clipboard.setString(text);
}
