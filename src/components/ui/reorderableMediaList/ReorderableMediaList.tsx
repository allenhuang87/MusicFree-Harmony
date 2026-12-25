/**
 * ReorderableMediaList（鸿蒙版）
 * 接口与 Skia 自绘版完全一致（见 types.ts），调用方不变；内部改用普通组件渲染：
 * 行用 ListItem 画（与应用其他列表同一视觉），拖拽 / 多选用 RNGH 2.14 的对象式手势。
 *
 * 与 Skia 版的差异：
 * - 不是「固定 slot 池自绘」的虚拟化，而是按可视窗口渲染（首屏外留几行缓冲），超长列表滚动开销略高
 * - 没有「落定握手」：松手后立即按目标顺序提交预览，父级回写数据后自然对齐
 * - 让位动画由 Reanimated 逐行驱动（拖拽中每行按是否被跨越直接位移，不做缓动，避免反复重启动画）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Checkbox } from '@/components/ui/Checkbox';
import { Icon } from '@/components/ui/Icon';
import { ListItem } from '@/components/ui/ListItem';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';

import type { MediaRowContent, ReorderableMediaListProps } from './types';
import type { ReactElement } from 'react';

/** 固定行高，与 Skia 版一致 */
export const ROW_HEIGHT = 64;
/** 首屏外上下各多渲染的行数 */
const OVERSCAN = 6;
/** 按住把手多久开始拖拽（ms） */
const DRAG_ACTIVATE_MS = 150;
/** 行短按的位移上限（超过即不算点按） */
const TAP_MAX_DISTANCE = 10;

interface RowModel {
    key: string;
    content: MediaRowContent;
}

