#!/usr/bin/env python3
"""依赖盘点：把 React Native 项目的依赖按移植鸿蒙时的处理方式分类。

用法：
    python survey_deps.py <项目根目录> [--json <输出文件>] [--no-network]

分类：
    pure-js     纯 JS 库，不含原生代码，可直接使用
    ported      存在鸿蒙移植版（附加包，与原包同时安装）
    no-port     含原生代码但未找到鸿蒙移植版，需要替代实现或功能降级
    local       本项目自己的原生模块（有 TurboModule 接口声明的）
    unknown     无法判断（通常是项目内部路径或 git 依赖）

判断“是否含原生代码”的依据：包目录中是否存在 android/、ios/、harmony/ 目录，
或 package.json 中是否有 codegenConfig、react-native 字段。

“未找到移植版”只表示在 npm 的两种移植版前缀下没有查到，不代表确实无法移植：
某些库通过其他包名提供鸿蒙实现，需要人工确认。

--no-network 时不查询 npm，只做本地分析（速度更快，但无法确认移植版）。
"""
import argparse
import json
import os
import subprocess
import sys

PORT_PREFIXES = ("@react-native-oh-tpl/", "@react-native-ohos/")

# 已知的鸿蒙移植版，其包名与原包名不构成“前缀 + 原包名”的关系
KNOWN_PORTS = {
    "@dr.pogodin/react-native-fs": "react-native-fs",  # 鸿蒙移植版基于 react-native-fs
}

# 已确认没有鸿蒙移植版的库（截至 2026-12）。版本更新后可能变化，需人工复核
KNOWN_NO_PORT = {
    "react-native-mmkv",
    "react-native-nitro-modules",
    "@shopify/react-native-skia",
    "@react-native-community/netinfo",
}


def read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def npm_view(package, field):
    """查询 npm 上某个包的字段。包不存在或无该字段时返回 None。"""
    env = {k: v for k, v in os.environ.items()
           if k.lower() not in ("http_proxy", "https_proxy")}
    try:
        out = subprocess.run(
            ["npm", "view", package, field, "--json"],
            capture_output=True, text=True, timeout=40, env=env,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    text = out.stdout.strip()
    if out.returncode != 0 or not text or text in ("undefined", ""):
        return None
    try:
        return json.loads(text)
    except ValueError:
        return text


def has_native_code(pkg_dir, info):
    """包是否包含平台原生代码。

    依据二选一：包目录中有平台原生目录（android/、ios/、harmony/）；
    或 package.json 声明了 codegenConfig（需要生成原生胶水代码）。
    不把 package.json 的 react-native 字段作为依据：很多纯 JS 库
    为了支持 React Native 也会声明该字段，据此判断会把它们误分为需要移植。
    """
    for name in ("android", "ios", "harmony"):
        if os.path.isdir(os.path.join(pkg_dir, name)):
            return True
    return bool(info.get("codegenConfig"))


def main():
    ap = argparse.ArgumentParser(description="React Native 依赖的鸿蒙移植分类")
    ap.add_argument("project", help="项目根目录")
    ap.add_argument("--json", help="把完整结果写入 JSON 文件")
    ap.add_argument("--no-network", action="store_true", help="不查询 npm")
    args = ap.parse_args()

    root = os.path.abspath(args.project)
    manifest = read_json(os.path.join(root, "package.json"))
    if manifest is None:
        sys.exit("错误：无法读取 %s" % os.path.join(root, "package.json"))

    deps = {}
    deps.update(manifest.get("dependencies", {}))
    deps.update(manifest.get("devDependencies", {}))

    # 本项目自己的原生模块：依据接口声明所在的目录名推断
    spec_names = set()
    for base, _dirs, files in os.walk(os.path.join(root, "src")):
        if os.path.basename(base) == "specs" and "native" in base.split(os.sep):
            for f in files:
                if f.endswith(".ts") and not f.endswith(".d.ts"):
                    spec_names.add(f[:-3])

    result = {"pure-js": [], "ported": [], "no-port": [], "local": [], "unknown": []}
    installed_ports = {k: v for k, v in deps.items() if k.startswith(PORT_PREFIXES)}

    for name in sorted(deps):
        if name.startswith(PORT_PREFIXES) or name in (
                "react-native",
                "@react-native-oh/react-native-harmony",
                "@react-native-oh/react-native-harmony-cli"):
            continue  # 框架本身、移植版与运行时不参与分类
        entry = {"name": name, "version": deps[name]}
        pkg_dir = os.path.join(root, "node_modules", name)
        info = read_json(os.path.join(pkg_dir, "package.json"))
        if info is None:
            entry["note"] = "未安装或无法读取，无法判断"
            result["unknown"].append(entry)
            continue

        if not has_native_code(pkg_dir, info):
            result["pure-js"].append(entry)
            continue

        if name in KNOWN_NO_PORT:
            entry["note"] = "已确认没有鸿蒙移植版"
            result["no-port"].append(entry)
            continue

        port_name = KNOWN_PORTS.get(name)
        if port_name:
            entry["port_of"] = port_name
        candidates = [p + (port_name or name) for p in PORT_PREFIXES]

        # 已安装的移植版优先作为依据
        installed = [c for c in candidates if c in installed_ports]
        if installed:
            entry["port"] = "%s@%s" % (installed[0], installed_ports[installed[0]])
        elif args.no_network:
            entry["port"] = "未查询（--no-network）"
        else:
            for c in candidates:
                v = npm_view(c, "version")
                if v:
                    entry["port"] = "%s@%s" % (c, v)
                    break

        if entry.get("port"):
            result["ported"].append(entry)
        else:
            entry.setdefault("note", "未找到鸿蒙移植版，需要替代实现或功能降级")
            result["no-port"].append(entry)

    # 项目自己的原生模块单独列出
    for n in sorted(spec_names):
        result["local"].append({"spec": "src/**/native/specs/%s.ts" % n})

    print("依赖分类（共 %d 个）" % len(deps))
    labels = {
        "pure-js": "纯 JS，可直接使用",
        "ported": "有鸿蒙移植版（附加包）",
        "no-port": "没有移植版，需要替代或降级",
        "local": "本项目自己的原生模块（接口声明）",
        "unknown": "无法判断",
    }
    for key in ("pure-js", "ported", "no-port", "local", "unknown"):
        items = result[key]
        print("\n[%s] %s — %d 项" % (key, labels[key], len(items)))
        for it in items:
            line = "  " + (it.get("name") or it.get("spec") or "?")
            if "version" in it:
                line += "@" + str(it["version"])
            if "port" in it:
                line += "  ->  " + str(it["port"])
            if "note" in it:
                line += "  (" + it["note"] + ")"
            print(line)

    if result["ported"]:
        print("\n下一步：对每个有移植版的库，查询它配套的原包版本：")
        for it in result["ported"]:
            if "@" in it.get("port", ""):
                print("  npm view %s peerDependencies" % it["port"].split("@")[0]
                      if not it["port"].startswith("@")
                      else "  npm view %s peerDependencies" % it["port"].rsplit("@", 1)[0])
    if result["no-port"]:
        print("\n没有移植版的库需要逐个确定处理方式：内置能力替代 / 自写替代实现 / 功能降级。")

    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        print("\n完整结果已写入 %s" % args.json)


if __name__ == "__main__":
    main()
