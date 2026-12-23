/**
 * 系统文件选择器：选单个文件，返回可立即读取的 URI
 * 鸿蒙版改用 react-native-document-picker 的鸿蒙移植版（expo-document-picker 无鸿蒙实现）
 */
import { readFile, stat } from '@dr.pogodin/react-native-fs';
import {
    isCancel,
    pickSingle,
} from '@react-native-oh-tpl/react-native-document-picker';

import { os } from '@/infra/device';

/** 选中的文件 */
export interface PickedFile {
    /** 所选文件的 URI，供当前流程立即读取（不复制到 cache） */
    uri: string;
    /** 原始文件名，含扩展名 */
    name: string;
}

/**
 * 把调用方传入的 MIME 类型换成鸿蒙文件选择器能用的过滤条件。
 *
 * 鸿蒙移植版把 `type` 参数当作「文件后缀名列表」直接交给系统选择器（fileSuffixFilters），
 * 而不是 MIME 类型。安卓上表示「不限类型」的通配写法、图片的「image 斜杠星号」、
 * 备份用的 application/json，在鸿蒙上都会被当成后缀去匹配，结果是一个文件都匹配不上，
 * 选择器显示「没有文件」（表现：从本地文件安装插件时看不到任何 .js 文件）。
 *
 * 返回 undefined 表示不设置过滤条件（选择器显示全部文件）。
 */
function toHarmonyPickerTypes(types: string[] | undefined): string[] | undefined {
    if (!types || types.length === 0) {
        return undefined;
    }
    const suffixes = new Set<string>();
    for (const type of types) {
        const t = type.trim().toLowerCase();
        if (t === '' || t === '*/*' || t === '*') {
            return undefined; // 任一「不限类型」即整体不限
        }
        const mapped = HARMONY_PICKER_SUFFIXES[t];
        if (mapped) {
            for (const s of mapped) {
                suffixes.add(s);
            }
        }
    }
    // 全部类型都无对应后缀时不设置过滤，宁可多显示也不能把可选文件全部藏起来
    return suffixes.size > 0 ? [...suffixes] : undefined;
}

/** MIME 类型 -> 鸿蒙选择器的文件后缀（带点） */
const HARMONY_PICKER_SUFFIXES: Readonly<Record<string, readonly string[]>> = {
    'application/json': ['.json'],
    'text/plain': ['.txt'],
    'text/javascript': ['.js'],
    'application/javascript': ['.js'],
    'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'],
    'image/png': ['.png'],
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/webp': ['.webp'],
};

/** 打开系统文件选择器选单个文件；用户取消返回 undefined */
export async function pickFile(options?: {
    /** 允许的 MIME 类型，缺省不限类型 */
    types?: string[];
}): Promise<PickedFile | undefined> {
    try {
        const pickerTypes =
            os === 'harmony'
                ? toHarmonyPickerTypes(options?.types)
                : (options?.types ?? ['*/*']);
        const result = await pickSingle(
            pickerTypes ? { type: pickerTypes } : {},
        );
        return {
            uri: result.uri,
            name: result.name ?? result.uri.split('/').pop() ?? '',
        };
    } catch (error) {
        // 用户取消以错误形式返回，由 isCancel 识别
        if (isCancel(error)) {
            return undefined;
        }
        throw error;
    }
}

/** 选中的文本文件 */
export interface PickedText {
    /** 原始文件名，含扩展名 */
    name: string;
    /** 按 UTF-8 解码的全文；不做编码猜测，调用方自行判断结果是否可用 */
    text: string;
}

/**
 * 选一个文件并按 UTF-8 读出全文；用户取消返回 undefined
 *
 * `maxBytes` 是必要的护栏：选择器不限类型时用户可能误选几百 MB 的视频，
 * 整份读进 JS 会连着缓存复制、过桥与内存峰值一起爆。超限按读取失败抛出
 */
export async function pickTextFile(options?: {
    types?: string[];
    maxBytes?: number;
}): Promise<PickedText | undefined> {
    const picked = await pickFile({ types: options?.types });
    if (!picked) {
        return undefined;
    }
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined) {
        const { size } = await stat(picked.uri);
        if (size > maxBytes) {
            throw new Error(`文件过大：${size} > ${maxBytes}`);
        }
    }
    return { name: picked.name, text: await readFile(picked.uri, 'utf8') };
}
