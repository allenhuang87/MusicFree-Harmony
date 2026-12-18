/**
 * 屏幕常亮
 * 鸿蒙版改用 react-native-keep-awake 的鸿蒙移植版。移植版只有全局的 activate / deactivate，
 * 没有 Expo 的 tag 概念；这里用引用计数保留「多方各持各的 tag、互不干扰」的语义：
 * 首个 tag 申请时开启常亮，最后一个 tag 释放时才关闭
 */
import KeepAwake from '@react-native-oh-tpl/react-native-keep-awake';

/** 当前持有常亮的 tag */
const holders = new Set<string>();

/** 申请常亮；同一 tag 需配对 release，重复申请同一 tag 无副作用 */
export function acquireKeepAwake(tag: string): void {
    if (holders.has(tag)) {
        return;
    }
    holders.add(tag);
    try {
        KeepAwake.activate();
    } catch (e) {
        holders.delete(tag);
        console.warn('[keepAwake] 申请失败', tag, e);
    }
}

/** 释放该 tag 的常亮；未持有时无副作用 */
export function releaseKeepAwake(tag: string): void {
    if (!holders.has(tag)) {
        return;
    }
    holders.delete(tag);
    if (holders.size === 0) {
        try {
            KeepAwake.deactivate();
        } catch (e) {
            console.warn('[keepAwake] 释放失败', tag, e);
        }
    }
}
