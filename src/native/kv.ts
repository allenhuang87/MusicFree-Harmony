/**
 * 键值存储的原生桥（鸿蒙）：只做参数转发，不含业务逻辑。
 * 原生侧为 harmony/entry/src/main/ets/turbomodule/KvTurboModule.ts（系统首选项的同步读写）。
 * 未注册原生模块（非鸿蒙平台、测试环境）时为 null，调用方退回内存后端。
 *
 * 注意：在 RNOH 上，请求一个 C++ 侧不认识的模块会直接抛出致命错误（不会返回 null）。
 * 模块必须先在 ./specs/NativeKv 里声明，codegen 才会为它生成 C++ 侧的包装。
 * 因此这里不从 ./specs/NativeKv 导入默认导出——那会在模块求值期就发起请求；
 * 只借用它的类型，运行时的请求仍由下面这一处发出。
 */
import { TurboModuleRegistry } from 'react-native';

import type { Spec as NativeKvTurboModuleSpec } from './specs/NativeKv';

/** 与 KvTurboModule 的方法一一对应；全部同步 */
export type NativeKvSpec = NativeKvTurboModuleSpec;
export type { Spec as NativeKvTurboModuleSpec } from './specs/NativeKv';

// 用 get 而非 getEnforcing：该模块仅鸿蒙有，其他平台取到 null 属正常情况
export const nativeKv: NativeKvSpec | null =
    TurboModuleRegistry.get<NativeKvSpec>('MusicFreeKv');
