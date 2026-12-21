cmake_minimum_required(VERSION 3.11)
project(rnapp)

set(RNOH_APP_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
# <PROJECT_ROOT>/node_modules —— CMakeLists 位于 harmony/entry/src/main/cpp，向上五级即工程根目录
set(NODE_MODULES "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../node_modules")
set(RNOH_CPP_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../oh_modules/@rnoh/react-native-openharmony/src/main/cpp")
set(RNOH_GENERATED_DIR "${CMAKE_CURRENT_SOURCE_DIR}/generated")
set(LOG_VERBOSITY_LEVEL 1)
set(CMAKE_ASM_FLAGS "-Wno-error=unused-command-line-argument -Qunused-arguments")
set(CMAKE_CXX_FLAGS "-fstack-protector-strong -Wl,-z,relro,-z,now,-z,noexecstack -s -fPIE -pie")
set(WITH_HITRACE_SYSTRACE ON)
set(WITH_HITRACE_REACT_MARKER ON)
# autolink_libraries / manual_link_libraries 需要：三方库的原生实现都装在 oh_modules 下
set(OH_MODULES_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../oh_modules")

add_subdirectory("${RNOH_CPP_DIR}" ./rn)

include("${CMAKE_CURRENT_SOURCE_DIR}/autolinking.cmake")

# 手动链接的三方库：这些库不经过 autolinking.cmake（未提供 autolinking 配置，或已用 --exclude-npm-packages 排除）。
# 与 autolinking.cmake（构建时自动生成、不入库）不同，本段需手动维护；
# 新增此类库时，需与 ets/PackageProvider.ets、cpp/PackageProvider.cpp 和上级目录的 oh-package.json5 同步修改。
# 目标名取自各库 src/main/cpp/CMakeLists.txt 中的 add_library。
function(manual_link_libraries target)
    # react-native-gesture-handler 的 ArkTS 包类继承自旧基类 RNPackage，无法进入自动链接生成的
    # RNOHPackage[]，故两侧均手动接入（并用 --exclude-npm-packages 把它排除出自动链接）
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-gesture-handler/src/main/cpp" ./rnoh_gesture_handler)
    # 该库仍引用 React Native 旧位置的头文件 react/renderer/debug/SystraceSection.h（0.82 中该文件已移到
    # ReactCommon/cxxreact/）。compat/ 下放了一个兼容头文件，仅为该目标补上旧路径；
    # 见 compat/react/renderer/debug/SystraceSection.h
    target_include_directories(rnoh_gesture_handler PRIVATE "${RNOH_APP_DIR}/compat")
    # react-native-screens 的 package.json 虽带 harmony.autolinking 配置，但没有声明 etsPackageClassName /
    # cppPackageClassName，自动链接只能按包名猜测类名（ReactNativeOhTplReactNativeScreensPackage），
    # 与库中真实的类名（RNOHScreensPackage / RnohReactNativeHarmonyScreensPackage）不符，导致生成的
    # RNOHPackagesFactory 引用不存在的头文件。故两侧均手动接入（并用 --exclude-npm-packages 排除出自动链接）
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-screens/src/main/cpp" ./rnoh_screens)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-ohos/react-native-reanimated/src/main/cpp" ./rnoh_reanimated)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-ohos/react-native-worklets/src/main/cpp" ./rnoh_worklets)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-linear-gradient/src/main/cpp" ./rnoh_linear_gradient)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-pager-view/src/main/cpp" ./rnoh_pager_view)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-permissions/src/main/cpp" ./rnoh_permissions)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-safe-area-context/src/main/cpp" ./rnoh_safe_area)
    add_subdirectory("${OH_MODULES_DIR}/@react-native-oh-tpl/react-native-svg/src/main/cpp" ./rnoh_svg)

    # 部分鸿蒙移植版的三方库自带的 C/C++ 源码在当前 RNOH 版本上无法编译（react-native-svg 与
    # react-native-safe-area-context）。修正副本放在 compat/oh_modules/ 下，按 oh_modules 中的相对路径
    # 一一对应，每个文件的改动原因见其头部注释。
    # 不能用头文件搜索路径来覆盖这些文件：库内部用 #include "..." 引号形式引用自己的头文件时，
    # 引号引用会先在库自己的目录中命中原文件；而且 target_include_directories(... PRIVATE ...) 只对
    # 该库自己的编译目标生效，应用自己的 rnoh_app 目标（经由 PackageProvider.cpp 引入库的头文件）
    # 仍会用到库里的原文件。因此改为由 CI 在 ohpm install 之后、编译之前，把 compat/oh_modules/ 下的
    # 修正副本直接复制覆盖到 oh_modules 中对应的路径
    # （见 .github/workflows/build-harmony.yml 的「应用三方库源码修正」步骤）。

    set(MANUALLY_LINKED_LIBRARIES
        rnoh_gesture_handler
        rnoh_screens
        rnoh_reanimated
        rnoh_worklets
        rnoh_linear_gradient
        rnoh_pager_view
        rnoh_permissions
        rnoh_safe_area
        rnoh_svg
    )

    foreach(lib ${MANUALLY_LINKED_LIBRARIES})
        target_link_libraries(${target} PUBLIC ${lib})
    endforeach()
endfunction()

# codegen-harmony 为 MusicFree 自研 TurboModule 生成的胶水代码
file(GLOB GENERATED_CPP_FILES "${CMAKE_CURRENT_SOURCE_DIR}/generated/*.cpp")
add_library(rnoh_app SHARED
    ${GENERATED_CPP_FILES}
    "./PackageProvider.cpp"
    "${RNOH_CPP_DIR}/RNOHAppNapiBridge.cpp"
)
target_link_libraries(rnoh_app PUBLIC rnoh)

autolink_libraries(rnoh_app)
manual_link_libraries(rnoh_app)
