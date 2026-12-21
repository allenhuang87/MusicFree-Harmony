/**
 * @react-native-community/netinfo 在鸿蒙上的替代实现。
 *
 * 该库只有 iOS 与 Android 的原生实现，鸿蒙没有移植版（npm 上也不存在
 * @react-native-oh-tpl/react-native-netinfo）。直接使用时，原生模块 RNCNetInfo 为 null，
 * 库在求值期就会抛错，导致应用启动失败。
 *
 * 本工程自身的网络判断不经过这里，而是走 src/infra/network（基于 NativeSystem 原生模块）。
 * 这里保留与原库相同的调用约定，是为了防止其他三方库引用该包时崩溃：
 * fetch() 回答「无法判断」，addEventListener() 按原库约定先回报一次当前值。
 *
 * 通过 metro.config.js 的 PACKAGE_ALIASES 与 babel.config.js 的 module-resolver 把原包名映射到这里。
 */
import type { EmitterSubscription } from 'react-native';

/** 与原库的 NetInfoStateType 保持一致 */
export enum NetInfoStateType {
    unknown = 'unknown',
    none = 'none',
    cellular = 'cellular',
    wifi = 'wifi',
    bluetooth = 'bluetooth',
    ethernet = 'ethernet',
    vpn = 'vpn',
    other = 'other',
}

export interface NetInfoState {
    type: NetInfoStateType;
    isConnected: boolean | null;
    isInternetReachable: boolean | null;
    details: null;
}

type NetInfoChangeHandler = (state: NetInfoState) => void;

const UNKNOWN_STATE: NetInfoState = {
    type: NetInfoStateType.unknown,
    isConnected: null,
    isInternetReachable: null,
    details: null,
};

const NetInfo = {
    configure(): void {},

    fetch: async (): Promise<NetInfoState> => UNKNOWN_STATE,

    addEventListener(listener: NetInfoChangeHandler): EmitterSubscription {
        listener(UNKNOWN_STATE);
        return { remove: (): void => {} } as EmitterSubscription;
    },

    useNetInfo(): never {
        throw new Error('useNetInfo 在鸿蒙版中未实现');
    },

    addListener(): void {},

    removeListeners(): void {},
};

export default NetInfo;
