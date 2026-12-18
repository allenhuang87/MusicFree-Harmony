/**
 * MMKV 鸿蒙替代实现的行为测试
 * 覆盖 MusicFree 实际依赖的约定：按类型读写、变更通知、同 store 共享数据、删除语义
 */
import { MemoryBackend } from './backend';
import {
    KVStore,
    createMMKV,
    deleteKvStore,
    setKvBackendFactory,
} from './store';

/** 每个用例用独立的内存后端，互不串数据 */
beforeEach(() => {
    setKvBackendFactory(() => new MemoryBackend());
});

afterEach(() => {
    deleteKvStore('test');
    deleteKvStore('mmkv.default');
});

describe('按值类型读写', () => {
    it('字符串、数字、布尔各按原类型读回', () => {
        const store = createMMKV({ id: 'test' });
        store.set('s', '歌词');
        store.set('n', 410001);
        store.set('b', true);

        expect(store.getString('s')).toBe('歌词');
        expect(store.getNumber('n')).toBe(410001);
        expect(store.getBoolean('b')).toBe(true);
    });

    it('类型不符时读不到：数字不以字符串形式读出', () => {
        const store = createMMKV({ id: 'test' });
        store.set('n', 7);
        expect(store.getString('n')).toBeUndefined();
        expect(store.getBoolean('n')).toBeUndefined();
    });

    it('同键后写覆盖先写，且以最后一次的类型为准', () => {
        const store = createMMKV({ id: 'test' });
        store.set('k', '旧值');
        store.set('k', 42);
        expect(store.getString('k')).toBeUndefined();
        expect(store.getNumber('k')).toBe(42);
    });

    it('未写入的键读回 undefined（与原生 MMKV 一致）', () => {
        const store = createMMKV({ id: 'test' });
        expect(store.getString('missing')).toBeUndefined();
        expect(store.contains('missing')).toBe(false);
    });
});

describe('删除与清空', () => {
    it('remove 返回键此前是否存在', () => {
        const store = createMMKV({ id: 'test' });
        store.set('k', 1);
        expect(store.remove('k')).toBe(true);
        expect(store.remove('k')).toBe(false);
    });

    it('clearAll 清空全部键', () => {
        const store = createMMKV({ id: 'test' });
        store.set('a', 1);
        store.set('b', 2);
        store.clearAll();
        expect(store.getAllKeys()).toEqual([]);
    });

    it('getAllKeys 返回全部键', () => {
        const store = createMMKV({ id: 'test' });
        store.set('a', 1);
        store.set('b', 2);
        expect(store.getAllKeys().sort()).toEqual(['a', 'b']);
    });
});

describe('同 id 的实例共享一份数据', () => {
    it('两个实例看到彼此的写入', () => {
        const first = createMMKV({ id: 'test' });
        const second = createMMKV({ id: 'test' });
        first.set('k', '来自一');
        expect(second.getString('k')).toBe('来自一');
        second.set('k', '来自二');
        expect(first.getString('k')).toBe('来自二');
    });

    it('不同 id 的实例互不可见', () => {
        setKvBackendFactory(() => new MemoryBackend());
        const a = createMMKV({ id: 'test' });
        const b = createMMKV({ id: 'other' });
        a.set('k', 1);
        expect(b.getString('k')).toBeUndefined();
        deleteKvStore('other');
    });
});

describe('变更通知', () => {
    it('set 通知该键', () => {
        const store = createMMKV({ id: 'test' });
        const changed: string[] = [];
        store.addOnValueChangedListener(key => changed.push(key));
        store.set('k', 1);
        expect(changed).toEqual(['k']);
    });

    it('同 store 的另一个实例也能收到通知（core 层写、界面层刷新的前提）', () => {
        const writer = createMMKV({ id: 'test' });
        const reader = createMMKV({ id: 'test' });
        const changed: string[] = [];
        reader.addOnValueChangedListener(key => changed.push(key));
        writer.set('k', 1);
        expect(changed).toEqual(['k']);
    });

    it('remove 与 clearAll 通知被删的键；删不存在的键不通知', () => {
        const store = createMMKV({ id: 'test' });
        const changed: string[] = [];
        store.addOnValueChangedListener(key => changed.push(key));
        store.remove('missing');
        store.set('a', 1);
        store.set('b', 2);
        store.remove('a');
        store.clearAll();
        expect(changed).toEqual(['a', 'b', 'a', 'b']);
    });

    it('remove 监听器后不再通知', () => {
        const store = createMMKV({ id: 'test' });
        const changed: string[] = [];
        const listener = store.addOnValueChangedListener(key =>
            changed.push(key),
        );
        store.set('a', 1);
        listener.remove();
        listener.remove();
        store.set('b', 2);
        expect(changed).toEqual(['a']);
    });

    it('通知只在同一个 store 内传递', () => {
        const a = createMMKV({ id: 'test' });
        const b = createMMKV({ id: 'other' });
        const changed: string[] = [];
        a.addOnValueChangedListener(key => changed.push(key));
        b.set('k', 1);
        expect(changed).toEqual([]);
        deleteKvStore('other');
    });
});

describe('与配置存储的配合', () => {
    it('配置版本号以原生数字存储，不经 JSON', () => {
        const store = createMMKV({ id: 'test' });
        store.set('$version', 3);
        expect(store.getNumber('$version')).toBe(3);
    });

    it('只读实例拒绝写入', () => {
        const store = new KVStore({ id: 'test', readOnly: true });
        expect(() => store.set('k', 1)).toThrow('read-only');
        expect(store.isReadOnly).toBe(true);
    });

    it('deleteKvStore 之后重新创建得到空 store', () => {
        createMMKV({ id: 'test' }).set('k', 1);
        expect(deleteKvStore('test')).toBe(true);
        expect(createMMKV({ id: 'test' }).getString('k')).toBeUndefined();
    });
});
