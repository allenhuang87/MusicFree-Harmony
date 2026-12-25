/**
 * 键值存储的鸿蒙原生实现（替代 react-native-mmkv）
 *
 * 数据落在系统「用户首选项」（Preferences）。每个 store id 对应一个首选项实例；
 * 所有方法都是同步的，与 MMKV 的同步读写语义一致（业务代码的写入依赖这一点）。
 *
 * 首选项的键统一加前缀 s: / n: / b: 以区分值的类型——首选项按「默认值类型」读回，
 * 类型不符时返回默认值，无法区分「不存在」与「类型不同」，加前缀后两者可区分。
 * 另有一个固定实例记录已创建过的 store id，供备份时列举。
 *
 * 模块名与方法签名由 codegen 依据 src/native/specs/NativeKv.ts 生成（见 codegen/generated/turboModules/MusicFreeKv）。
 * RNOH 查找 TurboModule 时先由 C++ 侧按 codegen 名单创建对象、再问 ArkTS 工厂；本模块早先没有 spec，
 * C++ 侧不认识它，JS 取用时直接抛错并导致启动装配失败。故此处显式实现生成的 Spec，签名不一致时编译期即报错。
 */
import { TurboModule } from '@rnoh/react-native-openharmony/ts';
import type { TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { MusicFreeKv } from '../codegen/generated/turboModules/MusicFreeKv';
import { preferences } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';

type Spec = MusicFreeKv.Spec;

/** 记录已创建 store id 的固定实例 */
const REGISTRY_STORE = 'musicfree.kv.registry';
const REGISTRY_KEY = 'storeIds';
/** 前缀：字符串 / 数字 / 布尔 */
const PREFIX_STRING = 's:';
const PREFIX_NUMBER = 'n:';
const PREFIX_BOOLEAN = 'b:';

export class KvTurboModule extends TurboModule implements Spec {
  public static readonly NAME = 'MusicFreeKv';
  /** 首选项实例按 store id 缓存；取不到（如沙箱异常）时为 undefined，对应方法返回「不存在」 */
  private stores: Map<string, preferences.Preferences | undefined> = new Map();
  private registry: preferences.Preferences | undefined;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
    this.registry = this.openStore(REGISTRY_STORE);
  }

  __onDestroy__() {
    super.__onDestroy__();
    // 从内存缓存移除实例；数据已落盘，不受影响。
    // Preferences 实例不暴露自己的名字，按打开时的规则（见 store()）由 store id 还原
    this.stores.forEach((store, storeId) => {
      if (store) {
        try {
          preferences.removePreferencesFromCacheSync(this.ctx.uiAbilityContext, `musicfree.kv.${storeId}`);
        } catch (e) {
          // 忽略：实例可能已被移除
        }
      }
    });
    this.stores.clear();
  }

  getString(storeId: string, key: string): string | null {
    const raw = this.read(storeId, PREFIX_STRING + key, '');
    return raw === null ? null : String(raw);
  }

  getNumber(storeId: string, key: string): number | null {
    const raw = this.read(storeId, PREFIX_NUMBER + key, 0);
    return raw === null ? null : Number(raw);
  }

  getBoolean(storeId: string, key: string): boolean | null {
    const raw = this.read(storeId, PREFIX_BOOLEAN + key, false);
    return raw === null ? null : Boolean(raw);
  }

  setString(storeId: string, key: string, value: string): void {
    this.write(storeId, PREFIX_STRING + key, value);
  }

  setNumber(storeId: string, key: string, value: number): void {
    this.write(storeId, PREFIX_NUMBER + key, value);
  }

  setBoolean(storeId: string, key: string, value: boolean): void {
    this.write(storeId, PREFIX_BOOLEAN + key, value);
  }

  /** 删除三种类型前缀下的同名键（同一键可能以不同类型写过） */
  remove(storeId: string, key: string): void {
    const store = this.store(storeId);
    if (!store) {
      return;
    }
    try {
      store.deleteSync(PREFIX_STRING + key);
      store.deleteSync(PREFIX_NUMBER + key);
      store.deleteSync(PREFIX_BOOLEAN + key);
      // 首选项默认只改内存，flush 才落盘；不 flush 时删除只在本次运行内有效，应用重启后记录会重新出现
      store.flush();
    } catch (e) {
      this.logError('remove', e);
    }
  }

  getAllKeys(storeId: string): string[] {
    const store = this.store(storeId);
    if (!store) {
      return [];
    }
    try {
      const all = store.getAllSync() as Record<string, preferences.ValueType>;
      const keys: string[] = [];
      for (const storedKey of Object.keys(all)) {
        const key = this.stripPrefix(storedKey);
        if (key !== null && !keys.includes(key)) {
          keys.push(key);
        }
      }
      return keys;
    } catch (e) {
      this.logError('getAllKeys', e);
      return [];
    }
  }

  clearAll(storeId: string): void {
    const store = this.store(storeId);
    if (!store) {
      return;
    }
    try {
      store.clearSync();
      store.flush();
    } catch (e) {
      this.logError('clearAll', e);
    }
  }

  contains(storeId: string, key: string): boolean {
    const store = this.store(storeId);
    if (!store) {
      return false;
    }
    try {
      return store.hasSync(PREFIX_STRING + key)
        || store.hasSync(PREFIX_NUMBER + key)
        || store.hasSync(PREFIX_BOOLEAN + key);
    } catch (e) {
      this.logError('contains', e);
      return false;
    }
  }

  /** 已创建过的全部 store id（含本次进程尚未打开过的） */
  listStoreIds(): string[] {
    if (!this.registry) {
      return [];
    }
    try {
      const raw = this.registry.getSync(REGISTRY_KEY, '[]') as string;
      const parsed = JSON.parse(raw) as string[];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      this.logError('listStoreIds', e);
      return [];
    }
  }

  /** 取（或创建）store 对应的首选项实例并登记 id */
  private store(storeId: string): preferences.Preferences | undefined {
    if (this.stores.has(storeId)) {
      return this.stores.get(storeId);
    }
    const opened = this.openStore(`musicfree.kv.${storeId}`);
    this.stores.set(storeId, opened);
    if (opened) {
      this.registerStoreId(storeId);
    }
    return opened;
  }

  private openStore(name: string): preferences.Preferences | undefined {
    try {
      return preferences.getPreferencesSync(this.ctx.uiAbilityContext, { name });
    } catch (e) {
      this.logError(`openStore(${name})`, e);
      return undefined;
    }
  }

  /** 按给定默认值读取；返回 null 表示键不存在或读取失败 */
  private read(storeId: string, storedKey: string, defaultValue: preferences.ValueType): preferences.ValueType | null {
    const store = this.store(storeId);
    if (!store) {
      return null;
    }
    try {
      if (!store.hasSync(storedKey)) {
        return null;
      }
      return store.getSync(storedKey, defaultValue);
    } catch (e) {
      this.logError(`read(${storedKey})`, e);
      return null;
    }
  }

  private write(storeId: string, storedKey: string, value: preferences.ValueType): void {
    const store = this.store(storeId);
    if (!store) {
      return;
    }
    try {
      store.putSync(storedKey, value);
      // 首选项默认先写内存，flush 才落盘；同步 flush 保证与 MMKV 的「写入即持久」一致
      store.flush();
    } catch (e) {
      this.logError(`write(${storedKey})`, e);
    }
  }

  private registerStoreId(storeId: string): void {
    if (!this.registry) {
      return;
    }
    try {
      const ids = this.listStoreIds();
      if (!ids.includes(storeId)) {
        ids.push(storeId);
        this.registry.putSync(REGISTRY_KEY, JSON.stringify(ids));
        this.registry.flush();
      }
    } catch (e) {
      this.logError('registerStoreId', e);
    }
  }

  /** 存储键去掉类型前缀；不是本模块写入的键返回 null */
  private stripPrefix(storedKey: string): string | null {
    if (storedKey.startsWith(PREFIX_STRING)) {
      return storedKey.slice(PREFIX_STRING.length);
    }
    if (storedKey.startsWith(PREFIX_NUMBER)) {
      return storedKey.slice(PREFIX_NUMBER.length);
    }
    if (storedKey.startsWith(PREFIX_BOOLEAN)) {
      return storedKey.slice(PREFIX_BOOLEAN.length);
    }
    return null;
  }

  private logError(operation: string, error: unknown): void {
    const err = error as BusinessError;
    this.ctx.logger.error(`[MusicFreeKv] ${operation} failed: code=${err?.code}, message=${err?.message}`);
  }
}
