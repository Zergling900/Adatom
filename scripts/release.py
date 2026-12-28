"""Tagged Adatom desktop releases. No secrets or write permission in either native build."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
TAG = "v" + VERSION
PACKAGES = {
    "Adatom-macos-arm64": [f"Adatom-{VERSION}-macos-arm64.dmg"],
    "Adatom-windows-x64": [
        f"Adatom-{VERSION}-windows-x64-setup.exe",
        f"Adatom-{VERSION}-windows-x64.zip",
    ],
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def command(*args, stdin=None):
    return subprocess.run(
        args, check=True, cwd=ROOT, input=stdin, stdout=subprocess.PIPE, text=True, timeout=240
    ).stdout.strip()


def api(path):
    return json.loads(command("gh", "api", "repos/" + os.environ["GITHUB_REPOSITORY"] + path))


def validate_ref(ref):
    require(
        re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", TAG) and ref == "refs/tags/" + TAG,
        "Use the exact vX.Y.Z tag for the project version",
    )


def release_commit():
    validate_ref(os.environ["GITHUB_REF"])
    repo = api("")
    require(
        os.environ.get("GITHUB_EVENT_NAME") == "push"
        and os.environ.get("GITHUB_REPOSITORY") == "Zergling900/Adatom"
        and repo.get("full_name") == "Zergling900/Adatom"
        and str(repo.get("id")) == "1510289735"
        and repo.get("fork") is False
        and repo.get("private") is False
        and repo.get("visibility") == "public",
        "Unexpected release repository or visibility",
    )
    head = command("git", "rev-parse", "HEAD")
    require(head == api("/commits/" + TAG)["sha"], "Tag and checkout differ")
    command("git", "merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/main")
    return head


def tested_run(head):
    # A PR, preview build or nearby revision is never sufficient for a release.
    runs = api(
        f"/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha={head}&status=success&per_page=10"
    )["workflow_runs"]
    for run in runs:
        if (
            run["head_sha"] != head
            or run["head_branch"] != "main"
            or run["event"] != "push"
            or run["conclusion"] != "success"
        ):
            continue
        artifacts = api(f"/actions/runs/{run['id']}/artifacts")["artifacts"]
        if sorted(a["name"] for a in artifacts if not a["expired"]) == sorted(PACKAGES):
            return str(run["id"])
    return ""


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def checked_assets(root):
    require({p.name for p in root.iterdir()} == set(PACKAGES), "Expected both platforms")
    assets = {}
    for name, packages in PACKAGES.items():
        folder = root / name
        require(folder.is_dir() and not folder.is_symlink(), "Invalid artifact folder")
        allowed = set(packages) | {Path(p).stem + ".sha256" for p in packages}
        require({p.name for p in folder.iterdir()} == allowed, "Unexpected release inventory")
        for file in folder.iterdir():
            require(file.is_file() and not file.is_symlink(), "Unsafe asset")
            require(file.stat().st_size > 0, "Empty asset")
            assets[file.name] = file
        for binary in packages:
            path = folder / binary
            checksum = path.with_suffix(".sha256").read_text("ascii").split()
            require(checksum == [sha(path), binary], "Bad checksum for " + binary)
    return assets


def notes(head, assets):
    lines = [
        "恢复上次的文稿、阅读位置和已保留的助手对话。新增托盘、退出保存保护、重复启动唤醒和版本检查。包含 0.9.4 的栏宽修正与项目文件菜单。",
        "",
        "## 下载与安装",
        "",
        "- **Mac（Apple 芯片）**　打开 DMG，将 Adatom 拖入「应用程序」。",
        "- **Windows 11 x64**　下载末尾为 -setup.exe 的安装程序，也可选 ZIP 完整解压。需要 WebView2。",
        "- 升级前请完整退出、备份工作区。安装包不包含文献库、写作资料、个人设置或模型凭据。",
        "- Mac 尚无 Developer ID 签名与公证，Windows 尚未签名。请核对来源和校验值，保留系统保护。",
        "",
        "## SHA-256",
        "",
    ]
    for name, path in sorted(assets.items()):
        if path.suffix != ".sha256":
            lines.append(f"    {sha(path)}  {name}")
    repo = os.environ["GITHUB_REPOSITORY"]
    base = f"https://github.com/{repo}/blob/{TAG}"
    lines += [
        "",
        (
            f"[版本说明]({base}/CHANGELOG.md) · [使用手册]({base}/docs/USER_GUIDE.md) · "
            f"[Mac]({base}/docs/MACOS.md) · [Windows]({base}/docs/WINDOWS.md)"
        ),
        "",
        f"<!-- adatom-release {head} -->",
    ]
    return "\n".join(lines)


def current_release():
    return next((r for r in api("/releases?per_page=100") if r["tag_name"] == TAG), None)


def publish(head, assets):
    title = f"Adatom {TAG}"
    release = current_release()
    if release is None:
        command(
            "gh",
            "release",
            "create",
            TAG,
            "--draft",
            "--verify-tag",
            "--title",
            title,
            "--notes-file",
            "-",
            stdin=notes(head, assets),
        )
        # A newly created private draft can take several seconds to be listed.
        # Repeat only the read. Never create a second draft or replace an asset.
        for delay in (0, 1, 2, 4, 8, 10):
            if delay:
                time.sleep(delay)
            release = current_release()
            if release is not None:
                break
    require(release is not None, "Cannot find release draft")
    require(
        f"<!-- adatom-release {head} -->" in (release["body"] or ""),
        "Preserving an unrelated release or draft",
    )
    uploaded = {a["name"]: a for a in release["assets"]}
    require(uploaded.keys() <= assets.keys(), "Unexpected asset in draft")
    missing = [str(p) for name, p in assets.items() if name not in uploaded]
    if missing:
        require(release["draft"], "Never replace a published release")
        command("gh", "release", "upload", TAG, *missing)
    # Re-download before publishing. Do not overwrite existing files, even on a retry.
    with tempfile.TemporaryDirectory() as tmp:
        command("gh", "release", "download", TAG, "--dir", tmp)
        received = {p.name: sha(p) for p in Path(tmp).iterdir()}
        require(received == {k: sha(p) for k, p in assets.items()}, "Upload verification failed")
    if release["draft"]:
        require(release_commit() == head, "Release commit changed")
        command("gh", "release", "edit", TAG, "--draft=false", "--verify-tag")
    published = api("/releases/tags/" + TAG)
    require(
        not published["draft"]
        and not published["prerelease"]
        and published["id"] == release["id"]
        and {a["name"] for a in published["assets"]} == set(assets),
        "Incomplete published release",
    )
    print("Published and verified", published["html_url"], "commit", head)
    for asset in published["assets"]:
        print("Verified", asset["name"], asset["size"], "bytes", sha(assets[asset["name"]]))
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as f:
        print(f"[{title}]({published['html_url']})\n\n{notes(head, assets)}", file=f)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("prepare", "publish"))
    args = parser.parse_args()
    head = release_commit()
    if args.mode == "prepare":
        found = tested_run(head)
        require(found, "Complete the desktop tests on this exact main commit before releasing")
        print("Use verified main run " + found)
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as f:
            print("tested_run=" + found, file=f)
    else:
        publish(head, checked_assets(ROOT / "out/release"))
