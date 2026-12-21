/**
 * 键值存储桥的 codegen spec（鸿蒙版替代 react-native-mmkv）。
 *
 * 为什么需要这个文件：RNOH 查找 TurboModule 分两步——先由 C++ 侧按 codegen 生成的名单创建对象，
 * 再去问 ArkTS 工厂要实例。模块只有出现在 `src/native/specs` 下，codegen 才会为它生成 C++ 包装
 * （见 harmony/entry/src/main/cpp/generated/RNOHGeneratedPackage.h）。本模块早先是手写的、没有 spec，
 * 于是 C++ 侧不认识 'MusicFreeKv'，JS 取它时会抛
 * 「Couldn't find Turbo Module on the ArkTs side」，应用启动装配随之失败。
 *
 * 各方法全部同步；原生实现见 harmony/entry/src/main/ets/turbomodule/KvTurboModule.ts，
 * JS 侧的调用封装见 src/native/kv.ts。
 *
 * 注意：不要在运行时导入本文件的默认导出。codegen 要求 spec 以 `TurboModuleRegistry.get(...)` 结尾
 * （否则报「Unused NativeModule spec」），但这一行在 RNOH 上是会真正发起原生模块请求的；
 * 运行时的请求统一由 src/native/kv.ts 发出，那里只以 `import type` 引用本文件（编译后不存在）。
 */
import { TurboModuleRegistry, type TurboModule } from 'react-native';

/** 模块名；须与 KvTurboModule.NAME 一致 */
export const NAME = 'MusicFreeKv';

export interface Spec extends TurboModule {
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

// 仅供 codegen 识别本 spec（它要求这里是字符串字面量）；运行时请从 src/native/kv 取模块
export default TurboModuleRegistry.get<Spec>('MusicFreeKv');
