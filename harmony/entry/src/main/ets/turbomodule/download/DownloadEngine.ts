/**
 * 下载引擎（鸿蒙版）：启动 / 续传 / 暂停 / 取消单个下载任务，并在完成后把 `.part` 发布为最终文件。
 *
 * 移植自 Android 版的 DownloadEngine.kt。阶段机、续传校验、完整性检查、冲突处理与错误分类
 * 均与原实现一致；以下几处因平台差异做了调整：
 *
 * 1. 并发模型。Android 版为每个任务开一个线程，用原子比较并交换（CAS）推进阶段。
 *    鸿蒙的 HTTP 接口以事件方式在主线程投递数据，本应用的原生代码也都在主线程运行，
 *    故这里由事件驱动：「检查当前阶段，再改写」的两步之间不会被本模块的其它代码插入，
 *    效果与 CAS 等价。写文件按数据块进行，不阻塞界面。
 * 2. 「不覆盖已有文件」。Android 版用「排他创建」（O_EXCL）原子地占住目标文件名。
 *    鸿蒙的文件接口没有这种打开方式，这里改为「先检查目标是否存在，不存在再重命名」。
 *    两步之间理论上存在极短的窗口；下载目录在本应用内时不受影响，设为公共目录时风险也很低。
 * 3. 保活。Android 版用前台服务，鸿蒙对应的是长时任务，在第三步（通知栏）接入。
 */
import { http } from '@kit.NetworkKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { sniffContainer, SniffKind } from './ContainerSniffer';
import { ReceiptStore, type CompletionReceiptRecord } from './ReceiptStore';

/** 引擎回传给模块入口的事件；模块入口负责转成 JS 事件 */
export interface DownloadListener {
  onBegin(taskId: string, attemptId: number, disposition: string, totalBytes: number): void;

  onProgress(taskId: string, attemptId: number, downloadedBytes: number, totalBytes: number): void;

  onFinalizing(taskId: string, attemptId: number): void;

  onComplete(taskId: string, attemptId: number, contentKey: string,
    path: string, extension: string, sizeBytes: number, taggedOk: boolean): void;

  onError(taskId: string, attemptId: number, code: string, phase: string,
    httpStatus: number, retryable: boolean, partialRetained: boolean, message: string): void;

  onCanceled(taskId: string, attemptId: number): void;

  /** 原生自主暂停；JS 主动 pause 不经此回调 */
  onPaused(taskId: string, attemptId: number): void;
}

/** 下载完成后写入的 tag；fields 原样包含标准字段和自定义 key MF_MUSICITEM（JS 已脱敏） */
export interface DownloadTags {
  fields: Map<string, string[]>;
  coverUrl: string | null;
  coverHeaders: Map<string, string>;
}

/** 最终文件名已被占用时的处置：fail 报 targetExists，overwrite 原子替换，rename 自增后缀避让 */
export enum ConflictStrategy {
  FAIL = 'fail',
  OVERWRITE = 'overwrite',
  RENAME = 'rename',
}

/** 任务的阶段；已结束的阶段同时带有结果，保证状态与结果不会分离 */
type Phase =
  | 'active'
  /** 已请求暂停，但请求尚未中断；此时禁止恢复 */
  | 'pausing'
  /** 请求已中断且任务静止；仅此阶段允许恢复 */
  | 'paused'
  | 'finalizing'
  | 'done';

interface Outcome {
  kind: 'completed' | 'failed' | 'canceled';
  /** 仅 completed */
  path: string;
  extension: string;
  size: number;
  taggedOk: boolean;
  /** 仅 failed */
  code: string;
  phase: string;
  httpStatus: number;
  retryable: boolean;
  partialRetained: boolean;
  message: string;
}

interface ErrorClass {
  code: string;
  retryable: boolean;
}

/** Content-Range 解析结果；total 为 null 表示未知 */
interface ContentRange {
  start: number;
  end: number;
  total: number | null;
}

enum MoveResult {
  SUCCESS = 0,
  TARGET_EXISTS = 1,
}

/** 传输并发硬上限（安全网；业务并发由 JS 控制） */
const MAX_CONCURRENT = 6;

/** 原生同时跟踪的尝试硬容量；超出以 capacity 拒绝，防止 JS 失控堆积 */
const MAX_ACTIVE = 64;

const BUFFER_HINT = 64 * 1024;

/** rename 候选后缀的最大序号（基名加 (1)…(MAX_RENAME_SUFFIX)）；全部占用时以 targetExists 失败 */
const MAX_RENAME_SUFFIX = 9999;

/** `.part` 临时文件后缀 */
const PART_SUFFIX = '.part';

/** 本应用 `.part` 的文件名形态：stagingKey = SHA256 hex（64 位小写）+ 后缀 */
const OUR_PART_NAME = /^[0-9a-f]{64}\.part$/;

/** 调用方不得覆盖的引擎自有 header：Range 与 Accept-Encoding */
const ENGINE_OWNED_HEADERS = new Set<string>(['range', 'accept-encoding']);

/** 文件操作失败；供错误分类识别为 io */
class EngineIoError extends Error {
}

