/**
 * 下载引擎 TurboModule（鸿蒙版）：把 JS 的命令转给 DownloadEngine，并把引擎事件转成 JS 事件。
 *
 * 移植自 Android 版的 NativeDownloadEngineModule.kt，参数校验与错误码映射与之一致。
 */
import { TurboModule, type TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeDownloadEngine } from '../codegen/generated/turboModules/NativeDownloadEngine';
import {
  AlreadyActiveError,
  CapacityError,
  ConflictStrategy,
  DownloadEngine,
  type DownloadListener,
  type DownloadTags,
} from './download/DownloadEngine';

type Spec = NativeDownloadEngine.Spec;
type DownloadRequest = NativeDownloadEngine.DownloadRequest;
type StartAck = NativeDownloadEngine.StartAck;

/** 带错误码的拒绝：RNOH 会把 Error.code 原样传给 JS，JS 侧据此判断 */
class RequestError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class NativeDownloadEngineTurboModule extends TurboModule implements Spec, DownloadListener {
  public static readonly NAME = 'NativeDownloadEngine';
  private readonly engine: DownloadEngine = new DownloadEngine();

  constructor(ctx: TurboModuleContext) {
    super(ctx);
    this.engine.setListener(this);
  }

  setup(options: NativeDownloadEngine.DownloadSetupOptions): Promise<void> {
    this.engine.init(this.ctx.uiAbilityContext.filesDir);
    this.engine.setListener(this);
    const interval = Number(options.progressIntervalMs);
    if (Number.isFinite(interval)) {
      this.engine.setProgressIntervalMs(interval);
    }
    return Promise.resolve();
  }

  start(request: DownloadRequest): Promise<StartAck> {
    try {
      const taskId = request.taskId;
      const contentKey = request.contentKey;
      const url = request.url;
      const destDir = request.destDir;
      const stagingKey = request.stagingKey;
      const finalName = request.finalName;
      if (taskId.length === 0 || contentKey.length === 0 || url.length === 0 ||
        destDir.length === 0 || stagingKey.length === 0 || finalName.length === 0) {
        return Promise.reject(new RequestError('invalidRequest', 'missing required field'));
      }
      const attemptId = Number(request.attemptId);
      if (!Number.isFinite(attemptId) || attemptId < 0 || !Number.isInteger(attemptId)) {
        return Promise.reject(new RequestError('invalidRequest', 'attemptId must be a non-negative integer'));
      }
      if (!/^https?:\/\//i.test(url)) {
        return Promise.reject(new RequestError('invalidRequest', 'url must be a valid http(s) url'));
      }
      if (!destDir.startsWith('/')) {
        return Promise.reject(new RequestError('invalidRequest', 'destDir must be absolute'));
      }
      if (!isSafeName(taskId) || !isSafeName(stagingKey) || !isSafeName(finalName)) {
        return Promise.reject(new RequestError('invalidRequest', 'unsafe file name'));
      }
      const headers = readStringMap(request.headers);
      const tags = parseTags(request.tags);
      const conflictStrategy = parseConflictStrategy(request.conflictStrategy);
      const existingBytes = this.engine.start(taskId, attemptId, contentKey, url, headers, destDir,
        stagingKey, finalName, tags, conflictStrategy);
      const ack: StartAck = { taskId: taskId, attemptId: attemptId, existingBytes: existingBytes };
      return Promise.resolve(ack);
    } catch (e) {
      return Promise.reject(mapStartError(e as Error));
    }
  }

  /** 暂停请求已受理；暂停完成由引擎的 onPaused 事件异步确认 */
  pause(taskId: string): Promise<void> {
    this.engine.pause(taskId);
    return Promise.resolve();
  }

  cancel(taskId: string): Promise<void> {
    this.engine.cancel(taskId);
    return Promise.resolve();
  }

  getActiveTasks(): Promise<NativeDownloadEngine.ActiveDownload[]> {
    const snapshot = this.engine.snapshotActive();
    return Promise.resolve(snapshot);
  }

  getUnackedCompletions(): Promise<NativeDownloadEngine.CompletionReceipt[]> {
    return Promise.resolve(this.engine.unackedReceipts());
  }

  ackCompletion(taskId: string): void {
    this.engine.ackCompletion(taskId);
  }

  // RNOH 约定：JS 用 NativeEventEmitter 订阅事件时，原生模块需提供这两个方法（事件名不带 on 前缀）
  addListener(_eventName: string): void {}

  removeListeners(_count: number): void {}

  setNotificationContext(_context: NativeDownloadEngine.NotificationContext): void {
    // 通知栏在第三步接入；native 不持有译文
  }

  cleanupOrphans(downloadRoot: string, liveStagingKeys: string[]): Promise<number> {
    if (!downloadRoot.startsWith('/')) {
      return Promise.reject(new RequestError('invalidRequest', 'downloadRoot must be absolute'));
    }
    const keys = new Set<string>();
    for (const key of liveStagingKeys) {
      keys.add(key);
    }
    const unresolved = this.engine.cleanupOrphans(downloadRoot, keys);
    return Promise.resolve(unresolved);
  }

