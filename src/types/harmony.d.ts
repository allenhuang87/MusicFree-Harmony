/**
 * 鸿蒙移植版库的类型补充（@react-native-oh-tpl/*）
 *
 * 这几个移植版的类型入口与实际导出不一致，TypeScript 按 package.json 找不到可用类型：
 * - react-native-linear-gradient：index.d.ts 用 `declare module 'react-native-linear-gradient'`
 *   给原包名声明类型，从移植版包名导入时被判定为「不是模块」
 * - react-native-keep-awake：没有类型声明
 * - react-native-document-picker：鸿蒙专用的 pickSingle / isCancel 在 index.harmony.d.ts，
 *   而 package.json 的 types 指向不含它们的 index.d.ts
 *
 * 这里只声明 MusicFree 实际用到的部分
  *
 * 本文件必须是一个模块（见文末的空 export）：没有 import / export 的 .d.ts 是全局脚本，
 * 其中的 declare module 会【覆盖】原模块而不是【扩展】，把原有导出全部遮蔽掉。
 */

/** 与移植版 index.d.ts 中的 LinearGradientProps 一致 */
declare module '@react-native-oh-tpl/react-native-linear-gradient' {
    import type * as React from 'react';
    import type * as ReactNative from 'react-native';

    export interface LinearGradientProps extends ReactNative.ViewProps {
        colors: (string | number)[];
        start?: { x: number; y: number };
        end?: { x: number; y: number };
        locations?: number[];
        useAngle?: boolean;
        angleCenter?: { x: number; y: number };
        angle?: number;
    }

    /** 组件类型：默认导出与具名导出都是它（移植版 index.js 两种都导出），与 Expo 的具名写法兼容 */
    type LinearGradientComponent = React.ComponentType<LinearGradientProps>;

    export default LinearGradientComponent;
    export const LinearGradient: LinearGradientComponent;
}

/** 移植版默认导出一个组件类，常亮的开关是它的静态方法 */
declare module '@react-native-oh-tpl/react-native-keep-awake' {
    import type { ComponentType } from 'react';

    interface KeepAwakeProps {
        children?: React.ReactNode;
    }

    const KeepAwake: ComponentType<KeepAwakeProps> & {
        /** 开启屏幕常亮 */
        activate(): void;
        /** 关闭屏幕常亮 */
        deactivate(): void;
    };

    export default KeepAwake;
}

declare module '@react-native-oh-tpl/react-native-document-picker' {
    export interface DocumentPickerResponse {
        uri: string;
        name: string | null;
        type: string | null;
        size: number | null;
        copyError?: string;
        fileCopyUri: string | null;
    }

    export interface DocumentPickerOptions {
        /** MIME 类型列表 */
        type?: string[];
    }

    /** 打开系统文件选择器选单个文件；用户取消时抛出可由 isCancel 识别的错误 */
    export function pickSingle(
        options?: DocumentPickerOptions,
    ): Promise<DocumentPickerResponse>;

    /** 判断错误是否为「用户取消选择」 */
    export function isCancel(error: unknown): boolean;
}

/**
 * FlashList：鸿蒙移植版基于 v1，MusicFree 按 v2 编写
 * - FlashListRef<T>：v2 的列表 ref 类型；v1 里列表类本身就是 ref 的类型
 * - ViewToken<T>：v2 带泛型、item 有类型；v1 的 ViewToken 不带泛型、item 为 any。
 *   这里给 v1 的 ViewToken 补上可选泛型，使 v2 的写法 `ViewToken<T>` 成立
 */
declare module '@shopify/flash-list' {
    export type FlashListRef<T> = FlashList<T>;


    export interface ViewToken<T = any> {
        item: T;
        key: string;
        index: number | null;
        isViewable: boolean;
    }
}

// 空导出：使本文件成为模块，上面的 declare module 才是「扩展」而非「覆盖」
export {};
