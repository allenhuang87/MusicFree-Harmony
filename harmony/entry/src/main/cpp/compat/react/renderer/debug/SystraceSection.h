/*
 * 兼容头文件：为 react-native-gesture-handler 提供 react/renderer/debug/SystraceSection.h。
 *
 * 背景
 * ----
 * 该库的鸿蒙移植版（截至 2.15.0-rc.0 的所有版本）仍在引用 React Native 的旧头文件
 * react/renderer/debug/SystraceSection.h。React Native 0.82 中这个路径已不存在，
 * SystraceSection 改由 ReactCommon/cxxreact/SystraceSection.h 提供（一个标记为 deprecated 的别名）。
 *
 * 该库以源码方式参与编译，因此在工程侧提供这个转发头文件即可弥补路径差异，无需修改库本身。
 * 本目录（cpp/compat）由 CMakeLists.txt 的 manual_link_libraries 加入 rnoh_gesture_handler
 * 目标的头文件搜索路径。
 *
 * 实现方式
 * --------
 * 直接包含 cxxreact/TraceSection.h（SystraceSection 的本体，自包含、不依赖其他 React 头文件），
 * 并在此提供与 React Native 相同的向后兼容别名 facebook::react::SystraceSection。
 * 不经由 cxxreact/SystraceSection.h，是为了不依赖那个已被标记为 deprecated、日后可能删除的文件。
 *
 * 注意路径：React Native 的头文件以 ReactCommon 为根目录，其中 cxxreact 与 react 是平级目录，
 * 因此这里是 "cxxreact/…" 而不是 "react/cxxreact/…"。
 *
 * 若日后移植版改为引用新路径，本文件即可删除。
 */
#pragma once

#include "cxxreact/TraceSection.h"

namespace facebook::react {

// 与 React Native 的 cxxreact/SystraceSection.h 保持一致
#if defined(WITH_LOOM_TRACE)
#define SystraceSection TraceSection
#else
struct [[deprecated("Use TraceSection")]] SystraceSection
    : public TraceSection {
  template <typename... ConvertsToStringPiece>
  explicit SystraceSection(const char* name, ConvertsToStringPiece&&... args)
      : TraceSection(name, args...) {}
};
#endif

} // namespace facebook::react
