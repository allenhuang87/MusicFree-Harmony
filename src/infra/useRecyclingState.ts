/**
 * FlashList v2 的 useRecyclingState 在 v1 上的等价实现
 * 鸿蒙移植版基于 FlashList v1，没有这个 Hook。
 *
 * 语义与 v2 一致：依赖项变化时把状态重置为初始值。
 * FlashList 会回收复用行实例——同一行组件被复用去显示另一条数据时，普通的 useState 会保留上一条的状态
 * （例如上一条评论的「展开」被下一条继承）；把数据对象本身作为依赖项，即可在换数据时归零。
 *
 * 采用 React 官方的「渲染期间根据前一次状态调整状态」写法：不产生额外的一次渲染。
 */
import { useRef, useState } from 'react';

function depsChanged(a: readonly unknown[], b: readonly unknown[]): boolean {
    return (
        a.length !== b.length || a.some((value, i) => !Object.is(value, b[i]))
    );
}

export function useRecyclingState<S>(
    initialState: S | (() => S),
    deps: readonly unknown[],
): [S, (next: S | ((prev: S) => S)) => void] {
    const [state, setState] = useState<S>(initialState);
    const lastDeps = useRef<readonly unknown[]>(deps);

    if (depsChanged(lastDeps.current, deps)) {
        lastDeps.current = deps;
        // 本次渲染直接呈现初始状态，并把组件内保存的状态同步过去
        const reset =
            typeof initialState === 'function'
                ? (initialState as () => S)()
                : initialState;
        if (!Object.is(state, reset)) {
            setState(reset);
        }
        return [reset, setState];
    }
    return [state, setState];
}
