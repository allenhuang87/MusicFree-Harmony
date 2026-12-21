/**
 * 网络归类（鸿蒙版）
 *
 * 只回答一件事——**当前连接要不要花流量**。这是「仅 Wi-Fi 下载」这类计费策略唯一需要
 * 问系统的事实；要不要因此拦下任务属于业务决策，由调用方（`core`）判断
 *
 * 上游用 `@react-native-community/netinfo`；该库没有鸿蒙移植版（原生模块缺失会在求值期抛错），
 * 故这里改为：查询走 NativeSystem 原生模块的同步方法，订阅用轮询实现。
 * 应用对这个状态只有计费层面的要求，秒级轮询完全够用。
 */
import NativeSystem from '@/native/specs/NativeSystem';

/**
 * 网络归类
 * `unknown` 是**独立一档**，不能并进 `nonCellular`：系统说「判不出来」不等于说「不是蜂窝」，
 * 两者混同会让默认关闭的流量闸门在判不出网络时放行，用户的流量就这么花掉了
 */
export type NetworkClass = 'cellular' | 'nonCellular' | 'unknown';

/** NativeSystem.getNetworkBearerType 的约定返回值 */
const BEARER_CELLULAR = 0;
const NO_NETWORK = -1;
const UNKNOWN_NETWORK = -2;

/** 轮询间隔：网络类型的变化无需即时感知 */
const POLL_INTERVAL_MS = 2000;

/** 当前网络归类 */
export async function getNetworkClass(): Promise<NetworkClass> {
    return readNetworkClass();
}

/**
 * 订阅网络归类变化，返回退订函数
 * 订阅后不久会先回报一次当前值（与 netinfo 的既有行为一致），故不必另外读一遍
 */
export function onNetworkClassChange(
    listener: (network: NetworkClass) => void,
): () => void {
    let last = readNetworkClass();
    // 先回报一次当前值；延后一拍，避免在调用方的订阅代码还没返回时就回调
    const initial = setTimeout(() => listener(last), 0);
    const timer = setInterval(() => {
        const next = readNetworkClass();
        if (next !== last) {
            last = next;
            listener(next);
        }
    }, POLL_INTERVAL_MS);
    return () => {
        clearTimeout(initial);
        clearInterval(timer);
    };
}

function readNetworkClass(): NetworkClass {
    const bearerType = NativeSystem.getNetworkBearerType();
    if (bearerType === BEARER_CELLULAR) return 'cellular';
    if (bearerType === UNKNOWN_NETWORK) return 'unknown';
    // 无连接（-1）归入不花流量：它不是计费问题，交给传输自己失败即可
    return 'nonCellular';
}
