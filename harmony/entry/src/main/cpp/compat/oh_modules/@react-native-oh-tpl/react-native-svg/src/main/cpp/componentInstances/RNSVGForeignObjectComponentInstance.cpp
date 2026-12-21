//
// Created on 2025/10/16.
//
// Node APIs are not fully supported. To solve the compilation error of the interface cannot be found,
// please include "napi/native_api.h".

// 修正说明：本文件使用 NativeNodeApi，但没有引入声明它的头文件（RNOH/arkui/NativeNodeApi.h）。
// 在旧版 RNOH 中它会经由其他头文件被间接引入，RN 0.82 配套的 RNOH 中不再如此，导致
// 「use of undeclared identifier 'NativeNodeApi'」编译失败。此处仅补上这一行 include，
// 其余内容与库中原文件完全一致。CI 在 ohpm install 之后、编译之前把本文件复制覆盖到 oh_modules
// 中的对应位置（见 .github/workflows/build-harmony.yml）。若移植版修复了此问题，本文件即可删除。

#include "RNSVGForeignObjectComponentInstance.h"
#include "RNOH/arkui/NativeNodeApi.h"
namespace rnoh {
namespace svg {

RNSVGForeignObjectComponentInstance::RNSVGForeignObjectComponentInstance(Context context)
    : CppComponentInstance(std::move(context)) {
    DLOG(INFO) << "RNSVGForeignObjectComponentInstance";
    NativeNodeApi::getInstance()->registerNodeEvent(mForeignStackNode.getArkUINodeHandle(), NODE_EVENT_ON_AREA_CHANGE,
                                                    NODE_EVENT_ON_AREA_CHANGE, this);
    mForeignStackNode.insertChild(node, 0);
}


RNSVGForeignObjectComponentInstance::~RNSVGForeignObjectComponentInstance() {
    NativeNodeApi::getInstance()->unregisterNodeEvent(mForeignStackNode.getArkUINodeHandle(), NODE_EVENT_ON_AREA_CHANGE);
}

void RNSVGForeignObjectComponentInstance::onFinalizeUpdates() {
    ComponentInstance::onFinalizeUpdates();
    if (m_props) {
        float pointScaleFactor = getLayoutMetrics().pointScaleFactor;
        mForeignStackNode.SetSnapPosition(pointScaleFactor * std::stof(m_props->x),
                                          pointScaleFactor * std::stof(m_props->y));
        mForeignStackNode.SetSnapWidth(pointScaleFactor * std::stof(m_props->width));
        mForeignStackNode.SetSnapHeight(pointScaleFactor * std::stof(m_props->height));
        mForeignStackNode.SetGeneratedPixelMap(true);		
    }
}

void RNSVGForeignObjectComponentInstance::onChildInserted(ComponentInstance::Shared const &childComponentInstance,
                                                          std::size_t index) {
    CppComponentInstance::onChildInserted(childComponentInstance, index);
    node.insertChild(childComponentInstance->getLocalRootArkUINode(), index);
}

void RNSVGForeignObjectComponentInstance::onChildRemoved(ComponentInstance::Shared const &childComponentInstance) {
    CppComponentInstance::onChildRemoved(childComponentInstance);
}

SvgForeignObjectNode &RNSVGForeignObjectComponentInstance::getLocalRootArkUINode() { return mForeignStackNode; }


} // namespace svg
}