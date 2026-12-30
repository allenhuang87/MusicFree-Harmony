/**
 * NativeAudioEngine 的鸿蒙实现（基于 media.AVPlayer）。
 *
 * 职责对照 JS 侧的 spec（src/native/specs/NativeAudioEngine.ts）：
 * - 双槽编排：current 正在播放、next 预解析好音源；current 自然播完后无缝切到 next，并发 audioEnd 事件
 * - pull 模型：需要音源时发 resolveSource 事件向 JS 索要 URL，JS 用 provideSource(requestId, source) 回填；
 *   25 秒未回填按 E_RESOLVE 处理
 * - 状态机：把 AVPlayer 的状态映射为 spec 定义的 PlaybackState（idle / loading / buffering / playing /
 *   paused / stopped / error）并经 stateChange 事件上报
 * - 进度流控：按 progressIntervalMs 周期发 progress 事件，每条带递增的 deliveryId；JS 消费完调
 *   ackProgress 放行下一条，避免 JS 繁忙时事件堆积
 * - 音频焦点：来电、其他应用抢占等情况经 audioInterrupt 事件转发为 remote 事件，由 JS 决定后续
 * - 蓝牙断开：蓝牙音频设备断开且正在播放时暂停，同样转发为 remote pause 事件（见 startBluetoothDisconnectWatch）
 *
 * 事件名不带 on 前缀（stateChange 而非 onStateChange），这是 RNOH 上 TurboModule 事件的约定，
 * JS 侧适配见 src/native/audioEngine.ts 的 subscribe()。
 *
 * 鸿蒙版的简化（相对 Android 的 ExoPlayer 实现）：
 * - 不做边下边播的字节缓存（cacheEnabled 仅记录，getCacheSize 恒为 0）
 * - 不做音效链（fx* 系列为 no-op，与 iOS 一致）
 * - 媒体会话（AVSession）：用于后台播放，并把当前曲的信息与歌词写进会话元数据，供锁屏 / 控制中心与车机读取；
 *   自定义通知按钮与内嵌封面事件暂不发
 */

import { TurboModule, type TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeAudioEngine } from '../codegen/generated/turboModules/NativeAudioEngine';
import { AudioPlayerSlot, type PlayerCallbacks } from './audio/AudioPlayerSlot';
import { SessionLyricState } from './SessionLyricState';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { wantAgent } from '@kit.AbilityKit';
import { avSession } from '@kit.AVSessionKit';
import { audio } from '@kit.AudioKit';
import { http } from '@kit.NetworkKit';
import { image } from '@kit.ImageKit';
import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';

type Spec = NativeAudioEngine.Spec;
type AudioItem = NativeAudioEngine.AudioItem;
type AudioSource = NativeAudioEngine.AudioSource;
type SetupOptions = NativeAudioEngine.SetupOptions;
type Progress = NativeAudioEngine.Progress;
type CustomNotificationButtons = NativeAudioEngine.CustomNotificationButtons;
type FxStats = NativeAudioEngine.FxStats;

type PlaybackState = 'idle' | 'loading' | 'buffering' | 'playing' | 'paused' | 'stopped' | 'error';

/**
 * 其他应用出声时的应对方式（与 JS 侧 basic.audioConcurrency / AudioConcurrency 同名同义）
 * interrupt：被打断时暂停，对方结束后继续播放
 * duck：降低音量继续播放，对方结束后音量恢复
 * mix：与其他应用同时播放
 */
type AudioConcurrency = 'interrupt' | 'duck' | 'mix';

/**
 * 音频并发模式（audio.AudioConcurrencyMode 的数值，避免为此引入 @kit.AudioKit 的类型）
 * 按设备 SDK 声明核对：DEFAULT = 0、MIX_WITH_OTHERS = 1、DUCK_OTHERS = 2、PAUSE_OTHERS = 3
 */
const AUDIO_CONCURRENCY_DEFAULT = 0;
const AUDIO_CONCURRENCY_MIX_WITH_OTHERS = 1;
const AUDIO_CONCURRENCY_DUCK_OTHERS = 2;

/** 把 JS 传来的值收窄为并发模式；缺失或不认识的值一律按「被打断」处理 */
function toAudioConcurrency(value: unknown): AudioConcurrency {
  if (value === 'duck' || value === 'mix') {
    return value;
  }
  return 'interrupt';
}

/** 引擎版本号；JS 侧用于区分能力 */
const ENGINE_VERSION = 'harmony-avplayer-1';
/** 向 JS 索要音源的超时（毫秒），与 Android 实现一致 */
const RESOLVE_TIMEOUT_MS = 25_000;

/**
 * 音频焦点打断类型（audio.InterruptHint 的数值，避免为此引入 @kit.AudioKit 的类型）
 * RESUME = 1：音频焦点重新可用，应用可以主动恢复播放（SDK 注明此事件只能由应用自行处理，系统不会代劳）
 */
const INTERRUPT_HINT_RESUME = 1;
const INTERRUPT_HINT_PAUSE = 2;
const INTERRUPT_HINT_STOP = 3;
const INTERRUPT_HINT_DUCK = 4;
const INTERRUPT_HINT_UNDUCK = 5;
const INTERRUPT_HINT_MUTE = 6;
const INTERRUPT_HINT_UNMUTE = 7;

/**
 * 打断的处理方式（audio.InterruptForceType 的数值）
 * SHARE = 1：系统不代为处理，只给出建议操作，须由应用自己执行（SDK 对 RESUME 注明只能是这一种）
 */
const INTERRUPT_FORCE_TYPE_SHARE = 1;

/**
 * 长时任务类型「音频播放」，即 backgroundTaskManager.BackgroundMode.AUDIO_PLAYBACK。
 * 取数值而不引入枚举，与上面 InterruptHint 的写法保持一致。
 * module.json5 的 backgroundModes 已声明 audioPlayback；播放时还须申请长时任务，
 * 否则应用退到后台（如锁屏）即被系统冻结，播放随之暂停。
 */
const BACKGROUND_MODE_AUDIO_PLAYBACK = 2;

/**
 * wantAgent.OperationType.START_ABILITY 与 WantAgentFlags.ONE_TIME_FLAG / UPDATE_PRESENT_FLAG。
 * 取数值（按 SDK 声明中的枚举顺序核对：START_ABILITY = 1；ONE_TIME_FLAG = 0，UPDATE_PRESENT_FLAG = 3）：长时任务要求传入 WantAgent，用于点击通知时回到应用。
 */
const WANT_AGENT_START_ABILITY = 1;
const WANT_AGENT_FLAG_ONE_TIME = 0;
const WANT_AGENT_FLAG_UPDATE_PRESENT = 3;
/** 申请 WantAgent 用的请求码；应用内只此一处，取固定值即可 */
const WANT_AGENT_REQUEST_CODE = 0;

/**
 * 媒体会话类型「音频」，即 avSession.AVSessionType 中的 'audio'。
 * 后台播放除了长时任务，还要求应用持有已激活的 AVSession：
 * 否则应用退到后台后，音频服务会按后台限制规则把音频流静音并暂停播放器。
 */
const AV_SESSION_TYPE_AUDIO = 'audio';
/** 媒体会话的标签，仅用于系统侧识别，不向用户显示 */
const AV_SESSION_TAG = 'MyMusic';

/**
 * AVMetadata.singleLyricText（当前单句歌词）自 API 17 起提供。本应用的最低兼容版本更低，
 * 所以在运行时按系统版本判断：达不到的系统上只写标题与整首歌词（这两个字段自 API 10 起可用）
 */
const API_VERSION_SINGLE_LYRIC_TEXT = 17;
const singleLyricTextSupported: boolean = deviceInfo.sdkApiVersion >= API_VERSION_SINGLE_LYRIC_TEXT;

/**
 * 系统桌面歌词（isDesktopLyricSupported / enableDesktopLyric 等）自 API 23 起提供。
 * 同样在运行时判断：达不到的系统上整块功能不启用，JS 侧的开关照常可切但不会有任何效果
 */
const API_VERSION_DESKTOP_LYRIC = 23;
const desktopLyricSupported: boolean = deviceInfo.sdkApiVersion >= API_VERSION_DESKTOP_LYRIC;

