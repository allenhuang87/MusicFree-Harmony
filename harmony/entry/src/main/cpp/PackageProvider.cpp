#include "RNOH/PackageProvider.h"
#include "RNOHPackagesFactory.h"
#include "generated/RNOHGeneratedPackage.h"

// 手动链接的三方库的 C++ 包（这些库未提供 autolinking 配置）。
// 它们的 CMake 目标在 CMakeLists.txt 的 manual_link_libraries 中链接。
// react-native-svg 的 C++ 库只含组件实现、没有包类，由 ArkTS 侧的 SvgPackage 注册，故不在此出现。
#include "ReanimatedPackage.h"
#include "ReanimatedWorkletPackage.h"
#include "ViewPagerPackage.h"
#include "PermissionsPackage.h"
#include "SafeAreaViewPackage.h"
// 以下两个包类定义在全局命名空间（其头文件内 using namespace rnoh）
#include "LinearGradientPackage.h"
#include "FlashListPackage.h"

using namespace rnoh;

std::vector<std::shared_ptr<Package>> PackageProvider::getPackages(
    Package::Context ctx) {
  // autolinking 收集的三方库原生包（由 RNOH 的 hvigor 插件生成 RNOHPackagesFactory.h）
  auto packages = createRNOHPackages(ctx);
  // 手动链接的三方库原生包
  packages.push_back(std::make_shared<rnoh::ReanimatedPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::ReanimatedWorkletPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::ViewPagerPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::PermissionsPackage>(ctx));
  packages.push_back(std::make_shared<rnoh::SafeAreaViewPackage>(ctx));
  packages.push_back(std::make_shared<LinearGradientPackage>(ctx));
  packages.push_back(std::make_shared<FlashListPackage>(ctx));
  // codegen-harmony 为 src/native/specs 下的 TurboModule 契约生成的包
  packages.push_back(std::make_shared<RNOHGeneratedPackage>(ctx));
  return packages;
}