/** 下载任务的运行态；跨多次尝试存活（每次恢复更新 attemptId / url / headers） */
class DownloadTask {
  phase: Phase = 'active';
  outcome: Outcome | null = null;
  /** 终态收尾守卫：保证只有一个调用方执行收尾 */
  terminated: boolean = false;
  request: http.HttpRequest | null = null;
  /** 写 `.part` 用的文件描述符 */
  fd: number | null = null;
  downloaded: number = 0;
  total: number = -1;
  lastEmitMs: number = 0;
  /** rename 发布时实际占用的最终路径，供收尾释放 */
  committedNameKey: string | null = null;
  /** 本轮请求收到的响应头（键名为小写） */
  responseHeaders: Map<string, string> = new Map<string, string>();
  /** 本轮请求的状态码；-1 表示尚未得知 */
  responseStatus: number = -1;
  /** 是否已发出 onBegin */
  begun: boolean = false;

  constructor(
    public readonly taskId: string,
    public attemptId: number,
    public readonly contentKey: string,
    public url: string,
    public headers: Map<string, string>,
    public readonly destDir: string,
    public readonly stagingKey: string,
    public readonly finalName: string,
    public readonly partFile: string,
    public readonly partKey: string,
    public readonly nameKey: string,
    public readonly tags: DownloadTags | null,
    public readonly conflictStrategy: ConflictStrategy,
  ) {
  }
}

/** getActiveTasks 的快照行 */
export interface ActiveSnapshot {
  taskId: string;
  attemptId: number;
  state: string;
  downloadedBytes: number;
  totalBytes: number;
}

/** start 超出原生硬容量时抛出，由模块入口映射为 capacity */
export class CapacityError extends Error {
  constructor() {
    super('too many active downloads');
  }
}

/** 同 taskId、同 `.part` 路径或同最终文件名已在下载中，由模块入口映射为 invalidRequest */
export class AlreadyActiveError extends Error {
  constructor() {
    super('task already active');
  }
}

/** 下载开始前的失败，错误码直接带给 JS（如 invalidRequest） */
export class EngineStartError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class DownloadEngine {

  private readonly active: Map<string, DownloadTask> = new Map<string, DownloadTask>();

  /** 已占用路径（`.part` 路径或不含扩展名的最终名）→ 持有该占用的任务 */
  private readonly reservedPaths: Map<string, DownloadTask> = new Map<string, DownloadTask>();

  private receiptStore: ReceiptStore | null = null;
  private progressIntervalMs: number = 1000;
  private listener: DownloadListener | null = null;
  /** 正在传输（占用传输名额）的任务数 */
  private liveWorkers: number = 0;

  /** @param filesDir 应用的文件目录，回执存放在其下的子目录 */
  init(filesDir: string): void {
    if (this.receiptStore === null) {
      this.receiptStore = new ReceiptStore(filesDir);
    }
  }

  setListener(listener: DownloadListener): void {
    this.listener = listener;
  }

  /** 仅当当前 listener 仍是该实例时清除（避免旧实例误清后来注册的 listener） */
  clearListener(listener: DownloadListener): void {
    if (this.listener === listener) {
      this.listener = null;
    }
  }

  setProgressIntervalMs(ms: number): void {
    if (ms >= 250 && ms <= 10_000) {
      this.progressIntervalMs = ms;
    }
  }

  /** 当前活动任务快照 */
  snapshotActive(): ActiveSnapshot[] {
    const out: ActiveSnapshot[] = [];
    this.active.forEach((task: DownloadTask) => {
      let label: string;
      switch (task.phase) {
        case 'active':
          label = 'downloading';
          break;
        // pausing 与 paused 必须分开：前者请求还在跑（仍会发事件），后者才是静止可续的
        case 'pausing':
          label = 'pausing';
          break;
        case 'paused':
          label = 'paused';
          break;
        case 'finalizing':
          label = 'finalizing';
          break;
        default:
          return;
      }
      out.push({
        taskId: task.taskId,
        attemptId: task.attemptId,
        state: label,
        downloadedBytes: task.downloaded,
        totalBytes: task.total,
      });
    });
    return out;
  }

  /** 未入账的完成回执（应用重连时 JS 重放入账） */
  unackedReceipts(): CompletionReceiptRecord[] {
    return this.receiptStore !== null ? this.receiptStore.list() : [];
  }

  /** JS 入账后清除对应回执 */
  ackCompletion(taskId: string): void {
    this.receiptStore?.remove(taskId);
  }

  /**
   * 清理 downloadRoot 下的孤儿 `.part`：文件名形态是我们自己的、去 PART_SUFFIX 得到的
   * stagingKey 又不在存活集合中，才删。
   *
   * 只删名字形态是我们自己的那些：落盘目录可以是用户自选的公共目录，那里的 `xxx.part`
   * 完全可能是别的应用的未完成文件。我们的 stagingKey 是 SHA256 hex，故按 64 位小写 hex 卡形态；
   * 这条与 JS 侧的身份算法绑定，改一处要改两处。
   *
   * @returns 未能删除的文件数；目录列不出来时返回 1
   */
  cleanupOrphans(downloadRoot: string, liveStagingKeys: Set<string>): number {
    let names: string[];
    try {
      names = fs.listFileSync(downloadRoot);
    } catch (e) {
      // 目录列不出来（不存在 / 无权限）：报 1 条「没清掉」，调用方据此判断能不能信这个目录
      return 1;
    }
    let unresolved = 0;
    for (const name of names) {
      if (!OUR_PART_NAME.test(name)) {
        continue;
      }
      const path = `${downloadRoot}/${name}`;
      let size = 0;
      try {
        const stat = fs.statSync(path);
        if (!stat.isFile()) {
          continue;
        }
        size = stat.size;
      } catch (e) {
        continue;
      }
      const stagingKey = name.slice(0, name.length - PART_SUFFIX.length);
      // 保护判定放在要删的那一刻现查：枚举与删除之间可能有新任务接管这个 `.part`
      if (!this.isPartProtected(path, stagingKey, liveStagingKeys)) {
        let removed = false;
        try {
          fs.unlinkSync(path);
          removed = true;
        } catch (e) {
          removed = false;
        }
        // 删不掉要如实回报：残留 `.part` 会被无条件续传接管，调用方得知道「没清干净」
        if (!removed) {
          unresolved++;
        }
      }
    }
    return unresolved;
  }

