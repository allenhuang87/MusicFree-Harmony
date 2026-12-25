/**
 * libtaglib_harmony.so 的类型声明（只声明本工程用到的部分）。
 *
 * 这个原生库是预编译的 TagLib 2.3.1（Apache-2.0），文件位于 entry/libs/taglib_harmony/，
 * 取自 ohpm 包 @dabing/taglib_harmony 1.1.2 的 libs/ 目录并原样复制；接入原因与方式见
 * entry/src/main/cpp/CMakeLists.txt 末尾的说明。
 * 本工程不使用该包的 ArkTS 封装层，而是按鸿蒙的约定直接加载 .so。字段名与取值以该包随附的
 * src/main/cpp/types/taglib_harmony/index.d.ts 为准；升级 .so 时需对照它复核本文件。
 *
 * 放在 ets/native/<库名>/<库名>.d.ts 是 ArkTS 为 .so 声明类型的固定位置，
 * `import lib from 'libxxx.so'` 据此获得类型。
 */

/** 原生层读取到的音频元数据；封面为图片的原始字节 */
export interface AudioMetadata {
    /** 标题 */
    title: string;
    /** 艺术家 */
    artist: string;
    /** 专辑 */
    album: string;
    /** 专辑艺术家 */
    albumArtist: string;
    /** 时长（毫秒） */
    durationMs: number;
    /** 封面图片的原始字节（JPEG / PNG 等）；没有封面时为空（长度为 0 或 null） */
    coverImage: ArrayBuffer | null;
    /** 文件大小（字节） */
    fileSize: number;
    /** 修改时间（Unix 时间戳，秒） */
    modifyTime: number;
}

/**
 * 读取一个音频文件的元数据。读取在工作线程执行，不阻塞界面。
 *
 * @param path 文件的绝对路径。原生层只接受白名单内的路径：/data/storage/、/data/share/、
 *             /storage/media/、/storage/Users/ 之下，其余路径会被拒绝
 * @returns 元数据；路径不合法、文件不存在或无法解析时 Promise 被拒绝
 */
export function readAudioMetadata(path: string): Promise<AudioMetadata>;

declare const libtaglib_harmony: {
    readAudioMetadata: typeof readAudioMetadata;
};

export default libtaglib_harmony;
