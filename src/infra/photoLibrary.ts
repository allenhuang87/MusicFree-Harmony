/**
 * 相册写入：把本地图片存进系统相册
 * 鸿蒙版：expo-media-library 没有鸿蒙移植版，此能力暂不可用。
 * 接口保持不变，权限申请一律返回 denied——调用方据此提示用户，而不会引导去系统设置里找一个不存在的权限项
 * （原实现：Android 媒体库 / iOS 照片，只申请写权限，不取得读取用户相册的能力）
 */

/** 相册写入权限态：granted=可写；denied=未授予、可再请求；blocked=永久拒绝、需去系统设置 */
export type PhotoLibraryAccessStatus = 'granted' | 'denied' | 'blocked';

/** 鸿蒙暂不支持写入相册：恒返回 denied */
export async function requestPhotoLibraryWriteAccess(): Promise<PhotoLibraryAccessStatus> {
    return 'denied';
}

/** 鸿蒙暂不支持保存图片到相册：调用即抛出明确错误 */
export async function saveImageToPhotoLibrary(path: string, album?: string): Promise<void> {
    void path;
    void album;
    throw new Error('当前平台暂不支持保存到相册');
}