  /**
   * 启动或续传。返回磁盘已有 `.part` 的字节数。
   * 同 taskId / 路径 / 文件名已在下载抛出 AlreadyActiveError；超容量抛出 CapacityError。
   */
  start(taskId: string, attemptId: number, contentKey: string, url: string,
    headers: Map<string, string>, destDir: string, stagingKey: string, finalName: string,
    tags: DownloadTags | null, conflictStrategy: ConflictStrategy): number {
    if (this.liveWorkers >= MAX_CONCURRENT || this.active.size >= MAX_ACTIVE) {
      throw new CapacityError();
    }
    // 同 taskId 已存在：暂停中则恢复（复用已占容量 / 登记 / `.part`），否则拒绝重复启动
    const existingTask = this.active.get(taskId);
    if (existingTask !== undefined) {
      return this.resume(existingTask, attemptId, contentKey, url, headers, destDir, stagingKey, finalName);
    }

    const partFile = `${destDir}/${stagingKey}${PART_SUFFIX}`;
    const partKey = partFile;
    const nameKey = `${destDir}/${finalName}`;
    const task = new DownloadTask(taskId, attemptId, contentKey, url, this.sanitizeHeaders(headers),
      destDir, stagingKey, finalName, partFile, partKey, nameKey, tags, conflictStrategy);
    // 登记 taskId、`.part` 路径与最终文件名；任一冲突即整体回滚并拒绝（不顶替、不共享文件）
    if (this.active.has(taskId)) {
      throw new AlreadyActiveError();
    }
    this.active.set(taskId, task);
    if (this.reservePath(partKey, task)) {
      this.active.delete(taskId);
      throw new AlreadyActiveError();
    }
    // rename 使用不含扩展名的逻辑名在发布时动态占名，与固定策略共用命名空间，故不提前占用 nameKey
    if (conflictStrategy !== ConflictStrategy.RENAME && this.reservePath(nameKey, task)) {
      this.releasePath(partKey, task);
      this.active.delete(taskId);
      throw new AlreadyActiveError();
    }

    const existing = this.partLength(task);
    this.runTask(task);
    return existing;
  }

  /**
   * 暂停：把阶段从 active 改为 pausing 并中断请求；任务退出传输后转为 paused。
   * paused 保证没有在跑的请求，避免新旧请求并发写同一 `.part`；非 active 阶段忽略。
   */
  pause(taskId: string): void {
    const task = this.active.get(taskId);
    if (task === undefined) {
      return;
    }
    if (task.phase === 'active') {
      task.phase = 'pausing';
      this.cancelRequest(task);
    }
  }

  /** 取消：active / pausing 由请求结束后的收尾处理；paused 没有在跑的请求，由本方法收尾 */
  cancel(taskId: string): void {
    const task = this.active.get(taskId);
    if (task === undefined) {
      return;
    }
    if (task.phase === 'active' || task.phase === 'pausing') {
      task.outcome = canceledOutcome();
      task.phase = 'done';
      this.cancelRequest(task); // 请求中断后由收尾处理
      return;
    }
    if (task.phase === 'paused') {
      task.outcome = canceledOutcome();
      task.phase = 'done';
      this.finishTerminal(task); // 没有在跑的请求
    }
    // finalizing / done：忽略
  }

  /**
   * 恢复：只接受静止的 paused，校验身份与代次后改回 active 并重新发起请求续传。
   * 身份必须匹配 contentKey、目录、staging 与 finalName，attemptId 必须严格递增。
   */
  private resume(task: DownloadTask, attemptId: number, contentKey: string,
    url: string, headers: Map<string, string>, destDir: string, stagingKey: string, finalName: string): number {
    // 校验与原任务一致，且 attemptId 严格递增，防止误复用 taskId 将新 URL 追加到旧 `.part`
    if (contentKey !== task.contentKey || destDir !== task.destDir ||
      stagingKey !== task.stagingKey || finalName !== task.finalName ||
      attemptId <= task.attemptId) {
      throw new AlreadyActiveError();
    }
    if (task.phase !== 'paused') {
      throw new AlreadyActiveError();
    }
    task.phase = 'active';
    task.attemptId = attemptId;
    task.url = url;
    task.headers = this.sanitizeHeaders(headers);
    task.request = null;
    const existing = this.partLength(task); // 在发起请求前固定读取
    this.runTask(task);
    return existing;
  }

  /** 占用一个路径；已被别的任务占用返回 true */
  private reservePath(key: string, task: DownloadTask): boolean {
    const holder = this.reservedPaths.get(key);
    if (holder !== undefined && holder !== task) {
      return true;
    }
    this.reservedPaths.set(key, task);
    return false;
  }

  /** 释放一个路径；仅当仍由该任务持有时才释放，避免同 taskId 的多次尝试互相误删 */
  private releasePath(key: string, task: DownloadTask): void {
    if (this.reservedPaths.get(key) === task) {
      this.reservedPaths.delete(key);
    }
  }

