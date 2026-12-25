/**
 * 单个音源的播放器：对鸿蒙 media.AVPlayer 的 Promise 风格封装。
 *
 * AVPlayer 是回调驱动的状态机（idle → initialized → prepared → playing ⇄ paused → stopped …），
 * 每一步操作只能在特定状态下调用，完成与否通过 stateChange / seekDone 等事件通知。
 * 本类把它收口成 awaitable 的 load / play / pause / seekTo / stop，并把「播完 / 缓冲 / 音频焦点」
 * 三类事件通过 callbacks 上报，供 NativeAudioEngineTurboModule 编排。
 *
 * 关于请求头：AVPlayer.url 属性不支持自定义 HTTP 头，带防盗链 / 鉴权的音源需通过
 * media.createMediaSourceWithUrl(url, headers) + setMediaSource() 设置（API 12 起）。
 */

import { media } from '@kit.MediaKit';
import { audio } from '@kit.AudioKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs } from '@kit.CoreFileKit';

/** 由上层关注的事件；全部可选 */
export interface PlayerCallbacks {
  /** 自然播完（非 loop 模式下 AVPlayer 进入 completed 状态） */
  onEnded?: () => void;
  /** 缓冲开始 / 结束（出声后数据不足） */
  onBuffering?: (buffering: boolean) => void;
  /** 音频焦点被打断（来电、其他应用抢占等）；forceType 表示系统是否已强制处理 */
  onInterrupt?: (hint: number, forceType: number) => void;
  /** 播放器进入 error 状态 */
  onError?: (message: string) => void;
}

export interface LoadRequest {
  url: string;
  headers?: Record<string, string>;
}

export class AudioPlayerSlot {
  private player: media.AVPlayer | null = null;
  private ready = false;
  /** 每次加载 / 停止 / 播放状态变化时递增，用于丢弃迟到的回调 */
  private generation = 0;
  private callbacks: PlayerCallbacks = {};
  /** 日志出口，由引擎注入；未注入时不输出。播放异常时先看这里记录的状态迁移 */
  private log: ((message: string) => void) | null = null;

  /**
   * 最近一次 error 事件；没有则为 null。
   * AVPlayer 报错时可能只发 error 事件、状态仍停在 idle（例如给它一个它不接受的地址），
   * 此时不会进入 error 状态，只等 stateChange 的等待会永远等下去。等待中的操作据此自行失败。
   */
  private lastError: string | null = null;

  /** 正在等待状态变化的操作；error 事件到来时逐个通知并清空 */
  private errorWaiters: ((message: string) => void)[] = [];

  /** 当前交给播放器的本地文件；播放期间必须保持打开 */
  private localFile: LocalFile | null = null;

  /** 关掉上一次打开的本地文件（换歌、停止或释放时调用） */
  private closeLocalFile(): void {
    if (this.localFile !== null) {
      try {
        fs.closeSync(this.localFile.fd);
      } catch (_e) {
        // 关闭失败不影响后续，文件描述符会随进程回收
      }
      this.localFile = null;
    }
  }

  /** 已缓冲到的位置（毫秒） */
  bufferedMs = 0;

  /** 注入日志出口 */
  setLogger(log: (message: string) => void): void {
    this.log = log;
  }

  private trace(message: string): void {
    if (this.log !== null) {
      this.log(message);
    }
  }

  /** 当前播放器状态（供上层在编排前判断） */
  get state(): media.AVPlayerState | null {
    return this.player?.state ?? null;
  }

  get isReady(): boolean {
    return this.ready && this.player !== null;
  }

  get currentMs(): number {
    return this.player?.currentTime ?? 0;
  }

  get durationMs(): number {
    return this.player?.duration ?? 0;
  }