  // ——— 把引擎事件转成 JS 事件 ———

  onBegin(taskId: string, attemptId: number, disposition: string, totalBytes: number): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadBegin',
      { taskId: taskId, attemptId: attemptId, disposition: disposition, totalBytes: totalBytes });
  }

  onProgress(taskId: string, attemptId: number, downloadedBytes: number, totalBytes: number): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadProgress',
      { taskId: taskId, attemptId: attemptId, downloadedBytes: downloadedBytes, totalBytes: totalBytes });
  }

  onFinalizing(taskId: string, attemptId: number): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadFinalizing', { taskId: taskId, attemptId: attemptId });
  }

  onComplete(taskId: string, attemptId: number, contentKey: string,
    path: string, extension: string, sizeBytes: number, taggedOk: boolean): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadComplete', {
      taskId: taskId, attemptId: attemptId, contentKey: contentKey, path: path,
      extension: extension, sizeBytes: sizeBytes, taggedOk: taggedOk,
    });
  }

  onError(taskId: string, attemptId: number, code: string, phase: string,
    httpStatus: number, retryable: boolean, partialRetained: boolean, message: string): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadError', {
      taskId: taskId, attemptId: attemptId, code: code, phase: phase, httpStatus: httpStatus,
      retryable: retryable, partialRetained: partialRetained, message: message,
    });
  }

  onCanceled(taskId: string, attemptId: number): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadCanceled', { taskId: taskId, attemptId: attemptId });
  }

  onPaused(taskId: string, attemptId: number): void {
    this.ctx.rnInstance.emitDeviceEvent('downloadPaused', { taskId: taskId, attemptId: attemptId });
  }
}

/** 把对象里的字符串值整理成表；非字符串值直接拒绝，不静默丢弃 */
function readStringMap(raw: Object | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const record = (raw ?? {}) as Record<string, Object>;
  const keys = Object.keys(record);
  for (const key of keys) {
    const value = record[key];
    if (typeof value !== 'string') {
      throw new RequestError('invalidRequest', 'header must be string');
    }
    out.set(key, value);
  }
  return out;
}

/** 解析 DownloadTags；fields 必填且每个值为字符串数组，coverUrl / coverHeaders 可选；无 tags 返回 null */
function parseTags(raw: Object | undefined): DownloadTags | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const record = raw as Record<string, Object>;
  const fieldsRaw = record['fields'] as Record<string, Object> | undefined;
  if (fieldsRaw === undefined || fieldsRaw === null) {
    throw new RequestError('invalidRequest', 'tags.fields required');
  }
  const fields = new Map<string, string[]>();
  const keys = Object.keys(fieldsRaw);
  for (const key of keys) {
    const value = fieldsRaw[key];
    if (!Array.isArray(value)) {
      throw new RequestError('invalidRequest', 'field must be an array');
    }
    const list: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string') {
        throw new RequestError('invalidRequest', 'field value must be string');
      }
      list.push(item);
    }
    fields.set(key, list);
  }
  const coverUrl = record['coverUrl'];
  return {
    fields: fields,
    coverUrl: typeof coverUrl === 'string' ? coverUrl : null,
    coverHeaders: readStringMap(record['coverHeaders']),
  };
}

/** 解析冲突处理策略；缺省为 fail，支持 fail / overwrite / rename，非法值按 invalidRequest 拒绝 */
function parseConflictStrategy(raw: string | undefined): ConflictStrategy {
  if (raw === undefined || raw === null || raw === 'fail') {
    return ConflictStrategy.FAIL;
  }
  if (raw === 'overwrite') {
    return ConflictStrategy.OVERWRITE;
  }
  if (raw === 'rename') {
    return ConflictStrategy.RENAME;
  }
  throw new RequestError('invalidRequest', 'invalid conflictStrategy');
}

/** 拒绝包含路径分隔符、控制字符或路径特殊段的文件名 */
function isSafeName(name: string): boolean {
  if (name.length === 0 || name === '.' || name === '..') {
    return false;
  }
  for (const ch of name) {
    const code = ch.charCodeAt(0);
    if (ch === '/' || ch === '\\' || code < 0x20) {
      return false;
    }
  }
  return true;
}

/** 把引擎抛出的错误映射为 JS 侧约定的错误码 */
function mapStartError(e: Error): Error {
  if (e instanceof CapacityError) {
    return new RequestError('capacity', e.message);
  }
  if (e instanceof AlreadyActiveError) {
    return new RequestError('invalidRequest', e.message);
  }
  if (e instanceof RequestError) {
    return e;
  }
  return new RequestError('invalidRequest', e.message.length > 0 ? e.message : 'bad request');
}