  private partLength(task: DownloadTask): number {
    try {
      return fs.accessSync(task.partFile) ? fs.statSync(task.partFile).size : 0;
    } catch (e) {
      return 0;
    }
  }

  private cancelRequest(task: DownloadTask): void {
    task.request?.destroy();
  }

  /** 发起一次传输请求；数据通过事件到达后写入 `.part` */
  private runTask(task: DownloadTask): void {
    this.liveWorkers++;
    // 入队后、启动前已被取消或暂停：没有发出请求，不占传输名额
    if (task.phase !== 'active') {
      this.liveWorkers--;
      return;
    }
    try {
      if (!fs.accessSync(task.destDir)) {
        fs.mkdirSync(task.destDir, true);
      }
    } catch (e) {
      throw new EngineIoError('mkdir failed');
    }
    const startOffset = this.partLength(task);
    task.downloaded = startOffset;

    const request = http.createHttp();
    task.request = request;
    const header: Record<string, string> = {};
    task.headers.forEach((value: string, key: string): void => {
      header[key] = value;
    });
    header['Accept-Encoding'] = 'identity'; // 防压缩导致传输字节与偏移不一致
    if (startOffset > 0) {
      header['Range'] = `bytes=${startOffset}-`;
    }
    request.on('headersReceive', (raw: Object): void => {
      this.onHeaders(task, startOffset, raw);
    });
    request.on('dataReceive', (chunk: ArrayBuffer): void => {
      this.onData(task, chunk);
    });
    request.on('dataEnd', (): void => {
      this.onDataEnd(task);
    });
    if (task.phase !== 'active') {
      this.cancelRequest(task);
      this.finishWorker(task);
      return;
    }
    request.requestInStream(task.url, {
      method: http.RequestMethod.GET,
      header: header,
      expectDataType: http.HttpDataType.STRING,
      connectTimeout: 15_000,
      readTimeout: 30_000,
    }).then((code: number): void => {
      // 状态码在数据结束后才返回。数据结束事件已经把任务推进到 finalizing / done，
      // 所以只有「数据没有结束就返回了」的任务还停在 active，这里只需处理这一种情况：
      // 它们没有收到任何内容，按可重试的网络错误处理。
      if (task.phase === 'active') {
        this.failTransfer(task, 'network', 'transfer', code, isRetryableHttp(code), `HTTP ${code}`);
        this.finishWorker(task);
      }
    }).catch((e: Error): void => {
      // 被 destroy() 中断时也会走到这里；此时阶段已不是 active，onRequestFailed 内部会直接收尾
      this.onRequestFailed(task, e);
    });
  }

  /**
   * 收到响应头：这是对本次响应做判断的唯一时机。
   * 鸿蒙的流式请求在数据块之后才返回状态码，所以状态码、续传范围、总长度与开始方式都必须在这里确定。
   */
  private onHeaders(task: DownloadTask, startOffset: number, raw: Object): void {
    if (task.phase !== 'active' || task.begun) {
      return; // 已暂停 / 取消，或已处理过
    }
    const headers = readHeaderMap(raw);
    task.responseHeaders = headers;
    // 鸿蒙的 headersReceive 只带响应头、不带状态行，状态码要等数据结束后才返回，故这里不依赖状态码。
    // 是否续传由 Content-Range 判定：有合法的 Content-Range 即按 206（部分内容）处理，否则按完整内容处理。
    // 错误状态码（如 403 / 404）：服务器返回的错误页是文本，由发布前的内容嗅探拦下。
    // 416（范围不满足）在鸿蒙上同样拿不到状态码，但它有可辨认的响应头：
    // Content-Range 的区间部分是 "*"（如 bytes */12345），而不是具体的 start-end。
    const rangeText = headers.get('content-range') ?? null;
    const unsatisfiedTotal = parseUnsatisfiedRangeTotal(rangeText);
    let status: number = 200;
    if (unsatisfiedTotal !== null) {
      status = 416;
    } else if (parseContentRange(rangeText) !== null) {
      status = 206;
    }
    task.responseStatus = status;
    if (status === 416) {
      // 暂停恰好撞上传输完成时，恢复时的尾部 Range 可能收到 416；仅当声明的完整长度等于本地 `.part` 长度时发布
      const fullLen = unsatisfiedTotal;
      if (fullLen !== null && startOffset > 0 && fullLen === startOffset && this.partLength(task) === startOffset) {
        task.total = startOffset;
        task.begun = true;
        task.phase = 'finalizing';
        this.emitSafely((l: DownloadListener): void => {
          l.onFinalizing(task.taskId, task.attemptId);
        });
        this.publish(task, headers.get('content-type') ?? null);
      } else {
        this.failTransfer(task, 'http', 'connect', 416, false, 'range not satisfiable');
      }
      this.cancelRequest(task);
      return;
    }
    if (status < 200 || status >= 300) {
      this.failTransfer(task, 'http', 'connect', status, isRetryableHttp(status), `HTTP ${status}`);
      this.cancelRequest(task);
      return;
    }
    const lengthText = headers.get('content-length') ?? '';
    const contentLength = lengthText.length > 0 ? Number(lengthText) : -1;
    if (status === 206) {
      // 续传：必须有合法 Content-Range 且起点等于本地长度，否则拒绝（防错位追加）
      const range = parseContentRange(headers.get('content-range') ?? null);
      if (range === null || range.start !== startOffset) {
        this.failTransfer(task, 'http', 'connect', 206, false, 'range mismatch');
        this.cancelRequest(task);
        return;
      }
      task.total = range.total !== null ? range.total : (contentLength >= 0 ? startOffset + contentLength : -1);
    } else {
      task.total = contentLength >= 0 ? contentLength : -1;
    }
    // 请求了 Range 但服务端返回 200：不支持续传，从头重下
    const restarted = status !== 206 && startOffset > 0;
    if (restarted) {
      this.closePart(task);
      this.deleteQuietly(task.partFile);
      task.downloaded = 0;
    }
    task.begun = true;
    const disposition = status === 206 ? 'resumed' : (restarted ? 'restarted' : 'fresh');
    this.emitSafely((l: DownloadListener): void => {
      l.onBegin(task.taskId, task.attemptId, disposition, task.total);
    });
  }

