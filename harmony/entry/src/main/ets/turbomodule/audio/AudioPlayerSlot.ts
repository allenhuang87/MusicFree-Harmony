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
      const cleanup = (): void => {
        player.off('stateChange', onStateChange);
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
