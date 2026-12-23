/**
 * 图片图元
 * 鸿蒙版：改用 RN 自带的 Image（expo-image 无鸿蒙移植版）。对外属性与原封装保持一致，调用方不变。
 * 与 expo-image 的差异：
 * - 缓存：RN Image 只有内存缓存，没有磁盘缓存；封面等大图的流量会随应用重启重新产生
 * - 占位：placeholder 只支持本地图 / require，不支持 blurhash
 * - 淡入：由这里的 Animated 实现（对应 expo-image 的 transition）
 * 展示原语、主题无关；尺寸由调用方经 style 决定（如 markdown 图片撑满正文宽）
 */
import { useCallback, useRef } from 'react';
import {
    Animated,
    Image as RNImage,
    StyleSheet,
    type ImageErrorEventData,
    type ImageLoadEventData,
    type ImageResizeMode,
    type ImageStyle,
    type NativeSyntheticEvent,
    type StyleProp,
    type ViewProps,
} from 'react-native';

import { duration } from '@/design';

/** 加载成功事件：与 expo-image 的 onLoad 同形（RN 的原生事件把尺寸放在 nativeEvent.source，由本组件转换） */
interface ImageLoadEvent {
    source: { width: number; height: number; uri?: string };
}

/** 远端 uri 字符串 / require(...) 本地资源 / RN ImageSource */
type ImageSource = string | number | { uri: string };

interface ImageProps {
    /** 远端 uri 字符串 / require(...) 本地资源 / ImageSource */
    source: ImageSource;
    style?: StyleProp<ImageStyle>;
    /** 缩放方式，默认 cover */
    contentFit?: 'cover' | 'contain' | 'fill' | 'scale-down';
    /** 加载中显示的占位图（本地图或 require）；鸿蒙版不支持 blurhash */
    placeholder?: number | { uri: string };
    /** 高斯模糊半径（如沉浸页封面氛围底） */
    blurRadius?: number;
    /** 淡入过渡时长 ms，默认 duration.fast；传 0 = 即时（缓存图不闪占位） */
    transition?: number;
    /** 无障碍描述（如 markdown alt）；缺省则视为装饰图、不入无障碍树 */
    accessibilityLabel?: string;
    /** 加载失败回调 */
    onError?: (event: NativeSyntheticEvent<ImageErrorEventData>) => void;
/** 加载成功回调；source 为图片的原始尺寸，供调用方算纵横比 */
    onLoad?: (event: ImageLoadEvent) => void;
    /** 触摸命中行为（如 absolute 封面盖列表时传 none，让滚动手势透传到下方列表） */
    pointerEvents?: ViewProps['pointerEvents'];
}

const RESIZE_MODE: Record<
    NonNullable<ImageProps['contentFit']>,
    ImageResizeMode
> = {
    cover: 'cover',
    contain: 'contain',
    fill: 'stretch',
    // RN 的 ImageResizeMode 没有 scale-down；按语义最接近的 contain 处理
    'scale-down': 'contain',
};

const styles = StyleSheet.create({
    // 四边贴 0 即铺满父容器（父容器由调用方的 style 定尺寸）
    fill: StyleSheet.absoluteFill,
});

/**
 * 把图片地址统一整理成对象形式 { uri }。
 *
 * 鸿蒙版的 Image 组件只接受对象形式的网络地址：传入纯字符串时，地址在交给原生之前就会变成空对象
 * （原生侧收到 [{}]），系统图片组件随之报「参数错误」，图片不显示，且没有任何提示。
 * 安卓 / iOS 上字符串可以正常使用，所以这个问题只在鸿蒙上出现。
 */
function normalizeSource(source: ImageSource): { uri: string } | number {
    if (typeof source === 'string') {
        return { uri: source };
    }
    return source;
}

/** 图片图元 */
export function Image({
    source,
    style,
    contentFit = 'cover',
    placeholder,
    blurRadius,
    transition = duration.fast,
    accessibilityLabel,
    onError,
    onLoad,
    pointerEvents,
}: ImageProps) {
    // 空/纯空白 alt（如 markdown ![](url)）归为装饰图，不进无障碍树
    const label = accessibilityLabel?.trim() || undefined;
    const fade = useRef(new Animated.Value(transition > 0 ? 0 : 1)).current;

    const handleLoad = useCallback(
        (event: NativeSyntheticEvent<ImageLoadEventData>) => {
            if (transition > 0) {
                Animated.timing(fade, {
                    toValue: 1,
                    duration: transition,
                    useNativeDriver: true,
                }).start();
            }
            onLoad?.({
                source: {
                    width: event.nativeEvent.source?.width ?? 0,
                    height: event.nativeEvent.source?.height ?? 0,
                    uri: event.nativeEvent.source?.uri,
                },
            });
        },
        [fade, onLoad, transition],
    );

    return (
        <Animated.View
            style={style}
            pointerEvents={pointerEvents}
            accessible={label != null}
            accessibilityLabel={label}
            accessibilityRole={label != null ? 'image' : undefined}
        >
            {placeholder != null ? (
                <RNImage
                    source={placeholder}
                    style={styles.fill}
                    resizeMode={RESIZE_MODE[contentFit]}
                />
            ) : null}
            <Animated.Image
                source={normalizeSource(source)}
                style={[styles.fill, { opacity: fade }]}
                resizeMode={RESIZE_MODE[contentFit]}
                blurRadius={blurRadius}
                onLoad={handleLoad}
                onError={onError}
            />
        </Animated.View>
    );
}
