#!/usr/bin/env python3
"""把 HAP 安装到鸿蒙设备或模拟器，并做一轮基础验证。

用法：
    python verify_package.py <项目根目录> [--bundle <包名>] [--ability EntryAbility] [--hap <安装包>]
                             [--hdc <hdc 路径>] [--shot <截图保存路径>] [--text 期望出现的文字 ...]
    python verify_package.py <项目根目录> --check-only      只核对安装包，不安装、不需要设备

执行并报告：
    1 安装包内的 JS 包是否与工程中最新生成的 JS 包一致（排除“装的是旧代码”）
    2 安装、冷启动后进程是否存在
    3 日志中的 JS 异常、崩溃、缺失的原生模块与组件
    4 界面元素树中的文字清单（判断首页是否完整显示）
    5 可选：截屏；期望出现的文字是否在界面上

第 1 步不需要设备。安装会把应用装到连接的设备上（保留应用数据）。

hdc 的默认位置按 DevEco Studio 的常见安装路径查找，找不到时用 --hdc 指定。
设备需已开机并解锁；模拟器需已启动。
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import zipfile

HDC_CANDIDATES = [
    os.environ.get("HDC", ""),
    r"D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe",
    r"C:\Program Files\Huawei\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe",
    "/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc",
    "hdc",
]

JS_IN_HAP = "resources/rawfile/hermes_bundle.hbc"


def run(cmd, timeout=120, check=False):
    """执行命令，返回 (退出码, 合并后的输出)。输出统一去掉回车符。"""
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)
    out = (p.stdout or b"").decode("utf-8", "replace") + (p.stderr or b"").decode("utf-8", "replace")
    return p.returncode, out.replace("\r", "")


class Hdc:
    def __init__(self, exe):
        self.exe = exe

    def shell(self, cmd, timeout=60):
        rc, out = run([self.exe, "shell", cmd], timeout=timeout)
        return out.strip()

    def recv(self, remote, local):
        rc, out = run([self.exe, "file", "recv", remote, local], timeout=120)
        return rc == 0 and os.path.isfile(local)


def find_hdc(explicit):
    for c in ([explicit] if explicit else []) + HDC_CANDIDATES:
        if c and (os.path.isfile(c) or not os.path.dirname(c)):
            if run([c, "version"])[0] == 0:
                return c
    return None


def main():
    ap = argparse.ArgumentParser(description="安装 HAP 并做基础验证")
    ap.add_argument("project", help="项目根目录")
    ap.add_argument("--bundle", default=None, help="应用包名，默认从 harmony/AppScope/app.json5 读取")
    ap.add_argument("--ability", default="EntryAbility", help="启动的 Ability 名称")
    ap.add_argument("--hap", default=None, help="安装包路径，默认取 harmony/entry/build/default/outputs/default/entry-default-signed.hap")
    ap.add_argument("--hdc", default=None, help="hdc 可执行文件路径")
    ap.add_argument("--shot", default=None, help="截屏并保存到指定路径")
    ap.add_argument("--text", nargs="*", default=[], help="界面上应出现的文字（可多个）")
    ap.add_argument("--settle", type=int, default=13, help="启动后等待的秒数")
    ap.add_argument("--check-only", action="store_true",
                    help="只核对安装包内的 JS 包是否为最新，不安装、不需要设备")
    args = ap.parse_args()
    root = os.path.abspath(args.project)

    # 包名
    bundle = args.bundle
    if not bundle:
        cfg = os.path.join(root, "harmony", "AppScope", "app.json5")
        try:
            with open(cfg, encoding="utf-8-sig") as f:
                # json5 中键名可能带引号（"bundleName":）也可能不带（bundleName:），引号按可选处理
                m = re.search(r"""bundleName["']?\s*:\s*["']([^"']+)["']""", f.read())
            bundle = m.group(1) if m else None
        except OSError as e:
            print("提示：无法读取 %s（%s），请用 --bundle 指定包名" % (os.path.relpath(cfg, root), e.strerror))
        except UnicodeError as e:
            print("提示：%s 不是 UTF-8 编码（%s），请用 --bundle 指定包名" % (os.path.relpath(cfg, root), e))
    if not bundle:
        sys.exit("错误：无法确定包名，请用 --bundle 指定。")

    hap = args.hap or os.path.join(root, "harmony", "entry", "build", "default", "outputs",
                                   "default", "entry-default-signed.hap")
    if not os.path.isfile(hap):
        sys.exit("错误：找不到安装包 %s" % hap)

    ok = True
    print("包名：%s" % bundle)
    print("安装包：%s（%s）" % (hap, time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(os.path.getmtime(hap)))))

    # 1 JS 包是否为最新（不需要设备）
    print("\n[1] 安装包内的 JS 包")
    local_hbc = os.path.join(root, "harmony", "entry", "src", "main", "resources", "rawfile", "hermes_bundle.hbc")
    try:
        with zipfile.ZipFile(hap) as z:
            in_hap = z.read(JS_IN_HAP)
        head = in_hap[:4].hex()
        print("  文件头：%s（%s）" % (head, "Hermes 字节码" if head == "c61fbc03" else "不是 Hermes 字节码"))
        if os.path.isfile(local_hbc):
            with open(local_hbc, "rb") as f:
                same = f.read() == in_hap
            print("  与工程中最新生成的 JS 包一致：%s" % ("是" if same else "否"))
            if not same:
                ok = False
                print("  -> 不一致。安装包里是旧的 JS 代码。重新执行 JS 打包并重新编译后再验证。")
        else:
            print("  工程中未找到 %s，跳过一致性比较" % os.path.relpath(local_hbc, root))
    except KeyError:
        ok = False
        print("  安装包中没有 %s" % JS_IN_HAP)
    except (OSError, zipfile.BadZipFile) as e:
        ok = False
        print("  无法读取安装包：%s" % e)

    if args.check_only:
        print("\n结果：%s" % ("安装包内的 JS 包是最新生成的。" if ok else "安装包内的 JS 包不是最新的。"))
        sys.exit(0 if ok else 1)

    hdc = find_hdc(args.hdc)
    if not hdc:
        sys.exit("错误：找不到 hdc。请用 --hdc 指定它的路径。")
    h = Hdc(hdc)
    run([hdc, "start"])
    time.sleep(1)
    targets = run([hdc, "list", "targets"])[1].strip()
    targets = "\n".join(l for l in targets.splitlines() if l.strip() and "Empty" not in l)
    if not targets:
        ok = False
        print("\n结果：没有已连接的设备，未执行安装与启动验证。请连接真机或启动模拟器后重试。")
        sys.exit(1)

    print("\n设备：%s" % targets.splitlines()[0].strip())

    # 2 安装与启动
    print("\n[2] 安装与启动")
    rc, out = run([hdc, "install", "-r", hap], timeout=300)
    if "successfully" not in out:
        ok = False
        print("  安装失败：%s" % out.strip()[:300])
        print("  常见原因：签名与包名不匹配；module.json5 中声明了非 normal 级别的权限（错误码 9568289）；"
              "设备上已有同包名的应用且签名不同。")
        sys.exit(1)
    print("  安装成功")

    h.shell("hilog -r")
    h.shell("aa force-stop %s" % bundle)
    time.sleep(1)
    h.shell("aa start -a %s -b %s" % (args.ability, bundle))
    pid = ""
    for _ in range(4):
        time.sleep(4 if not pid else 2)
        pid = h.shell("pidof %s" % bundle)
        if pid:
            break
    print("  进程：%s" % (("运行中（pid %s）" % pid.split()[0]) if pid else "未运行"))
    if not pid:
        ok = False
        print("  -> 启动后进程不存在。查看崩溃日志：/data/log/faultlog/faultlogger/")
        sys.exit(1)
    time.sleep(max(0, args.settle - 8))

    # 3 日志
    print("\n[3] 日志检查（启动以来的）")
    log = h.shell("hilog -x", timeout=90)
    checks = [
        ("JS 异常", r"JS exception"),
        ("崩溃或卡死", r"jscrash|cppcrash|appfreeze"),
        ("找不到原生模块", r"Couldn't find Turbo Module|Turbo Module '[^']+' not found"),
        ("找不到组件绑定", r"Couldn't find ComponentJSIBinder"),
    ]
    for label, pattern in checks:
        hits = sorted(set(re.findall(pattern, log)))
        n = len(re.findall(pattern, log))
        if n:
            ok = False
        print("  %-12s %d 条%s" % (label, n, ("  " + "、".join(hits[:3])) if hits else ""))
    if "JS exception" in log:
        print("  -> JS 异常详情：")
        for line in [l for l in log.splitlines() if "JS exception" in l][:5]:
            print("     " + re.sub(r"^.*JS exception:?\s*", "", line)[:200])

    # 4 界面元素树
    print("\n[4] 界面元素")
    remote = "/data/local/tmp/_verify_layout.json"
    h.shell("uitest dumpLayout -p %s" % remote, timeout=60)
    raw = h.shell("cat %s" % remote, timeout=60)
    texts, nodes = [], 0
    try:
        tree = json.loads(raw)
        stack = [tree]
        while stack:
            n = stack.pop()
            nodes += 1
            t = str((n.get("attributes") or {}).get("text") or "").strip()
            if t:
                texts.append(t)
            stack.extend(n.get("children") or [])
    except ValueError:
        print("  无法读取界面元素树（设备可能仍在启动界面或已锁屏）")
        ok = False
    uniq = list(dict.fromkeys(texts))
    print("  节点数：%d" % nodes)
    print("  文字（前 30 项）：%s" % " | ".join(uniq[:30]))
    if "应用遇到了问题" in uniq:
        ok = False
        print("  -> 应用显示了错误页。按 known-issues.md 中“TypeError”等条目排查。")
    if nodes < 80:
        print("  -> 节点数偏少，界面可能未完整显示。全白屏幕通常只有几十个节点。")

    # 5 截屏与期望文字
    if args.shot:
        print("\n[5] 截屏")
        rp = "/data/local/tmp/_verify_shot.jpeg"
        h.shell("snapshot_display -f %s" % rp, timeout=60)
        out_path = os.path.abspath(args.shot)
        if h.recv(rp, out_path):
            size = os.path.getsize(out_path)
            print("  已保存：%s（%d 字节）" % (out_path, size))
            print("  %s" % ("全白屏幕的截图通常在 60 KB 左右，此截图明显更大，屏幕上应有内容。"
                           if size > 80000 else "截图较小，屏幕上可能内容很少或为空白。"))
        else:
            print("  截屏文件取回失败")
    if args.text:
        print("\n[6] 期望出现的文字")
        for t in args.text:
            hit = any(t in u for u in uniq)
            if not hit:
                ok = False
            print("  [%s] %s" % ("找到" if hit else "未找到", t))

    print("\n结果：%s" % ("基础验证通过。交互、手势、业务流程需进一步验证。" if ok else "存在问题，见上。"))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
