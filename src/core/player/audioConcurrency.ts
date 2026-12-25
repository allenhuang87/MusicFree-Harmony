import type { IConfig } from '@/core/config';
import type { AudioConcurrency } from '@/native/audioEngine';

/**
 * 播放：其他应用出声时的应对方式（配置键 basic.audioConcurrency）
 * 取值与原生桥的 AudioConcurrency 同名同义，这里不另定义类型：
 * - interrupt：被打断时暂停，对方结束后继续播放
 * - duck：降低音量继续播放，对方结束后音量恢复
 * - mix：与其他应用同时播放
 */
const CONCURRENCY_VALUES: readonly AudioConcurrency[] = [
    'interrupt',
    'duck',
    'mix',
];

/**
 * 读取生效的并发模式；未设置或存量值不合法时回默认（被打断）
 */
function readAudioConcurrency(config: IConfig): AudioConcurrency {
    const value = config.get('basic.audioConcurrency');
    return value !== undefined && CONCURRENCY_VALUES.includes(value)
        ? value
        : 'interrupt';
}

/**
 * 把旧版的「允许与其他应用同时播放」开关（basic.notInterrupt）迁到 basic.audioConcurrency。
 *
 * 旧键是布尔值，只能表达两种选择：开 = mix，关 = interrupt。
 *
 * 以「旧键已不存在」作为迁移完成的标记，而不是看新键有没有值——新键有默认值，
 * 读出来永远是其中一个合法值，无法区分「用户设过」与「回落的默认」。
 * 因此用户在新版里已经改过设置时，仍然只做一件事：清除旧键，新键的值保持不动。
 * 中途失败则下次启动重试。
 */
function migrateLegacyConcurrency(config: IConfig): boolean {
    try {
        const legacy = config.getStored('basic.notInterrupt');
        if (legacy === undefined) {
            return true;
        }
        const current = config.getStored('basic.audioConcurrency');
        if (current === undefined) {
            config.set('basic.audioConcurrency', legacy ? 'mix' : 'interrupt');
        }
        config.set('basic.notInterrupt');
        return true;
    } catch {
        return false;
    }
}

export { migrateLegacyConcurrency, readAudioConcurrency };
