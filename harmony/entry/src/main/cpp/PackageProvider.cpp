#include "RNOH/PackageProvider.h"
#include "RNOHPackagesFactory.h"
#include "generated/RNOHGeneratedPackage.h"

// 手动链接的三方库的 C++ 包。
// 它们的 CMake 目标在 CMakeLists.txt 的 manual_link_libraries 中链接。
// - react-native-gesture-handler：虽带 autolinking 配置，但其 ArkTS 包类继承自旧基类 RNPackage，
//   无法放进自动生成的 RNOHPackage[]，故 ArkTS 与 C++ 两侧都改为手动接入。
// - react-native-screens：带 autolinking 配置但未声明包类名，自动链接猜测的类名与库中真实类名不符，
//   故两侧都改为手动接入。
// - react-native-svg：需要两侧都注册。ArkTS 侧的 SvgPackage 只提供 3 个 TurboModule；
//   组件的绑定信息（createComponentJSIBinderByName）与组件工厂由 C++ 侧的 SVGPackage 提供。
//   漏掉 C++ 这一侧时，图标组件能被创建，但运行时找不到它的属性绑定
//   （日志：Couldn't find ComponentJSIBinder for: RNSVGSvgView / RNSVGPath ...），图标不会绘制。
// - react-native-linear-gradient：纯 C++ 实现，ArkTS 入口为空。
#include "RnohReactNativeHarmonyGestureHandlerPackage.h"
#include "RnohReactNativeHarmonyScreensPackage.h"
#include "ReanimatedPackage.h"
#include "ReanimatedWorkletPackage.h"
#include "ViewPagerPackage.h"
#include "PermissionsPackage.h"
#include "SafeAreaViewPackage.h"
#include "LinearGradientPackage.h"
#include "SVGPackage.h"

using namespace rnoh;

std::vector<std::shared_ptr<Package>> PackageProvider::getPackages(
    Package::Context ctx) {
  // autolinking 收集的三方库原生包（由 RNOH 的 hvigor 插件生成 RNOHPackagesFactory.h）
  auto packages = createRNOHPackages(ctx);
  // 手动链接的三方库原生包
  packages.push_back(std::make_shared<rnoh::RnohReactNativeHarmonyGestureHandlerPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::RnohReactNativeHarmonyScreensPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::ReanimatedPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::ReanimatedWorkletPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::ViewPagerPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::PermissionsPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::SafeAreaViewPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::LinearGradientPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::SVGPackage>(ctx));
  // codegen-harmony 为 src/native/specs 下的 TurboModule 契约生成的包
  packages.push_back(std::make_shared<RNOHGeneratedPackage>(ctx));
  return packages;
}
