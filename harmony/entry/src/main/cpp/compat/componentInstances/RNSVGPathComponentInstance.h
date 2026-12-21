/*
 * react-native-svg 的鸿蒙移植版自带源码 componentInstances/RNSVGPathComponentInstance.h 中使用了未限定名
 *     Float m_cacheScale;
 * 但没有引入定义它的头文件。在旧版 RNOH 中，Float 会被其他头文件间接带入；RN 0.82 的运行时里
 * Float 定义在 react/renderer/graphics/Float.h（facebook::react 命名空间），不再被间接引入，
 * 导致「unknown type name 'Float'」编译失败。
 *
 * 本文件是该头文件的修正副本，仅补充了对应的头文件并把 Float 写成带命名空间的完整形式，
 * 其余内容与库中原文件完全一致。
 * CMakeLists.txt 的 manual_link_libraries 把本目录（cpp/compat）加在 rnoh_svg 目标
 * 头文件搜索路径的最前面，因此这里会优先于库自带的版本被使用。
 *
 * 若移植版适配了 RN 0.82，本文件与对应的 CMake 设置即可删除。
 */

/*
 * Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved
 * Use of this source code is governed by a MIT license that can be
 * found in the LICENSE file.
 */

#pragma once

#include "RNSVGBaseComponentInstance.h"
#include "SvgPath.h"
#include <react/renderer/graphics/Float.h>

namespace rnoh {
namespace svg {

class RNSVGPathComponentInstance : public RNSVGBaseComponentInstance<facebook::react::RNSVGPathShadowNode> {
public:
    explicit RNSVGPathComponentInstance(Context context);

protected:
    void UpdateElementProps() override;

private:
    std::shared_ptr<SvgPath> m_svgPath = std::make_shared<SvgPath>();
    std::string m_cacheD;
    facebook::react::Float m_cacheScale;
};

} // namespace svg
} // namespace rnoh