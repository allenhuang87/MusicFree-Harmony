cmake_minimum_required(VERSION 3.13)
# 本文件是 react-native-svg 鸿蒙移植版 CMakeLists.txt 的修正副本（仅文件末尾的 target_link_directories 一处不同），
# 由 scripts/apply-compat.sh 覆盖到 oh_modules 中的对应位置。若上游修复了写死的架构目录，本文件即可删除。
set(CMAKE_VERBOSE_MAKEFILE on)

set(rnoh_svg_generated_dir "${CMAKE_CURRENT_SOURCE_DIR}/generated")
file(GLOB_RECURSE rnoh_svg_generated_SRC "${rnoh_svg_generated_dir}/**/*.cpp")
file(GLOB rnoh_svg_SRC CONFIGURE_DEPENDS
    *.cpp
    componentInstances/*.cpp
    drawing/*.cpp
    properties/*.cpp
    turboModules/*.cpp
    utils/*.cpp
    svgImage/*.cpp
    downloadUtils/*.cpp
    )
add_library(rnoh_svg SHARED ${rnoh_svg_SRC} ${rnoh_svg_generated_SRC})
target_include_directories(rnoh_svg PUBLIC ${CMAKE_CURRENT_SOURCE_DIR} ${rnoh_svg_generated_dir})

target_link_libraries(rnoh_svg PUBLIC rnoh)
target_link_libraries(rnoh_svg PUBLIC libimage_source.so)
target_link_libraries(rnoh_svg PUBLIC libpixelmap.so)
target_link_libraries(rnoh_svg PUBLIC libimage_packer.so)
target_link_libraries(rnoh_svg PUBLIC librawfile.z.so)
target_link_libraries(rnoh_svg PUBLIC librcp_c.so)
target_link_libraries(rnoh_svg PUBLIC libohfileuri.so)
target_link_libraries(rnoh_svg PUBLIC libdeviceinfo_ndk.z.so)
# 修正（鸿蒙版 MusicFree）：上游把库搜索目录写死为 aarch64。链接 x86_64（模拟器）目标时，链接器会在这个目录里
# 命中 ARM64 版的 librcp_c.so，报「incompatible with elf_x86_64」。改为按当前编译架构选择 sysroot 子目录。
# hvigor 传入的是 Android 风格的 ABI 名 OHOS_ARCH（arm64-v8a / x86_64），需映射为 sysroot 的三元组前缀。
if(OHOS_ARCH STREQUAL "arm64-v8a")
  set(rnoh_svg_sysroot_triple "aarch64-linux-ohos")
elseif(OHOS_ARCH STREQUAL "x86_64")
  set(rnoh_svg_sysroot_triple "x86_64-linux-ohos")
else()
  message(FATAL_ERROR "rnoh_svg: unsupported OHOS_ARCH \"${OHOS_ARCH}\"")
endif()
target_link_directories(rnoh_svg PUBLIC ${HMOS_SDK_NATIVE}/sysroot/usr/lib/${rnoh_svg_sysroot_triple})