  /** 创建播放器并绑定事件；不加载任何音源。 */
  async create(): Promise<void> {
    if (this.player !== null) {
      return;
    }
    this.player = await media.createAVPlayer();
    const player = this.player;
    this.trace(`[AudioPlayer] player created, state=${player.state}`);
    // 记录每一次状态迁移：AVPlayer 是状态机，卡住或失败时从这里能看出停在了哪个状态
    player.on('stateChange', (state: media.AVPlayerState): void => {
      this.trace(`[AudioPlayer] state -> ${state}`);
    });
    player.on('bufferingUpdate', (type: media.BufferingInfoType, value: number): void => {
      // CACHED_DURATION：已缓存媒体的时长（毫秒），对应 JS 侧的 buffered（秒）
      if (type === media.BufferingInfoType.CACHED_DURATION) {
        this.bufferedMs = value;
      }
    });
    player.on('bufferingUpdate', (type: media.BufferingInfoType): void => {
      // 出声后的缓冲开始 / 结束，用于上报 buffering 状态
      if (type === media.BufferingInfoType.BUFFERING_START) {
        this.notifyBuffering(true);
      } else if (type === media.BufferingInfoType.BUFFERING_END) {
        this.notifyBuffering(false);
      }
    });
    player.on('endOfStream', (): void => {
      if (this.callbacks.onEnded !== undefined) {
        this.callbacks.onEnded();
      }
    });
    player.on('audioInterrupt', (event: audio.InterruptEvent): void => {
      if (this.callbacks.onInterrupt !== undefined) {
        this.callbacks.onInterrupt(event.hintType, event.forceType);
      }
    });
    player.on('error', (err: BusinessError): void => {
      this.trace(`[AudioPlayer] error event code=${err.code} message=${err.message}`);
      this.lastError = `AVPlayer 错误 ${err.code}: ${err.message}`;
      // 报错不一定伴随状态变化：通知正在等待的操作，让它带着这次错误结束
      if (this.errorWaiters.length > 0) {
        const message = this.lastError;
        const waiters = this.errorWaiters;
        this.errorWaiters = [];
        waiters.forEach(waiter => waiter(message));
      }
      if (this.callbacks.onError !== undefined) {
        this.callbacks.onError(`AVPlayer 错误 ${err.code}: ${err.message}`);
      }
    });
  }

  private notifyBuffering(buffering: boolean): void {
    if (this.callbacks.onBuffering !== undefined) {
      this.callbacks.onBuffering(buffering);
    }
  }

  setCallbacks(callbacks: PlayerCallbacks): void {
    this.callbacks = callbacks;
  }

  /**
   * 加载音源并准备到可播放状态。
   * @throws 网络不可达 / 鉴权失败 / 解码失败等，由调用方归类
   */
  async load(request: LoadRequest): Promise<void> {
    const player = this.ensurePlayer();
    const generation = ++this.generation;
    this.ready = false;
    this.bufferedMs = 0;
    // 新的一次加载：上一次的错误不再算数
    this.lastError = null;
    this.trace(`[AudioPlayer] load gen=${generation} state=${player.state} headers=${request.headers ? Object.keys(request.headers).join('|') : '(none)'} url=${request.url.slice(0, 110)}`);

    // 已有音源时先重置回 idle（reset 只能在 initialized 之后的状态调用）
    if (player.state !== 'idle') {
      await this.waitStateAfter(player, 'reset', 'idle', generation);
    }

    // 设置音源后播放器不会立刻离开 idle：它要先完成对地址的解析，才会进入 initialized。
    // prepare() 只能在 initialized（或 stopped）状态下调用；不等待就调用会被拒绝
    // （错误 5400102：The current state is idle）。这一步必须等，不能紧接着调用 prepare。
    if (request.headers && Object.keys(request.headers).length > 0) {
      const source = media.createMediaSourceWithUrl(request.url, request.headers);
      await player.setMediaSource(source);
    } else if (LocalFile.isLocalFileUrl(request.url)) {
      // 本地文件：AVPlayer 不接受 file:// 地址（错误 401），要打开文件后按描述符交给它。
      // 文件保持打开直到下一次加载或释放，播放期间播放器要用这个描述符
      this.closeLocalFile();
      this.localFile = LocalFile.open(request.url);
      player.fdSrc = {
        fd: this.localFile.fd,
        offset: 0,
        length: this.localFile.length,
      };
    } else {
      player.url = request.url;
    }
    this.trace(`[AudioPlayer] source set, state=${player.state}; waiting for initialized`);
    if (player.state === 'idle') {
      await this.waitStateAfter(player, 'none', 'initialized', generation);
    }
    this.trace(`[AudioPlayer] state=${player.state}; preparing`);
    await this.waitStateAfter(player, 'prepare', 'prepared', generation);
    this.ready = true;
    this.trace(`[AudioPlayer] prepared, duration=${player.duration}`);
  }

  /** 从当前位置开始播放。 */
  async play(): Promise<void> {
    this.trace(`[AudioPlayer] play() called, ready=${this.ready} state=${this.player?.state ?? 'null'}`);
    const player = this.ensureReady();
    if (player.state === 'playing') {
      return;
    }
    this.generation++;
    await player.play();
  }

