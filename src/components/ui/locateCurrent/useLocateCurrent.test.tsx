/**
 * useLocateCurrent 的「定位失败兜底」用例
 *
 * 背景：定位到还没渲染过的行时，列表算不出它的位置。不处理会报
 * 「scrollToIndex should be used in conjunction with getItemLayout or onScrollToIndexFailed」，
 * 并停在不正确的位置（真机错误日志里这条累计出现 50 余次）。
 * 约定：列表回调 onScrollToIndexFailed → 先滚到已测量过的最远处让目标行渲染 → 稍后再定位一次。
 */
import React from 'react';
import { act, create } from 'react-test-renderer';

import { useLocateCurrent } from './useLocateCurrent';

import type { LocateCurrentHandle } from './useLocateCurrent';
import type { ReactTestRenderer } from 'react-test-renderer';

jest.mock('@/hooks/useScreenReaderEnabled', () => ({
    useScreenReaderEnabled: () => false,
}));

interface Row {
    id: string;
}

const DATA: Row[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
const keyExtractor = (item: Row): string => item.id;

let handle: LocateCurrentHandle<Row> | null = null;

/** 最小宿主：只为把钩子的返回值交给用例，并把一个假的列表实例塞进 listRef */
function Host({ list }: { list: unknown }) {
    handle = useLocateCurrent<Row>({
        enabled: true,
        data: DATA,
        keyExtractor,
        targetKey: 'c',
    });
    (handle.listRef as unknown as { current: unknown }).current = list;
    return null;
}

function mount(list: unknown): ReactTestRenderer {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(<Host list={list} />);
    });
    return renderer;
}

function locate(renderer: ReactTestRenderer): void {
    act(() => {
        handle!.locate();
    });
}

/** 列表说「定位失败」时给出的信息：目标第 3 行、只测量到第 0 行、平均行高 60 */
const FAILED = { index: 3, highestMeasuredFrameIndex: 0, averageItemLength: 60 };

describe('useLocateCurrent：定位到未渲染的行', () => {
    let list: {
        scrollToIndex: jest.Mock;
        scrollToOffset: jest.Mock;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        list = {
            scrollToIndex: jest.fn(),
            scrollToOffset: jest.fn(),
        };
    });

    afterEach(() => {
        act(() => {
            jest.runOnlyPendingTimers();
        });
        jest.useRealTimers();
        handle = null;
    });

    it('listProps 里带 onScrollToIndexFailed（否则列表定位失败时无人处理）', () => {
        const renderer = mount(list);

        expect(typeof handle!.listProps.onScrollToIndexFailed).toBe('function');

        act(() => {
            renderer.unmount();
        });
    });

    it('失败时：先滚到已测量的最远处，稍后再定位到目标行', () => {
        const renderer = mount(list);

        act(() => {
            handle!.listProps.onScrollToIndexFailed(FAILED);
        });
        // 第一步：立刻滚到「平均行高 × 已测量到的最远下标」，让后面的行渲染出来
        expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
        expect(list.scrollToOffset).toHaveBeenCalledWith({
            offset: 60 * 0,
            animated: false,
        });
        expect(list.scrollToIndex).not.toHaveBeenCalled();

        // 第二步：等目标行布局完成后，再定位一次，并保持「居中落位」的约定
        act(() => {
            jest.advanceTimersByTime(200);
        });
        expect(list.scrollToIndex).toHaveBeenCalledTimes(1);
        expect(list.scrollToIndex).toHaveBeenCalledWith({
            index: 3,
            animated: false,
            viewPosition: 0.5,
        });

        act(() => {
            renderer.unmount();
        });
    });

    it('最远处不是开头时：按平均行高算出偏移', () => {
        const renderer = mount(list);

        act(() => {
            handle!.listProps.onScrollToIndexFailed({
                index: 300,
                highestMeasuredFrameIndex: 12,
                averageItemLength: 56,
            });
        });

        expect(list.scrollToOffset).toHaveBeenCalledWith({
            offset: 56 * 12,
            animated: false,
        });

        act(() => {
            renderer.unmount();
        });
    });

    it('点定位本身照常调用 scrollToIndex（失败兜底由列表回调触发，不改变点击行为）', () => {
        const renderer = mount(list);

        locate(renderer);

        expect(list.scrollToIndex).toHaveBeenCalledTimes(1);
        expect(list.scrollToIndex).toHaveBeenCalledWith({
            index: 2,
            animated: false,
            viewPosition: 0.5,
        });
        expect(list.scrollToOffset).not.toHaveBeenCalled();

        act(() => {
            renderer.unmount();
        });
    });

    it('重试时列表已卸载：不再调用', () => {
        const renderer = mount(list);

        act(() => {
            handle!.listProps.onScrollToIndexFailed(FAILED);
        });
        act(() => {
            renderer.unmount();
        });
        list.scrollToIndex.mockClear();

        act(() => {
            jest.advanceTimersByTime(200);
        });

        // 钩子已卸载，listRef.current 为 null：静默跳过，不抛错
        expect(list.scrollToIndex).not.toHaveBeenCalled();
    });
});

