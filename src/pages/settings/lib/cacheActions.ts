import { player } from '@/core/player';

import { streamingCacheSizeQueryKey } from '../hooks/useStreamingCacheSize';

import type { QueryClient } from '@tanstack/react-query';

/** 清音乐缓存，并阻止迟到的旧容量查询覆盖清理后的真实剩余量 */
export async function clearStreamingCacheAndUpdate(
    queryClient: QueryClient,
): Promise<void> {
    const remaining = await player.clearStreamingCache();
    await queryClient.cancelQueries({
        queryKey: streamingCacheSizeQueryKey,
        exact: true,
    });
    queryClient.setQueryData(streamingCacheSizeQueryKey, remaining);
}

/**
 * 清图片缓存
 * 鸿蒙版：图片改用 RN 自带的 Image（见 components/ui/Image），它只有进程内的内存缓存、没有磁盘缓存，
 * 应用重启即清空，故此处无需也无法主动清理；保留函数以维持设置页的调用关系
 */
export async function clearExpoImageCache(): Promise<void> {
    return undefined;
}
