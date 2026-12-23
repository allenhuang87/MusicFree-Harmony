/**
 * react-native-gesture-handler 在鸿蒙上的两处运行时适配。
 *
 * 背景：GestureDetector（2.14.1）在子视图挂载后会做一项「视图扁平化」开发期检查，
 * 依赖两个在鸿蒙上不存在的东西：
 *
 * 1. getShadowNodeFromRef —— 原实现从渲染器入口模块上直接取 findHostInstance_DEPRECATED：
 *
 *        require('react-native/Libraries/Renderer/shims/ReactFabric')
 *            .findHostInstance_DEPRECATED
 *
 *    它假设 require 的返回值就是渲染器对象。鸿蒙的打包配置没有启用 Metro 的依赖互操作层，
 *    该模块的导出是 { __esModule: true, default: 渲染器 }，直接取属性得到 undefined。
 *    require 不会抛异常，原实现的 try/catch 兜底不生效；等到挂载时调用才抛出
 *    「TypeError: undefined is not a function」，整个应用被错误边界接住，
 *    显示「应用遇到了问题」。抽屉等依赖手势的组件因此无法使用。
 *    这个函数通过 metro.config.js 的 PACKAGE_ALIASES 映射到 ./getShadowNodeFromRef。
 *
 * 2. global.isFormsStackingContext —— 紧接着被调用的全局函数，鸿蒙的渲染器从不安装它。
 *    仅把上一个函数改为返回 null 还不够，这里会变成「undefined is not a function」。
 *    由 installGestureHandlerShims() 提供一个安全的实现。
 *
 * 这项检查只用于在开发期打印警告，不参与手势的挂接与识别，所以跳过它不影响手势功能。
 */
import { getShadowNodeFromRef } from './getShadowNodeFromRef';

/** 与原检查一致的判定：无法确定时不报告「可能被扁平化」（即视为不会） */
function isFormsStackingContext(): boolean {
    return true;
}

let installed = false;

/**
 * 安装手势库需要的全局函数。幂等；不覆盖已有的实现。
 * 须在首个手势组件渲染之前调用（index.js 的装配阶段）。
 */
export function installGestureHandlerShims(): void {
    if (installed) {
        return;
    }
    installed = true;
    const g = globalThis as typeof globalThis & {
        isFormsStackingContext?: (node: unknown) => boolean;
    };
    if (typeof g.isFormsStackingContext !== 'function') {
        g.isFormsStackingContext = isFormsStackingContext;
    }
}

// 防止打包工具把未使用的导出摇掉：getShadowNodeFromRef 经 Metro 别名被引用，
// 这里显式引用一次以表明它是本适配的一部分
void getShadowNodeFromRef;
