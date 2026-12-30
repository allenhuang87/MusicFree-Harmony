/**
 * 车机 / 蓝牙歌词协调器（Android / HarmonyOS 副作用 core）：开关开着时把当前句和整首歌词推给原生，
 * 由原生写进媒体会话元数据（车机、蓝牙设备、锁屏与通知都读这份元数据）
 * 只按变化推送：同一首歌的同一句、同一份整首歌词不重发；切歌后旧内容作废，等新歌的内容到来
 */
import { os } from '@/infra/device';
import { audioEngine, RemoteCommand } from '@/native/audioEngine';
import { sessionLyric as nativeSessionLyric } from '@/native/sessionLyric';
import { isSameMediaRef } from '@/utils/media';

import type { ConfigKey, IConfig } from '@/core/config';
import type { ILyric, LyricContent } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { MediaRef, MusicItem } from '@/types';

const SESSION_LYRIC_KEYS = [
    'sessionLyric.enabled',
] as const satisfies readonly ConfigKey[];

/**
 * 鸿蒙系统桌面歌词的两个配置项（总开关沿用 floatingLyric.enabled，与 Android 的悬浮歌词共用同一偏好）
 * 桌面歌词读的是整首 LRC，故它打开时也要建立 LRC 订阅，不能只看车载开关
 */
const DESKTOP_LYRIC_KEYS = [
    'floatingLyric.enabled',
    'floatingLyric.harmony.locked',
] as const satisfies readonly ConfigKey[];

/**
 * 提供会话歌词原生实现的平台。鸿蒙版把歌词写进 AVSession 元数据的 singleLyricText / lyric；
 * iOS 没有对应模块，保持为空操作
 */
const SESSION_LYRIC_SUPPORTED = os === 'android' || os === 'harmony';
/** 系统桌面歌词只有鸿蒙有（API 23+，由原生再按设备能力判断） */
const DESKTOP_LYRIC_SUPPORTED = os === 'harmony';

/** 内容里可显示的那一句；空白行（间奏占位）按无行处理，原生回退为歌名 */
export function lineTextOf(content: LyricContent): string | null {
    if (content.kind !== 'line') {
        return null;
    }
    const text = content.line.text.trim();
    return text.length > 0 ? text : null;
}

export interface ISessionLyric {
    /** 启动：订阅开关 / 当前歌 / 歌词内容并同步一次开关；幂等；不支持的平台为空操作 */
    setup(): void;
    /** 停止：退订（主要供测试，生产随进程存活）；不改原生状态 */
    dispose(): void;
}

/** 构造注入依赖 */
export interface SessionLyricDeps {
    config: IConfig;
    lyric: ILyric;
    player: IPlayer;
}

export class SessionLyric implements ISessionLyric {
    readonly #config: IConfig;
    readonly #lyric: ILyric;
    readonly #player: IPlayer;

    #started = false;
    #unsubs: Array<() => void> = [];
    #enabled = false;
    #current: MusicItem | null = null;
    #content: LyricContent = { kind: 'none' };
    /** 当前曲的整首歌词（见 ILyric.subscribeSyncedLrc）；只在车载或桌面歌词开关任一打开时订阅 */
    #lrc: string | null = null;
    #unsubLrc: (() => void) | null = null;
    /** 鸿蒙系统桌面歌词：总开关与锁定态（见 DESKTOP_LYRIC_KEYS） */
    #desktopEnabled = false;
    #desktopLocked = false;
    /** 最近一次推给原生的桌面歌词状态；同值不重发 */
    #sentDesktop: { enabled: boolean; locked: boolean } | null = null;
    /** 最近一次推给原生的（曲目, 句子）；开关切换与切歌时作废 */
    #sent: { ref: MediaRef; text: string | null } | null = null;
    /** 最近一次推给原生的（曲目, 整首歌词）；同上 */
    #sentLrc: { ref: MediaRef; lrc: string | null } | null = null;

    constructor(deps: SessionLyricDeps) {
        this.#config = deps.config;
        this.#lyric = deps.lyric;
        this.#player = deps.player;
    }

