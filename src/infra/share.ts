/**
 * 系统分享
 * 鸿蒙版：文本走 RN 自带的 Share；图片与文件原本依赖 expo-sharing（鸿蒙无移植版），
 * 暂不可用——调用时抛出明确错误，由调用方现有的错误处理提示用户
 */

import { Share } from 'react-native';

/** 打开系统分享面板分享文本；title 作为 Android chooser 标题（其他平台按 RN 支持处理） */
export async function shareText(text: string, title?: string): Promise<void> {
    await Share.share(
        { message: text },
        title ? { dialogTitle: title } : undefined,
    );
}

/** 鸿蒙暂不支持的能力：抛出明确错误，交由调用方的 catch 提示用户 */
function unsupported(what: string): never {
    throw new Error(`当前平台暂不支持分享${what}`);
}

/** 打开系统分享面板分享本地图片；path 可为裸路径或 file:// URI（鸿蒙上暂不支持） */
export async function shareImage(path: string, title?: string): Promise<void> {
    void path;
    void title;
    unsupported('图片');
}

/**
 * 打开系统分享面板分享任意本地文件；path 为裸绝对路径（也接受 file:// URI）
 * mimeType 原样作为分享 intent 的类型（Android）：自定义扩展名（如 .mfeffect）用 `application/octet-stream`
 * 鸿蒙上暂不支持
 */
export async function shareFile(
    path: string,
    mimeType: string,
    title?: string,
): Promise<void> {
    void path;
    void mimeType;
    void title;
    unsupported('文件');
}
