/**
 * 组件实例类型（鸿蒙版补充）
 *
 * MusicFree 按 RN 0.88 编写，业务代码写的是 `import { type ScrollViewInstance } from 'react-native'`。
 * 0.88 的定义：`interface ScrollViewInstance extends HostInstance, ScrollViewImperativeMethods {}`。
 * 本工程使用的 RN 0.82.1 尚未导出这三个别名。这里用等价的 ComponentRef 提供，业务代码改为从这里导入。
 *
 * 为什么不用 `declare module 'react-native'` 做模块扩展：在 .d.ts 里对 'react-native' 做扩展会遮蔽
 * 它原有的全部导出（实测错误从 60 涨到 984），此路不通。
 */
import type { ComponentRef } from 'react';
import type { ScrollView, TextInput, View } from 'react-native';

export type ScrollViewInstance = ComponentRef<typeof ScrollView>;
export type ViewInstance = ComponentRef<typeof View>;
export type TextInputInstance = ComponentRef<typeof TextInput>;
