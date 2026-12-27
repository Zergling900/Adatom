"""Compile a per-user Inno Setup installer from the tested portable package."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

from distribution import ROOT, STEM, VERSION, digest, gui_startup, require, verify

NAME = STEM + "-setup"


def compiler():
    paths = [
        Path(os.environ[key]) / "Inno Setup 6" / "ISCC.exe"
        for key in ("ProgramFiles(x86)", "ProgramFiles")
        if key in os.environ
    ]
    found = shutil.which("ISCC.exe")
    if found:
        paths.append(Path(found))
    for path in paths:
        if path.is_file():
            return path
    raise RuntimeError("Install Inno Setup 6.3+ first. See docs/DEVELOPMENT.md")


def validate_archive(archive):
    require(archive.name == STEM + ".zip", "Unexpected release name")
    expected = archive.with_suffix(".sha256").read_text("ascii").split()
    require(expected == [digest(archive), archive.name], "ZIP digest mismatch")
    verify(archive)


def build(archive):
    validate_archive(archive)
    target = archive.with_name(NAME + ".exe")
    checksum = target.with_suffix(".sha256")
    if target.exists() or checksum.exists():
        raise FileExistsError("Choose a new output directory, preserving the earlier release")
    with tempfile.TemporaryDirectory(prefix="inno-", dir=archive.parent) as tmp:
        stage = Path(tmp)
        with ZipFile(archive) as zipped:
            zipped.extractall(stage)
        shutil.copyfile(ROOT / "src-tauri/icons/icon.ico", stage / "icon.ico")
        template = (ROOT / "scripts/installer.iss").read_text("utf-8")
        (stage / "setup.iss").write_text(template, encoding="utf-8-sig")
        subprocess.run(
            [
                compiler(),
                "/Qp",
                f"/DReleaseVersion={VERSION}",
                f"/DReleaseName={NAME}",
                "setup.iss",
            ],
            check=True,
            cwd=stage,
            timeout=240,
        )
        (stage / target.name).replace(target)
    value = digest(target)
    checksum.write_text(f"{value}  {target.name}\n", encoding="ascii")
    print(target, value)


def test_installer(archive):
    # Never update an existing user's program or uninstall registration as a test.
    require(
        os.environ.get("GITHUB_ACTIONS") == "true"
        and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted",
        "Silent installer tests are only supported on fresh GitHub-hosted Windows runners",
    )

    validate_archive(archive)
    setup = archive.with_name(NAME + ".exe")
    require(
        setup.with_suffix(".sha256").read_text("ascii").split() == [digest(setup), setup.name],
        "Installer digest mismatch",
    )
    with ZipFile(archive) as z:
        raw = z.read("Adatom/manifest.json")
        items = json.loads(raw)["files"]
    flags = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]
    with tempfile.TemporaryDirectory(prefix="install-test-", ignore_cleanup_errors=True) as temp:
        base = Path(temp).resolve()
        folder = base / "测试 安装"
        subprocess.run([setup, *flags, f"/DIR={folder}"], check=True, timeout=120)
        uninstaller = next(folder.glob("unins*.exe"))
        try:
            require((folder / "manifest.json").read_bytes() == raw, "Manifest changed")
            for name, expected in items.items():
                require(digest(folder / name) == expected, "Unexpected installed file: " + name)
            data = gui_startup(folder)
            before = digest(data)
        finally:
            subprocess.run([uninstaller, *flags], check=True, timeout=120)
        require(not (folder / "Adatom.exe").exists(), "Uninstall did not remove program")
        require(digest(data) == before, "Uninstall changed the synthetic library")
    print("PASS: per-user setup, installed contents, GUI, uninstall, separate library retained")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--test-ci", action="store_true", help="GitHub-hosted Windows only")
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Windows x64 is required")
    (test_installer if args.test_ci else build)(args.archive.resolve())