export function ReorderableMediaList<T>({
    data,
    keyExtractor,
    getItemContent,
    showPosition = false,
    onReorder,
    onDragStart,
    onDragEnd,
    dragEnabled = true,
    selectable = false,
    selectedKeys,
    onToggleSelect,
    ListEmptyComponent,
    style,
}: ReorderableMediaListProps<T>) {
    const rows = useMemo<RowModel[]>(
        () =>
            data.map(item => ({
                key: keyExtractor(item),
                content: getItemContent(item),
            })),
        [data, keyExtractor, getItemContent],
    );

    /** 当前呈现顺序：无拖拽时即 rows；拖拽中按预览顺序排列 */
    const [order, setOrder] = useState<RowModel[]>(rows);
    useEffect(() => {
        setOrder(rows);
    }, [rows]);

    /** 正在拖拽的行的 key；null = 未在拖拽 */
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    /** 拖拽行的原始行号；< 0 = 未在拖拽 */
    const dragFromRef = useRef(-1);
    const dragKeyRef = useRef('');
    const [viewport, setViewport] = useState({ height: 0, scrollTop: 0 });
    // 手势回调里读不到最新的 state，滚动位置另存一份到 ref
    const scrollTopRef = useRef(0);

    /** 拖拽行相对其原位的位移（跟手） */
    const dragOffset = useSharedValue(0);
    /** 落点行号：拖拽过程中实时更新，其余行据此让位 */
    const hoverIndex = useSharedValue(-1);

    // 回调经 ref 取最新值：手势对象只建一次
    const callbacksRef = useRef({
        onReorder,
        onDragStart,
        onDragEnd,
        onToggleSelect,
    });
    callbacksRef.current = {
        onReorder,
        onDragStart,
        onDragEnd,
        onToggleSelect,
    };
    const rowsRef = useRef(rows);
    rowsRef.current = rows;

    const beginDrag = useCallback(
        (index: number) => {
            const row = rowsRef.current[index];
            if (!row) {
                return;
            }
            dragFromRef.current = index;
            dragKeyRef.current = row.key;
            hoverIndex.value = index;
            dragOffset.value = 0;
            setDraggingKey(row.key);
            callbacksRef.current.onDragStart?.(row.key);
        },
        [dragOffset, hoverIndex],
    );

    const endDrag = useCallback(
        (commit: boolean) => {
            const key = dragKeyRef.current;
            const from = dragFromRef.current;
            const to = hoverIndex.value;
            dragFromRef.current = -1;
            dragKeyRef.current = '';
            setDraggingKey(null);
            if (key) {
                callbacksRef.current.onDragEnd?.();
            }
            if (!commit || !key || from < 0 || to < 0 || from === to) {
                setOrder(rowsRef.current);
                return;
            }
            // 立即按目标顺序预览；父级回写数据后 rows 变化会再次对齐
            const next = [...rowsRef.current];
            const [moved] = next.splice(from, 1);
            if (moved) {
                next.splice(to, 0, moved);
                setOrder(next);
            }
            callbacksRef.current.onReorder({ key, from, to });
        },
        [hoverIndex],
    );

    /** 起手位置所在的行号（超出内容区返回 -1） */
    const rowIndexAt = useCallback((y: number): number => {
        const index = Math.floor((y + scrollTopRef.current) / ROW_HEIGHT);
        return index >= 0 && index < rowsRef.current.length ? index : -1;
    }, []);

    /**
     * 按下时的触点（相对列表视口）。记在共享值里：按下与抬起是两次不同的回调，
     * 且抬起时手指已离开屏幕、事件里拿不到它的位置，只能用按下时记下的坐标定位行
     */
    const tapOrigin = useSharedValue({ x: 0, y: 0 });
    /**
     * 本次按压已被处理（已切换选中，或已判定不是点按）。原始触摸与手势库判定两条路径共用，
     * 保证同一次按压最多切换一次——否则两条都触发会切两次、等于没切
     */
    const tapHandled = useSharedValue(true);

    /**
     * 定位并切换触点所在行的选中。在 JS 线程执行：定位行要读滚动位置（scrollTopRef），
     * 它是 JS 侧的普通对象，UI 线程的手势回调里读不到最新值
     */
    const selectRowAt = useCallback((y: number) => {
        const row = rowsRef.current[rowIndexAt(y)];
        if (row) {
            callbacksRef.current.onToggleSelect?.(row.key);
        }
    }, [rowIndexAt]);

    // 把手拖拽：长按后开始，跟手位移，松手提交
    const panGesture = useMemo(
        () =>
            Gesture.Pan()
                .enabled(dragEnabled)
                .activateAfterLongPress(DRAG_ACTIVATE_MS)
                .onBegin(e => {
                    const index = rowIndexAt(e.y);
                    if (index >= 0) {
                        scheduleOnRN(beginDrag, index);
                    }
                })
                .onUpdate(e => {
                    if (dragFromRef.current < 0) {
                        return;
                    }
                    dragOffset.value = e.translationY;
                    const from = dragFromRef.current;
                    const count = rowsRef.current.length;
                    hoverIndex.value = Math.min(
                        Math.max(
                            from + Math.round(e.translationY / ROW_HEIGHT),
                            0,
                        ),
                        count - 1,
                    );
                })
                .onFinalize(() => {
                    scheduleOnRN(endDrag, dragFromRef.current >= 0);
                }),
        [dragEnabled, beginDrag, endDrag, rowIndexAt, dragOffset, hoverIndex],
    );

    /**
     * 整行短按切换选中
     *
     * 点按由自己用原始触摸事件判定（按下记位置 → 抬起时位移仍在阈值内），挂在
     * Gesture.Manual() 上：它只转发触摸、不做任何判定，也不会失败
     *
     * 不能用 Gesture.Tap() 的 onEnd：鸿蒙移植版
     * （@react-native-oh-tpl/react-native-gesture-handler 2.14.16）的 Tap 在真机上不稳定——
     * 手指未移动、按住后抬起，手势仍被中途判失败，onEnd 从不触发，
     * 表现为多选页点行没反应、只有「全选」有用。失败后它也不再转发抬起事件，
     * 故原始触摸回调同样不能挂在 Tap 上
     *
     * 与滚动并存：ScrollView 自己处理滚动。这里只在「按下与抬起位置相近」时才认定为点按，
     * 手指滑离起点即作废（onTouchesMove），不会把滚动误判成选中
     */
    const tapGesture = useMemo(
        () =>
            Gesture.Manual()
                .enabled(selectable)
                .onTouchesDown(e => {
                    const touch = e.allTouches[0];
                    if (touch) {
                        tapOrigin.value = { x: touch.x, y: touch.y };
                        // 初值 true：手指按下前，任何抬起事件都不该触发
                        tapHandled.value = false;
                    }
                })
                .onTouchesMove(e => {
                    if (tapHandled.value) {
                        return;
                    }
                    const touch = e.allTouches[0];
                    if (!touch) {
                        return;
                    }
                    const origin = tapOrigin.value;
                    // 按住期间滑离起点超过阈值 = 滚动列表，不是点按
                    if (
                        Math.abs(touch.x - origin.x) > TAP_MAX_DISTANCE ||
                        Math.abs(touch.y - origin.y) > TAP_MAX_DISTANCE
                    ) {
                        tapHandled.value = true;
                    }
                })
                .onTouchesCancelled(() => {
                    // 系统收回触摸（来电、手势导航等）：不算点按
                    tapHandled.value = true;
                })
                .onTouchesUp(() => {
                    if (tapHandled.value) {
                        return;
                    }
                    tapHandled.value = true;
                    // 抬起时手指已不在 allTouches 里，位置取按下时记下的
                    scheduleOnRN(selectRowAt, tapOrigin.value.y);
                }),
        [selectable, selectRowAt, tapOrigin, tapHandled],
    );

    // 把手拖拽优先于整行点按
    const gesture = useMemo(
        () => Gesture.Exclusive(panGesture, tapGesture),
        [panGesture, tapGesture],
    );

    const onLayout = (event: LayoutChangeEvent) => {
        setViewport(prev => ({ ...prev, height: event.nativeEvent.layout.height }));
    };

    /** 可视窗口：首屏外各留 OVERSCAN 行 */
    const first = Math.max(
        0,
        Math.floor(viewport.scrollTop / ROW_HEIGHT) - OVERSCAN,
    );
    const last = Math.min(
        order.length,
        Math.ceil((viewport.scrollTop + viewport.height) / ROW_HEIGHT) +
            OVERSCAN,
    );
    const visible = order.slice(first, last);

    // 序号与 checkbox 互斥：selectable 时不显示序号
    const effectiveShowPosition = showPosition && !selectable;

    return (
        <View style={[styles.container, style]} onLayout={onLayout}>
            {order.length === 0 ? (
                (ListEmptyComponent ?? null)
            ) : (
                <GestureDetector gesture={gesture}>
                    <Animated.ScrollView
                        style={StyleSheet.absoluteFill}
                        onScroll={e => {
                            const y = e.nativeEvent.contentOffset.y;
                            scrollTopRef.current = y;
                            setViewport(prev => ({ ...prev, scrollTop: y }));
                        }}
                        scrollEventThrottle={16}
                    >
                        <View style={{ height: order.length * ROW_HEIGHT }}>
                            {visible.map((row, i) => {
                                const index = first + i;
                                return (
                                    <Row
                                        key={row.key}
                                        row={row}
                                        index={index}
                                        top={index * ROW_HEIGHT}
                                        dragging={draggingKey === row.key}
                                        dragEnabled={dragEnabled}
                                        showPosition={effectiveShowPosition}
                                        selectable={selectable}
                                        selected={selectedKeys?.has(row.key) ?? false}
                                        dragOffset={dragOffset}
                                        hoverIndex={hoverIndex}
                                        dragFrom={dragFromRef.current}
                                    />
                                );
                            })}
                        </View>
                    </Animated.ScrollView>
                </GestureDetector>
            )}
        </View>
    );
}