  /** 收到一段数据：追加写入 `.part` */
  private onData(task: DownloadTask, chunk: ArrayBuffer): void {
    if (task.phase !== 'active') {
      return;
    }
    try {
      if (task.fd === null) {
        task.fd = fs.openSync(task.partFile, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE).fd;
      }
      const total = chunk.byteLength;
      let written = 0;
      // 追加写入：不传 offset。按 SDK 说明，offset 是「文件中的起始位置」，不传时才从当前位置接着写；
      // 若按每次从 0 起传入，每个数据块都会覆盖文件开头，文件大小停留在单个数据块。
      // 单次写入可能少于请求长度，故未写完的部分用 buffer 的切片接着写。
      const view = new Uint8Array(chunk);
      while (written < total) {
        const rest = view.subarray(written).buffer;
        const n = fs.writeSync(task.fd, rest, { length: rest.byteLength });
        if (n <= 0) {
          throw new EngineIoError('short write');
        }
        written += n;
      }
      task.downloaded += total;
      this.maybeEmitProgress(task);
    } catch (e) {
      // 写文件失败：按异常归类，中断请求后在收尾里发出事件
      this.failException(task, e as Error);
      this.cancelRequest(task);
    }
  }

  /** 数据接收完毕：做完整性检查，通过后发布 */
  private onDataEnd(task: DownloadTask): void {
    if (task.phase === 'active') {
      if (!task.begun) {
        // 没有经过响应头就结束：没有可发布的内容
        this.failTransfer(task, 'network', 'transfer', 0, true, 'empty response');
      } else {
        this.completeTransfer(task);
      }
    }
    this.finishWorker(task);
  }

  /** 请求以失败结束（连接中断、超时等） */
  private onRequestFailed(task: DownloadTask, e: Error): void {
    if (task.phase === 'active') {
      this.failException(task, e);
    }
    this.finishWorker(task);
  }
  /** 传输结束：做完整性检查，通过后进入收尾并发布 */
  private completeTransfer(task: DownloadTask): void {
    this.closePart(task);
    // 完整性校验：0 字节视为失败；已知总长必须下满，否则不发布残缺文件
    if (task.downloaded === 0) {
      this.failTransfer(task, 'network', 'transfer', 0, true, 'empty response');
      return;
    }
    if (task.total >= 0 && task.downloaded !== task.total) {
      this.failTransfer(task, 'network', 'transfer', 0, true, 'incomplete');
      return;
    }
    task.phase = 'finalizing';
    this.emitSafely((l: DownloadListener): void => {
      l.onFinalizing(task.taskId, task.attemptId);
    });
    this.publish(task, task.responseHeaders.get('content-type') ?? null);
  }

  private closePart(task: DownloadTask): void {
    if (task.fd !== null) {
      try {
        fs.closeSync(task.fd);
      } catch (e) {
        // 关闭失败不影响已写入的内容
      }
      task.fd = null;
    }
  }

  /**
   * 请求结束后的收尾：按当前阶段决定转为 paused 或执行终态收尾。
   * 对应 Android 版 worker 的 finally。
   */
  private finishWorker(task: DownloadTask): void {
    this.liveWorkers--;
    this.closePart(task);
    if (task.phase === 'done') {
      this.finishTerminal(task);
      return;
    }
    if (task.phase === 'pausing') {
      // 请求已中断、任务静止，此刻才代表可续。暂停是异步完成的，JS 只能靠本事件得知何时能安全续传
      task.phase = 'paused';
      this.emitSafely((l: DownloadListener): void => {
        l.onPaused(task.taskId, task.attemptId);
      });
    }
  }

  /** 这个 `.part` 是否还有人认领（JS 传来的存活集合，或原生自己在跟踪的任务） */
  private isPartProtected(partPath: string, stagingKey: string, liveStagingKeys: Set<string>): boolean {
    if (liveStagingKeys.has(stagingKey)) {
      return true;
    }
    let protectedByTask = false;
    this.active.forEach((task: DownloadTask): void => {
      if (task.stagingKey === stagingKey && task.partFile === partPath) {
        protectedByTask = true;
      }
    });
    return protectedByTask;
  }

