/**
 * 鸿蒙系统桌面歌词：开关与锁定态下发、只开桌面歌词时也订阅并推送整首 LRC、与车载开关互不干扰
 * 与 index.test.ts 分开：那边把 os 固定为 android，桌面歌词只在 harmony 上生效
 */
jest.mock('@/infra/device', () => ({ os: 'harmony' }));
jest.mock('@/native/sessionLyric', () => ({
    sessionLyric: {
        setEnabled: jest.fn(),
        setLine: jest.fn(),
        setWholeLyric: jest.fn(),
        setDesktopLyric: jest.fn(),
    },
}));
/** 原生在应用回到前台、确认系统歌词窗口已关闭后发 remote 事件；这里只关心能否订阅到它 */
const mockRemoteCallbacks: Array<(action: { command: string }) => void> = [];
jest.mock('@/native/audioEngine', () => ({
    RemoteCommand: { DesktopLyricClosed: 'desktopLyricClosed' },
    audioEngine: {
        onRemote: (cb: (action: { command: string }) => void) => {
            mockRemoteCallbacks.push(cb);
            return () => undefined;
        },
    },
}));

import { sessionLyric as nativeSessionLyric } from '@/native/sessionLyric';

import { SessionLyric } from '.';

import type { IConfig } from '@/core/config';
import type { ILyric, LyricContent } from '@/core/lyric';
import type { IPlayer } from '@/core/player';
import type { MusicItem } from '@/types';

const native = jest.mocked(nativeSessionLyric);

function song(id: string): MusicItem {
    return { platform: 'demo', id, title: `t${id}`, artist: 'a' } as MusicItem;
}

const NO_CONTENT: LyricContent = { kind: 'none' };

function makeHarness(init: { car?: boolean; desktop?: boolean; locked?: boolean }) {
    const values: Record<string, unknown> = {
        'sessionLyric.enabled': init.car ?? false,
        'floatingLyric.enabled': init.desktop ?? false,
        'floatingLyric.harmony.locked': init.locked ?? false,
    };
    /** 按 key 分开的订阅回调：车载与桌面歌词各自订阅不同的配置项 */
    const cbs = new Map<string, () => void>();
    let current: MusicItem | null = song('1');
    let lrcCb: ((lrc: string | null) => void) | undefined;
    let currentCb: ((item: MusicItem | null) => void) | undefined;
    const config = {
        get: (key: string) => values[key],
        subscribe: (keys: readonly string[], cb: () => void) => {
            keys.forEach(key => cbs.set(key, cb));
            return () => undefined;
        },
        /** 与真实实现一致：写入后触发该配置项的订阅回调 */
        set: jest.fn((key: string, value: unknown) => {
            values[key] = value;
            cbs.get(key)?.();
        }),
    };
    const player = {
        subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
            currentCb = cb;
            cb(current);
            return () => undefined;
        },
    };
    const lyric = {
        subscribeLyricContent: (cb: (c: LyricContent) => void) => {
            cb(NO_CONTENT);
            return () => undefined;
        },
        subscribeSyncedLrc: jest.fn((cb: (lrc: string | null) => void) => {
            lrcCb = cb;
            cb('[00:01.00]第一句');
            return () => {
                lrcCb = undefined;
            };
        }),
    };
    const instance = new SessionLyric({
        config: config as unknown as IConfig,
        player: player as unknown as IPlayer,
        lyric: lyric as unknown as ILyric,
    });
    return {
        instance,
        lyric,
        set(key: string, value: unknown) {
            values[key] = value;
            cbs.get(key)?.();
        },
        getConfigValue(key: string) {
            return values[key];
        },
        pushLrc(next: string | null) {
            lrcCb?.(next);
        },
        /** 切歌：与真实时序一致，歌词模块先同步清掉旧词，再轮到本模块收到新的当前歌 */
        switchTo(item: MusicItem | null) {
            current = item;
            lrcCb?.(null);
            currentCb?.(item);
        },
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockRemoteCallbacks.length = 0;
});

