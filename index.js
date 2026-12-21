/**
 * @format
 */

// 安全随机 polyfill：为 crypto.getRandomValues 供源（uuid / crypto-js 随机依赖它），须先于其它 import
import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';

import { bootstrap } from '@/app/bootstrap';

import App from './App';

// 注册到原生侧的应用名。上游从 app.json 读取；鸿蒙版不使用 Expo，故直接写在此处。
// 必须与原生侧创建 RN 实例时的 appKey 一致（见 harmony/entry/src/main/ets/pages/Index.ets）。
const appName = 'MusicFree';

// 鸿蒙版：不使用 expo-splash-screen（鸿蒙无移植版）。启动画面由鸿蒙工程的
// startWindowIcon / startWindowBackground 承担（见 harmony/entry/src/main/module.json5），
// 原有的淡出动画设置在此省略。

// Hermes 默认只留十来帧，而 .stack 在抛出那一刻就定死、ErrorBoundary 拿到时补不回来。
// 放宽后深栈崩溃才有得查——报告要拿去离线 symbolicate，帧越全越好
Error.stackTraceLimit = 50;

// 启动序列首步：同步装配容器 + 异步加载插件（不阻塞首屏）
// bootstrap 是 async 函数：其中同步装配阶段（assembleContainer）抛出的异常会变成被拒绝的 Promise。
// 若不接住，首屏仍会照常渲染，但装配中途断掉——尚未 provide 的单例为 undefined，随后以
// 「cannot read property 'xxx' of undefined」这类与根因无关的报错浮出水面，真正的异常反而丢失。
void bootstrap().catch(error => {
    console.error('[MusicFree] 启动装配失败：', error);
});

AppRegistry.registerComponent(appName, () => App);