/** 已应用到会话的桌面歌词状态（本模块私有，与 SDK 的 avSession.DesktopLyricState 不是一回事） */
interface DesktopLyricState {
  enabled: boolean;
  visible: boolean;
  locked: boolean;
}

/**
 * 播放中向会话校准播放位置的最小间隔。
 * 系统拿到 position + speed 后会自行推算进度，不必每秒都写；但推算会随时间漂移，
 * 隔一段时间用真实位置纠一次，让桌面歌词与实际听到的对得上
 */
const POSITION_SYNC_INTERVAL_MS = 10000;

/** 带错误码的拒绝：RNOH 会把 Error.code 原样传给 JS（见 ArkTSTurboModule.cpp），JS 侧据此判断 E_STOPPED 等 */
class EngineError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface PendingResolve {
  timer: number;
  resolve: (source: AudioSource) => void;
  reject: (e: Error) => void;
}

/** onError 事件 payload（item 仅在槽里有曲目时存在） */
interface ErrorEventPayload {
  slot: string;
  code: string;
  message: string;
  item?: AudioItem;
}

/** setup() 下发的引擎选项（已应用默认值） */
interface EngineOptions {
  cacheEnabled: boolean;
  maxCacheBytes: number;
  progressIntervalMs: number;
  mixWithOthers: boolean;
}

/** 一个槽：曲目元数据 + 播放器 + 音源。晋升时交换两个槽的 player 与数据 */
class Slot {
  player: AudioPlayerSlot = new AudioPlayerSlot();
  /** 本次 load 的 occurrence 号，事件里原样回带，供 JS 丢弃迟到的旧事件 */
  slotId = 0;
  item: AudioItem | null = null;
  source: AudioSource | null = null;

  get loaded(): boolean {
    return this.player.isReady;
  }

  clear(): void {
    this.item = null;
    this.source = null;
    this.slotId = 0;
  }
}

export class NativeAudioEngineTurboModule extends TurboModule implements Spec {
  public static readonly NAME = 'NativeAudioEngine';

  private current: Slot = new Slot();
  private next: Slot = new Slot();
  private readonly options: EngineOptions = {
    cacheEnabled: false,
    maxCacheBytes: 0,
    progressIntervalMs: 500,
    mixWithOthers: false,
  };

  private state: PlaybackState = 'idle';
  /** 播放意图：停止态恒为 false */
  private playWhenReady = false;
  /**
   * 因音频焦点被打断而暂停，收到系统的「焦点恢复」通知后应自动续播。
   * 只在「打断到来时正在播放」的情况下置位：本来就没在播的话，焦点回来也不该自己响起来。
   * 用户随后的播放 / 暂停 / 停止操作会清除它，以用户意图为准
   */
  private resumeOnFocusGain = false;
  /** 是否持有音频播放的长时任务（申请成功后置位，释放后清除；用于避免重复申请 / 重复释放） */
  private backgroundTaskHeld = false;
  /** 当前持有的媒体会话；未创建或已销毁时为 null */
  private avSession: avSession.AVSession | null = null;
  /** 媒体会话的创建 / 激活 / 停用是否正在进行，避免状态快速切换时重复发起 */
  private avSessionBusy = false;
  /**
   * 是否已在媒体会话上注册控制回调（播放 / 暂停 / 上下曲 / 拖动进度）。
   * 每个会话对象只注册一次；会话在本引擎生命周期内复用，不重复创建
   */
  private avSessionControlsBound = false;
  /** 是否已在会话上注册桌面歌词窗口的可见性回调 */
  private desktopLyricWatchBound = false;
  /** 最新一条待写入会话的元数据；会话尚未就绪时先留在这里，会话激活后补写 */
  private pendingMetadata: avSession.AVMetadata | null = null;
  /** 是否有一次元数据写入正在进行，用于把写入串行化 */
  private metadataWriting = false;
  /** 最近一次成功写进会话的整首歌词；与当前值相同时换句不再重发（见 syncSessionMetadata） */
  private lyricWritten = '';
  /**
   * 当前曲封面的像素图，用于媒体中心 / 锁屏卡片上显示封面；尚未取得或加载失败时为 null。
   * 封面与歌词不同：歌词每句都变，封面整首不变，所以按曲目加载一次后复用，换歌时释放
   */
  private artworkPixelMap: image.PixelMap | null = null;
  /** 当前缓存的封面属于哪个 assetId；换歌时据此释放旧封面 */
  private artworkAssetId: string | null = null;
  /** 正在为哪个 assetId 加载封面，避免同一首曲子重复下载 */
  private artworkLoadingFor: string | null = null;
  /** 已经尝试过加载封面的 assetId；失败的不再重试，直到换歌 */
  private artworkFailedFor: string | null = null;
  /**
   * 鸿蒙系统桌面歌词：最近一次成功应用到会话的（启用, 可见, 锁定）。
   * 用于去重，避免每次歌词变化都重复调 enableDesktopLyric 等接口；null 表示尚未应用过
   */
  private desktopLyricApplied: DesktopLyricState | null = null;
  /** 是否有一次桌面歌词状态应用正在进行，用于把调用串行化 */
  private desktopLyricApplying = false;
  /**
   * 最新一条待写入会话的播放状态（state / speed / position / duration）；会话尚未就绪时先留在这里。
   * 系统桌面歌词靠它推算当前是哪一句：没有它窗口只会停在歌词第一行
   */
  private pendingPlaybackState: avSession.AVPlaybackState | null = null;
  /** 是否有一次播放状态写入正在进行，用于把写入串行化 */
  private playbackStateWriting = false;
  /** 上次向会话校准播放位置的时刻（毫秒时间戳）；播放中每隔一段时间校准一次，抵消系统自行推算的漂移 */
  private lastPositionSyncAt = 0;
  private rate = 1;
  private volume = 1;
  /**
   * 其他应用出声时的应对方式。经音频会话的并发模式生效（见 #applyAudioConcurrency），
   * 在每次开始播放前设置一遍
   */
  private audioConcurrency: AudioConcurrency = 'interrupt';