  async pause(): Promise<void> {
    const player = this.player;
    if (player === null || player.state !== 'playing') {
      return;
    }
    this.generation++;
    await player.pause();
  }

  /** 跳转到指定位置（秒）。等待 seekDone，使 JS 侧 seekTo 的 Promise 语义正确。 */
  seekTo(seconds: number): Promise<void> {
    const player = this.ensureReady();
    const targetMs = Math.max(0, Math.floor(seconds * 1000));
    return new Promise<void>((resolve, reject) => {
      const onSeekDone = (): void => {
        player.off('seekDone', onSeekDone);
        resolve();
      };
      player.on('seekDone', onSeekDone);
      try {
        player.seek(targetMs, media.SeekMode.SEEK_CLOSEST);
      } catch (e) {
        player.off('seekDone', onSeekDone);
        reject(e);
      }
    });
  }

  /** 停止并释放解码缓冲；播放器实例保留，可再次 load。 */
  async stop(): Promise<void> {
    const player = this.player;
    this.generation++;
    this.ready = false;
    this.bufferedMs = 0;
    // 播放器即将清空音源，本地文件随之关闭
    this.closeLocalFile();
    if (player === null) {
      return;
    }
    const state = player.state;
    if (state === 'playing' || state === 'paused' || state === 'completed') {
      await player.stop();
      await player.reset();
    } else if (state === 'prepared' || state === 'stopped' || state === 'initialized') {
      await player.reset();
    }
  }

  setVolume(volume: number): void {
    if (this.player !== null) {
      this.player.setVolume(Math.min(1, Math.max(0, volume)));
    }
  }

  /** 映射任意倍率到 AVPlayer 支持的档位（它只接受离散的 PlaybackSpeed） */
  setRate(rate: number): void {
    if (this.player !== null) {
      this.player.setSpeed(AudioPlayerSlot.nearestSpeed(rate));
    }
  }

  /** 释放底层资源；实例不再可用。 */
    async release(): Promise<void> {
      const player = this.player;
      this.player = null;
      this.ready = false;
      this.closeLocalFile();
      if (player !== null) {
      try {
        await player.release();
      } catch (_e) {
        // 已释放或处于不可释放状态时忽略
      }
    }
  }

  private ensurePlayer(): media.AVPlayer {
    if (this.player === null) {
      throw new Error('AudioPlayerSlot 未创建');
    }
    return this.player;
  }

  private ensureReady(): media.AVPlayer {
    const player = this.ensurePlayer();
    if (!this.ready) {
      throw new Error('AudioPlayerSlot 尚未加载音源');
    }
    return player;
  }

