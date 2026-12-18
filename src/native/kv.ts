/**
 * 键值存储的原生桥（鸿蒙）：只做参数转发，不含业务逻辑。
 * 原生侧为 harmony/entry/src/main/ets/turbomodule/KvTurboModule.ts（系统首选项的同步读写）。
 * 未注册原生模块（非鸿蒙平台、测试环境）时为 null，调用方退回内存后端。
 */
import { TurboModuleRegistry } from 'react-native';

import type { TurboModule } from 'react-native';

/** 与 KvTurboModule 的方法一一对应；全部同步 */
export interface NativeKvSpec extends TurboModule {
    getString(storeId: string, key: string): string | null;
    getNumber(storeId: string, key: string): number | null;
    getBoolean(storeId: string, key: string): boolean | null;
    setString(storeId: string, key: string, value: string): void;
    setNumber(storeId: string, key: string, value: number): void;
    setBoolean(storeId: string, key: string, value: boolean): void;
    remove(storeId: string, key: string): void;
    getAllKeys(storeId: string): string[];
    clearAll(storeId: string): void;
    contains(storeId: string, key: string): boolean;
    listStoreIds(): string[];
}

// 用 get 而非 getEnforcing：该模块仅鸿蒙有，其他平台取到 null 属正常情况
export const nativeKv: NativeKvSpec | null =
    TurboModuleRegistry.get<NativeKvSpec>('MusicFreeKv');