  private nextRequestId = 1;
  private nextDeliveryId = 1;
  private readonly pendingResolves = new Map<number, PendingResolve>();
  /** 已发送但尚未被 JS ack 的进度 deliveryId；JS ack 后才放行新的进度事件 */
  private outstandingDelivery: number | null = null;
  private latestProgress: Progress | null = null;
  private progressTimer: number | null = null;
  /** 串行化对槽的重建操作，避免并发的 setAudio 互相踩踏 */
  private operationChain: Promise<void> = Promise.resolve();
  /** 已为哪个 slotId 发过 started 事件（一次 load 只发一次） */
  private startedSlotId: number | null = null;
  /** 歌词内容变化的退订函数；引擎销毁时调用，避免共享状态里留下对已销毁引擎的引用 */
  private unsubscribeLyric: (() => void) | null = null;
  /** 蓝牙断开监听的回调；注销时要传入同一个引用，故单独保存 */
  private onDeviceChange: ((action: audio.DeviceChangeAction) => void) | null = null;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
    // 把两个槽的诊断日志接到引擎的 logger 上（标签区分当前曲目与预载的下一首）
    this.current.player.setLogger((message: string): void => {
      this.ctx.logger.info(`[current] ${message}`);
    });
    this.next.player.setLogger((message: string): void => {
      this.ctx.logger.info(`[next] ${message}`);
    });
    // 车机歌词 / 鸿蒙桌面歌词：换句、整首歌词或桌面歌词开关变化时刷新会话
    this.unsubscribeLyric = SessionLyricState.subscribe(() => {
      this.syncSessionMetadata();
      void this.syncDesktopLyric();
    });
  }

  private trace(message: string): void {
    this.ctx.logger.info(`[AudioEngine] engine: ${message}`);
  }

  getEngineVersion(): string {
    return ENGINE_VERSION;
  }

  async setup(options: SetupOptions): Promise<void> {
    this.trace(`setup cacheEnabled=${options.cacheEnabled} progressIntervalMs=${options.progressIntervalMs}`);
    this.options.cacheEnabled = options.cacheEnabled;
    this.options.maxCacheBytes = options.maxCacheBytes;
    this.options.progressIntervalMs = Math.max(50, options.progressIntervalMs);
    this.options.mixWithOthers = options.mixWithOthers;
    this.audioConcurrency = toAudioConcurrency(options.audioConcurrency);
    await Promise.all([this.current.player.create(), this.next.player.create()]);
    this.bindSlotCallbacks(this.current, true);
    this.bindSlotCallbacks(this.next, false);
    this.startBluetoothDisconnectWatch();
    this.trace('setup done');
  }

  // —— 事件订阅（RNOH 约定：原生提供 addListener / removeListeners，JS 用 NativeEventEmitter 订阅）——
  addListener(_eventName: string): void {}

  removeListeners(_count: number): void {}

  ackProgress(deliveryId: number): void {
    if (this.outstandingDelivery === deliveryId) {
      this.outstandingDelivery = null;
      // JS 已消费上一条，若有期间积压的最新进度则立即补发
      if (this.latestProgress !== null) {
        const progress = this.latestProgress;
        this.latestProgress = null;
        this.emitProgress(progress);
      }
    }
  }

  provideSource(requestId: number, source: AudioSource | null): void {
    const pending = this.pendingResolves.get(requestId);
    if (pending === undefined) {
      // 已超时或已被新的操作取消：忽略迟到回填
      return;
    }
    clearTimeout(pending.timer);
    this.pendingResolves.delete(requestId);
    if (source === null || typeof source.url !== 'string' || source.url.length === 0) {
      this.trace(`provideSource(${requestId}) rejected: no usable url`);
      pending.reject(new EngineError('E_RESOLVE', '音源解析失败'));
      return;
    }
    this.trace(`provideSource(${requestId}) ok, headers=${source.headers ? Object.keys(source.headers).join('|') : '(none)'}`);
    pending.resolve(source);
  }

  setAudio(item: AudioItem, autoPlay: boolean, next: AudioItem | null, keepIntent: boolean): Promise<void> {
    return this.enqueue(async () => {
      this.trace(`setAudio platform=${item.platform} id=${item.id} autoPlay=${autoPlay} keepIntent=${keepIntent} state=${this.state} artwork=${item.artwork === undefined ? '(none)' : item.artwork.slice(0, 60)}`);
      if (this.state === 'stopped') {
        // 停止态由 JS 先恢复（resume 会重新 setAudio）；keepIntent 的重建在此不生效
        throw new EngineError('E_STOPPED', '引擎处于停止状态');
      }
      // 换曲目：此前那首的「等待焦点恢复后续播」不再适用
      this.resumeOnFocusGain = false;
      const shouldPlay = keepIntent ? this.playWhenReady : autoPlay;
      this.playWhenReady = shouldPlay;
      await this.loadSlot(this.current, item, 'current');
      if (shouldPlay) {
        await this.applyAudioConcurrency();
        await this.current.player.play();
        this.setState('playing');
        this.emitStarted(this.current);
        this.startProgressLoop();
      } else {
        this.setState('paused');
      }
      // next 的预载（解析音源、建解码器）可能耗时数秒，放到后台排队进行，不阻塞本方法的 Promise，
      // 以免拖慢 JS 侧的切歌流程；失败不影响当前播放，由 loadSlot 经 error(slot=next) 事件告知 JS
      void this.enqueue(() => this.prepareNext(next));
    });
  }

  setNext(next: AudioItem | null): Promise<void> {
    return this.enqueue(async () => {
      await this.prepareNext(next);
    });
  }

  play(): Promise<void> {
    // 用户主动播放：清除「等待焦点恢复后自动续播」，以用户意图为准
    this.resumeOnFocusGain = false;
    return this.startPlayback();
  }

  /** 开始播放当前槽（已加载时）。对外 play() 与焦点恢复后的自动续播共用 */
  private startPlayback(): Promise<void> {
    return this.enqueue(async () => {
      this.playWhenReady = true;
      if (!this.current.loaded) {
        return;
      }
      await this.applyAudioConcurrency();
      await this.current.player.play();
      this.setState('playing');
      this.emitStarted(this.current);
      this.startProgressLoop();
    });
  }

  pause(): Promise<void> {
    return this.enqueue(async () => {
      // 用户主动暂停：清除「等待焦点恢复后自动续播」。否则被打断后手动暂停，焦点恢复时又会自己响起来
      this.resumeOnFocusGain = false;
      this.playWhenReady = false;
      if (!this.current.loaded) {
        return;
      }
      await this.current.player.pause();
      this.setState('paused');
    });
  }

  stop(): Promise<void> {
    return this.enqueue(async () => {
      this.resumeOnFocusGain = false;
      this.playWhenReady = false;
      this.cancelPendingResolves();
      await Promise.all([this.current.player.stop(), this.next.player.stop()]);
      this.current.clear();
      this.next.clear();
      this.setState('stopped');
    });
  }

  seekTo(seconds: number): Promise<void> {
    return this.enqueue(async () => {
      await this.current.player.seekTo(seconds);
      // 位置跳变后立刻告诉系统，否则它还在按旧位置推算歌词
      this.syncPlaybackState();
    });
  }

  async setRate(rate: number): Promise<void> {
    if (!(rate > 0)) {
      throw new EngineError('E_INVALID', 'rate 必须大于 0');
    }
    this.rate = rate;
    this.current.player.setRate(rate);
    // 速度变了，系统推算进度的步长也要跟着变
    this.syncPlaybackState();
  }

  async getRate(): Promise<number> {
    return this.rate;
  }

  async setVolume(volume: number): Promise<void> {
    this.volume = Math.min(1, Math.max(0, volume));
    this.current.player.setVolume(this.volume);
  }

  setMixWithOthers(enabled: boolean): void {
    this.options.mixWithOthers = enabled;
  }

  /**
   * 设置其他应用出声时的应对方式。只记下取值：它经音频会话的并发模式生效，
   * 而会话在每次开始播放前才设置（见 #applyAudioConcurrency），故改动从下次开始播放时起作用
   */
  setAudioConcurrency(mode: unknown): void {
    const next = toAudioConcurrency(mode);
    if (next === this.audioConcurrency) {
      return;
    }
    this.trace(`audio concurrency changed: ${this.audioConcurrency} -> ${next}`);
    this.audioConcurrency = next;
  }

  /**
   * 让音频会话按当前的并发模式工作。
   *
   * 并发模式是进程级的设置，经 audio.AudioSessionManager 激活后对应用创建的音频流生效：
   * - mix：与其他应用的声音混音，本应用不会被别的应用的声音暂停
   * - duck：别的应用出声时，本应用降低音量继续播放（对应打断事件 DUCK / UNDUCK）
   * - interrupt：采用系统默认策略——被别的应用的声音暂停，对方结束后由本应用自行续播
   *
   * 每次开始播放前都设置一遍：会话状态可能已被系统改变（如退到后台后暂停），重新激活才能保证模式生效。
   * 不需要额外权限。失败只记录日志，不影响播放本身——此时按系统默认策略（被打断）工作
   */
  private async applyAudioConcurrency(): Promise<void> {
    const mode = this.audioConcurrency === 'mix'
      ? AUDIO_CONCURRENCY_MIX_WITH_OTHERS
      : this.audioConcurrency === 'duck'
        ? AUDIO_CONCURRENCY_DUCK_OTHERS
        : AUDIO_CONCURRENCY_DEFAULT;
    try {
      const manager = audio.getAudioManager().getSessionManager();
      await manager.activateAudioSession({ concurrencyMode: mode as audio.AudioConcurrencyMode });
      this.trace(`audio session activated, concurrency=${this.audioConcurrency}`);
    } catch (e) {
      this.trace(`audio session activate failed: ${(e as Error).message ?? String(e)}`);
    }
  }

  async getProgress(): Promise<Progress> {
    const durationMs = this.current.player.durationMs;
    return {
      position: this.current.player.currentMs / 1000,
      duration: durationMs > 0 ? durationMs / 1000 : 0,
      buffered: this.current.player.bufferedMs / 1000,
    };
  }

  async getState(): Promise<string> {
    return this.state;
  }

  async getPlayWhenReady(): Promise<boolean> {
    return this.playWhenReady;
  }

  async updateMeta(item: AudioItem): Promise<void> {
    if (this.current.item !== null && this.current.item.slotId === item.slotId) {
      this.current.item = item;
      this.syncSessionMetadata();
    } else if (this.next.item !== null && this.next.item.slotId === item.slotId) {
      this.next.item = item;
    }
  }

  reset(): Promise<void> {
    return this.enqueue(async () => {
      this.playWhenReady = false;
      this.cancelPendingResolves();
      await Promise.all([this.current.player.stop(), this.next.player.stop()]);
      this.current.clear();
      this.next.clear();
      this.startedSlotId = null;
      this.setState('idle');
    });
  }

  setCustomNotificationButtons(_buttons: CustomNotificationButtons): void {}

  // —— 缓存：鸿蒙版不做边下边播的字节缓存 ——
  async getCacheSize(): Promise<number> {
    return 0;
  }

  async clearCache(): Promise<void> {}

  async removeCache(_item: AudioItem): Promise<void> {}

  // —— 音效链：鸿蒙版不提供（与 iOS 一致）——
  fxSetChain(_chainJson: string): Promise<void> {
    return Promise.resolve();
  }

  fxSetParam(_nodeId: string, _param: string, _value: number): void {}

  async fxGetStats(): Promise<FxStats> {
    return {
      active: false,
      sampleRate: 0,
      channels: 0,
      framesProcessed: 0,
      inputPeak: 0,
      outputPeak: 0,
      inputRms: 0,
      outputRms: 0,
    };
  }

  fxGetBuiltins(): Promise<string> {
    return Promise.reject(new EngineError('E_FX_UNSUPPORTED', '鸿蒙版不提供音效'));
  }

    __onDestroy__() {
      super.__onDestroy__();
      this.unbindSessionControls();
      this.releaseArtwork();
      this.unsubscribeLyric?.();
      this.unsubscribeLyric = null;
      this.stopBluetoothDisconnectWatch();
      this.cancelPendingResolves();
      this.stopProgressLoop();
    this.current.player.release().catch(() => undefined);
    this.next.player.release().catch(() => undefined);
  }

  // ———————————————————————— 媒体会话控制回调 ————————————————————————

  /**
   * 响应锁屏 / 控制中心 / 耳机线控上的播放控制。
   *
   * 媒体会话只上报状态时，系统不知道应用能响应哪些指令：按 SDK 的说明，注册了某个指令的回调
   * 即表示支持该指令，媒体中心据此决定显示哪些按钮。此前没有注册任何回调，卡片上的按钮点了没有反应。
   *
   * 指令分两类处理：
   * - 播放 / 暂停 / 拖动进度：引擎自己就能完成，直接执行，再经 remote 事件让 JS 同步播放意图
   *  （与音频焦点被打断、蓝牙断开自动暂停走同一条通道，JS 侧无需区分来源）
   * - 上一首 / 下一首：音源由 JS 解析，原生切不了歌，只发 remote 事件交给 JS 处理
   *
   * 注册失败只记日志，不影响播放；未注册的指令系统不会显示对应按钮
   */
  private bindSessionControls(session: avSession.AVSession): void {
    if (this.avSessionControlsBound) {
      return;
    }
    try {
      session.on('play', this.onSessionPlay);
      session.on('pause', this.onSessionPause);
      session.on('playNext', this.onSessionPlayNext);
      session.on('playPrevious', this.onSessionPlayPrevious);
      session.on('seek', this.onSessionSeek);
      this.avSessionControlsBound = true;
      this.trace('avsession controls bound');
    } catch (e) {
      this.trace(`avsession controls bind failed: ${(e as Error).message ?? String(e)}`);
    }
    // 桌面歌词窗口的可见性回调单独注册：与播放控制分开，任一失败都不影响另一个
    if (desktopLyricSupported) {
      try {
        session.onDesktopLyricVisibilityChanged(this.onDesktopLyricVisibilityChanged);
        this.desktopLyricWatchBound = true;
        this.trace('desktop lyric visibility watch bound');
      } catch (e) {
        const err = e as BusinessError;
        this.trace(`desktop lyric visibility watch bind failed: ${err.message ?? String(e)} code=${err.code}`);
      }
    }
  }

  /** 注销媒体会话的控制回调；未注册时不做任何事 */
  private unbindSessionControls(): void {
    const session = this.avSession;
    if (!this.avSessionControlsBound || session === null) {
      return;
    }
    try {
      session.off('play', this.onSessionPlay);
      session.off('pause', this.onSessionPause);
      session.off('playNext', this.onSessionPlayNext);
      session.off('playPrevious', this.onSessionPlayPrevious);
      session.off('seek', this.onSessionSeek);
    } catch (e) {
      this.trace(`avsession controls unbind failed: ${(e as Error).message ?? String(e)}`);
    }
    this.avSessionControlsBound = false;
    if (this.desktopLyricWatchBound) {
      try {
        session.offDesktopLyricVisibilityChanged(this.onDesktopLyricVisibilityChanged);
      } catch (e) {
        this.trace(`desktop lyric visibility watch unbind failed: ${(e as Error).message ?? String(e)}`);
      }
      this.desktopLyricWatchBound = false;
    }
  }

  /**
   * 系统桌面歌词窗口的可见性变化。
   *
   * 用户可以在系统歌词窗口上直接点关闭，这是系统界面的操作，不经过应用。窗口关闭时系统发来
   * visible=false，这里把原生侧的开关置为关，并通知 JS 把设置项同步关掉——否则设置里仍显示「开」，
   * 与实际状态对不上。随后 JS 改动配置会再推一次 setDesktopLyric(false)，与当前状态一致，不会重复生效。
   *
   * 只处理「关闭」：显示（true）是应用自己调 setDesktopLyricVisible 的结果，不必回流到 JS
   */
  private onDesktopLyricVisibilityChanged = (visible: boolean): void => {
    this.trace(`desktop lyric visibility changed: visible=${visible}`);
    if (visible) {
      return;
    }
    if (!SessionLyricState.isDesktopLyricEnabled()) {
      return;
    }
    SessionLyricState.closeDesktopLyricFromSystem();
    this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'desktopLyricClosed', payload: {} });
  };

  /** 以下回调写成箭头函数字段，保证注册与注销用的是同一个函数引用 */
  private onSessionPlay = (): void => {
    this.trace(`avsession command: play (state=${this.state})`);
    void this.play().catch((e: Error): void => {
      this.trace(`avsession play failed: ${e.message ?? String(e)}`);
    });
    this.emitRemote('play');
  };

  private onSessionPause = (): void => {
    this.trace(`avsession command: pause (state=${this.state})`);
    void this.pause().catch((e: Error): void => {
      this.trace(`avsession pause failed: ${e.message ?? String(e)}`);
    });
    this.emitRemote('pause');
  };

  private onSessionPlayNext = (): void => {
    this.trace('avsession command: playNext');
    this.emitRemote('next');
  };

  private onSessionPlayPrevious = (): void => {
    this.trace('avsession command: playPrevious');
    this.emitRemote('prev');
  };

  /** 系统给的 time 是毫秒；引擎的 seekTo 以秒为单位 */
  private onSessionSeek = (time: number): void => {
    const seconds = Math.max(0, time) / 1000;
    this.trace(`avsession command: seek ${time}ms`);
    void this.seekTo(seconds).catch((e: Error): void => {
      this.trace(`avsession seek failed: ${e.message ?? String(e)}`);
    });
  };

  /** 把系统的控制指令转发给 JS。播放 / 暂停带 permanent: false，与暂时性打断的写法一致 */
  private emitRemote(command: 'play' | 'pause' | 'next' | 'prev'): void {
    this.ctx.rnInstance.emitDeviceEvent('remote', { command, payload: { permanent: false } });
  }

  // ———————————————————————— 蓝牙断开自动暂停 ————————————————————————

  /**
   * 监听输出音频设备的连接状态：蓝牙音频设备断开时暂停播放。
   *
   * 只在「断开的是蓝牙音频设备」且「当前正在播放」时才暂停——
   * 蓝牙键盘、鼠标等非音频设备断开，或者断开时音乐本就从扬声器播放，都不该打断播放。
   * 暂停后与音频焦点被打断走同一条通道（remote pause），由 JS 更新播放状态；
   * 与来电等打断不同，蓝牙重新连接后不会自动续播。
   *
   * 注册失败只记日志，不影响播放
   */
  private startBluetoothDisconnectWatch(): void {
    if (this.onDeviceChange !== null) {
      return;
    }
    try {
      const routing = audio.getAudioManager().getRoutingManager();
      this.onDeviceChange = (action: audio.DeviceChangeAction): void => {
        this.onOutputDeviceChange(action);
      };
      routing.on('deviceChange', audio.DeviceFlag.OUTPUT_DEVICES_FLAG, this.onDeviceChange);
      this.trace('bluetooth disconnect watch started');
    } catch (e) {
      this.onDeviceChange = null;
      this.trace(`bluetooth disconnect watch failed: ${(e as Error).message ?? String(e)}`);
    }
  }

  /** 注销监听；未注册时不做任何事 */
  private stopBluetoothDisconnectWatch(): void {
    if (this.onDeviceChange === null) {
      return;
    }
    try {
      audio.getAudioManager().getRoutingManager().off('deviceChange', this.onDeviceChange);
    } catch (e) {
      this.trace(`bluetooth disconnect watch stop failed: ${(e as Error).message ?? String(e)}`);
    }
    this.onDeviceChange = null;
  }

  /** 设备连接状态变化的回调：只处理「断开」且其中含蓝牙音频设备的情况 */
  private onOutputDeviceChange(action: audio.DeviceChangeAction): void {
    if (action.type !== audio.DeviceChangeType.DISCONNECT) {
      return;
    }
    const isBluetoothAudio = action.deviceDescriptors.some((d: audio.AudioDeviceDescriptor): boolean => {
      return d.deviceType === audio.DeviceType.BLUETOOTH_SCO || d.deviceType === audio.DeviceType.BLUETOOTH_A2DP;
    });
    if (!isBluetoothAudio) {
      return;
    }
    this.trace(`bluetooth audio disconnected, state=${this.state}`);
    if (this.state !== 'playing' && this.state !== 'buffering') {
      return;
    }
    // 蓝牙重连后不自动续播：这与来电打断不同，用户主动断开通常就是要停下来
    this.resumeOnFocusGain = false;
    this.playWhenReady = false;
    this.current.player.pause().catch((e: Error): void => {
      this.trace(`bluetooth disconnect pause failed: ${e.message ?? String(e)}`);
    });
    this.setState('paused');
    this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'pause', payload: { permanent: false } });
  }

  // ———————————————————————— 内部实现 ————————————————————————

  /** 把操作排队执行，保证 setAudio / play / stop 等按调用顺序生效 */
  private enqueue(operation: () => Promise<void>): Promise<void> {
    const run = this.operationChain.then(operation, operation);
    this.operationChain = run.catch(() => undefined);
    return run;
  }

  /** 解析 next 槽音源；失败不影响当前播放，由 loadSlot 发 error(slot=next) 事件告知 JS */
  private async prepareNext(next: AudioItem | null): Promise<void> {
    if (next === null) {
      await this.next.player.stop();
      this.next.clear();
      return;
    }
    try {
      await this.loadSlot(this.next, next, 'next');
    } catch (_e) {
      // 已在 loadSlot 中上报，这里不向上抛，避免打断 current
    }
  }

  /** 为某个槽解析音源并加载到可播放状态 */
  private async loadSlot(slot: Slot, item: AudioItem, slotName: 'current' | 'next'): Promise<void> {
    if (slotName === 'current') {
      this.setState('loading');
    }
    slot.slotId = item.slotId ?? 0;
    slot.item = item;
    slot.source = null;
    try {
      const source = await this.resolveSource(item);
      await slot.player.load({ url: source.url, headers: source.headers as Record<string, string> | undefined });
      slot.source = source;
      slot.player.setVolume(this.volume);
      slot.player.setRate(this.rate);
    } catch (e) {
      const code = e instanceof EngineError ? e.code : 'E_SOURCE';
      const message = e instanceof Error ? e.message : String(e);
      this.trace(`loadSlot(${slotName}) FAILED code=${code} message=${message}`);
      this.emitError(slot, slotName, code === 'E_CANCELLED' ? 'E_UNKNOWN' : code, message);
      slot.clear();
      throw e;
    }
  }

  /** 向 JS 索要音源：发 resolveSource 事件，等待 provideSource 回填或超时 */
  private resolveSource(item: AudioItem): Promise<AudioSource> {
    return new Promise<AudioSource>((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.trace(`resolveSource(${requestId}) emitted, waiting for provideSource`);
      const timer = setTimeout(() => {
        this.pendingResolves.delete(requestId);
        this.trace(`resolveSource(${requestId}) TIMED OUT after ${RESOLVE_TIMEOUT_MS}ms`);
        reject(new EngineError('E_RESOLVE', '音源解析超时'));
      }, RESOLVE_TIMEOUT_MS);
      this.pendingResolves.set(requestId, { timer, reject, resolve });
      this.ctx.rnInstance.emitDeviceEvent('resolveSource', { requestId, item });
    });
  }

  private cancelPendingResolves(): void {
    this.pendingResolves.forEach(pending => {
      clearTimeout(pending.timer);
      pending.reject(new EngineError('E_CANCELLED', '操作已被取消'));
    });
    this.pendingResolves.clear();
  }

  private setState(state: PlaybackState): void {
    if (this.state === state) {
      return;
    }
    this.state = state;
    if (state === 'stopped' || state === 'idle') {
      this.playWhenReady = false;
    }
    this.syncBackgroundTask();
    // 播放状态决定标题里是否显示当前句，所以状态一变就刷新会话元数据
    this.syncSessionMetadata();
    // 播放 / 暂停 / 速度变化要立刻告诉系统：桌面歌词与进度条据此推进或停下
    this.syncPlaybackState();
    this.ctx.rnInstance.emitDeviceEvent('stateChange', { state });
  }

  /**
   * 让媒体会话与长时任务跟播放状态保持一致：进入 playing 时激活会话并申请长时任务，
   * 离开 playing 且不再处于加载 / 缓冲时释放长时任务并停用会话。
   *
   * loading 与 buffering 期间（切歌、重新解析音源）继续持有任务：这类状态通常只是过渡，
   * 反复申请、释放既没有必要，也容易被系统判定为异常使用。
   * 失败只记录日志，不影响播放本身。
   */
  private syncBackgroundTask(): void {
    const shouldHold = this.state === 'playing';
    const isTransient = this.state === 'loading' || this.state === 'buffering';
    if (shouldHold) {
      void this.acquireBackgroundTask();
    } else if (isTransient) {
      // 切歌等过渡状态：保持现状
    } else if (this.state === 'paused') {
      // 暂停：会话保持激活（用户还能从锁屏 / 控制中心继续播放），但不持有后台保活。
      // 会话若尚未创建（例如应用一启动就处于暂停态），这里顺带创建，让卡片能显示出来
      void this.ensureAvSessionActive();
      void this.releaseBackgroundTask();
    } else {
      void this.releaseBackgroundTask();
    }
  }

  /**
   * 更新媒体会话的元数据（当前曲的信息 + 歌词）。
   *
   * 写入时机：切歌、播放状态变化、歌词内容变化，以及会话刚创建好的时候——后一种是因为会话是异步创建的，
   * 歌词可能先于会话到达，所以先把最新内容存进 pendingMetadata，会话就绪后补写。
   *
   * 歌词部分的规则与 Android 版一致：
   * - 只有引擎实际处于播放中、且歌词属于当前曲时才写当前句（singleLyricText，以及卡片的副标题）；
   *   暂停、停止、加载中一律还原，避免暂停后卡片停留在某一句上
   * - 整首歌词（行级 LRC）只要属于当前曲就写入 lyric，与播放状态无关
   * - 车载歌词开关关闭时都不写，卡片恢复为歌名与歌手
   * - 锁屏 / 控制中心卡片显示 title 与 subtitle 两行：新系统上标题是歌名、副标题是当前句；
   *   老系统的车机只读 title、不认识歌词字段，才把当前句写进标题（不依赖较新的系统版本）
   *
   * 失败只记录日志，不影响播放。串行执行：快速换句时保证后写的内容不会被先发的覆盖
   */
  private syncSessionMetadata(): void {
    const item = this.current.item;
    if (item === null) {
      this.pendingMetadata = null;
      return;
    }
    const title = item.title ?? '';
    const artist = item.artist ?? '';
    const wholeLyric = SessionLyricState.wholeFor(item.platform, item.id);
    const playing = this.state === 'playing';
    const lineText = playing ? SessionLyricState.lineFor(item.platform, item.id) : '';
    const showLineInTitle = lineText !== '';
    const assetId = `${item.platform}:${item.id}`;
    // 换歌：释放上一首的封面像素图，并清掉加载状态，让新歌的封面重新加载
    if (this.artworkAssetId !== assetId) {
      this.artworkAssetId = assetId;
      this.releaseArtwork();
    }
    // 锁屏 / 控制中心卡片显示的是 title 与 subtitle 两行。有当前句时：标题保持歌名，
    // 把歌词句放进副标题，两行各司其职；没有歌词时副标题显示歌手。
    // 老系统的车机只读 title、不认识歌词字段，仍沿用「歌词写进标题」的旧做法（见下方）
    const lyricInTitle = showLineInTitle && !singleLyricTextSupported;
    const metadata: avSession.AVMetadata = {
      assetId,
      title: lyricInTitle ? lineText : title,
      // 标题被歌词占用时，把歌名与歌手一起放进 artist，避免原曲信息从控制中心消失
      artist: lyricInTitle ? [title, artist].filter(part => part !== '').join(' - ') : artist,
      album: item.album ?? '',
      // AudioItem.duration 是秒；AVMetadata.duration 的单位是毫秒（此前直接透传，系统侧显示的时长差 1000 倍）
      duration: item.duration !== undefined && item.duration > 0 ? Math.round(item.duration * 1000) : 0,
      // 副标题即卡片的第二行：播放中显示当前歌词句；暂停、无歌词时显示歌手
      subtitle: showLineInTitle && singleLyricTextSupported ? lineText : artist,
    };
    // 整首歌词只在换歌或歌词内容变化时下发。换句是高频事件（一首歌几十到上百次），
    // 而 setAVMetadata 是跨进程调用，每次都带上几百到上千字符的 LRC 纯属浪费。
    // 系统在 assetId 不变时保留未设置字段的旧值，所以换句时不传 lyric，桌面歌词依然可用
    if (wholeLyric !== this.lyricWritten) {
      metadata.lyric = wholeLyric;
    }
    if (singleLyricTextSupported) {
      metadata.singleLyricText = lineText;
    }
    // 封面：媒体中心 / 锁屏卡片从 mediaImage 读取。系统在 assetId 不变时保留未设置字段的旧值，
    // 所以没有可用封面时要显式写空串把上一首的封面清掉，不能靠「不设置」
    if (this.artworkPixelMap !== null) {
      metadata.mediaImage = this.artworkPixelMap;
    } else {
      // 封面尚未就位（还没加载、正在加载或加载失败）：先清空，避免显示成上一首的封面
      metadata.mediaImage = '';
      if (this.artworkLoadingFor !== assetId && this.artworkFailedFor !== assetId) {
        this.loadArtwork(item, assetId);
      }
    }
    this.pendingMetadata = metadata;
    void this.writeSessionMetadata();
  }

  /**
   * 加载当前曲的封面并写进媒体会话。
   *
   * 封面地址有两种：本地文件（file://，本地歌曲的内嵌封面）与网络地址（在线歌曲）。
   * 不把地址直接交给系统去加载，而是自己取回、解码成 PixelMap 再交过去：
   * 在线封面多来自插件各自的图床，常需要特定的请求头，系统直接拉取容易失败；
   * 解码后的像素图由系统直接使用，不依赖网络，锁屏时也能立刻显示
   *
   * 加载是异步的，完成后再同步一次元数据把封面补上。失败只记日志，不影响播放与其他字段
   */
  private loadArtwork(item: AudioItem, assetId: string): void {
    const artwork = item.artwork;
    if (artwork === undefined || artwork === '') {
      // 封面地址常常晚于 setAudio 到达（歌曲详情是之后才加载的，经 updateMeta 补来）。
      // 这里不算失败、也不记任何标记，否则之后地址到了也不会再加载
      this.trace('artwork skipped: no artwork on item yet');
      return;
    }
    this.artworkLoadingFor = assetId;
    this.trace(`artwork load start: ${artwork.slice(0, 80)}`);
    this.fetchArtwork(artwork)
      .then((pixelMap: image.PixelMap): void => {
        // 加载期间可能已经换歌：丢弃过期结果，避免把上一首的封面写到当前曲上
        if (this.current.item === null || `${this.current.item.platform}:${this.current.item.id}` !== assetId) {
          pixelMap.release();
          return;
        }
        this.releaseArtwork();
        this.artworkPixelMap = pixelMap;
        this.artworkLoadingFor = null;
        this.trace('artwork loaded');
        this.syncSessionMetadata();
      })
      .catch((e: Error): void => {
        this.artworkLoadingFor = null;
        this.artworkFailedFor = assetId;
        this.trace(`artwork load failed: ${e.message ?? String(e)}`);
        this.syncSessionMetadata();
      });
  }

  /** 取回封面图片并解码。本地路径直接解码，网络地址先下载再解码 */
  private async fetchArtwork(artwork: string): Promise<image.PixelMap> {
    let source: image.ImageSource;
    if (artwork.startsWith('http://') || artwork.startsWith('https://')) {
      const request = http.createHttp();
      let buffer: ArrayBuffer;
      const options: http.HttpRequestOptions = {
        method: http.RequestMethod.GET,
        expectDataType: http.HttpDataType.ARRAY_BUFFER,
        connectTimeout: 8000,
        readTimeout: 8000,
      };
      try {
        const response = await request.request(artwork, options);
        const result: object = response.result as object;
        if (response.responseCode !== 200 || result === null || result === undefined) {
          throw new Error(`http ${response.responseCode}`);
        }
        buffer = result as ArrayBuffer;
      } finally {
        request.destroy();
      }
      source = image.createImageSource(buffer);
    } else {
      source = image.createImageSource(artwork);
    }
    const pixelMap = await source.createPixelMap();
    await source.release();
    return pixelMap;
  }

  /** 释放缓存的封面像素图 */
  private releaseArtwork(): void {
    if (this.artworkPixelMap !== null) {
      this.artworkPixelMap.release().catch(() => undefined);
      this.artworkPixelMap = null;
    }
    this.artworkLoadingFor = null;
    this.artworkFailedFor = null;
  }

  /** 把最新的一条元数据写入会话；同一时刻只允许一次写入在进行 */
  private async writeSessionMetadata(): Promise<void> {
    if (this.metadataWriting) {
      return;
    }
    this.metadataWriting = true;
    try {
      const session = this.avSession;
      if (session === null) {
        return;
      }
      while (this.pendingMetadata !== null) {
        const metadata = this.pendingMetadata;
        this.pendingMetadata = null;
        const showLineInTitle = metadata.singleLyricText !== undefined && metadata.singleLyricText !== '';
        try {
          await session.setAVMetadata(metadata);
          if (metadata.lyric !== undefined) {
            this.lyricWritten = metadata.lyric;
          }
          this.trace(`session metadata updated, lyricInTitle=${showLineInTitle}`);        } catch (e) {
          this.trace(`session metadata failed: ${(e as Error).message ?? String(e)}`);
        }
      }
    } finally {
      this.metadataWriting = false;
    }
  }

  /**
   * 把桌面歌词的开关 / 可见 / 锁定态应用到会话。
   *
   * 规则：
   * - 系统低于 API 23 时整块功能不启用，什么都不做
   * - 开关关闭：enableDesktopLyric(false) 一次即可，之后不再调用
   * - 开关打开：先 enableDesktopLyric(true)，再 setDesktopLyricVisible(true)，
   *   最后按锁定态调 setDesktopLyricState。顺序不能反：未启用就设可见会报 6600110
   * 与元数据写入同样串行执行，保证快速切换开关时后到的状态不会被先到的覆盖
   */
  private async syncDesktopLyric(): Promise<void> {
    if (!desktopLyricSupported) {
      return;
    }
    if (this.desktopLyricApplying) {
      return;
    }
    this.desktopLyricApplying = true;
    try {
      const session = this.avSession;
      if (session === null) {
        return;
      }
      const enabled = SessionLyricState.isDesktopLyricEnabled();
      const locked = SessionLyricState.isDesktopLyricLocked();
      const next: DesktopLyricState = { enabled: enabled, visible: enabled, locked: locked };
      const applied = this.desktopLyricApplied;
      if (applied !== null && applied.enabled === next.enabled &&
        applied.visible === next.visible && applied.locked === next.locked) {
        return;
      }
      try {
        if (enabled) {
          if (applied === null || !applied.enabled) {
            await session.enableDesktopLyric(true);
          }
          if (applied === null || !applied.visible) {
            await session.setDesktopLyricVisible(true);
          }
          if (applied === null || applied.locked !== locked) {
            await session.setDesktopLyricState({ isLocked: locked });
          }
        } else if (applied === null || applied.enabled) {
          await session.enableDesktopLyric(false);
        }
        this.desktopLyricApplied = next;
        this.trace(`desktop lyric applied, enabled=${enabled} locked=${locked}`);
      } catch (e) {
        this.trace(`desktop lyric failed: ${(e as Error).message ?? String(e)}`);
      }
    } finally {
      this.desktopLyricApplying = false;
    }
  }

  /**
   * 把播放状态写进会话（AVPlaybackState）：播放 / 暂停、速度、当前位置、时长。
   *
   * 系统桌面歌词与锁屏 / 控制中心的进度条都靠它工作：系统按「position + speed + updateTime」
   * 自行推算当前进度，再在 LRC 里定位当前句。不写它，桌面歌词只会停在歌词第一行。
   *
   * 写入时机：播放状态变化、切歌、seek 后，以及播放中每隔 POSITION_SYNC_INTERVAL_MS 校准一次。
   * 失败只记录日志，不影响播放
   */
  private syncPlaybackState(): void {
    const player = this.current.player;
    if (player === null) {
      this.pendingPlaybackState = null;
      return;
    }
    const durationMs = player.durationMs;
    const positionMs = Math.max(0, player.currentMs);
    const state: avSession.AVPlaybackState = {
      state: this.toAvPlaybackState(),
      // speed 始终写当前倍速，不因暂停而写 0：系统会以「参数无效」(401) 拒绝 speed 为 0 的写入，
      // 暂停状态于是传不到控制中心，卡片上的按钮停在「暂停」图标。暂停与否由 state 字段表达
      speed: this.rate,
      duration: durationMs > 0 ? durationMs : -1,
      position: {
        elapsedTime: positionMs,
        updateTime: Date.now(),
      },
      activeItemId: 1,
    };
    this.pendingPlaybackState = state;
    void this.writePlaybackState();
  }

  /** 引擎状态 → 系统的 PlaybackState 枚举 */
  private toAvPlaybackState(): avSession.PlaybackState {
    switch (this.state) {
      case 'playing':
        return avSession.PlaybackState.PLAYBACK_STATE_PLAY;
      case 'paused':
        return avSession.PlaybackState.PLAYBACK_STATE_PAUSE;
      case 'buffering':
        return avSession.PlaybackState.PLAYBACK_STATE_BUFFERING;
      case 'loading':
        return avSession.PlaybackState.PLAYBACK_STATE_PREPARE;
      case 'error':
        return avSession.PlaybackState.PLAYBACK_STATE_ERROR;
      case 'stopped':
        return avSession.PlaybackState.PLAYBACK_STATE_STOP;
      default:
        return avSession.PlaybackState.PLAYBACK_STATE_INITIAL;
    }
  }

  /** 把最新的一条播放状态写入会话；同一时刻只允许一次写入在进行 */
  private async writePlaybackState(): Promise<void> {
    if (this.playbackStateWriting) {
      return;
    }
    this.playbackStateWriting = true;
    try {
      const session = this.avSession;
      if (session === null) {
        return;
      }
      while (this.pendingPlaybackState !== null) {
        const state = this.pendingPlaybackState;
        this.pendingPlaybackState = null;
        try {
          await session.setAVPlaybackState(state);
          this.lastPositionSyncAt = Date.now();
        } catch (e) {
          const err = e as Error;
          this.trace(`playback state failed: ${err.message ?? String(e)} code=${(err as BusinessError).code} ` +
            `state=${state.state} speed=${state.speed} duration=${state.duration} pos=${state.position?.elapsedTime}`);
        }
      }
    } finally {
      this.playbackStateWriting = false;
    }
  }

  /**
   * 确保媒体会话存在并处于激活状态。整次播放期间复用同一个会话；
   * 创建与激活串行执行，避免状态快速切换时重复创建。失败只记录日志，不影响播放本身。
   */
  private async ensureAvSessionActive(): Promise<void> {
    if (this.avSession !== null || this.avSessionBusy) {
      return;
    }
    this.avSessionBusy = true;
    try {
      const session = await avSession.createAVSession(
        this.ctx.uiAbilityContext,
        AV_SESSION_TAG,
        AV_SESSION_TYPE_AUDIO,
      );
      await session.activate();
      this.avSession = session;
      this.trace('avsession activated');
      this.bindSessionControls(session);
      // 会话是异步创建的：当前曲与歌词可能早已就位，这里补写一次
      this.syncSessionMetadata();
      this.syncPlaybackState();
      void this.syncDesktopLyric();
    } catch (e) {
      this.trace(`avsession activate failed: ${(e as Error).message ?? String(e)}`);
    } finally {
      this.avSessionBusy = false;
    }
  }

  /** 停用媒体会话（保留会话对象，下次播放时重新激活）。失败只记录日志。 */
  private async deactivateAvSession(): Promise<void> {
    const session = this.avSession;
    if (session === null) {
      return;
    }
    try {
      await session.deactivate();
      this.trace('avsession deactivated');
    } catch (e) {
      this.trace(`avsession deactivate failed: ${(e as Error).message ?? String(e)}`);
    }
  }

  private async acquireBackgroundTask(): Promise<void> {
    if (this.backgroundTaskHeld) {
      return;
    }
    this.backgroundTaskHeld = true;
    try {
      // 先让媒体会话就位，再申请长时任务：系统按「长时任务 + 已激活的媒体会话」判断后台应用能否继续播放
      await this.ensureAvSessionActive();
      const context = this.ctx.uiAbilityContext;
      // 指向本应用入口 Ability 的 Want：bundleName 与 abilityName 取自应用自身的上下文，不写死
      const agentInfo: wantAgent.WantAgentInfo = {
        wants: [{
          bundleName: context.abilityInfo.bundleName,
          abilityName: context.abilityInfo.name,
        }],
        operationType: WANT_AGENT_START_ABILITY as wantAgent.OperationType,
        requestCode: WANT_AGENT_REQUEST_CODE,
        wantAgentFlags: [WANT_AGENT_FLAG_ONE_TIME as wantAgent.WantAgentFlags, WANT_AGENT_FLAG_UPDATE_PRESENT as wantAgent.WantAgentFlags],
      };
      const agent = await wantAgent.getWantAgent(agentInfo);
      await backgroundTaskManager.startBackgroundRunning(
        context,
        BACKGROUND_MODE_AUDIO_PLAYBACK,
        agent,
      );
      this.trace('background task acquired (audio playback)');
    } catch (e) {
      this.backgroundTaskHeld = false;
      this.trace(`background task acquire failed: ${(e as Error).message ?? String(e)}`);
    }
  }

  private async releaseBackgroundTask(): Promise<void> {
    if (!this.backgroundTaskHeld) {
      return;
    }
    this.backgroundTaskHeld = false;
    try {
      await backgroundTaskManager.stopBackgroundRunning(this.ctx.uiAbilityContext);
      this.trace('background task released');
      // 只有彻底停止才停用会话。暂停时必须保持激活：会话一停用，随后写入的「已暂停」状态会失败，
      // 控制中心 / 锁屏卡片上的按钮就停在旧的「正在播放」样子——再点一下反而变成继续播放。
      // 暂停状态不需要后台保活，所以长时任务照常释放，只保留会话本身
      if (this.state === 'stopped' || this.state === 'idle') {
        await this.deactivateAvSession();
      }
    } catch (e) {
      this.trace(`background task release failed: ${(e as Error).message ?? String(e)}`);
    }
  }

  private emitStarted(slot: Slot): void {
    if (slot.item === null || slot.slotId === this.startedSlotId) {
      return;
    }
    this.startedSlotId = slot.slotId;
    this.ctx.rnInstance.emitDeviceEvent('started', { item: slot.item });
  }

  private emitError(slot: Slot, slotName: 'current' | 'next', code: string, message: string): void {
    const payload: ErrorEventPayload = { slot: slotName, code, message };
    if (slot.item !== null) {
      payload.item = slot.item;
    }
    this.ctx.rnInstance.emitDeviceEvent('error', payload);
  }

  /** 当前曲目自然播完：把 next 晋升为 current，发 audioEnd 事件；无 next 则进入 stopped */
  private onCurrentEnded(): void {
    void this.enqueue(async () => {
      const ended = this.current.item;
      if (this.next.loaded && this.next.item !== null) {
        const promoted = this.next.item;
        await this.current.player.stop();
        this.current.clear();
        this.swapSlots();
        this.bindSlotCallbacks(this.current, true);
        this.bindSlotCallbacks(this.next, false);
        if (this.playWhenReady) {
          await this.current.player.play();
          this.setState('playing');
          this.emitStarted(this.current);
        } else {
          this.setState('paused');
        }
        this.ctx.rnInstance.emitDeviceEvent('audioEnd', { ended, promoted });
      } else {
        this.playWhenReady = false;
        await this.current.player.stop();
        this.current.clear();
        this.setState('stopped');
        this.ctx.rnInstance.emitDeviceEvent('audioEnd', { ended });
      }
    });
  }

  /** 交换 current 与 next 两个槽（播放器实例与数据一并交换） */
  private swapSlots(): void {
    const a = this.current;
    const b = this.next;
    const playerA = a.player;
    a.player = b.player;
    b.player = playerA;
    const slotIdA = a.slotId;
    const itemA = a.item;
    const sourceA = a.source;
    a.slotId = b.slotId;
    a.item = b.item;
    a.source = b.source;
    b.slotId = slotIdA;
    b.item = itemA;
    b.source = sourceA;
  }

  /** 把槽的播放器事件接到引擎上；isCurrent 决定该槽的播完 / 焦点事件是否驱动引擎状态 */
  private bindSlotCallbacks(slot: Slot, isCurrent: boolean): void {
    const callbacks: PlayerCallbacks = {};
    if (isCurrent) {
      callbacks.onEnded = (): void => this.onCurrentEnded();
      callbacks.onBuffering = (buffering: boolean): void => this.onCurrentBuffering(buffering);
      callbacks.onInterrupt = (hint: number, forceType: number): void => this.onAudioInterrupt(hint, forceType);
      callbacks.onError = (message: string): void => this.onCurrentError(message);
    }
    slot.player.setCallbacks(callbacks);
  }

  private onCurrentBuffering(buffering: boolean): void {
    if (buffering && this.state === 'playing') {
      this.setState('buffering');
    } else if (!buffering && this.state === 'buffering') {
      this.setState('playing');
    }
  }

  private onCurrentError(message: string): void {
    if (this.current.item === null) {
      return;
    }
    this.emitError(this.current, 'current', 'E_DECODE', message);
    this.playWhenReady = false;
    this.setState('error');
  }

  /**
   * 音频焦点被打断（来电、其他应用播放音视频等）
   *
   * 系统只负责暂停，不会替应用恢复：SDK 对 INTERRUPT_HINT_PAUSE 的说明是「音频焦点暂时丢失，
   * 焦点重新可用时会收到 INTERRUPT_HINT_RESUME」，而 RESUME「只能由应用主动处理」。
   * 此前没有处理 RESUME，焦点回来后播放器一直停着——表现为被视频等声音打断后，
   * 那个声音停了，音乐却不恢复。故这里在打断时记下「应否续播」，收到 RESUME 时续播
   *
   * forceType（audio.InterruptForceType）：0 = 系统已强制处理（播放器已被系统暂停 / 停止）；
   * 1 = 系统不代为处理，只给出建议，须由应用自己执行
   */
  private onAudioInterrupt(hint: number, forceType: number): void {
    // 系统不代为处理时，暂停 / 停止要应用自己做；强制类型下播放器已被系统处理，不必再动
    const selfHandled = forceType === INTERRUPT_FORCE_TYPE_SHARE;
    switch (hint) {
      case INTERRUPT_HINT_PAUSE:
        // 只有打断前正在播放（或正要播放）才需要续播；本来就是暂停的，焦点回来也不该响
        this.resumeOnFocusGain =
          this.state === 'playing' || this.state === 'buffering' || this.playWhenReady;
        this.playWhenReady = false;
        if (selfHandled) {
          this.current.player.pause().catch((e: Error): void => {
            this.trace(`interrupt self-pause failed: ${e.message ?? String(e)}`);
          });
        }
        this.setState('paused');
        this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'pause', payload: { permanent: false } });
        break;
      case INTERRUPT_HINT_STOP:
        this.resumeOnFocusGain = false;
        this.playWhenReady = false;
        if (selfHandled) {
          this.current.player.stop().catch((e: Error): void => {
            this.trace(`interrupt self-stop failed: ${e.message ?? String(e)}`);
          });
        }
        this.setState('stopped');
        this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'pause', payload: { permanent: true } });
        break;
      case INTERRUPT_HINT_RESUME:
        this.resumeAfterInterrupt();
        break;
      case INTERRUPT_HINT_DUCK:
        this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'duck', payload: { paused: false, permanent: false } });
        break;
      case INTERRUPT_HINT_UNDUCK:
        this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'duck', payload: { paused: false, permanent: false } });
        break;
      case INTERRUPT_HINT_MUTE:
      case INTERRUPT_HINT_UNMUTE:
        // 静音 / 取消静音：播放不中断，引擎无需处理（此前这两种类型落到 default 被忽略，行为不变，这里只是写明）
        break;
      default:
        break;
    }
  }

  /**
   * 音频焦点恢复后续播。仅在打断前正在播放、且用户此后没有另外操作的情况下进行。
   * 续播经操作队列串行执行，并重新申请长时任务与媒体会话（由 playing 状态触发）
   */
  private resumeAfterInterrupt(): void {
    if (!this.resumeOnFocusGain) {
      this.trace('interrupt resume ignored (was not playing before the interrupt)');
      return;
    }
    this.resumeOnFocusGain = false;
    if (!this.current.loaded || this.current.item === null) {
      return;
    }
    this.trace('interrupt resume: continuing playback');
    void this.startPlayback()
      .then((): void => {
        // JS 只经 remote 事件同步播放意图（不回填状态事件）。续播是原生自行发起的，
        // 不发这一条的话播放器已出声、JS 仍记为暂停，界面停在暂停态
        this.ctx.rnInstance.emitDeviceEvent('remote', { command: 'play' });
      })
      .catch((e: Error): void => {
        this.trace(`interrupt resume failed: ${e.message ?? String(e)}`);
      });
  }

  // ———————————————————————— 进度上报 ————————————————————————

  private startProgressLoop(): void {
    if (this.progressTimer !== null) {
      return;
    }
    this.progressTimer = setInterval(() => this.tickProgress(), this.options.progressIntervalMs);
  }

  private stopProgressLoop(): void {
    if (this.progressTimer !== null) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    this.outstandingDelivery = null;
    this.latestProgress = null;
  }

  private tickProgress(): void {
    if (this.state !== 'playing' && this.state !== 'buffering' && this.state !== 'paused') {
      this.stopProgressLoop();
      return;
    }
    if (this.current.item === null) {
      return;
    }
    const durationMs = this.current.player.durationMs;
    const progress: Progress = {
      position: this.current.player.currentMs / 1000,
      duration: durationMs > 0 ? durationMs / 1000 : 0,
      buffered: this.current.player.bufferedMs / 1000,
    };
    // 播放中定期把真实位置校准给系统（系统平时自行推算）；不受下面 JS 侧 ack 节流的影响
    if (this.state === 'playing' &&
      Date.now() - this.lastPositionSyncAt >= POSITION_SYNC_INTERVAL_MS) {
      this.syncPlaybackState();
    }
    if (this.outstandingDelivery !== null) {
      // 上一条尚未被 ack：只保留最新样本，ack 后补发
      this.latestProgress = progress;
      return;
    }
    this.emitProgress(progress);
  }

  private emitProgress(progress: Progress): void {
    if (this.current.item === null) {
      return;
    }
    const deliveryId = this.nextDeliveryId++;
    this.outstandingDelivery = deliveryId;
    this.ctx.rnInstance.emitDeviceEvent('progress', {
      deliveryId,
      position: progress.position,
      duration: progress.duration,
      buffered: progress.buffered,
      slotId: this.current.slotId,
    });
  }
}
