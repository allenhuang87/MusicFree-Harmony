/**
 * 鸿蒙后端：把存储引擎的读写转发给原生模块（系统首选项）。
 * 原生模块不可用时退回内存后端——应用仍可运行，但数据不落盘（正常构建不会出现，仅非鸿蒙环境或测试）。
 */
import { nativeKv } from '@/native/kv';

import { MemoryBackend } from './backend';

import type { KvBackend } from './backend';
import type { NativeKvSpec } from '@/native/kv';

/** 鸿蒙后端：各 store 共用同一个原生模块实例，以 storeId 区分 */
class HarmonyBackend implements KvBackend {
    /** 构造时收窄类型：nativeKv 在此必非空，方法里不必再判空 */
    constructor(
        private readonly kv: NativeKvSpec,
        private readonly storeId: string,
    ) {}

    getString(key: string): string | null {
        return this.kv.getString(this.storeId, key);
    }

    getNumber(key: string): number | null {
        return this.kv.getNumber(this.storeId, key);
    }

    getBoolean(key: string): boolean | null {
        return this.kv.getBoolean(this.storeId, key);
    }

    setString(key: string, value: string): void {
        this.kv.setString(this.storeId, key, value);
    }

    setNumber(key: string, value: number): void {
        this.kv.setNumber(this.storeId, key, value);
    }

    setBoolean(key: string, value: boolean): void {
        this.kv.setBoolean(this.storeId, key, value);
    }

    remove(key: string): void {
        this.kv.remove(this.storeId, key);
    }

    getAllKeys(): string[] {
        return this.kv.getAllKeys(this.storeId);
    }

    clearAll(): void {
        this.kv.clearAll(this.storeId);
    }

    contains(key: string): boolean {
        return this.kv.contains(this.storeId, key);
    }

    listStoreIds(): string[] {
        return this.kv.listStoreIds();
    }
}

/** 原生键值模块是否可用（仅鸿蒙且有原生实现时为 true） */
export function isHarmonyKvAvailable(): boolean {
    return nativeKv !== null;
}

/** 创建落盘后端；原生模块不可用时退回内存后端 */
export function createHarmonyBackend(storeId: string): KvBackend {
    return nativeKv ? new HarmonyBackend(nativeKv, storeId) : new MemoryBackend();
}
