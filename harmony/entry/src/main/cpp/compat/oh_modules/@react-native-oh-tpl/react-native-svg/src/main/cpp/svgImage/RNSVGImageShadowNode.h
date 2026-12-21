/*
 * react-native-svg 的鸿蒙移植版自带源码 svgImage/RNSVGImageShadowNode.h 中的 initialStateData 写的是
 *     static RNSVGImageState initialStateData(ShadowNodeFragment const &fragment,
 *                                             ShadowNodeFamilyFragment const &familyFragment, ...)
 * React Native 0.82 中 ConcreteComponentDescriptor::createInitialState 调用本方法时传入的第一个参数
 * 已改为 Props::Shared（见 ConcreteComponentDescriptor.h），旧签名会因参数类型不匹配而编译失败。
 *
 * 本文件是该头文件的修正副本，仅把参数类型改为 0.82 的形式（与 RN 自带 ImageShadowNode 的写法一致；
 * 函数体并未使用这两个参数，因此无需其他改动），其余内容与库中原文件完全一致。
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

#include <jsi/jsi.h>
#include <react/renderer/components/react_native_svg/EventEmitters.h>
#include <react/renderer/components/react_native_svg/Props.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/imagemanager/ImageManager.h>
#include <react/renderer/imagemanager/primitives.h>

#include "RNSVGImageState.h"

namespace facebook {
namespace react {

JSI_EXPORT extern const char RNSVGImageComponentName[];

/*
 * `ShadowNode` for <RNSVGImage> component.
 */
class JSI_EXPORT RNSVGImageShadowNode final
    : public ConcreteViewShadowNode<RNSVGImageComponentName, RNSVGImageProps, ViewEventEmitter, RNSVGImageState> {
public:
    using ConcreteViewShadowNode::ConcreteViewShadowNode;

    static ShadowNodeTraits BaseTraits() {
        auto traits = ConcreteViewShadowNode::BaseTraits();
        traits.set(ShadowNodeTraits::Trait::LeafYogaNode);
        return traits;
    }

    /*
     * Associates a shared `ImageManager` with the node.
     */
    void setImageManager(const SharedImageManager &imageManager);

    static RNSVGImageState initialStateData(const Props::Shared &props,
                                            const ShadowNodeFamily::Shared &family,
                                            ComponentDescriptor const &componentDescriptor) {
        auto imageSource = ImageSource{ImageSource::Type::Invalid};
        return {imageSource, {imageSource, nullptr, {}}};
    }

#pragma mark - LayoutableShadowNode

    void layout(LayoutContext layoutContext) override;

private:
    ImageSource getImageSource() const;

    SharedImageManager imageManager_;

    void updateStateIfNeeded();
};

} // namespace react
} // namespace facebook
