/*
 * react-native-svg 的鸿蒙移植版自带源码 svgImage/RNSVGImageComponentDescriptor.h 中的 adopt 写的是
 *     void adopt(ShadowNode::Unshared const &shadowNode) const override
 * React Native 0.82 中 ComponentDescriptor::adopt 的签名已改为 adopt(ShadowNode &shadowNode)，
 * 旧写法会被判定为「override 了一个不存在的虚函数」而编译失败。
 *
 * 本文件是该头文件的修正副本，仅把 adopt 改为 0.82 的签名（并相应调整取 imageShadowNode 的方式），
 * 其余内容与库中原文件完全一致。
 * 本目录（compat/oh_modules）镜像了 oh_modules 中被修正文件的路径，CI 在 ohpm install 之后、
 * 编译之前把这里的文件复制覆盖到 harmony/oh_modules 下的对应位置（见 .github/workflows/build-harmony.yml）。
 *
 * 若移植版适配了 RN 0.82，本文件即可删除。
 */

/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include <react/renderer/imagemanager/ImageManager.h>
#include <react/utils/ContextContainer.h>

#include "RNSVGImageShadowNode.h"

namespace facebook {
namespace react {

/*
 * Descriptor for <RNSVGImage> component.
 */
class RNSVGImageComponentDescriptor final : public ConcreteComponentDescriptor<RNSVGImageShadowNode> {
public:
    RNSVGImageComponentDescriptor(ComponentDescriptorParameters const &parameters)
        : ConcreteComponentDescriptor(parameters), imageManager_(std::make_shared<ImageManager>(contextContainer_)){};

    void adopt(ShadowNode &shadowNode) const override {
        ConcreteComponentDescriptor::adopt(shadowNode);

        // ConcreteComponentDescriptor<RNSVGImageShadowNode> 只会以 RNSVGImageShadowNode 的实例调用本方法
        auto imageShadowNode = static_cast<RNSVGImageShadowNode *>(&shadowNode);

        // `RNSVGImageShadowNode` uses `ImageManager` to initiate image loading and
        // communicate the loading state and results to mounting layer.
        imageShadowNode->setImageManager(imageManager_);
    }

private:
    const SharedImageManager imageManager_;
};

} // namespace react
} // namespace facebook
