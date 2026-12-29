/**
 * FlashList 的鸿蒙替代实现：基于 React Native 自带的 FlatList。
 *
 * 为什么需要它：@shopify/flash-list 的鸿蒙移植版依赖 RNOH 运行时中已不存在的内部模块
 * （RNOHCorePackage/components/RNScrollView），无法与 RNOH 0.82 一起编译，且所有已发布版本均如此。
 *
 * 对外接口与上游使用的 FlashList v1 保持一致（FlashList / FlashListProps / FlashListRef / ViewToken），
 * 业务代码只需把导入来源从 '@shopify/flash-list' 换成这里，调用方式不变。
 *
 * 与 FlashList 的行为差异：
 * - FlatList 不做回收复用；作为替代，这里给 FlatList 收紧了渲染窗口（见下方 windowSize 等默认值），
 *   以减少长列表挂载的行数与内存占用
 * - FlashList 专有的属性（estimatedItemSize、getItemType、overrideItemLayout、drawDistance 等）
 *   被接受但不起作用；
 * - onLoad 在列表首次布局后触发一次，elapsedTimeInMs 为自挂载起的时长。
 */
import React, { useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { FlatList, type FlatListProps, type StyleProp, type ViewStyle } from 'react-native';

/** 可见性回调中的一项。与 FlashList v1 的 ViewToken 一致，另带可选泛型以兼容 v2 的写法 `ViewToken<T>` */
export interface ViewToken<T = any> {
    item: T;
    key: string;
    index: number | null;
    isViewable: boolean;
}

export interface FlashListProps<TItem> extends Omit<FlatListProps<TItem>, 'renderItem'> {
    renderItem: FlatListProps<TItem>['renderItem'];
    data: ReadonlyArray<TItem> | null | undefined;

    // ---- 以下为 FlashList 专有属性：接受，但不生效 ----
    /** 不生效。FlatList 自行测量每一项的高度 */
    estimatedItemSize?: number;
    /** 不生效。FlatList 以 keyExtractor 的返回值区分各项 */
    getItemType?: (item: TItem, index: number, extraData?: unknown) => string | number | undefined;
    /** 不生效。FlatList 按实际测量结果布局 */
    overrideItemLayout?: (
        layout: { span?: number; size?: number },
        item: TItem,
        index: number,
        maxColumns: number,
        extraData?: unknown,
    ) => void;
    /** 不生效 */
    drawDistance?: number;
    /** 不生效 */
    estimatedFirstItemOffset?: number;
    /** 不生效 */
    estimatedListSize?: { height: number; width: number };
    /** 不生效 */
    onBlankArea?: (event: unknown) => void;
    /** 不生效 */
    overrideProps?: object;
    /** 不生效 */
    disableHorizontalListHeightMeasurement?: boolean;
    /** 不生效 */
    disableAutoLayout?: boolean;
    /** 不生效 */
    ListFooterComponentStyle?: StyleProp<ViewStyle>;
    /** 不生效 */
    ListHeaderComponentStyle?: StyleProp<ViewStyle>;

    /** 列表首次布局完成后触发一次 */
    onLoad?: (info: { elapsedTimeInMs: number }) => void;
}

/** 列表实例：与 FlatList 相同（scrollToIndex、scrollToOffset、recordInteraction 等） */
export type FlashListRef<TItem> = FlatList<TItem>;

function FlashListComponent<TItem>(
    props: FlashListProps<TItem>,
    ref: React.Ref<FlashListRef<TItem>>,
): React.ReactElement {
    const {
        renderItem,
        onLoad,
        // 不传给 FlatList 的 FlashList 专有属性
        estimatedItemSize: _estimatedItemSize,
        getItemType: _getItemType,
        overrideItemLayout: _overrideItemLayout,
        drawDistance: _drawDistance,
        estimatedFirstItemOffset: _estimatedFirstItemOffset,
        estimatedListSize: _estimatedListSize,
        onBlankArea: _onBlankArea,
        overrideProps: _overrideProps,
        disableHorizontalListHeightMeasurement: _disableHorizontalListHeightMeasurement,
        disableAutoLayout: _disableAutoLayout,
        ListFooterComponentStyle: _listFooterComponentStyle,
        ListHeaderComponentStyle: _listHeaderComponentStyle,
        ...rest
    } = props;
    const listRef = useRef<FlatList<TItem>>(null);

    useImperativeHandle(ref, () => listRef.current as FlashListRef<TItem>, []);

    // onLoad：列表完成首次布局后触发一次
    const mountedAt = useRef(Date.now());
    const onLoadRef = useRef(onLoad);
    onLoadRef.current = onLoad;
    const loadEventFired = useRef(false);

    const handleLayout = useCallback(() => {
        if (loadEventFired.current) {
            return;
        }
        loadEventFired.current = true;
        onLoadRef.current?.({ elapsedTimeInMs: Date.now() - mountedAt.current });
    }, []);

    // 卸载后不再触发（布局回调可能在卸载之后才到达）
    useEffect(() => {
        return () => {
            onLoadRef.current = undefined;
        };
    }, []);

    // FlatList 的调优参数。FlashList 靠回收复用解决这些问题，FlatList 只能靠收紧渲染窗口：
    // - windowSize 默认 21（视口高度的 21 倍），一首 60 行的歌单会把视口外十几屏的行全部挂载，
    //   既占内存又拖慢首帧；收到 7 仍保留足够的预渲染余量，快速滑动不会露出空白
    // - removeClippedSubviews：把滚出屏幕的行从原生视图树里摘掉，长列表的内存明显下降
    // 业务页面显式传入的值优先（...rest 排在后面）
    return (
        <FlatList<TItem>
            windowSize={7}
            maxToRenderPerBatch={8}
            removeClippedSubviews
            {...rest}
            ref={listRef}
            renderItem={renderItem}
            onLayout={event => {
                handleLayout();
                rest.onLayout?.(event);
            }}
        />
    );
}

export const FlashList = React.forwardRef(FlashListComponent) as <TItem>(
    props: FlashListProps<TItem> & { ref?: React.Ref<FlashListRef<TItem>> },
) => React.ReactElement;