describe('SessionLyric 鸿蒙桌面歌词', () => {
    it('两个开关都关着：启动时下发一次关闭，不订阅整首歌词', () => {
        const h = makeHarness({});
        h.instance.setup();
        expect(native.setDesktopLyric).toHaveBeenCalledTimes(1);
        expect(native.setDesktopLyric).toHaveBeenLastCalledWith(false, false);
        expect(h.lyric.subscribeSyncedLrc).not.toHaveBeenCalled();
    });

    it('桌面歌词开着：启动即下发开启与锁定态，并建立整首歌词订阅', () => {
        const h = makeHarness({ desktop: true, locked: true });
        h.instance.setup();
        expect(native.setDesktopLyric).toHaveBeenCalledTimes(1);
        expect(native.setDesktopLyric).toHaveBeenLastCalledWith(true, true);
        expect(h.lyric.subscribeSyncedLrc).toHaveBeenCalledTimes(1);
    });

    it('只开桌面歌词、不开车载：整首歌词照常推给原生，当前句不推', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        expect(native.setWholeLyric).toHaveBeenCalledWith('demo', '1', '[00:01.00]第一句');
        expect(native.setLine).not.toHaveBeenCalled();
    });

    it('只改锁定态：只重发桌面歌词状态，不重复订阅整首歌词', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        native.setDesktopLyric.mockClear();
        h.set('floatingLyric.harmony.locked', true);
        expect(native.setDesktopLyric).toHaveBeenCalledTimes(1);
        expect(native.setDesktopLyric).toHaveBeenLastCalledWith(true, true);
        expect(h.lyric.subscribeSyncedLrc).toHaveBeenCalledTimes(1);
    });

    it('关闭桌面歌词：下发关闭；车载也关着时退订整首歌词', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        h.set('floatingLyric.enabled', false);
        expect(native.setDesktopLyric).toHaveBeenLastCalledWith(false, false);
        h.pushLrc('[00:02.00]第二句');
        expect(native.setWholeLyric).toHaveBeenLastCalledWith('demo', '1', '[00:01.00]第一句');
    });

    it('关闭桌面歌词但车载仍开着：退订不发生，整首歌词继续推', () => {
        const h = makeHarness({ car: true, desktop: true });
        h.instance.setup();
        h.set('floatingLyric.enabled', false);
        native.setWholeLyric.mockClear();
        h.pushLrc('[00:03.00]第三句');
        expect(native.setWholeLyric).toHaveBeenCalledWith('demo', '1', '[00:03.00]第三句');
    });

    it('桌面歌词开着时切歌：新歌以 null 起步重新推送', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        native.setWholeLyric.mockClear();
        h.switchTo(song('2'));
        expect(native.setWholeLyric).toHaveBeenCalledWith('demo', '2', null);
    });

    it('桌面歌词开着时整首歌词变化：重新推送', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        native.setWholeLyric.mockClear();
        h.pushLrc('[00:09.00]偏移校正后的词');
        expect(native.setWholeLyric).toHaveBeenCalledTimes(1);
        expect(native.setWholeLyric).toHaveBeenCalledWith('demo', '1', '[00:09.00]偏移校正后的词');
    });

    it('用户在系统歌词窗口上点关闭：原生通知到达后把设置关掉，并把「关」推给原生', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        native.setDesktopLyric.mockClear();
        expect(mockRemoteCallbacks).toHaveLength(1);
        mockRemoteCallbacks[0]?.({ command: 'desktopLyricClosed' });
        expect(h.getConfigValue('floatingLyric.enabled')).toBe(false);
        expect(native.setDesktopLyric).toHaveBeenLastCalledWith(false, false);
    });

    it('其他 remote 指令不改动桌面歌词设置', () => {
        const h = makeHarness({ desktop: true });
        h.instance.setup();
        native.setDesktopLyric.mockClear();
        mockRemoteCallbacks[0]?.({ command: 'play' });
        expect(h.getConfigValue('floatingLyric.enabled')).toBe(true);
        expect(native.setDesktopLyric).not.toHaveBeenCalled();
    });
});
