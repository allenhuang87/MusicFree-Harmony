import { Platform } from 'react-native';

import { Section } from '@/components/ui/Section';
import { useT } from '@/i18n';

import { SwitchRow } from './SettingRows';

import type { ReactElement } from 'react';

/**
 * 车机与蓝牙分区：在车机 / 蓝牙设备上显示歌词
 * 依赖媒体会话（Android 的 MediaSession / HarmonyOS 的 AVSession），iOS 整块不渲染
 */
export function CarSection(): ReactElement | null {
    const t = useT();
    // RN 的类型定义只列了官方平台，鸿蒙由 RNOH 在运行时设置，故先转成 string 再比较
    if (Platform.OS !== 'android' && (Platform.OS as string) !== 'harmony') {
        return null;
    }
    return (
        <Section title={t('settings.car.section')}>
            <SwitchRow
                configKey="sessionLyric.enabled"
                label={t('settings.car.showLyric')}
                description={t('settings.car.showLyricHint')}
            />
        </Section>
    );
}
