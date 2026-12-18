/**
 * MMKV Hook（鸿蒙替代实现）的行为测试
 * 重点验证：写入后重渲染、core 层直接写 store 时界面也刷新、更新函数与删除语义
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createMMKV, resetKvStores } from './store';
import { useMMKVObject, useMMKVString } from './hooks';

import type { MMKV } from './store';

let renderer: ReactTestRenderer | undefined;
let setValue: ((next: unknown) => void) | undefined;

/** 把 Hook 的当前值渲染成文本，并交出 setter 供用例调用 */
function HookProbe({ store }: { store: MMKV }) {
    const [text, setText] = useMMKVString('s', store);
    const [object, setObject] = useMMKVObject<{ a: number }>('o', store);
    setValue = next => {
        if (next === 'string') {
            setText('由 Hook 写入');
        } else if (next === 'object') {
            setObject({ a: 2 });
        } else if (next === 'remove') {
            setText(undefined);
        }
    };
    return `s=${text ?? '<无>'};o=${object === undefined ? '<无>' : JSON.stringify(object)}`;
}

function renderProbe(store: MMKV): void {
    act(() => {
        renderer = create(<HookProbe store={store} />);
    });
}

function rendered(): string | null {
    return renderer?.toJSON() as string | null;
}

beforeEach(() => {
    resetKvStores();
});

afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    setValue = undefined;
    resetKvStores();
});

describe('useMMKVString', () => {
    it('读出已有值', () => {
        const store = createMMKV({ id: 't' });
        store.set('s', '已有');
        renderProbe(store);
        expect(rendered()).toBe('s=已有;o=<无>');
    });

    it('setValue 后重渲染，并落到 store', async () => {
        const store = createMMKV({ id: 't' });
        renderProbe(store);
        expect(rendered()).toBe('s=<无>;o=<无>');

        await act(async () => {
            setValue?.('string');
        });
        expect(store.getString('s')).toBe('由 Hook 写入');
        expect(rendered()).toBe('s=由 Hook 写入;o=<无>');
    });

    it('core 层直接写 store 时，组件也重渲染（配置页依赖这一点）', async () => {
        const store = createMMKV({ id: 't' });
        renderProbe(store);

        await act(async () => {
            store.set('s', '来自 core');
        });
        expect(rendered()).toBe('s=来自 core;o=<无>');
    });

    it('setValue(undefined) 删除该键', async () => {
        const store = createMMKV({ id: 't' });
        store.set('s', 'x');
        renderProbe(store);

        await act(async () => {
            setValue?.('remove');
        });
        expect(store.contains('s')).toBe(false);
        expect(rendered()).toBe('s=<无>;o=<无>');
    });

    it('另一个键的写入不会触发重渲染', async () => {
        const store = createMMKV({ id: 't' });
        renderProbe(store);
        const before = rendered();
        const spy = jest.spyOn(store, 'set');

        await act(async () => {
            store.set('无关的键', 1);
        });
        expect(rendered()).toBe(before);
        spy.mockRestore();
    });
});

describe('useMMKVObject', () => {
    it('以 JSON 存取，core 层写入的 JSON 也能读出', async () => {
        const store = createMMKV({ id: 't' });
        store.set('o', '{"a":1}');
        renderProbe(store);
        expect(rendered()).toBe('s=<无>;o={"a":1}');

        await act(async () => {
            store.set('o', '{"a":9}');
        });
        expect(rendered()).toBe('s=<无>;o={"a":9}');
    });

    it('setter 写入后以 JSON 落到 store', async () => {
        const store = createMMKV({ id: 't' });
        renderProbe(store);

        await act(async () => {
            setValue?.('object');
        });
        expect(store.getString('o')).toBe('{"a":2}');
        expect(rendered()).toBe('s=<无>;o={"a":2}');
    });

    it('解析失败的内容按 undefined 处理，不抛错', () => {
        const store = createMMKV({ id: 't' });
        store.set('o', '不是 JSON');
        renderProbe(store);
        expect(rendered()).toBe('s=<无>;o=<无>');
    });
});
