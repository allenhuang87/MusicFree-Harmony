/*
 * 兼容头文件：把 react/renderer/debug/SystraceSection.h 转发到它在新版 React Native 中的位置。
 *
 * 背景：react-native-gesture-handler 的鸿蒙移植版（截至 2.15.0-rc.0 的所有版本）仍在引用
 * react/renderer/debug/SystraceSection.h。React Native 0.82 中该文件已移到 react/cxxreact/SystraceSection.h，
 * 并保留了同名的 facebook::react::SystraceSection（标记为 deprecated，仍可用）。
 *
 * 移植版以源码方式参与编译，因此可以在工程侧提供这个转发头文件来弥补路径差异，
 * 无需修改库本身。本目录通过 CMakeLists.txt 的 manual_link_libraries 加入
 * rnoh_gesture_handler 目标的头文件搜索路径。
 *
 * 若日后移植版改为引用新路径，本文件即可删除。
 */
#pragma once

#include "react/cxxreact/SystraceSection.h"
