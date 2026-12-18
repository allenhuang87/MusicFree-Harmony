/**
 * 键值存储后端：把「落盘」这件事从 MMKV 语义里抽出来。
 *
 * MMKV 语义（同步读写、按值类型分派、变更通知）在 KVStore 里实现；
 * 具体存到哪里由 KvBackend 决定。鸿蒙上由原生 TurboModule（Preferences）实现，
 * 测试与非鸿蒙环境可以用内存实现。
 *
 * 所有方法都是同步的：MMKV 的写是同步的，业务代码（下载队列、配置）依赖这一点。
 */
export interface KvBackend {
    /** 读字符串；不存在返回 null */
    getString(key: string): string | null;
    /** 读数字；不存在或类型不符返回 null */
    getNumber(key: string): number | null;
    /** 读布尔；不存在或类型不符返回 null */
    getBoolean(key: string): boolean | null;
    /** 写入；同一键后写覆盖先写，且以最后一次的类型为准 */
    setString(key: string, value: string): void;
    setNumber(key: string, value: number): void;
    setBoolean(key: string, value: boolean): void;
    /** 删除；键不存在时静默返回 */
    remove(key: string): void;
    /** 全部键名 */
    getAllKeys(): string[];
    /** 清空 */
    clearAll(): void;
    /** 键是否存在 */
    contains(key: string): boolean;
    /**
     * 列出后端里全部持久化的 store id（含本次进程尚未打开过的）
     * 用于备份：发现需要备份的 store。无持久化概念的实现返回已创建过的 id
     */
    listStoreIds(): string[];
}

/** 内存后端：测试用，也用于原生模块尚未就绪时兜底（数据不落盘） */
export class MemoryBackend implements KvBackend {
    readonly #data = new Map<string, string | number | boolean>();

    /** 内存后端不落盘，没有「持久化的 store」可列举 */
    listStoreIds(): string[] {
        return [];
    }

    getString(key: string): string | null {
        const value = this.#data.get(key);
        return typeof value === 'string' ? value : null;
    }

    getNumber(key: string): number | null {
        const value = this.#data.get(key);
        return typeof value === 'number' ? value : null;
    }

    getBoolean(key: string): boolean | null {
        const value = this.#data.get(key);
        return typeof value === 'boolean' ? value : null;
    }

    setString(key: string, value: string): void {
        this.#data.set(key, value);
    }

    setNumber(key: string, value: number): void {
        this.#data.set(key, value);
    }

    setBoolean(key: string, value: boolean): void {
        this.#data.set(key, value);
    }

    remove(key: string): void {
        this.#data.delete(key);
    }

    getAllKeys(): string[] {
        return [...this.#data.keys()];
    }

    clearAll(): void {
        this.#data.clear();
    }

    contains(key: string): boolean {
        return this.#data.has(key);
    }
}
