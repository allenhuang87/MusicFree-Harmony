import {
    createMMKV,
    listKvStoreIds,
    type MMKV,
} from 'react-native-mmkv';

import { safeParse, safeStringify } from '@/utils/json';

/** 已建实例缓存：同 id 复用一个 MMKV，避免重复创建 */
const instances = new Map<string, MMKV>();

/** 清空实例缓存（主要供测试隔离用例；生产随进程存活） */
export function resetMMKVCache(): void {
    instances.clear();
}

/**
 * 已落盘的 store 的 ID
 * 鸿蒙版：键值数据由系统首选项保管，没有可扫描的目录，改由存储引擎报告（含本次进程尚未打开过的）
 * （原实现在此处扫描 ${basePath}/mmkv 下成对的 .crc 文件，鸿蒙上不适用）
 */
async function listMMKVIds(): Promise<string[]> {
    const ids = new Set(instances.keys());
    for (const id of listKvStoreIds()) {
        ids.add(id);
    }
    return [...ids];
}

/**
 * 按 id 取/建 MMKV 实例（同 id 复用）
 * id 是持久化契约（沿用 legacy），改了毁用户数据
 */
export function getOrCreateMMKV(id: string): MMKV {
    let mmkv = instances.get(id);
    if (!mmkv) {
        // 鸿蒙版：store 以 id 对应系统首选项的一个实例，不再指定目录
        mmkv = createMMKV({ id });
        instances.set(id, mmkv);
    }
    return mmkv;
}

/** 读并 JSON 反序列化（失败返 undefined）；与原生 getString 并列 */
export function getObject<T>(mmkv: MMKV, key: string): T | undefined {
    return safeParse<T>(mmkv.getString(key));
}

/** JSON 序列化后写入；value 为 undefined 时删除该 key（清值语义，与 MMKV hook 一致）；返回是否落库（序列化失败返 false 且不写） */
export function setObject(mmkv: MMKV, key: string, value: unknown): boolean {
    if (value === undefined) {
        mmkv.remove(key);
        return true;
    }
    const text = safeStringify(value);
    if (text !== undefined) {
        mmkv.set(key, text);
        return true;
    }
    return false;
}

/**
 * store schema 版本保留键：原生 number（非 JSON），驱动该 store 的迁移
 * 沿用 legacy 约定；`$` 前缀隔离数据键。绝不能用 getObject/setObject/useMMKVObject 碰它（会当 JSON 读裸数字）
 */
const VERSION_KEY = '$version';

/** 读 store schema 版本（从未写过 = 0）；配合 setStoreVersion 判断/驱动迁移 */
export function getStoreVersion(mmkv: MMKV): number {
    return mmkv.getNumber(VERSION_KEY) ?? 0;
}

/** 写 store schema 版本（原生 number；迁移完成后调） */
export function setStoreVersion(mmkv: MMKV, version: number): void {
    mmkv.set(VERSION_KEY, version);
}

export { listMMKVIds };