    setup(): void {
        if (!SESSION_LYRIC_SUPPORTED || this.#started) {
            return;
        }
        this.#started = true;
        try {
            this.#unsubs.push(
                this.#config.subscribe(SESSION_LYRIC_KEYS, () =>
                    this.#guard(() => this.#syncEnabled()),
                ),
            );
            if (DESKTOP_LYRIC_SUPPORTED) {
                this.#unsubs.push(
                    this.#config.subscribe(DESKTOP_LYRIC_KEYS, () =>
                        this.#guard(() => this.#syncDesktopLyric()),
                    ),
                );
                // 用户可能在系统桌面歌词窗口上直接点关闭，这是系统界面的操作，不经过应用。
                // 原生收到系统的可见性变化通知（窗口关闭）后发来这个事件，这里把设置项同步关掉，
                // 设置页的开关随之关闭
                this.#unsubs.push(
                    audioEngine.onRemote(action => {
                        if (action.command === RemoteCommand.DesktopLyricClosed) {
                            this.#guard(() => this.#config.set('floatingLyric.enabled', false));
                        }
                    }),
                );
            }
            // 歌词模块先于本模块订阅当前歌，切歌时它已同步清掉旧内容，这里不会把上一首的句子贴到新歌上
            this.#unsubs.push(
                this.#player.subscribeCurrentMusic(item => {
                    this.#current = item;
                    this.#guard(() => this.#pushLine());
                    this.#guard(() => this.#pushLrc());
                }),
            );
            this.#unsubs.push(
                this.#lyric.subscribeLyricContent(content => {
                    this.#content = content;
                    this.#guard(() => this.#pushLine());
                }),
            );
            // 原生状态随进程存活：JS 重载后以配置为准重新对齐；失败与订阅失败同样回滚
            this.#syncEnabled(true);
            if (DESKTOP_LYRIC_SUPPORTED) {
                this.#syncDesktopLyric(true);
            }
        } catch (e) {
            this.dispose();
            throw e;
        }
    }

    dispose(): void {
        this.#stopLrc();
        this.#unsubs.forEach(unsub => unsub());
        this.#unsubs = [];
        this.#started = false;
        this.#enabled = false;
        this.#sent = null;
        this.#sentLrc = null;
        this.#sentDesktop = null;
    }

    /** 订阅回调里的桥接失败不外抛（会打断别的订阅者）；去重状态未提交，下次变化自然重试 */
    #guard(run: () => void): void {
        try {
            run();
        } catch {
            // 见上
        }
    }

    #syncEnabled(force = false): void {
        const enabled = this.#config.get('sessionLyric.enabled') ?? false;
        if (enabled === this.#enabled && !force) {
            return;
        }
        // 桥接成功后才提交：失败时下次配置变化会再试
        nativeSessionLyric.setEnabled(enabled);
        this.#enabled = enabled;
        this.#sent = null;
        this.#sentLrc = null;
        // 先订阅整首歌词再推当前句：推句失败时订阅已建立，不会漏掉
        // 桌面歌词也读整首 LRC：车载关着但桌面歌词开着时同样要订阅
        if (enabled || this.#desktopEnabled) {
            // 订阅即回放当前快照，随即推一次
            this.#unsubLrc ??= this.#lyric.subscribeSyncedLrc(lrc => {
                this.#lrc = lrc;
                this.#guard(() => this.#pushLrc());
            });
        } else {
            this.#stopLrc();
        }
        this.#pushLine();
    }

    /**
     * 对齐鸿蒙系统桌面歌词的开关与锁定态并推给原生。
     * 开着时顺手确保 LRC 订阅已建立（用户可能只开桌面歌词、不开车载歌词）；
     * 关着且车载也关着时退订。按值去重，内容没变不重发
     */
    #syncDesktopLyric(force = false): void {
        const enabled = this.#config.get('floatingLyric.enabled') ?? false;
        const locked = this.#config.get('floatingLyric.harmony.locked') ?? false;
        if (!force && this.#sentDesktop !== null &&
            this.#sentDesktop.enabled === enabled &&
            this.#sentDesktop.locked === locked) {
            return;
        }
        nativeSessionLyric.setDesktopLyric(enabled, locked);
        this.#desktopEnabled = enabled;
        this.#sentDesktop = { enabled, locked };
        if (enabled) {
            this.#unsubLrc ??= this.#lyric.subscribeSyncedLrc(lrc => {
                this.#lrc = lrc;
                this.#guard(() => this.#pushLrc());
            });
            this.#guard(() => this.#pushLrc());
        } else if (!this.#enabled) {
            this.#stopLrc();
        }
    }

    #stopLrc(): void {
        this.#unsubLrc?.();
        this.#unsubLrc = null;
        this.#lrc = null;
    }

    #pushLine(): void {
        const current = this.#current;
        if (!this.#enabled || !current) {
            return;
        }
        const text = lineTextOf(this.#content);
        const sent = this.#sent;
        if (sent && sent.text === text && isSameMediaRef(sent.ref, current)) {
            return;
        }
        nativeSessionLyric.setLine(current.platform, current.id, text);
        this.#sent = {
            ref: { platform: current.platform, id: current.id },
            text,
        };
    }

    #pushLrc(): void {
        const current = this.#current;
        // 整首 LRC 同时供车载（写会话元数据）与鸿蒙桌面歌词读取，任一开着就要推
        if ((!this.#enabled && !this.#desktopEnabled) || !current) {
            return;
        }
        const lrc = this.#lrc;
        const sent = this.#sentLrc;
        if (sent && sent.lrc === lrc && isSameMediaRef(sent.ref, current)) {
            return;
        }
        nativeSessionLyric.setWholeLyric(current.platform, current.id, lrc);
        this.#sentLrc = {
            ref: { platform: current.platform, id: current.id },
            lrc,
        };
    }
}

/** 裸对象 live-binding：由 app/container 装配（无 UI 消费者，仅 bootstrap 启动） */
export let sessionLyric: ISessionLyric;

/** 仅供 app/container 调用：装配 sessionLyric 单例 */
export function provideSessionLyric(instance: ISessionLyric): void {
    sessionLyric = instance;
}