  /** 发布：按冲突策略把 `.part` 提交为最终文件；结果记入 outcome，onComplete 由收尾统一发出 */
  private publish(task: DownloadTask, contentType: string | null): void {
    // 先按文件头嗅探真实容器，顺带把明确不是音频的响应拦下
    const sniffed = sniffContainer(task.partFile);
    let ext: string;
    if (sniffed.kind === SniffKind.Audio) {
      ext = sniffed.ext;
    } else if (sniffed.kind === SniffKind.NotAudio) {
      // 服务端拿 200 回了一段文本（错误页 / 风控提示 / JSON）：状态码与字节数都「正常」，只有内容能戳穿它
      const removed = this.deleteQuietly(task.partFile);
      this.failPublish(task, 'notAudio', 'finalize', 'server returned non-audio content', !removed);
      return;
    } else {
      // 认不出：可能是嗅探器没覆盖的冷门容器，按既有回退链猜扩展名，不误杀
      ext = deriveExtension(contentType, task.url);
    }
    try {
      const finalPath = this.commit(task, ext);
      if (finalPath === null) {
        return;
      }
      // 第二步接入写 tag；在此之前视为未请求写 tag
      const taggedOk = this.embedTags(task, finalPath);
      const size = this.sizeOf(finalPath);
      task.outcome = completedOutcome(finalPath, ext, size, taggedOk);
      task.phase = 'done';
    } catch (e) {
      const cls = classifyError(e as Error);
      this.failPublish(task, cls.code, 'publish', safeMessage(e as Error), this.partLength(task) > 0);
    }
  }

  /** 按冲突策略把 `.part` 提交为最终文件；成功返回最终路径，失败时已记录结果并返回 null */
  private commit(task: DownloadTask, ext: string): string | null {
    const target = `${task.destDir}/${task.finalName}.${ext}`;
    switch (task.conflictStrategy) {
      case ConflictStrategy.FAIL: {
        // 固定策略的最终名已在 start 预占 nameKey，直接落盘
        if (this.moveNoReplace(task.partFile, target) === MoveResult.SUCCESS) {
          return target;
        }
        // 目标被磁盘文件占用：保留旧文件，删除无法发布的 `.part`；删不掉则如实上报 partialRetained
        const removed = this.deleteQuietly(task.partFile);
        this.failPublish(task, 'targetExists', 'publish', 'target exists', !removed);
        return null;
      }
      case ConflictStrategy.OVERWRITE:
        // 重命名直接替换已有目标，不经过「先删除后重命名」的空窗；失败抛出交由 publish 归类
        this.replaceExisting(task.partFile, target);
        return target;
      case ConflictStrategy.RENAME:
        return this.resolveByRename(task, ext);
      default:
        return null;
    }
  }

  /**
   * rename 策略：从基名起自增后缀，逐个候选先占用逻辑名，再落盘。
   * 该名与 fail / overwrite 的 nameKey 共用命名空间，因此同基名任务会彼此避让；后缀耗尽即失败。
   */
  private resolveByRename(task: DownloadTask, ext: string): string | null {
    for (let index = 0; index <= MAX_RENAME_SUFFIX; index++) {
      const baseName = index === 0 ? task.finalName : `${task.finalName} (${index})`;
      const key = `${task.destDir}/${baseName}`; // 不含扩展名的逻辑名
      const candidate = `${task.destDir}/${baseName}.${ext}`;
      // 占不到说明该逻辑名已被活动任务占用，继续尝试下一个候选
      if (this.reservePath(key, task)) {
        continue;
      }
      let result: MoveResult;
      try {
        result = this.moveNoReplace(task.partFile, candidate);
      } catch (e) {
        this.releasePath(key, task); // 落盘异常，先释放逻辑名占用，再上抛
        throw e as Error;
      }
      if (result === MoveResult.SUCCESS) {
        task.committedNameKey = key;
        return candidate;
      }
      this.releasePath(key, task); // 磁盘已有目标，释放逻辑名占用后继续尝试
    }
    // 基名及 (1)…(MAX_RENAME_SUFFIX) 均无法使用：删除无法发布的 `.part`
    const removed = this.deleteQuietly(task.partFile);
    this.failPublish(task, 'targetExists', 'publish', 'rename suffix exhausted', !removed);
    return null;
  }

  /**
   * 不覆盖的移动：目标已存在返回 TARGET_EXISTS，否则把 `.part` 重命名到目标。
   *
   * 与 Android 版的差异：那边用「排他创建」原子占名；鸿蒙没有对应的打开方式，
   * 这里改为先检查目标是否存在再重命名。两步之间理论上存在极短的窗口。
   */
  private moveNoReplace(src: string, dst: string): MoveResult {
    if (fs.accessSync(dst)) {
      return MoveResult.TARGET_EXISTS;
    }
    try {
      fs.renameSync(src, dst);
      return MoveResult.SUCCESS;
    } catch (e) {
      throw new EngineIoError('rename failed');
    }
  }

  /** 原子替换：以一次重命名替换已有目标或创建新目标 */
  private replaceExisting(src: string, dst: string): void {
    try {
      fs.renameSync(src, dst);
    } catch (e) {
      throw new EngineIoError('rename failed');
    }
  }

  /**
   * 就地写入 tag。第二步接入 TagLib；在此之前没有写 tag 的能力：
   * 未请求 tag 时返回 true，请求了则返回 false（已发布的音频本身完整可用）。
   */
  private embedTags(task: DownloadTask, finalPath: string): boolean {
    if (task.tags === null) {
      return true;
    }
    return false;
  }

  private sizeOf(path: string): number {
    try {
      return fs.statSync(path).size;
    } catch (e) {
      return 0;
    }
  }

  /** 尽力删除并吞掉异常；返回文件是否已不存在，供准确上报 partialRetained */
  private deleteQuietly(path: string): boolean {
    try {
      return !fs.accessSync(path) || (fs.unlinkSync(path), true);
    } catch (e) {
      return false;
    }
  }

