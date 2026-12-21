/**
 * 启动装配失败的展示页。
 *
 * `bootstrap()` 的第一步是同步装配容器：按依赖顺序 provide 各个 core 单例。若其中任何一个构造函数
 * 抛出异常，装配就在中途断掉——此后尚未 provide 的单例都是 undefined。此时若仍渲染正常的应用，
 * 界面看起来能打开，但会在用户操作时以「cannot read property 'xxx' of undefined」这类与根因无关的
 * 报错失败，真正的异常反而被掩盖。
 *
 * 所以装配失败时不渲染主应用，改为渲染本页：把真实错误连同调用栈完整显示出来。
 * 本页只用 RN 原生组件、写死颜色，不依赖主题 / i18n / 设计系统（它们可能正是装配失败的原因）。
 */
import { Component } from 'react';
import { ScrollView, Text, View } from 'react-native';

interface StartupFailureProps {
    error: unknown;
}

const COLORS = {
    background: '#1a1a1a',
    text: '#f5f5f5',
    muted: '#a3a3a3',
    surface: '#2b2b2b',
    accent: '#ff8a80',
} as const;

function toError(thrown: unknown): Error {
    if (thrown instanceof Error) {
        return thrown;
    }
    try {
        return new Error(typeof thrown === 'string' ? thrown : JSON.stringify(thrown));
    } catch {
        return new Error(String(thrown));
    }
}

export class StartupFailure extends Component<StartupFailureProps> {
    override render() {
        const error = toError(this.props.error);
        return (
            <View style={{ flex: 1, backgroundColor: COLORS.background }}>
                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={{ padding: 24, paddingTop: 72, paddingBottom: 48 }}
                >
                    <Text style={{ color: COLORS.text, fontSize: 20, fontWeight: '700' }}>
                        应用启动失败
                    </Text>
                    <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>
                        初始化应用的核心模块时出错。下面的信息用于定位问题。
                    </Text>

                    <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 24, marginBottom: 6 }}>
                        错误
                    </Text>
                    <View
                        style={{
                            backgroundColor: COLORS.surface,
                            borderRadius: 8,
                            padding: 12,
                        }}
                    >
                        <Text
                            style={{ color: COLORS.accent, fontSize: 14, fontWeight: '600' }}
                            selectable
                        >
                            {error.name}: {error.message}
                        </Text>
                    </View>

                    <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 24, marginBottom: 6 }}>
                        调用栈（长按可选中复制）
                    </Text>
                    <Text
                        style={{ color: COLORS.muted, fontSize: 12, fontFamily: 'monospace' }}
                        selectable
                    >
                        {error.stack ?? '（无调用栈信息）'}
                    </Text>
                </ScrollView>
            </View>
        );
    }
}
