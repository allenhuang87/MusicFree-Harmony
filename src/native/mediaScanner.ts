/**
 * MediaScanner 原生桥适配层：包裹 codegen spec（`./specs/NativeMediaScanner`）
 * 纯桥、React-free——`core/localMusic` 属主。正式代码从 `@/native/mediaScanner` 用，禁直接 import `./specs`
 * 事件（分批进度/完成/出错）由 core 订阅、按 scanId 丢弃已取消旧扫描的迟到事件
 */

import { NativeEventEmitter, type EventSubscription } from 'react-native';

import Native from './specs/NativeMediaScanner';

import type {
    ScanOptions,
    ScanProgressEvent,
    ScanCompleteEvent,
    ScanErrorEvent,
} from './specs/NativeMediaScanner';

// DTO 直接 re-export（不重定义，避免第二真相源）
export type {
    ScannedAudioFile,
    ScanOptions,
    ScanProgressEvent,
    ScanCompleteEvent,
    ScanErrorEvent,
} from './specs/NativeMediaScanner';

/**
 * 当前平台是否提供扫描器（Android 与鸿蒙已实现；iOS 未实现，core/UI 据此隐藏本地音乐入口）
 *
 * 鸿蒙版的扫描方式与 Android 不同：系统不允许应用列出所选文件夹的内容，
 * 故由原生打开系统文件选择器、用户选定文件后再读取标签（见原生侧 NativeMediaScannerTurboModule）。
 * 对 JS 侧而言调用方式与事件契约不变
 */
export const isMediaScannerSupported = Native != null;

// 守卫：不支持的平台上调用时明确报错，而非静默让事件永不到达
function required(): NonNullable<typeof Native> {
    if (Native == null) {
        throw new Error('[MediaScanner] 本地音乐扫描在当前平台不可用');
    }
    return Native;
}

/** 启动扫描（原生后台线程、两阶段、分批经事件回传）；重复调按新 scanId、先取消上次 */
export function startScan(options: ScanOptions): void {
    required().startScan(options);
}

/** 取消指定代次（取消后不再发该 scanId 的完成/删除结算） */
export function cancelScan(scanId: number): void {
    required().cancelScan(scanId);
}

/**
 * 订阅扫描事件，兼容两种约定（与 downloadEngine 的做法一致）：
 * - Codegen 的 EventEmitter 属性（Android / iOS / 单元测试的 mock）：直接调用并返回退订函数；
 * - 鸿蒙：`Native.onXxx` 这类属性不存在，原生模块只实现 addListener / removeListeners，
 *   JS 需用 NativeEventEmitter 按事件名订阅（事件名去掉 on 前缀）。
 * 不做这个兼容时，鸿蒙上调用 `Native.onScanProgress` 会得到「undefined is not a function」
 */
type RuntimeWithEmitter = typeof globalThis & {
    __musicFreeScanEventEmitter?: NativeEventEmitter;
};

function subscribe<T>(
    pick: (native: NonNullable<typeof Native>) => unknown,
    eventName: string,
    cb: (payload: T) => void,
): EventSubscription {
    const native = required();
    const codegenEmitter = pick(native) as
        | ((listener: (payload: T) => void) => EventSubscription)
        | undefined;
    if (typeof codegenEmitter === 'function') {
        return codegenEmitter(cb);
    }
    const runtime = globalThis as RuntimeWithEmitter;
    const nativeEmitter =
        runtime.__musicFreeScanEventEmitter ??
        (runtime.__musicFreeScanEventEmitter = new NativeEventEmitter(
            native as unknown as {
                addListener: (eventName: string) => void;
                removeListeners: (count: number) => void;
            },
        ));
    return nativeEmitter.addListener(eventName, cb);
}

/** 订阅分批进度（含本批曲目） */
export function onScanProgress(listener: (e: ScanProgressEvent) => void) {
    return subscribe<ScanProgressEvent>(
        native => (native as unknown as { onScanProgress?: unknown }).onScanProgress,
        'scanProgress',
        listener,
    );
}

/** 订阅扫描完成（差量 removed/failed + 统计） */
export function onScanComplete(listener: (e: ScanCompleteEvent) => void) {
    return subscribe<ScanCompleteEvent>(
        native => (native as unknown as { onScanComplete?: unknown }).onScanComplete,
        'scanComplete',
        listener,
    );
}

/** 订阅扫描出错（整轮失败） */
export function onScanError(listener: (e: ScanErrorEvent) => void) {
    return subscribe<ScanErrorEvent>(
        native => (native as unknown as { onScanError?: unknown }).onScanError,
        'scanError',
        listener,
    );
}
