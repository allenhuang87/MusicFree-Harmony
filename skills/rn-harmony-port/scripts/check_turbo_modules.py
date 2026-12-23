#!/usr/bin/env python3
"""核对 TurboModule 的三层是否齐全。

RNOH 查找原生模块时，先由 C++ 侧按 codegen 生成的名单创建对象，再向 ArkTS 工厂请求实现。
因此三层缺一不可。“有接口声明但没有 ArkTS 实现”会直接导致 JS 侧崩溃，
TurboModuleRegistry.get() 来不及返回 null。

用法：
    python check_turbo_modules.py <项目根目录>

检查的三层：
    1 接口声明   接口文件中以 TurboModuleRegistry.get<...>('模块名') 声明的模块
    2 C++ 名单   codegen 生成的 RNOHGeneratedPackage.h 中的 if (name == "模块名") 分支
    3 工厂登记   ArkTS 包类 createTurboModule 方法中的 name === '模块名' 分支

默认路径按 RNOH 工程的常见布局。布局不同时用参数覆盖：
    --specs-dir --cpp-generated --ets-dir
"""
import argparse
import os
import re
import sys

# 接口声明：TurboModuleRegistry.get<Spec>('Name')，get 与 getEnforcing 都算
DECL_RE = re.compile(r"TurboModuleRegistry\.get(?:Enforcing)?<[^>]+>\(\s*['\"]([A-Za-z0-9_]+)['\"]\s*\)")
# 强制获取（启动必需的模块）
ENFORCING_RE = re.compile(r"TurboModuleRegistry\.getEnforcing<[^>]+>\(\s*['\"]([A-Za-z0-9_]+)['\"]\s*\)")
# C++ 名单：if (name == "Name")
CPP_RE = re.compile(r"\bname\s*==\s*['\"]([A-Za-z0-9_]+)['\"]")
# ArkTS 工厂中登记模块的两种写法：
#   name === 'Name'  /  case 'Name':                模块名直接写字符串字面量
#   case XxxTurboModule.NAME:                       模块名引用实现类上的 NAME 常量
ETS_LITERAL_RE = re.compile(r"\bname\s*===?\s*['\"]([A-Za-z0-9_]+)['\"]|\bcase\s*['\"]([A-Za-z0-9_]+)['\"]\s*:")
ETS_CONST_RE = re.compile(r"\bcase\s+(\w+)\.NAME\s*:")
# 实现类中 NAME 常量的取值：static readonly NAME = '...' 或 static NAME = '...'
NAME_DEF_RE = re.compile(r"static\s+(?:readonly\s+)?NAME\s*(?::\s*string)?\s*=\s*['\"]([A-Za-z0-9_]+)['\"]")


def read(path):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return None


def walk(root, exts):
    if not os.path.isdir(root):
        return
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in ("node_modules", "oh_modules", "build", ".cxx")]
        for f in sorted(files):
            if f.endswith(exts):
                yield os.path.join(base, f)


def rel(path, root):
    return os.path.relpath(path, root).replace(os.sep, "/")


