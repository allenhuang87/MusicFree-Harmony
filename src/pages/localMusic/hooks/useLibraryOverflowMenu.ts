import { useSetAtom } from 'jotai';
import { useCallback } from 'react';

import {
    localMusic,
    useLocalMusicList,
    useScanStatus,
} from '@/core/localMusic';
import { os } from '@/infra/device';
import { useT } from '@/i18n';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import { rescanRequestedAtom } from '../store';

/**
 * 有库列表态的 AppBar 更多菜单：重新扫描 + 清空本地音乐库（危险、二次确认）
 * 仅有库且非扫描中才返回菜单动作；其余态返回 undefined，AppBar 据此不渲染 ⋮
 */
export function useLibraryOverflowMenu(): { onPress: () => void } | undefined {
    const t = useT();
    const musicList = useLocalMusicList();
    const status = useScanStatus();
    const setRescanRequested = useSetAtom(rescanRequestedAtom);
    const hasLibrary = musicList.length > 0;
    const scanning = status === 'enumerating' || status === 'scanning';
    const count = musicList.length;

    const confirmClear = useCallback(() => {
        showConfirmDialog({
            title: t('localMusic.menu.clearConfirm.title'),
            message: t('localMusic.menu.clearConfirm.message', { count }),
            confirmText: t('localMusic.menu.clearLibrary'),
            danger: true,
        })
            .then(ok => {
                if (ok) {
                    localMusic.clearLibrary();
                }
            })
            .catch(() => {});
    }, [t, count]);

    const openMenu = useCallback(() => {
        showActionSheetPanel({
            items: [
                // 鸿蒙：系统不允许应用列出所选文件夹的内容，没有可「重新扫描」的目录。
                // 改为「添加歌曲」——启动扫描后由原生打开系统文件选择器，用户选定文件后加入曲库；
                // 在选择器里全选即批量添加，只选几首即部分添加
                ...(os === 'harmony'
                    ? [
                          {
                              icon: 'folder-open' as const,
                              label: t('localMusic.menu.addSongs'),
                              onPress: () => localMusic.startScan(),
                          },
                      ]
                    : [
                          {
                              icon: 'refresh-cw' as const,
                              label: t('localMusic.scan.rescan'),
                              // 置重扫请求 → 扫描控制台重扫态（不立即扫描，用户在控制台确认范围后再开始）
                              onPress: () => setRescanRequested(true),
                          },
                      ]),
                {
                    icon: 'trash-2',
                    label: t('localMusic.menu.clearLibrary'),
                    danger: true,
                    separatorBefore: true,
                    onPress: confirmClear,
                },
            ],
        });
    }, [t, confirmClear, setRescanRequested]);

    if (!hasLibrary || scanning) {
        return undefined;
    }
    return { onPress: openMenu };
}
