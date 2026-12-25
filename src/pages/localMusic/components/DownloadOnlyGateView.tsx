import { useEffect, useRef } from 'react';
import { useNavigation } from '@react-navigation/native';
import {
    AccessibilityInfo,
    ScrollView,
    StyleSheet,
    View,
} from 'react-native';
import type { ViewInstance } from '@/types/instance';

import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

/**
 * 鸿蒙的本地音乐无库态：这里不能扫描设备上其余目录的音乐，曲库里的歌曲都来自下载。
 * 不显示扫描控制台（「开始扫描」点了没有反应），改为说明歌曲从哪来，并引导去找歌。
 * 版式沿用扫描控制台（ScanGateView），只换文案与主按钮，使同一页面在两种状态下观感一致
 */
export function DownloadOnlyGateView() {
    const t = useT();
    const colors = useColors();
    const navigation = useNavigation();
    const titleRef = useRef<ViewInstance>(null);
    // 进入时把读屏焦点落到标题；用 Fabric-aware 的 HostInstance API（读屏未开时无副作用）
    useEffect(() => {
        const node = titleRef.current;
        if (node) {
            AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
        }
    }, []);
    return (
        <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
        >
            <View
                style={[
                    styles.iconWrap,
                    { backgroundColor: colors.surfaceVariant },
                ]}
            >
                <Icon name="disc-3" size="3xl" color="text" />
            </View>
            <View ref={titleRef} accessible accessibilityRole="header">
                <Text size="xl" weight="bold" style={styles.title}>
                    {t('localMusic.downloadOnly.title')}
                </Text>
            </View>
            <Text
                size="md"
                color="textSecondary"
                lineHeight="normal"
                style={styles.description}
            >
                {t('localMusic.downloadOnly.description')}
            </Text>
            <View style={styles.actions}>
                <Button
                    onPress={() => navigation.navigate('SearchPage')}
                    accessibilityLabel={t(
                        'localMusic.downloadOnly.a11y.goSearch',
                    )}
                >
                    {t('localMusic.downloadOnly.goSearch')}
                </Button>
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    content: {
        flexGrow: 1,
        alignItems: 'center',
        paddingHorizontal: space.xl,
        paddingTop: space['3xl'],
        paddingBottom: space.xl,
    },
    // 圆形承托尺寸为组件专属几何字面量（图标视觉焦点，非语义 token 尺度）
    iconWrap: {
        marginTop: space.xl,
        width: 96,
        height: 96,
        borderRadius: radius.full,
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        marginTop: space.xl,
        textAlign: 'center',
    },
    description: {
        marginTop: space.sm,
        maxWidth: 300,
        textAlign: 'center',
    },
    actions: {
        marginTop: space['2xl'],
        alignSelf: 'stretch',
    },
});
