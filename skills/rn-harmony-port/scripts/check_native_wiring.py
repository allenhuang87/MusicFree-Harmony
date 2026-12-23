#!/usr/bin/env python3
"""核对有原生代码的三方库在鸿蒙工程中的登记是否一致。

手动接入一个三方库时，需要在四处同步登记，并加入自动链接的排除列表。
漏掉任何一处都会在编译或运行期出错，其中“C++ 包未登记”只在运行期表现为组件不显示，不报错。

用法：
    python check_native_wiring.py <项目根目录>

检查内容：
    A 自动链接的排除列表是否一致（package.json 的 link 脚本参数 与 hvigorfile.ts）
    B CMake 中加入编译的每个库，是否在 C++ 与 ArkTS 两侧都有对应的包登记
    C 含 C++ 包类的库（src/main/cpp 下有 “: public Package”），其 C++ 包是否已登记
      —— 自动链接的库由生成的名单覆盖，未生成名单时这部分只作提示

默认路径按 RNOH 工程的常见布局，不同时用参数覆盖。
"""
import argparse
import json
import os
import re
import sys

SKIP_DIRS = ("node_modules", "oh_modules", "build", ".cxx", "compat")


def read(path):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return None


def rel(path, root):
    return os.path.relpath(path, root).replace(os.sep, "/")


def find_one(root, relpath):
    p = os.path.join(root, relpath)
    return p if os.path.isfile(p) else None


