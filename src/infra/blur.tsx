/**
 * 毛玻璃效果（鸿蒙替代实现）
 * expo-blur 在鸿蒙上没有移植版。这里提供同名的两个组件，调用方只改导入来源：
 * - BlurTargetView：退化为普通容器（不再采集背景供模糊）
 * - BlurView：退化为半透明遮罩，保留「压暗 / 提亮背景、突出前景」的作用，只是没有模糊
 */
import { StyleSheet, View } from 'react-native';

import type { ComponentPropsWithRef, ReactElement } from 'react';

/** 含 ref：调用方以 ref 拿到底层 View 的实例，供遮罩定位 */
type ViewProps = ComponentPropsWithRef<typeof View>;

/** 对应 expo-blur 的 BlurTargetView；全部属性（含 ref）原样透传到底层 View */
export function BlurTargetView(props: ViewProps): ReactElement {
    return <View {...props} />;
}

interface BlurViewProps extends ViewProps {
    /** 保留以兼容调用方传参；鸿蒙上无模糊效果，忽略 */
    blurTarget?: unknown;
    blurMethod?: string;
    intensity?: number;
    /** 深色遮罩（默认）或浅色遮罩 */
    tint?: 'light' | 'dark' | 'default';
}

const styles = StyleSheet.create({
    dark: {
        backgroundColor: 'rgba(0, 0, 0, 0.72)',
    },
    light: {
        backgroundColor: 'rgba(255, 255, 255, 0.78)',
    },
});

/** 对应 expo-blur 的 BlurView；鸿蒙上为半透明遮罩 */
export function BlurView({
    blurTarget: _blurTarget,
    blurMethod: _blurMethod,
    intensity: _intensity,
    tint = 'default',
    style,
    ...rest
}: BlurViewProps): ReactElement {
    return (
        <View
            {...rest}
            style={[tint === 'light' ? styles.light : styles.dark, style]}
        />
    );
}
