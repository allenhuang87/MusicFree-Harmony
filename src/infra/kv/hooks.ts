/**
 * MMKV 的 React Hook（鸿蒙替代实现）
 * 与 react-native-mmkv 的 useMMKVString / useMMKVObject 行为一致：
 * - 返回 [value, setValue]；setValue 可传值，或传「以上一个值为入参」的更新函数
 * - 传 undefined 表示删除该键
 * - 该键被任何地方写入（含其他组件、core 层）时自动重渲染
 *
 * useMMKVObject 以 JSON 字符串存储，与 infra/storage 的 getObject / setObject 同一约定，两者可互读写
 */
import {
    useCallback,
    useRef,
    useSyncExternalStore,
    type MutableRefObject,
} from 'react';

import { safeParse, safeStringify } from '@/utils/json';

import { createMMKV } from './store';

import type { MMKV } from './store';

type Setter<T> = (
    next: T | undefined | ((prev: T | undefined) => T | undefined),
) => void;

/** 按 store id + key 聚合订阅：同一键的多个组件共用挂在 store 上的一个监听器 */
const subscriptions = new Map<string, Set<() => void>>();
/** 每个 (store, key) 挂在 store 上的监听器；最后一个订阅者退订时移除，不残留 */
const attachedListeners = new Map<string, { remove: () => void }>();

function subscriptionKey(store: MMKV, key: string): string {
    return `${store.id}\u0000${key}`;
}

/**
 * 订阅某个键的变更，返回退订函数。
 * 首个订阅者到来时把监听器挂到 store 上；最后一个离开时摘掉，避免对已销毁的 store 残留监听
 */
function subscribe(store: MMKV, key: string, onChange: () => void): () => void {
    const id = subscriptionKey(store, key);
    let set = subscriptions.get(id);
    if (!set) {
        set = new Set();
        subscriptions.set(id, set);
        attachedListeners.set(
            id,
            store.addOnValueChangedListener(changed => {
                if (changed === key) {
                    subscriptions
                        .get(id)
                        ?.forEach(listener => listener());
                }
            }),
        );
    }
    set.add(onChange);
    return () => {
        set?.delete(onChange);
        if (set?.size === 0) {
            subscriptions.delete(id);
            attachedListeners.get(id)?.remove();
            attachedListeners.delete(id);
        }
    };
}

/**
 * 值与 setter 都没变时复用上一次的数组，避免每次渲染给下游一个新的引用
 * （MusicFree 的列表与动画组件对引用稳定较敏感）
 * T 是值的类型；读取结果与 setter 的入参都允许 undefined（键不存在 / 表示删除）
 */
function useStableTuple<T>(
    value: T | undefined,
    setter: Setter<T>,
): [T | undefined, Setter<T>] {
    const last = useRef<[T | undefined, Setter<T>] | null>(null) as MutableRefObject<
        [T | undefined, Setter<T>] | null
    >;
    if (
        !last.current ||
        !Object.is(last.current[0], value) ||
        last.current[1] !== setter
    ) {
        last.current = [value, setter];
    }
    return last.current;
}

/** 未显式传 instance 时使用的 store（对应原生 MMKV 的默认实例） */
const defaultStore: MMKV = createMMKV({ id: 'mmkv.default' });

/** 字符串 Hook：对应 react-native-mmkv 的 useMMKVString */
export function useMMKVString(
    key: string,
    instance: MMKV = defaultStore,
): [string | undefined, Setter<string>] {
    const read = useCallback(() => instance.getString(key), [instance, key]);
    const value = useSyncExternalStore(
        callback => subscribe(instance, key, callback),
        read,
        read,
    );
    const setValue = useCallback<Setter<string>>(
        next => {
            const resolved =
                typeof next === 'function' ? next(instance.getString(key)) : next;
            if (resolved === undefined) {
                instance.remove(key);
            } else {
                instance.set(key, resolved);
            }
        },
        [instance, key],
    );
    return useStableTuple<string>(value, setValue);
}

/**
 * 对象 Hook 的 setter 入参：值、undefined（删除），或更新函数
 * 对象以 JSON 存储，值不可能是函数，故函数只可能是更新函数
 */
type ObjectSetterNext<T> = T | undefined | ((prev: T | undefined) => T | undefined);

/**
 * 对象 Hook：值以 JSON 存储；解析失败按 undefined 处理
 * 对应 react-native-mmkv 的 useMMKVObject
 */
export function useMMKVObject<T>(
    key: string,
    instance: MMKV = defaultStore,
): [T | undefined, (next: ObjectSetterNext<T>) => void] {
    const readText = useCallback(() => instance.getString(key), [instance, key]);
    const text = useSyncExternalStore(
        callback => subscribe(instance, key, callback),
        readText,
        readText,
    );
    // 解析不缓存：text 变化时才重新解析，text 不变时每次渲染解析同一字符串，结果结构相同
    const value = text === undefined ? undefined : safeParse<T>(text);
    const setValue = useCallback(
        (next: ObjectSetterNext<T>) => {
            const prev =
                text === undefined ? undefined : safeParse<T>(text);
            // 泛型 T 未经约束时 TS 无法把「函数」收窄为更新函数，故先视为未知再判断
            const candidate: unknown = next;
            const resolved =
                typeof candidate === 'function'
                    ? (candidate as (p: T | undefined) => T | undefined)(prev)
                    : (candidate as T | undefined);
            if (resolved === undefined) {
                instance.remove(key);
            } else {
                instance.set(key, safeStringify(resolved) ?? 'null');
            }
        },
        // text 用于计算更新函数的入参；text 变化时 setValue 换新引用
        [instance, key, text],
    );
    return useStableTuple<T>(value, setValue);
}
