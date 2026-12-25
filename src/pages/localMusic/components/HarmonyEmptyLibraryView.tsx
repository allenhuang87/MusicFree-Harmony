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
import { localMusic } from '@/core/localMusic';
import { radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

/**
 * 鸿蒙的本地音乐无库态。
 *
 * 鸿蒙不允许应用列出文件夹里的内容，因此没有 Android 那样的「扫描设备」：歌曲由用户在系统文件选择器里
 * 选定后加入。这里不显示扫描控制台（它的「开始扫描」在鸿蒙上没有可扫的目录），改为提供两个入口：
 * 「添加歌曲」启动扫描（原生随即打开系统文件选择器，用户可选一首、几首或全选）；
 * 「去找歌」前往搜索页下载。版式沿用扫描控制台（ScanGateView），使同一页面在两种平台上观感一致
 */
export function HarmonyEmptyLibraryView() {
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
                    onPress={() => localMusic.startScan()}
                    accessibilityLabel={t(
                        'localMusic.downloadOnly.a11y.addSongs',
                    )}
                >
                    {t('localMusic.downloadOnly.addSongs')}
                </Button>
                <Button
                    variant="ghost"
                    tone="neutral"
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
        gap: space.sm,
    },
});
