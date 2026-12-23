/**
 * @format
 */

// 安全随机 polyfill：为 crypto.getRandomValues 供源（uuid / crypto-js 随机依赖它），须先于其它 import
import 'react-native-get-random-values';
import { createElement } from 'react';
import { AppRegistry } from 'react-native';

import { bootstrap } from '@/app/bootstrap';
import { installGestureHandlerShims } from '@/infra/gestureHandler';

import App from './App';
import { StartupFailure } from './src/app/StartupFailure';

// 鸿蒙版：手势库 GestureDetector 依赖一个鸿蒙渲染器不安装的全局函数，缺失时整个应用会进入错误兜底页。
// 须早于首个手势组件渲染；原因与细节见 src/infra/gestureHandler
installGestureHandlerShims();

// 注册到原生侧的应用名。上游从 app.json 读取；鸿蒙版不使用 Expo，故直接写在此处。
// 必须与原生侧创建 RN 实例时的 appKey 一致（见 harmony/entry/src/main/ets/pages/Index.ets）。
const appName = 'MusicFree';

// 鸿蒙版：不使用 expo-splash-screen（鸿蒙无移植版）。启动画面由鸿蒙工程的
// startWindowIcon / startWindowBackground 承担（见 harmony/entry/src/main/module.json5），
// 原有的淡出动画设置在此处省略。

// Hermes 默认只留十来帧，而 .stack 在抛出那一刻就定死、ErrorBoundary 拿到时补不回来。
// 放宽后深栈崩溃才有得查——报告要拿去离线 symbolicate，帧越全越好
Error.stackTraceLimit = 50;

// 启动序列首步：同步装配容器 + 异步加载插件（不阻塞首屏）
//
// bootstrap() 是 async 函数，分两段：
//   1. 首个 await 之前的同步段——装配容器（assembleContainer）。这里抛出的异常会使返回的 Promise 被拒绝；
//   2. 之后的异步启动段——迁移、插件加载、播放器 setup 等，各自已有 try/catch，不会拒绝。
//
// 第 1 段失败意味着核心模块没有装配完整：尚未 provide 的单例都是 undefined。此时若仍渲染主应用，
// 界面看似正常，却会在用户操作时以「cannot read property 'xxx' of undefined」这类与根因无关的报错失败，
// 真正的异常反而丢失。所以装配失败时改为渲染 StartupFailure，把真实异常和调用栈直接显示出来。
//
// 时序：async 函数的同步段在调用时立即执行；若它抛错，拒绝回调要到之后的微任务才运行。因此不能用
// 「回调是否已执行」判断成败，而要把判断放进 registerComponent 的工厂函数里——它在首帧渲染时才被调用，
// 那时微任务队列早已清空，结果已经确定。
let startupError = null;

bootstrap().catch(error => {
    startupError = error;
    console.error('[MusicFree] 启动装配失败：', error);
});

AppRegistry.registerComponent(appName, () => {
    if (startupError !== null) {
        const error = startupError;
        // index.js 不经 JSX 转换，故用 createElement；不能直接调用 StartupFailure(error)——
        // 那只是普通函数调用，不会创建组件实例
        return function StartupFailureScreen() {
            return createElement(StartupFailure, { error });
        };
    }
    return App;
});