def main():
    ap = argparse.ArgumentParser(description="核对三方库在鸿蒙工程中的登记")
    ap.add_argument("project", help="项目根目录")
    ap.add_argument("--harmony", default="harmony", help="鸿蒙工程目录（相对项目根目录）")
    args = ap.parse_args()
    root = os.path.abspath(args.project)
    h = os.path.join(root, args.harmony)

    paths = {
        "package.json": os.path.join(root, "package.json"),
        "hvigorfile": find_one(root, os.path.join(args.harmony, "entry", "hvigorfile.ts")),
        "cmake": find_one(root, os.path.join(args.harmony, "entry", "src", "main", "cpp", "CMakeLists.txt")),
        "cpp_provider": find_one(root, os.path.join(args.harmony, "entry", "src", "main", "cpp", "PackageProvider.cpp")),
        "ets_provider": find_one(root, os.path.join(args.harmony, "entry", "src", "main", "ets", "PackageProvider.ets")),
        "autolink_factory": find_one(root, os.path.join(args.harmony, "entry", "src", "main", "cpp", "RNOHPackagesFactory.h")),
    }
    texts = {k: read(v) for k, v in paths.items()}
    missing_files = [k for k, v in texts.items() if v is None]
    problems = 0
    notes = 0

    if "package.json" in missing_files:
        sys.exit("错误：无法读取 package.json")
    if missing_files:
        print("未找到以下文件，相应检查已跳过（用 --harmony 指定鸿蒙工程目录）：")
        for k in missing_files:
            print("  %s" % k)
        print()

    # ---------- A 自动链接排除列表 ----------
    print("A. 自动链接的排除列表")
    scripts = json.loads(texts["package.json"]).get("scripts", {})
    link_cmd = next((v for v in scripts.values() if "link-harmony" in v), "")
    m = re.search(r"--exclude-npm-packages\s+(.*?)(?:\s--|\s*\|\s|\s*$)", link_cmd)
    npm_excl = set(m.group(1).split()) if m else set()

    hv_excl = set()
    if texts["hvigorfile"]:
        # 只取 excludeNpmPackages: [ ... ] 数组内部的内容
        hm = re.search(r"excludeNpmPackages\s*:\s*\[([^\]]*)\]", texts["hvigorfile"])
        if hm:
            hv_excl = set(re.findall(r"['\"]([@/\w.-]+)['\"]", hm.group(1)))
    print("  package.json 的 link 脚本：%s" % (", ".join(sorted(npm_excl)) or "（无排除项）"))
    print("  hvigorfile.ts           ：%s" % (", ".join(sorted(hv_excl)) or
                                              ("（无排除项）" if texts["hvigorfile"] else "未找到文件")))
    if texts["hvigorfile"]:
        for x in sorted(npm_excl - hv_excl):
            problems += 1
            print("  [不一致] %s 在 link 脚本中被排除，但 hvigorfile.ts 中没有。" % x)
        for x in sorted(hv_excl - npm_excl):
            problems += 1
            print("  [不一致] %s 在 hvigorfile.ts 中被排除，但 link 脚本中没有。" % x)
        if npm_excl == hv_excl:
            print("  两处一致。")
    print()

    # ---------- B / C C++ 侧 ----------
    oh_modules = os.path.join(h, "oh_modules")
    cmake = texts["cmake"] or ""
    cpp_provider = texts["cpp_provider"] or ""
    ets_provider = texts["ets_provider"] or ""
    autolink = texts["autolink_factory"]

    # CMake 中加入编译的库。路径以变量的形式书写（如 "${OH_MODULES_DIR}/<包>/src/main/cpp"），
    # 文本中不含字面的 oh_modules，因此只按路径结尾“/<包>/src/main/cpp”匹配。
    cmake_libs = {}
    for pkg in re.findall(r"((?:@[\w.-]+/)?[\w.-]+)/src/main/cpp", cmake):
        cmake_libs.setdefault(pkg, None)
    cmake_libs.pop("@rnoh/react-native-openharmony", None)  # 框架自身由 RNOH_CPP_DIR 单独引入

    cmake_libs.pop("entry", None)  # 应用自己的模块

    # 应用自身与框架的包类，不属于三方库，检查时排除
    OWN_CLASSES = {"RNOHCorePackage", "RNOHGeneratedPackage"}

    # 应用中已登记的包类：C++ 侧（手动登记 + 自动链接名单）与 ArkTS 侧。
    # ArkTS 侧按“从哪个包导入”归属，不按类名：应用以 import X from '<包名>' 引入包类时，
    # 本地使用的名字（X）可以与库中的类名不同（默认导出的类尤其如此）。
    cpp_registered = set(re.findall(r"make_shared<\s*(?:rnoh::)?(\w+)\s*>", cpp_provider)) - OWN_CLASSES
    cpp_autolinked = set(re.findall(r"make_shared<\s*(?:rnoh::)?(\w+)\s*>", autolink or "")) - OWN_CLASSES
    ets_registered = set(re.findall(r"new\s+(\w+)\s*\(", ets_provider)) - OWN_CLASSES
    # 本地名 -> 来源包。应用以 import X from '<包名>' 引入包类时，本地使用的名字（X）
    # 可以与库中的类名不同（默认导出的类尤其如此），因此按导入来源判断登记。
    ets_imported = dict(re.findall(r"import\s+(\w+)\s+from\s+['\"]([@/\w.-]+)['\"]", ets_provider))

    # 各库提供的包类。
    # C++：继承自 Package 的类，以及进一步继承自这些类的子类（库常用 Base...Package + 具体类两层结构）。
    # ArkTS：在库的 ets 源码中查找继承自 RNPackage / RNOHPackage 的类（不从 index.ets 的导出语句推断，
    #        那里会出现框架基类等无关名字）。
    lib_cpp_pkg, lib_ets_pkg = {}, {}
    if os.path.isdir(oh_modules):
        pkgs = []
        for scope in sorted(os.listdir(oh_modules)):
            sp = os.path.join(oh_modules, scope)
            if not os.path.isdir(sp) or scope.startswith("."):
                continue
            if scope.startswith("@"):
                pkgs += ["%s/%s" % (scope, n) for n in sorted(os.listdir(sp))]
            else:
                pkgs.append(scope)
        for pkg in pkgs:
            if pkg == "@rnoh/react-native-openharmony":
                continue
            pdir = os.path.join(oh_modules, pkg)

            names = set()
            cpp_dir = os.path.join(pdir, "src", "main", "cpp")
            for base, dirs, files in os.walk(cpp_dir) if os.path.isdir(cpp_dir) else []:
                dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                for f in files:
                    if f.endswith((".h", ".hpp")):
                        t = read(os.path.join(base, f)) or ""
                        names.update(re.findall(r"class\s+(\w+)\s*:\s*public\s+(?:rnoh::)?\w*Package\b", t))
            # 追加继承自上述类的子类
            for _ in range(2):
                for base, dirs, files in os.walk(cpp_dir) if os.path.isdir(cpp_dir) else []:
                    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                    for f in files:
                        if f.endswith((".h", ".hpp")):
                            t = read(os.path.join(base, f)) or ""
                            for c in re.findall(r"class\s+(\w+)\s*:\s*public\s+(?:rnoh::)?(\w+)\s*\{?", t):
                                if c[1] in names and c[0] not in names:
                                    names.add(c[0])
            if names:
                lib_cpp_pkg[pkg] = names

            enames = set()
            ets_dir = os.path.join(pdir, "src", "main", "ets")
            for base, dirs, files in os.walk(ets_dir) if os.path.isdir(ets_dir) else []:
                dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                for f in files:
                    # 只看 ArkTS / TS 源码。部分库把 C++ 头文件也放在 ets 目录下，其中的类名与 C++ 侧相同，
                    # 混入后会把 C++ 的类误认为 ArkTS 的类。
                    if f.endswith((".ets", ".ts")):
                        t = read(os.path.join(base, f)) or ""
                        enames.update(re.findall(
                            r"(?:class|export\s+default\s+class)\s+(\w+)\s+extends\s+(?:\w+\.)?(?:RNPackage|RNOHPackage)\b", t))
            if enames:
                lib_ets_pkg[pkg] = enames

    def cpp_state(pkg):
        """返回该库 C++ 包类的登记状态说明，None 表示已登记。"""
        names = lib_cpp_pkg.get(pkg)
        if not names:
            return None  # 该库没有 C++ 包类（只有 ArkTS 一侧）
        if names & cpp_registered:
            return None
        if autolink is not None and (names & cpp_autolinked):
            return None
        if autolink is None:
            return "C++ 包类（%s）未在 PackageProvider.cpp 中登记；自动链接名单尚未生成，生成后请复核" \
                % ", ".join(sorted(names))
        return "C++ 包类（%s）未登记：既不在 PackageProvider.cpp 中，也不在自动链接名单中" \
            % ", ".join(sorted(names))

    def ets_state(pkg):
        """返回该库 ArkTS 包类的登记状态说明，None 表示已登记。"""
        names = lib_ets_pkg.get(pkg)
        if not names:
            return None
        # 已登记的三种表现：库中的类名被直接构造；该包被导入且导入的本地名被构造；
        # 或应用按子路径导入该包（包名作为前缀出现）。
        if names & ets_registered:
            return None
        if any(ets_imported.get(n) == pkg for n in ets_registered):
            return None
        if any(imp == pkg or imp.startswith(pkg + "/") for imp in ets_imported.values()):
            return None
        return "ArkTS 包类（%s）未在 PackageProvider.ets 中登记" % ", ".join(sorted(names))

    print("B. 手动接入的库（在 CMake 中加入编译的库）")
    if not cmake_libs:
        print("  未在 CMakeLists.txt 中找到三方库，或该文件不存在。")
    for pkg in sorted(cmake_libs):
        issues = [s for s in (cpp_state(pkg), ets_state(pkg)) if s]
        hint = None
        if pkg not in npm_excl and link_cmd:
            hint = "未加入自动链接排除列表（若该库由自动链接处理，此项可忽略）"
        if any("请复核" in s for s in issues):
            notes += 1
            tag = "待确认"
        elif issues:
            problems += 1
            tag = "缺失"
        else:
            tag = "正常"
        print("  [%s] %s" % (tag, pkg))
        if pkg in lib_cpp_pkg:
            print("           C++ 包类：%s" % ", ".join(sorted(lib_cpp_pkg[pkg])))
        if pkg in lib_ets_pkg:
            print("           ArkTS 包类：%s" % ", ".join(sorted(lib_ets_pkg[pkg])))
        for s in issues:
            print("           -> %s" % s)
        if hint:
            print("           -> %s" % hint)
    print()

    print("C. 有 C++ 包类但未在 CMake 中加入编译的库")
    unlisted = sorted(set(lib_cpp_pkg) - set(cmake_libs))
    if not unlisted:
        print("  （无）")
    for pkg in unlisted:
        s = cpp_state(pkg)
        if s is None:
            print("  [正常] %s（由自动链接登记）" % pkg)
        elif "请复核" in s:
            notes += 1
            print("  [待确认] %s：%s" % (pkg, s))
        else:
            problems += 1
            print("  [缺失] %s：%s" % (pkg, s))
    print()

    if problems:
        print("结果：%d 处需要处理。" % problems +
              ("另有 %d 项待确认。" % notes if notes else ""))
        print("提示：C++ 包未登记的库能通过编译，但组件在运行期不显示，且不报错。")
        sys.exit(1)
    print("结果：未发现登记缺失。" + ("另有 %d 项待确认。" % notes if notes else ""))


if __name__ == "__main__":
    main()
