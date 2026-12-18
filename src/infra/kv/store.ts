/**
 * MMKV 的鸿蒙替代实现。
 *
 * 接口与 react-native-mmkv 4.x 的 MMKV 对象保持一致（set / get* / remove / getAllKeys /
 * clearAll / contains / addOnValueChangedListener），业务代码因此无需改动。
 * 数据经 KvBackend 落盘：鸿蒙上为原生 Preferences，测试中为内存。
 *
 * 与原生 MMKV 的已知差异（均不影响本项目使用）：
 * - 不支持 ArrayBuffer、加密、多进程模式
 * - length / size / byteSize 用条目数近似，不是真实字节数
 * - trim / recrypt / encrypt / decrypt / importAllFrom / checkContentChanged 为空操作
 */
import { createHarmonyBackend } from './harmonyBackend';

import type { KvBackend } from './backend';

/** 与 react-native-mmkv 的 Listener 一致 */
export interface Listener {
    remove: () => void;
}

/** 与 react-native-mmkv 的 Configuration 一致；鸿蒙上 path / encryption / mode 均被忽略 */
export interface Configuration {
    id: string;
    path?: string;
    encryptionKey?: string;
    mode?: 'single-process' | 'multi-process';
    readOnly?: boolean;
}

export type ValueType = boolean | string | number;

/**
 * 创建后端的工厂。默认即鸿蒙后端：原生模块可用时落盘到系统首选项，否则退回内存。
 * 不靠启动时注册——配置等 store 在模块加载阶段（早于 bootstrap）就会创建，默认值必须一步到位
 */
type BackendFactory = (id: string) => KvBackend;

let backendFactory: BackendFactory = createHarmonyBackend;
/** 按 id 复用后端：同一个 store 的多个 KVStore 实例必须看到同一份数据 */
const backends = new Map<string, KvBackend>();
/** 每个 store 的监听器：同一 store 的所有实例共享，任一实例写入都通知全部 */
const listeners = new Map<string, Set<(key: string) => void>>();

/**
 * 替换后端工厂（主要供测试注入内存后端）。
 * 已创建的 store 保持原后端不变。
 */
export function setKvBackendFactory(factory: BackendFactory): void {
    backendFactory = factory;
}

function backendFor(id: string): KvBackend {
    let backend = backends.get(id);
    if (!backend) {
        backend = backendFactory(id);
        backends.set(id, backend);
    }
    return backend;
}

function notify(id: string, key: string): void {
    listeners.get(id)?.forEach(listener => listener(key));
}

/** 删除某个 store 的持久化数据（测试与「恢复出厂设置」用） */
export function deleteKvStore(id: string): boolean {
    const existed = backends.has(id);
    backends.get(id)?.clearAll();
    backends.delete(id);
    listeners.delete(id);
    return existed;
}

/**
 * 清空全部 store 的缓存与监听器，并把后端工厂恢复为默认（鸿蒙后端）
 * 只清内存、不动已落盘的数据；供测试在用例之间隔离
 */
export function resetKvStores(): void {
    backends.clear();
    listeners.clear();
    backendFactory = createHarmonyBackend;
}

/**
 * 列出全部已持久化的 store id（含本次进程尚未打开过的）
 * 取任一已有后端的结果；还没有任何 store 时返回空
 */
export function listKvStoreIds(): string[] {
    const backend = backends.values().next().value as KvBackend | undefined;
    const persisted = backend?.listStoreIds() ?? [];
    // 已创建但尚未落盘的 store 也算在内
    return [...new Set([...persisted, ...backends.keys()])];
}

export class KVStore {
    readonly id: string;
    readonly #backend: KvBackend;
    #readOnly: boolean;

    constructor(configuration: Configuration) {
        this.id = configuration.id;
        this.#readOnly = configuration.readOnly ?? false;
        this.#backend = backendFor(configuration.id);
    }

    /** 条目数（原生 MMKV 是键值对个数，语义一致） */
    get length(): number {
        return this.#backend.getAllKeys().length;
    }

    /** 近似值：原生为占用字节数 */
    get size(): number {
        return this.length;
    }

    /** 近似值：原生为占用字节数 */
    get byteSize(): number {
        return this.length;
    }

    get isReadOnly(): boolean {
        return this.#readOnly;
    }

    get isEncrypted(): boolean {
        return false;
    }

    /** 按值类型分派写入；项目里配置版本号等走 number、开关走 boolean、JSON 走 string */
    set(key: string, value: ValueType): void {
        this.#assertWritable();
        if (typeof value === 'boolean') {
            this.#backend.setBoolean(key, value);
        } else if (typeof value === 'number') {
            this.#backend.setNumber(key, value);
        } else {
            this.#backend.setString(key, value);
        }
        notify(this.id, key);
    }

    getBoolean(key: string): boolean | undefined {
        return this.#backend.getBoolean(key) ?? undefined;
    }

    getString(key: string): string | undefined {
        return this.#backend.getString(key) ?? undefined;
    }

    getNumber(key: string): number | undefined {
        return this.#backend.getNumber(key) ?? undefined;
    }

    contains(key: string): boolean {
        return this.#backend.contains(key);
    }

    /** 删除；返回键此前是否存在（与原生一致） */
    remove(key: string): boolean {
        this.#assertWritable();
        const existed = this.#backend.contains(key);
        this.#backend.remove(key);
        if (existed) {
            notify(this.id, key);
        }
        return existed;
    }

    getAllKeys(): string[] {
        return this.#backend.getAllKeys();
    }

    clearAll(): void {
        this.#assertWritable();
        const keys = this.#backend.getAllKeys();
        this.#backend.clearAll();
        keys.forEach(key => notify(this.id, key));
    }

    /** 空操作：Preferences 无需要整理的空间 */
    trim(): void {}

    /** 空操作：不支持加密 */
    recrypt(_key: string | undefined): void {}

    /** 空操作：不支持加密 */
    encrypt(_key: string): void {}

    /** 空操作：不支持加密 */
    decrypt(): void {}

    /** 空操作：单进程内数据始终是最新的 */
    checkContentChanged(): void {}

    /**
     * 订阅本 store 的任意键变更（含其他实例的写入）。
     * 返回的 remove 可重复调用。
     */
    addOnValueChangedListener(onValueChanged: (key: string) => void): Listener {
        let set = listeners.get(this.id);
        if (!set) {
            set = new Set();
            listeners.set(this.id, set);
        }
        set.add(onValueChanged);
        return {
            remove: () => {
                set?.delete(onValueChanged);
            },
        };
    }

    /** 鸿蒙上不支持的操作统一在此拦截 */
    #assertWritable(): void {
        if (this.#readOnly) {
            throw new Error(`KVStore "${this.id}" is read-only`);
        }
    }
}

/** 对应 react-native-mmkv 的 createMMKV */
export function createMMKV(configuration?: Configuration): KVStore {
    return new KVStore(configuration ?? { id: 'mmkv.default' });
}

/** 对应 react-native-mmkv 的类型：业务代码以 `type MMKV` 标注参数 */
export type MMKV = KVStore;