  /** 传输阶段（HTTP、内容、完整性校验）的确定性失败 */
  private failTransfer(task: DownloadTask, code: string, phase: string,
    httpStatus: number, retryable: boolean, message: string): void {
    if (task.phase !== 'active') {
      return;
    }
    task.outcome = failedOutcome(code, phase, httpStatus, retryable, this.partLength(task) > 0, message);
    task.phase = 'done';
  }

  /** 异常失败：可能发生在 active（传输）或 finalizing（发布） */
  private failException(task: DownloadTask, e: Error): void {
    const cls = classifyError(e);
    if (task.phase === 'active') {
      task.outcome = failedOutcome(cls.code, 'transfer', 0, cls.retryable, this.partLength(task) > 0, safeMessage(e));
      task.phase = 'done';
      return;
    }
    if (task.phase === 'finalizing') {
      task.outcome = failedOutcome(cls.code, 'finalize', 0, cls.retryable, this.partLength(task) > 0, safeMessage(e));
      task.phase = 'done';
    }
  }

  /** 收尾阶段（finalizing）的确定性失败（非异常） */
  private failPublish(task: DownloadTask, code: string, phase: string, message: string, partialRetained: boolean): void {
    if (task.phase !== 'finalizing') {
      return;
    }
    task.outcome = failedOutcome(code, phase, 0, false, partialRetained, message);
    task.phase = 'done';
  }

  /**
   * 终态收尾。先按结果清理文件，再注销 taskId / 路径，最后发出唯一的终态事件，
   * 确保 JS 收到事件时 taskId / 路径已释放，可立即重试。
   */
  private finishTerminal(task: DownloadTask): void {
    if (task.terminated) {
      return; // 另一条路径已抢先收尾
    }
    task.terminated = true;
    const outcome = task.outcome ?? failedOutcome('unknown', 'transfer', 0, false, this.partLength(task) > 0, 'internal');
    // 先删 `.part` 再注销：清理完成前 taskId / 路径仍占位，杜绝并发 start 抢同一文件
    if (outcome.kind === 'canceled' && fs.accessSync(task.partFile)) {
      try {
        fs.unlinkSync(task.partFile);
      } catch (e) {
        // 删除失败不影响后续
      }
    }
    this.releasePath(task.partKey, task);
    this.releasePath(task.nameKey, task);
    if (task.committedNameKey !== null) {
      this.releasePath(task.committedNameKey, task);
    }
    this.active.delete(task.taskId);
    if (outcome.kind === 'completed') {
      // 先落盘回执再发出事件：应用在「发出事件之后、JS 入账之前」被结束时回执留存，重启后重放
      this.receiptStore?.write({
        taskId: task.taskId,
        contentKey: task.contentKey,
        path: outcome.path,
        extension: outcome.extension,
        sizeBytes: outcome.size,
        taggedOk: outcome.taggedOk,
      });
      this.flushProgress(task);
      this.emitSafely((l: DownloadListener): void => {
        l.onComplete(task.taskId, task.attemptId, task.contentKey,
          outcome.path, outcome.extension, outcome.size, outcome.taggedOk);
      });
    } else if (outcome.kind === 'failed') {
      this.flushProgress(task);
      this.emitSafely((l: DownloadListener): void => {
        l.onError(task.taskId, task.attemptId, outcome.code, outcome.phase,
          outcome.httpStatus, outcome.retryable, outcome.partialRetained, outcome.message);
      });
    } else {
      this.emitSafely((l: DownloadListener): void => {
        l.onCanceled(task.taskId, task.attemptId);
      });
    }
  }

  private maybeEmitProgress(task: DownloadTask): void {
    const now = Date.now();
    if (now - task.lastEmitMs >= this.progressIntervalMs) {
      task.lastEmitMs = now;
      this.emitSafely((l: DownloadListener): void => {
        l.onProgress(task.taskId, task.attemptId, task.downloaded, task.total);
      });
    }
  }

  /** 强制补发一次当前进度（终态前，确保 JS 不停留在上一间隔的旧值） */
  private flushProgress(task: DownloadTask): void {
    task.lastEmitMs = Date.now();
    this.emitSafely((l: DownloadListener): void => {
      l.onProgress(task.taskId, task.attemptId, task.downloaded, task.total);
    });
  }

  /** 事件投递异常与网络 / 文件失败隔离：JS 桥失效时静默丢弃，不改变传输结果 */
  private emitSafely(block: (l: DownloadListener) => void): void {
    const listener = this.listener;
    if (listener === null) {
      return;
    }
    try {
      block(listener);
    } catch (e) {
      // JS 桥已失效；完成回执已落盘，应用重连后经 getUnackedCompletions 重放
    }
  }

  /** 剥离调用方传入的引擎自有 header（大小写不敏感），即 Range 与 Accept-Encoding，其余透传 */
  private sanitizeHeaders(headers: Map<string, string>): Map<string, string> {
    const out = new Map<string, string>();
    headers.forEach((value: string, key: string): void => {
      if (!ENGINE_OWNED_HEADERS.has(key.toLowerCase())) {
        out.set(key, value);
      }
    });
    return out;
  }
}


function completedOutcome(path: string, extension: string, size: number, taggedOk: boolean): Outcome {
  return {
    kind: 'completed', path: path, extension: extension, size: size, taggedOk: taggedOk,
    code: '', phase: '', httpStatus: 0, retryable: false, partialRetained: false, message: '',
  };
}