  /**
   * 执行一个会触发状态迁移的操作（或不执行操作，仅等待），并等待播放器到达目标状态。
   * @param generation 发起本次操作时的代号；stop / 新 load 会使其失效，用于丢弃迟到的回调
   */
  private waitStateAfter(
    player: media.AVPlayer,
    action: 'reset' | 'prepare' | 'none',
    target: media.AVPlayerState,
    generation: number,
  ): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        // error 事件不改变状态，故除 stateChange 外还要盯住它，否则等待没有尽头
        const onError = (message: string): void => {
          fail(message);
        };
        const cleanup = (): void => {
          player.off('stateChange', onStateChange);
          this.errorWaiters = this.errorWaiters.filter(waiter => waiter !== onError);
        };
      const fail = (message: string): void => {
        this.trace(`[AudioPlayer] waitStateAfter(${action} -> ${target}) FAILED: ${message}`);
        cleanup();
        reject(new Error(message));
      };
      const onStateChange = (state: media.AVPlayerState): void => {
        if (this.generation !== generation) {
          fail('操作已被取消');
          return;
        }
        if (state === target) {
          cleanup();
          resolve();
        } else if (state === 'error' || state === 'released') {
          fail(`播放器进入 ${state} 状态`);
        }
      };
      player.on('stateChange', onStateChange);
      // 错误可能在本操作开始之前就已经发生（例如设置地址后立即报错）：不再等下去
      if (this.lastError !== null) {
        fail(this.lastError);
        return;
      }
      this.errorWaiters.push(onError);
      if (action === 'none') {
        // 只等待，不触发任何操作（例如设置地址后等待进入 initialized）
        return;
      }
      const handleError = (e: BusinessError): void =>
        fail(`AVPlayer 错误 ${e.code}: ${e.message}`);
      if (action === 'prepare') {
        // prepare() 的 Promise 在进入 prepared 时 resolve；失败时先触发 error 事件、Promise 被 reject
        player.prepare().catch(handleError);
      } else {
        player.reset().catch(handleError);
      }
    });
  }

  /** AVPlayer 支持的播放倍率档位（它只接受离散的 PlaybackSpeed） */
  private static nearestSpeed(rate: number): media.PlaybackSpeed {
    if (!(rate > 0)) {
      return media.PlaybackSpeed.SPEED_FORWARD_1_00_X;
    }
    let best = media.PlaybackSpeed.SPEED_FORWARD_1_00_X;
    let bestDistance = Number.MAX_VALUE;
    const steps: number[] = [0.125, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 3.0];
    for (const value of steps) {
      // 按对数距离比较，使 1.1 更接近 1.0 而非 1.25 这类判断对称
      const distance = Math.abs(Math.log(value) - Math.log(rate));
      if (distance < bestDistance) {
        bestDistance = distance;
        best = AudioPlayerSlot.speedOf(value);
      }
    }
    return best;
  }

  private static speedOf(value: number): media.PlaybackSpeed {
    switch (value) {
      case 0.125:
        return media.PlaybackSpeed.SPEED_FORWARD_0_125_X;
      case 0.25:
        return media.PlaybackSpeed.SPEED_FORWARD_0_25_X;
      case 0.5:
        return media.PlaybackSpeed.SPEED_FORWARD_0_50_X;
      case 0.75:
        return media.PlaybackSpeed.SPEED_FORWARD_0_75_X;
      case 1.25:
        return media.PlaybackSpeed.SPEED_FORWARD_1_25_X;
      case 1.5:
        return media.PlaybackSpeed.SPEED_FORWARD_1_50_X;
      case 1.75:
        return media.PlaybackSpeed.SPEED_FORWARD_1_75_X;
      case 2.0:
        return media.PlaybackSpeed.SPEED_FORWARD_2_00_X;
      case 3.0:
        return media.PlaybackSpeed.SPEED_FORWARD_3_00_X;
      default:
        return media.PlaybackSpeed.SPEED_FORWARD_1_00_X;
    }
  }
}

/**
 * 本地文件工具：识别本地地址、打开文件并取出播放器需要的描述符与长度。
 * AVPlayer 不接受 file:// 地址，只能通过 fdSrc 播放本地文件。
 */
export class LocalFile {
  constructor(
    public readonly fd: number,
    public readonly length: number,
  ) {}

  /** 是否为指向本机文件的地址（file:// 开头） */
  static isLocalFileUrl(url: string): boolean {
    return url.startsWith('file://');
  }

  /**
   * 是否为系统文件选择器返回的文档地址（file://docs/ 开头）。
   * 这类地址由系统授权，文件接口（fs.openSync / fs.statSync）可以直接接受它；
   * 但它不是「真实路径加前缀」——里面的文件名是百分号编码的，解码后就不再是系统能识别的地址。
   * 用户通过「添加歌曲」选中的文件（见 NativeMediaScannerTurboModule）用的就是这种地址
   */
  static isDocumentUri(url: string): boolean {
    return url.startsWith('file://docs/');
  }

  /** 把 file:// 地址还原成文件接口能打开的形式 */
  static toPath(url: string): string {
    if (LocalFile.isDocumentUri(url)) {
      // 文档地址：原样交给文件接口，不去掉前缀、也不解码文件名。
      // 实测 fs.openSync / fs.statSync 接受完整的文档地址（file://docs/...）；
      // 而解码文件名后得到的地址系统不再认识，文件会打不开
      return url;
    }
    let path = url.substring('file://'.length);
    // 地址里的百分号编码（中文文件名等）要还原
    try {
      path = decodeURIComponent(path);
    } catch (_e) {
      // 不是合法的编码，按原样使用
    }
    return path;
  }

  /** 打开本地文件；失败时抛出异常，由调用方按加载失败处理 */
  static open(url: string): LocalFile {
    const path = LocalFile.toPath(url);
    const file = fs.openSync(path, fs.OpenMode.READ_ONLY);
    try {
      const length = fs.statSync(path).size;
      return new LocalFile(file.fd, length);
    } catch (e) {
      try {
        fs.closeSync(file.fd);
      } catch (_ignored) {
        // 关闭失败时不再处理
      }
      throw e;
    }
  }
}