interface RowProps {
    row: RowModel;
    index: number;
    top: number;
    dragging: boolean;
    dragEnabled: boolean;
    showPosition: boolean;
    selectable: boolean;
    selected: boolean;
    dragOffset: SharedValue<number>;
    hoverIndex: SharedValue<number>;
    dragFrom: number;
}

function Row({
    row,
    index,
    top,
    dragging,
    dragEnabled,
    showPosition,
    selectable,
    selected,
    dragOffset,
    hoverIndex,
    dragFrom,
}: RowProps): ReactElement {
    /** 被拖拽行越过时让出一行的位置；拖拽行本身不参与让位 */
    const shiftStyle = useAnimatedStyle(() => {
        const hover = hoverIndex.value;
        let shift = 0;
        if (!dragging && dragFrom >= 0 && hover !== dragFrom) {
            if (dragFrom < hover && index > dragFrom && index <= hover) {
                shift = -ROW_HEIGHT;
            } else if (dragFrom > hover && index >= hover && index < dragFrom) {
                shift = ROW_HEIGHT;
            }
        }
        return { transform: [{ translateY: shift }] };
    });
    const dragStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: dragging ? dragOffset.value : 0 }],
        // 拖拽中的行浮在最上层
        zIndex: dragging ? 1 : 0,
        elevation: dragging ? 6 : 0,
    }));

    return (
        <Animated.View style={[styles.row, { top }, shiftStyle]}>
            <Animated.View style={[StyleSheet.absoluteFill, dragStyle]}>
                <ListItem
                    leading={
                        selectable ? (
                            <Checkbox checked={selected} />
                        ) : showPosition ? (
                            <Text size="md" color="textSecondary">
                                {index + 1}
                            </Text>
                        ) : undefined
                    }
                    title={
                        <Text size="lg" numberOfLines={1}>
                            {row.content.title}
                        </Text>
                    }
                    subtitle={
                        row.content.subtitle ? (
                            <Text
                                size="md"
                                color="textSecondary"
                                numberOfLines={1}
                            >
                                {row.content.subtitle}
                            </Text>
                        ) : undefined
                    }
                    trailing={
                        <>
                            {row.content.sourceLabel ? (
                                <Tag label={row.content.sourceLabel} />
                            ) : null}
                            {dragEnabled ? (
                                <View style={styles.handle}>
                                    <Icon name="grip-vertical" color="textSecondary" />
                                </View>
                            ) : null}
                        </>
                    }
                    selected={selected || dragging}
                    // 整行点按（切换选中）由外层 GestureDetector 处理，行自身不响应按压
                    accessibilityLabel={row.content.title}
                />
            </Animated.View>
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    row: {
        position: 'absolute',
        left: 0,
        right: 0,
        height: ROW_HEIGHT,
    },
    handle: {
        paddingHorizontal: 4,
    },
});
