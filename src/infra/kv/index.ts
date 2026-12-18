/**
 * react-native-mmkv 在鸿蒙上的替代入口。
 * 业务代码 `import { createMMKV, useMMKVString, useMMKVObject } from 'react-native-mmkv'`
 * 经 metro.config.js 的包名映射落到这里，源码无需改动。
 *
 * 导出面须与 react-native-mmkv 的根入口一致：实例工厂、类型、Hook。
 */
export {
    createMMKV,
    deleteKvStore,
    listKvStoreIds,
    resetKvStores,
    setKvBackendFactory,
    KVStore,
    type Configuration,
    type Listener,
    type MMKV,
    type ValueType,
} from './store';

export { useMMKVString, useMMKVObject } from './hooks';

export { MemoryBackend, type KvBackend } from './backend';