def main():
    ap = argparse.ArgumentParser(description="核对 TurboModule 三层是否齐全")
    ap.add_argument("project", help="项目根目录")
    ap.add_argument("--specs-dir", default="src/native/specs", help="接口声明所在目录（相对项目根目录）")
    ap.add_argument("--cpp-generated", default="harmony/entry/src/main/cpp/generated/RNOHGeneratedPackage.h",
                    help="codegen 生成的 C++ 名单（相对项目根目录）")
    ap.add_argument("--ets-dir", default="harmony/entry/src/main/ets",
                    help="ArkTS 源码目录（相对项目根目录），在其中查找含 createTurboModule 的包类")
    args = ap.parse_args()
    root = os.path.abspath(args.project)

    # ---- 层 1：接口声明 ----
    declared = {}      # 模块名 -> 声明文件
    enforcing = set()  # 以 getEnforcing 获取的模块（启动必需）
    malformed = []     # 含 get 调用但不符合 codegen 要求的文件
    specs_root = os.path.join(root, args.specs_dir)
    spec_files = list(walk(specs_root, (".ts",)))
    for p in spec_files:
        text = read(p) or ""
        enforcing.update(ENFORCING_RE.findall(text))
        names = DECL_RE.findall(text)
        if names:
            for n in names:
                declared.setdefault(n, rel(p, root))
        elif re.search(r"TurboModuleRegistry\.get", text):
            malformed.append(rel(p, root))

    # ---- 层 2：C++ 名单 ----
    cpp_path = os.path.join(root, args.cpp_generated)
    cpp_text = read(cpp_path)
    cpp_generated = cpp_text is not None
    cpp_listed = set(CPP_RE.findall(cpp_text)) if cpp_generated else set()

    # ---- 层 3：ArkTS 工厂登记 ----
    ets_root = os.path.join(root, args.ets_dir)
    ets_files = list(walk(ets_root, (".ets", ".ts")))
    texts = {p: (read(p) or "") for p in ets_files}

    factory_file = next((p for p in ets_files if "createTurboModule" in texts[p]), None)
    factory_text = texts.get(factory_file, "") if factory_file else ""
    registered = {a or b for a, b in ETS_LITERAL_RE.findall(factory_text)}

    # 通过 NAME 常量登记的模块：到各实现类中查 NAME 的取值。
    # 多个类可以定义在同一个文件中（例如集中存放的空实现），因此要在“该类定义之后”的文本里查找，
    # 不能直接取文件中第一个 NAME 定义。
    unresolved = []
    for cls in ETS_CONST_RE.findall(factory_text):
        value = None
        for p in ets_files:
            m = re.search(r"\bclass\s+%s\b" % re.escape(cls), texts[p])
            if not m:
                continue
            defn = NAME_DEF_RE.search(texts[p], m.end())
            if defn:
                value = defn.group(1)
            break
        if value:
            registered.add(value)
        else:
            unresolved.append(cls)

    # ---- 输出 ----
    if not declared:
        sys.exit("未找到任何接口声明。请确认 --specs-dir 指向的目录（当前：%s）" % args.specs_dir)
    print("接口声明 %d 个（其中启动必需 %d 个）" % (len(declared), len(enforcing)))
    print("C++ 名单：%s" % ("%d 个" % len(cpp_listed) if cpp_generated else "未生成（请先运行 codegen 步骤）"))
    print("ArkTS 工厂：%s\n" % (rel(factory_file, root) if factory_file else "未找到含 createTurboModule 的包类"))

    problems = 0
    for name in sorted(declared):
        missing = []
        if cpp_generated and name not in cpp_listed:
            missing.append("C++ 名单")
        if name not in registered:
            missing.append("ArkTS 工厂登记")
        tag = "（启动必需）" if name in enforcing else ""
        if missing:
            problems += 1
            print("  [缺失] %-26s %-8s 缺少：%s    声明于 %s" % (name, tag, "、".join(missing), declared[name]))
        else:
            print("  [齐全] %-26s %s" % (name, tag))

    for f in malformed:
        problems += 1
        print("\n接口声明不符合 codegen 要求：%s" % f)
        print("  文件须以 TurboModuleRegistry.get<Spec>('模块名') 结尾，模块名须为字符串字面量。")

    for name in sorted(registered - set(declared)):
        print("\n  [注意] 工厂中登记了 %s，但没有对应的接口声明。" % name)
        print("         没有接口声明时，ArkTS 工厂收不到该模块的请求，JS 侧取模块会直接崩溃。")

    for cls in unresolved:
        print("\n  [注意] 工厂通过 %s.NAME 登记了一个模块，但未能确定 NAME 的取值。" % cls)
        print("         请手动确认它对应的接口声明存在。")

    if problems:
        print("\n结果：%d 处需要处理。" % problems)
        print("有接口声明但缺少 ArkTS 实现的模块，JS 侧取用时会崩溃。暂不实现时提供空实现并登记。")
        sys.exit(1)

    if not cpp_generated:
        print("结果：接口声明与 ArkTS 工厂一致。C++ 名单尚未生成，生成后请再核对一次。")
    else:
        print("结果：三层齐全。")
    sys.exit(0)


if __name__ == "__main__":
    main()
