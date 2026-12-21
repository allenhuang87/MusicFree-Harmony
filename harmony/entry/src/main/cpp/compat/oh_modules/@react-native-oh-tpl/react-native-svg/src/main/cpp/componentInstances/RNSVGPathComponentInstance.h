/*
 * react-native-svg 的鸿蒙移植版自带源码 componentInstances/RNSVGPathComponentInstance.h 中使用了未限定名
 *     Float m_cacheScale;
 * 但没有引入定义它的头文件。在旧版 RNOH 中，Float 会被其他头文件间接带入；RN 0.82 的运行时里
 * Float 定义在 react/renderer/graphics/Float.h（facebook::react 命名空间），不再被间接引入，
 * 导致「unknown type name 'Float'」编译失败。
 *
 * 本文件是该头文件的修正副本，仅补充了对应的头文件并把 Float 写成带命名空间的完整形式，
 * 其余内容与库中原文件完全一致。
 * 本目录（compat/oh_modules）镜像了 oh_modules 中被修正文件的路径，CI 在 ohpm install 之后、
 * 编译之前把这里的文件复制覆盖到 harmony/oh_modules 下的对应位置（见 .github/workflows/build-harmony.yml）。
 *
 * 若移植版适配了 RN 0.82，本文件即可删除。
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