function failedOutcome(code: string, phase: string, httpStatus: number, retryable: boolean,
  partialRetained: boolean, message: string): Outcome {
  return {
    kind: 'failed', path: '', extension: '', size: 0, taggedOk: false,
    code: code, phase: phase, httpStatus: httpStatus, retryable: retryable,
    partialRetained: partialRetained, message: message,
  };
}

function canceledOutcome(): Outcome {
  return {
    kind: 'canceled', path: '', extension: '', size: 0, taggedOk: false,
    code: '', phase: '', httpStatus: 0, retryable: false, partialRetained: false, message: '',
  };
}

function isRetryableHttp(httpStatus: number): boolean {
  return httpStatus === 408 || httpStatus === 429 || (httpStatus >= 500 && httpStatus <= 599);
}

/** 按异常类型分类：磁盘满与权限错误不可重试，网络错误可重试 */
function classifyError(e: Error): ErrorClass {
  if (e instanceof EngineIoError) {
    return { code: 'io', retryable: false };
  }
  const business = e as BusinessError;
  if (typeof business.code === 'number') {
    // 鸿蒙文件 / 网络接口抛出的 BusinessError：按错误码归类
    if (business.code === 13900030 || business.code === 13900042) {
      return { code: 'diskFull', retryable: false };
    }
    if (business.code === 13900020 || business.code === 13900025) {
      return { code: 'permission', retryable: false };
    }
    if (business.code >= 2300000 && business.code < 2400000) {
      // 网络与证书错误：2300xxx 为网络类，2302xxx / 2303xxx 中的握手与证书校验失败无需重试
      if (business.code === 2300506 || business.code === 2300507 || business.code === 2300508 ||
        business.code === 2300999) {
        return { code: 'network', retryable: false };
      }
      return { code: 'network', retryable: true };
    }
    if (business.code >= 13900000 && business.code < 14000000) {
      return { code: 'io', retryable: false };
    }
  }
  return { code: 'unknown', retryable: false };
}

/** 诊断信息只取错误类型与错误码，绝不回显带签名 query 的 URL 或敏感 header 值 */
function safeMessage(e: Error): string {
  const business = e as BusinessError;
  if (typeof business.code === 'number') {
    return `${business.code}`;
  }
  return e.name.length > 0 ? e.name : 'Error';
}

/** 把流式请求收到的响应头（对象）整理成小写键名的表 */
function readHeaderMap(raw: Object): Map<string, string> {
  const out = new Map<string, string>();
  const record = raw as Record<string, Object>;
  if (record === null || record === undefined || typeof record !== 'object') {
    return out;
  }
  const keys = Object.keys(record);
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') {
      out.set(key.toLowerCase(), value);
    } else if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') {
      out.set(key.toLowerCase(), value[0] as string);
    }
  }
  return out;
}

/** 严格解析 `bytes start-end/total`：要求 start≤end、（total 已知时）end<total，任一不符返回 null */
function parseContentRange(header: string | null): ContentRange | null {
  if (header === null) {
    return null;
  }
  const spec = header.trim();
  if (!spec.startsWith('bytes')) {
    return null;
  }
  const body = spec.slice('bytes'.length).trim();
  const slash = body.indexOf('/');
  if (slash < 0) {
    return null;
  }
  const rangePart = body.slice(0, slash);
  const totalPart = body.slice(slash + 1).trim();
  const dash = rangePart.indexOf('-');
  if (dash < 0) {
    return null;
  }
  const start = Number(rangePart.slice(0, dash).trim());
  const end = Number(rangePart.slice(dash + 1).trim());
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) {
    return null;
  }
  if (totalPart === '*') {
    return { start: start, end: end, total: null };
  }
  const total = Number(totalPart);
  if (!Number.isInteger(total) || end >= total) {
    return null;
  }
  return { start: start, end: end, total: total };
}

/** 解析 416 响应 `Content-Range` 斜杠后的完整长度；缺失、非法或区间部分不是 `*` 时返回 null */
function parseUnsatisfiedRangeTotal(header: string | null): number | null {
  if (header === null) {
    return null;
  }
  const spec = header.trim();
  if (!spec.startsWith('bytes')) {
    return null;
  }
  const body = spec.slice('bytes'.length).trim();
  const slash = body.indexOf('/');
  if (slash < 0) {
    return null;
  }
  if (body.slice(0, slash).trim() !== '*') {
    return null; // 416 的区间部分应为 *，不能包含具体区间
  }
  const total = Number(body.slice(slash + 1).trim());
  return Number.isInteger(total) ? total : null;
}

/** 嗅探失败时的回退扩展名推断：优先 Content-Type，其次 URL 后缀，最后回退 mp3 */
function deriveExtension(contentType: string | null, url: string): string {
  const mime = contentType !== null ? contentType.split(';')[0].trim().toLowerCase() : '';
  switch (mime) {
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/aac':
      return 'aac';
    case 'audio/mp4':
    case 'audio/x-m4a':
      return 'm4a';
    case 'audio/flac':
    case 'audio/x-flac':
      return 'flac';
    case 'audio/ogg':
    case 'application/ogg':
      return 'ogg';
    case 'audio/wav':
    case 'audio/x-wav':
      return 'wav';
    default:
      break;
  }
  const withoutQuery = url.split('?')[0].split('#')[0];
  const dot = withoutQuery.lastIndexOf('.');
  const suffix = dot >= 0 ? withoutQuery.slice(dot + 1).toLowerCase() : '';
  return suffix.length >= 1 && suffix.length <= 4 && /^[a-z0-9]+$/.test(suffix) ? suffix : 'mp3';
}
