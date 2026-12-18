/**
 * 鸿蒙版 listMMKVIds 的行为
 * 键值数据由系统首选项保管，没有可扫描的目录；已落盘的 store 由存储引擎（后端）报告。
 * 这里用真实的替代存储层，不模拟 react-native-mmkv
 */
import { MemoryBackend } from '@/infra/kv/backend';
import { resetKvStores, setKvBackendFactory } from 'react-native-mmkv';

import { getOrCreateMMKV, listMMKVIds, resetMMKVCache } from './storage';

/** 可指定「已落盘」store 的内存后端：模拟重启后尚未打开、但磁盘上已有的 store */
class BackendWithPersistedStores extends MemoryBackend {
    constructor(private readonly persisted: string[]) {
        super();
    }

    override listStoreIds(): string[] {
        return this.persisted;
    }
}

/** 每个用例从干净状态开始：清实例缓存、清存储引擎的全部缓存、换新后端 */
beforeEach(() => {
    resetKvStores();
    resetMMKVCache();
    setKvBackendFactory(() => new MemoryBackend());
});

afterEach(() => {
    resetKvStores();
    resetMMKVCache();
});

it('本次进程打开过的 store 会被列出', async () => {
    getOrCreateMMKV('App.config');
    expect(await listMMKVIds()).toEqual(['App.config']);
});

it('已落盘但本次进程尚未打开的 store 也会被列出（备份要能发现它们）', async () => {
    setKvBackendFactory(() => new BackendWithPersistedStores(['MediaExtra.orphan']));
    getOrCreateMMKV('App.config');
    expect((await listMMKVIds()).sort()).toEqual([
        'App.config',
        'MediaExtra.orphan',
    ]);
});

it('同一个 store 不会重复列出', async () => {
    setKvBackendFactory(() => new BackendWithPersistedStores(['App.config']));
    getOrCreateMMKV('App.config');
    getOrCreateMMKV('App.config');
    expect(await listMMKVIds()).toEqual(['App.config']);
});

it('还没有任何 store 时为空', async () => {
    expect(await listMMKVIds()).toEqual([]);
});
