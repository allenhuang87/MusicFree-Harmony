/*
 * Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved
 * Use of this source code is governed by a MIT license that can be
 * found in the LICENSE file.
 */

// 修正说明：本文件使用 NativeNodeApi，但没有引入声明它的头文件（RNOH/arkui/NativeNodeApi.h）。
// 在旧版 RNOH 中它会经由其他头文件被间接引入，RN 0.82 配套的 RNOH 中不再如此，导致
// 「use of undeclared identifier 'NativeNodeApi'」编译失败。此处仅补上这一行 include
// （与库内 SvgArkUINode.cpp 的写法一致），其余内容与库中原文件完全一致。
// CI 在 ohpm install 之后、编译之前把本文件复制覆盖到 oh_modules 中的对应位置
// （见 .github/workflows/build-harmony.yml）。若移植版修复了此问题，本文件即可删除。

#include "RNSVGSvgViewComponentInstance.h"
#include "RNSVGGroupComponentInstance.h"
#include "RNOH/arkui/NativeNodeApi.h"
#include <glog/logging.h>
namespace rnoh {
namespace svg {

RNSVGSvgViewComponentInstance::RNSVGSvgViewComponentInstance(Context context)
    : CppComponentInstance(std::move(context)) {
    SetSvgNode(m_svgSvg);
    getLocalRootArkUINode().SetSvgNode(GetSvgNode());
    GetSvgNode()->SetContext(std::make_shared<SvgContext>());
    SvgViewManager::getInstance().setSvgView(CppComponentInstance::getTag(), m_svgSvg);
}

RNSVGSvgViewComponentInstance::~RNSVGSvgViewComponentInstance() {
    SvgViewManager::getInstance().onDropView(CppComponentInstance::getTag());
    noSvgComponentIndex = 0;	
}

void RNSVGSvgViewComponentInstance::onFinalizeUpdates() {
    ComponentInstance::onFinalizeUpdates();
    LOG(INFO) << "[SvgView] m_props->bbWidth: " << m_props->bbWidth << ", bbHeight: " << m_props->bbHeight
              << ", minX: " << m_props->minX << ", minY: " << m_props->minY << ", vbWidth: " << m_props->vbWidth
              << ", vbHeight: " << m_props->vbHeight;
    m_svgSvg->SetScale(m_layoutMetrics.pointScaleFactor);
    auto tintColor = getColorFromDynamic(m_props->rawProps);
    if (tintColor.has_value()) {
        m_svgSvg->GetContext()->SetSvgColor(Color::FromString(tintColor.value()));
    }
    m_svgSvg->SetVbX(m_props->minX);
    m_svgSvg->SetVbY(m_props->minY);
    m_svgSvg->SetVbWidth(m_props->vbWidth);
    m_svgSvg->SetVbHeight(m_props->vbHeight);
    m_svgSvg->SetX(0);
    m_svgSvg->SetY(0);
    m_svgSvg->SetWidth(m_props->bbWidth);
    m_svgSvg->SetHeight(m_props->bbHeight);
    m_svgSvg->SetAlign(m_props->align);
    m_svgSvg->SetMeetOrSlice(m_props->meetOrSlice);
    getLocalRootArkUINode().markDirty();
}

void RNSVGSvgViewComponentInstance::onDrawForeignImage(OH_PixelmapNative *foreignPixelMap, float width, float height,
                                                       float x, float y) {
    if (foreignPixelMap) {
        DLOG(INFO) << "[svgForeignNode] RNSVGSvgViewComponentInstance OH_PixelmapNative is not null, position:{ x:" << x
                   << ",y:" << y << "},width:" << width << ";height:" << height;
        m_svgArkUINode.SetForeignObject(foreignPixelMap, width, height, x, y);
        m_svgArkUINode.markDirty();
    } else {
        DLOG(INFO) << "RNSVGSvgViewComponentInstance OH_PixelmapNative is null";
    }
}
void RNSVGSvgViewComponentInstance::onChildInserted(ComponentInstance::Shared const &childComponentInstance,
                                                    std::size_t index) {
    CppComponentInstance::onChildInserted(childComponentInstance, index);
    if (childComponentInstance->getComponentName() == "RNSVGGroup") {
        auto childInstance = childComponentInstance->getChildren();
        for (ComponentInstance::Shared c : childInstance) {
            if (c->getComponentName().find("SVG") == std::string::npos) {
                NativeNodeApi::getInstance()->insertChildAt(m_svgArkUINode.getArkUINodeHandle(),
                                                            c->getLocalRootArkUINode().getArkUINodeHandle(), noSvgComponentIndex);
                noSvgComponentIndex++;															
            }
            auto groupChildInstance = c->getChildren();
            for (ComponentInstance::Shared c1 : groupChildInstance) {
                if (c1->getComponentName() == "RNSVGForeignObject") {
                    auto m_foreignComponentInstance =
                        std::dynamic_pointer_cast<RNSVGForeignObjectComponentInstance>(c1);
                    if (m_foreignComponentInstance) {
                        auto groupInstance =
                            std::dynamic_pointer_cast<RNSVGGroupComponentInstance>(c1->getParent().lock());
                        m_svgArkUINode.SetGroupNode(groupInstance->getNode());
                        m_svgArkUINode.AddChild(m_foreignComponentInstance->getLocalRootArkUINode());
                        m_foreignComponentInstance->getLocalRootArkUINode().SetForeignNodeDelegate(this);
                    }
                }
            }
        }
    }


    OnChildInsertCommon(std::dynamic_pointer_cast<SvgHost>(childComponentInstance));
}

void RNSVGSvgViewComponentInstance::onChildRemoved(ComponentInstance::Shared const &childComponentInstance) {
    CppComponentInstance::onChildRemoved(childComponentInstance);
    OnChildRemoveCommon(std::dynamic_pointer_cast<SvgHost>(childComponentInstance));
}

SvgArkUINode &RNSVGSvgViewComponentInstance::getLocalRootArkUINode() { return m_svgArkUINode; }

std::optional<std::string> RNSVGSvgViewComponentInstance::getColorFromDynamic(folly::dynamic value) {
    auto rawPropsColor = (value.count("color") > 0) ? std::optional(value["color"].asString()) : std::nullopt;
    return rawPropsColor;
}

bool RNSVGSvgViewComponentInstance::canHandleTouch() const {
    if (m_props != nullptr) {
        auto props = std::dynamic_pointer_cast<const facebook::react::RNSVGSvgViewProps>(m_props);
        return props->pointerEvents == "auto" || props->pointerEvents == "box-only" || props->pointerEvents.size() == 0;
    }
    return true;
};

bool RNSVGSvgViewComponentInstance::canChildrenHandleTouch() const {
    if (m_props != nullptr) {
        auto props = std::dynamic_pointer_cast<const facebook::react::RNSVGSvgViewProps>(m_props);
        return props->pointerEvents == "auto" || props->pointerEvents == "box-none" || props->pointerEvents.size() == 0;
    }
    return true;
};

} // namespace svg
} // namespace rnoh
