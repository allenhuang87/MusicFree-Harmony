/**
 * useQueueAutoSync 的用例：页面列表变长时上报给播放器，其余时候不打扰
 *
 * 播放器那一侧的判断（来源是否一致、队列是否被手动改过）在 core/player 里有对应用例；
 * 这里只验证「什么时候上报、上报什么」
 */
import React from 'react';
import { act, create } from 'react-test-renderer';

import { useQueueAutoSync } from './useQueueAutoSync';

import type { MusicItem } from '@/types';
import type { ReactTestRenderer } from 'react-test-renderer';

/** 假的播放器上报入口：签名与 IPlayer.syncQueueFrom 一致，默认「未接入任何曲目」 */
const mockSyncQueueFrom = jest.fn(
    async (_sourceId: string, _list: unknown[]): Promise<number> => 0,
);
jest.mock('@/core/player', () => ({
    player: {
        syncQueueFrom: (sourceId: string, list: unknown[]) =>
            mockSyncQueueFrom(sourceId, list),
    },
}));

const song = (id: string): MusicItem =>
    ({ platform: 'demo', id, title: id } as MusicItem);

function mount(sourceId: string | undefined, list: MusicItem[]) {
    let renderer!: ReactTestRenderer;
    function Host({ items }: { items: MusicItem[] }) {
        useQueueAutoSync({ sourceId, list: items });
        return null;
    }
    const update = (items: MusicItem[]) => {
        act(() => {
            renderer.update(<Host items={items} />);
        });
    };
    act(() => {
        renderer = create(<Host items={list} />);
    });
    return {
        update,
        unmount: () =>
            act(() => {
                renderer.unmount();
            }),
    };
}

const SRC = 'demo:topList:100';

beforeEach(() => {
    mockSyncQueueFrom.mockClear();
    mockSyncQueueFrom.mockResolvedValue(0);
});

describe('useQueueAutoSync', () => {
    it('首次挂载不上报：此时队列还没建立，由用户点歌时建立', async () => {
        const view = mount(SRC, [song('a1')]);

        await act(async () => undefined);

        expect(mockSyncQueueFrom).not.toHaveBeenCalled();
        view.unmount();
    });

    it('列表变长：上报「列表身份 + 变长后的完整列表」', async () => {
        const view = mount(SRC, [song('a1'), song('a2')]);
        const grown = [song('a1'), song('a2'), song('a3'), song('a4')];

        view.update(grown);
        await act(async () => undefined);

        expect(mockSyncQueueFrom).toHaveBeenCalledTimes(1);
        expect(mockSyncQueueFrom).toHaveBeenCalledWith(SRC, grown);
        view.unmount();
    });

    it('长度不变（同一页内刷新 / 重排）：不上报', async () => {
        const view = mount(SRC, [song('a1'), song('a2')]);

        view.update([song('a2'), song('a1')]);
        await act(async () => undefined);

        expect(mockSyncQueueFrom).not.toHaveBeenCalled();
        view.unmount();
    });

    it('列表变短（刷新后曲目减少）：不上报', async () => {
        const view = mount(SRC, [song('a1'), song('a2'), song('a3')]);

        view.update([song('a1')]);
        await act(async () => undefined);

        expect(mockSyncQueueFrom).not.toHaveBeenCalled();
        view.unmount();
    });

    it('连续加载两页：每次变长各上报一次，带的是当时的完整列表', async () => {
        const view = mount(SRC, [song('a1')]);

        view.update([song('a1'), song('a2')]);
        view.update([song('a1'), song('a2'), song('a3')]);
        await act(async () => undefined);

        expect(mockSyncQueueFrom).toHaveBeenCalledTimes(2);
        expect(mockSyncQueueFrom).toHaveBeenLastCalledWith(SRC, [
            song('a1'),
            song('a2'),
            song('a3'),
        ]);
        view.unmount();
    });

    it('页面没有列表身份（不分页的页面）：列表变长也不上报', async () => {
        const view = mount(undefined, [song('a1')]);

        view.update([song('a1'), song('a2')]);
        await act(async () => undefined);

        expect(mockSyncQueueFrom).not.toHaveBeenCalled();
        view.unmount();
    });

    it('播放器拒绝上报（如初始化失败）：错误被接住，不冒成未处理的异常', async () => {
        mockSyncQueueFrom.mockRejectedValueOnce(new Error('engine unavailable'));
        const view = mount(SRC, [song('a1')]);

        view.update([song('a1'), song('a2')]);
        await act(async () => undefined);

        expect(mockSyncQueueFrom).toHaveBeenCalledTimes(1);
        view.unmount();
    });
});
