/**
 * react-native-gesture-handler 的 getShadowNodeFromRef 在鸿蒙上的替代实现。
 *
 * 原实现（2.14.1 的 src/getShadowNodeFromRef.ts）这样取渲染器：
 *
 *     require('react-native/Libraries/Renderer/shims/ReactFabric')
 *         .findHostInstance_DEPRECATED
 *
 * 它假设 require 的返回值就是渲染器对象本身。在 Android / iOS 上，Metro 的依赖互操作层
 * 会把这种旧式 require 自动转到 `.default` 上；鸿蒙的打包配置没有启用这层互操作，该模块
 * 的导出是 `{ __esModule: true, default: 渲染器 }`，直接取属性得到 undefined。
 * require 本身不会抛异常，所以原实现里的 try/catch 兜底不生效，等到 GestureDetector
 * 在挂载时调用它，才抛出「TypeError: undefined is not a function」——整个应用被错误边界
 * 接住，显示「应用遇到了问题」。抽屉等依赖手势的组件因此无法使用。
 *
 * 这个函数在 GestureDetector 里只用于一项开发期检查：判断子视图是否可能被「视图扁平化」，
 * 以便提示开发者给子元素加 collapsable={false}。它不参与手势的挂接与识别。
 * 因此鸿蒙上让它返回 null 即可：GestureDetector 随后会跳过这项检查，手势照常工作。
 *
 * 通过 metro.config.js 的 PACKAGE_ALIASES 映射到这里，不修改三方库的文件。
 */
export function getShadowNodeFromRef(_ref: unknown): null {
    return null;
}
