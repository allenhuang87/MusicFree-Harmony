/**
 * 队列自动同步：页面列表变长（加载了下一页）时，把「列表身份 + 当前完整列表」交给播放器
 *
 * 配合 core/player 的 syncQueueFrom：只有正在播放的就是这张列表时（身份一致、且队列没被手动改过），
 * 播放器才会把新加载的曲目接到队尾；其余情况什么都不做。判断全部在播放器里，这里只负责上报。
 *
 * 为什么盯「长度变化」而不是分页回调：各页面的分页实现不同（有的翻页、有的聚合去重），
 * 但对播放器来说有意义的事实只有一个——列表里出现了原先没有的曲目。长度变长就是这个事实最直接的信号
 */
import { useEffect, useRef } from 'react';

import { player } from '@/core/player';

import type { MusicItem } from '@/types';

export function useQueueAutoSync({
    sourceId,
    list,
}: {
    /** 列表身份；没有则不上报（不分页的页面传 undefined 即可） */
    sourceId: string | undefined;
    list: readonly MusicItem[];
}): void {
    const enabled = sourceId != null;
    // 只在长度变化时上报：同一页内的重排 / 刷新不产生新曲目，不必打扰播放器
    const length = list.length;
    const lastLength = useRef<number | null>(null);

    useEffect(() => {
        if (!enabled) {
            lastLength.current = null;
            return;
        }
        const previous = lastLength.current;
        lastLength.current = length;
        // 首次不报：此时列表还没「变长」，队列由用户点歌时建立
        if (previous == null || length <= previous) {
            return;
        }
        player.syncQueueFrom(sourceId, list).catch(() => {});
    }, [enabled, sourceId, length, list]);
}
