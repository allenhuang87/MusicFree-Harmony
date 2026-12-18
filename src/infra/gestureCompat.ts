/**
 * Gesture Handler 兼容层（鸿蒙版）
 *
 * MusicFree 按 Gesture Handler 3.x 的 Hook 式 API 编写（usePanGesture / useTapGesture /
 * useExclusiveGestures）。鸿蒙移植版停留在 2.14，只有对象式 API（Gesture.Pan() 等）。
 * 这里用 2.14 的对象式 API 实现这三个 Hook，业务代码因此无需改动。
 *
 * 回调名对应关系（3.x -> 2.14）：
 *   onActivate    -> onStart
 *   onDeactivate  -> onEnd（成功）
 *   onCancel      -> onEnd（失败）；2.14 无独立回调
 *   onBegin / onUpdate / onFinalize 同名
 */
import {
    Gesture,
    type GestureType,
    type PanGesture,
    type TapGesture,
} from 'react-native-gesture-handler';

// 事件对象的字段由 Gesture Handler 在运行时提供；这里不逐字段声明，避免与各版本的事件类型耦合
/**
 * 命中区外扩（与 RNGH 的 HitSlop 同形）：数值，或按边 / 宽高指定的对象
 * RNGH 2.14 未从包入口导出 HitSlop，故在此自行声明
 */
export type HitSlop =
    | number
    | Partial<
          Record<
              | 'left'
              | 'right'
              | 'top'
              | 'bottom'
              | 'vertical'
              | 'horizontal',
              number
          >
      >
    | Record<'width' | 'left', number>
    | Record<'width' | 'right', number>
    | Record<'width' | 'top' | 'bottom', number>;

type Callback = (event: any, ...rest: unknown[]) => void;

type CommonConfig = {
    enabled?: boolean;
    /** 命中区外扩；可为数值，或按边 / 宽高指定的对象（与 RNGH 的 HitSlop 一致） */
    hitSlop?: HitSlop;
    shouldCancelWhenOutside?: boolean;
    onBegin?: Callback;
    onActivate?: Callback;
    onDeactivate?: Callback;
    onCancel?: Callback;
    onFinalize?: Callback;
};

export type PanGestureConfig = CommonConfig & {
    minDistance?: number;
    maxDistance?: number;
    activeOffsetX?: number | [number, number];
    activeOffsetY?: number | [number, number];
    failOffsetY?: number | [number, number];
    onUpdate?: Callback;
};

export type TapGestureConfig = CommonConfig & {
    maxDistance?: number;
    numberOfTaps?: number;
};

/** 套用两种手势共有的配置项（只处理配置中出现的键） */
function applyCommon<G extends PanGesture | TapGesture>(
    gesture: G,
    config: CommonConfig,
): G {
    if (config.enabled !== undefined) {
        gesture.enabled(config.enabled);
    }
    if (config.hitSlop !== undefined) {
        gesture.hitSlop(config.hitSlop);
    }
    if (config.shouldCancelWhenOutside !== undefined) {
        gesture.shouldCancelWhenOutside(config.shouldCancelWhenOutside);
    }
    return gesture;
}

/** 手势回调默认跑在 UI 线程（与 3.x Hook 的行为一致） */
function applyCallbacks<G extends PanGesture | TapGesture>(
    gesture: G,
    config: CommonConfig,
): G {
    gesture
        .runOnJS(false)
        .onBegin(e => config.onBegin?.(e))
        .onStart(e => config.onActivate?.(e))
        .onEnd((e, success) => {
            if (success) {
                config.onDeactivate?.(e);
            } else {
                config.onCancel?.(e);
            }
        })
        .onFinalize((e, success) => config.onFinalize?.(e, success));
    return gesture;
}

/** 对应 3.x 的 usePanGesture(config) */
export function usePanGesture(config: PanGestureConfig): GestureType {
    const pan = applyCallbacks(applyCommon(Gesture.Pan(), config), config);
    if (config.minDistance !== undefined) {
        pan.minDistance(config.minDistance);
    }
    // Gesture Handler 2.14 的 PanGesture 没有 maxDistance（仅 TapGesture 有）。
    // MusicFree 的 maxDistance 只出现在点按手势的配置里，平移手势不涉及，故此处不处理
    if (config.activeOffsetX !== undefined) {
        pan.activeOffsetX(config.activeOffsetX as number);
    }
    if (config.activeOffsetY !== undefined) {
        pan.activeOffsetY(config.activeOffsetY as number);
    }
    if (config.failOffsetY !== undefined) {
        pan.failOffsetY(config.failOffsetY as number);
    }
    if (config.onUpdate) {
        pan.onUpdate(e => config.onUpdate?.(e));
    }
    return pan;
}

/** 对应 3.x 的 useTapGesture(config) */
export function useTapGesture(config: TapGestureConfig): GestureType {
    const tap = applyCallbacks(applyCommon(Gesture.Tap(), config), config);
    if (config.maxDistance !== undefined) {
        tap.maxDistance(config.maxDistance);
    }
    if (config.numberOfTaps !== undefined) {
        tap.numberOfTaps(config.numberOfTaps);
    }
    return tap;
}

/** 对应 3.x 的 useExclusiveGestures(...gestures)：同时只认第一个识别成功的手势 */
export function useExclusiveGestures(
    ...gestures: GestureType[]
): GestureType {
    // Gesture.Exclusive 返回的组合手势类型与单一手势不同，但同样可交给 GestureDetector
    return Gesture.Exclusive(...gestures) as unknown as GestureType;
}
