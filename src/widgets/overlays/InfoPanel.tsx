import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { definePanel, showToast } from '@/components/overlay';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Markdown } from '@/components/ui/Markdown';
import { Text } from '@/components/ui/Text';
import { layout, space } from '@/design';
import { useOrientation } from '@/hooks/useOrientation';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';

/** 面板入参：标题与正文（正文为 Markdown，可含加粗与列表） */
export interface InfoPanelInput {
    title: string;
    body: string;
}

/**
 * 纯文字说明面板：一个标题、一段可滚动的正文，没有别的
 *
 * 鸿蒙版「关于」页的「开发者的话」与「开源与移植说明」用它：两者的正文随版本不同，
 * 由调用方传入。安卓版的两个面板带有原作者的二维码与逐字原文，结构不同，不共用本组件。
 */
function InfoPanelView({
    close,
    payload,
}: OverlayProps<InfoPanelInput, void>) {
    const t = useT();
    const landscape = useOrientation() === 'landscape';

    const openLink = (url: string) => {
        Linking.openURL(url).catch(() => {
            showToast(t('feedback.openLinkFailed'), { type: 'error' });
        });
    };

    return (
        <View style={landscape ? styles.fill : undefined}>
            <View style={styles.header}>
                <Text
                    size="lg"
                    weight="bold"
                    numberOfLines={1}
                    accessibilityRole="header"
                    style={styles.title}
                >
                    {payload.title}
                </Text>
                <IconButton
                    icon="x"
                    tone="textSecondary"
                    onPress={() => close()}
                    accessibilityLabel={t('common.close')}
                />
            </View>
            <ScrollView
                style={landscape ? styles.fill : styles.scrollShrink}
                contentContainerStyle={styles.body}
            >
                <Markdown
                    source={payload.body}
                    onOpenLink={openLink}
                    linkAccessibilityHint={t('about.a11y.externalLinkHint')}
                />
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    fill: {
        flex: 1,
    },
    // 高度归 Panel 壳管（已限到窗口八成并含底部安全区）；这里只声明空间不够时可被压缩，
    // 否则会溢出被壳裁掉，底部内容既看不见也滚不到
    scrollShrink: {
        flexShrink: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: layout.screenGutter,
        // 右端是贴边关闭按钮，外推后图标本体落回内容线
        paddingRight: iconButtonEdgeInset(layout.screenGutter),
        marginBottom: space.sm,
    },
    title: {
        flex: 1,
        marginRight: space.sm,
    },
    body: {
        paddingHorizontal: layout.screenGutter,
        paddingBottom: space.xl,
    },
});

/** 打开一个纯文字说明面板 */
export const showInfoPanel = definePanel(InfoPanelView);
