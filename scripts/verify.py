"""Local desktop checks and opt-in packaging. Never uploads or calls a model."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

from distribution import CONFIG, PRODUCT, ROOT, STEM, VERSION, hosted


def run(*cmd):
    path = shutil.which(str(cmd[0]))
    if not path:
        raise SystemExit(f"Missing {cmd[0]}, check the build guide.")
    print(">", *cmd, flush=True)
    subprocess.run([path, *cmd[1:]], cwd=ROOT, check=True)


def python(script, *args):
    run(sys.executable, "-B", "-X", "utf8", "scripts/" + script, *args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--package", action="store_true", help="create production DMG or ZIP and setup")
    parser.add_argument(
        "--test-ci", action="store_true", help="test a real installer only on fresh hosted Windows"
    )
    parser.add_argument("--out", type=Path)
    parser.add_argument(
        "--skip-gui", action="store_true", help="unit tests only on a headless development machine"
    )
    args = parser.parse_args()
    win = sys.platform == "win32"
    if not win and sys.platform != "darwin":
        parser.error("Use Windows x64 or an Apple Silicon Mac")
    if args.test_ci:
        hosted()
        if args.skip_gui or not args.package:
            parser.error("CI checks require the complete desktop package")
    if args.skip_gui and args.package:
        parser.error("Run the desktop tests before packaging")
    if sys.version_info < (3, 11):
        parser.error("Python 3.11+ required for build tools")
    manifest = tomllib.loads((ROOT / "src-tauri/Cargo.toml").read_text("utf-8"))
    if (
        VERSION != manifest["package"]["version"]
        or VERSION != json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
    ):
        raise ValueError("Version mismatch")
    if PRODUCT != "Adatom" or CONFIG["identifier"] != "io.github.zergling900.adatom":
        raise ValueError("Desktop app identity has changed")
    out = args.out.resolve() if args.out else ROOT / "out" / ("windows" if win else "macos")
    os.environ.update(PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
    os.environ.setdefault("CARGO_BUILD_JOBS", "3")
    for key in list(os.environ):
        if key.startswith(("VITE_ADATOM_", "ADATOM_TEST_", "VITE_CHALK_", "CHALK_QA_")) or key in {
            "ADATOM_DIAGNOSTIC",
            "TAURI_CONFIG",
        }:
            os.environ.pop(key)
    if win:
        # No checkout or build-user name in production debug locations.
        flags = os.environ.get("CARGO_ENCODED_RUSTFLAGS", "").split("\x1f")
        flags.extend(
            [f"--remap-path-prefix={ROOT}=project", f"--remap-path-prefix={Path.home()}=builder"]
        )
        os.environ["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(filter(None, flags))
    run(sys.executable, "-B", "-m", "unittest", "discover", "-s", "scripts", "-p", "test_*.py")
    run("npm", "run", "check")
    if not win:
        python("test-publication.py")
    if not args.skip_gui:
        run("npm", "run", "qa")
    if not args.package:
        return
    if not win:
        run("bash", "scripts/build-macos.sh")
        python("package_macos.py", "--out", str(out))
        return
    run("npm", "run", "build")
    run(
        "cargo",
        "build",
        "--release",
        "--features",
        "tauri/custom-protocol",
        "--locked",
        "--manifest-path",
        "src-tauri/Cargo.toml",
    )
    target = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target"))
    python(
        "distribution.py",
        "--exe",
        str(target / "release/adatom.exe"),
        "--out",
        str(out),
        *(["--test-ci"] if args.test_ci else []),
    )
    archive = str(out / (STEM + ".zip"))
    python("installer_windows.py", archive)
    if args.test_ci:
        python("installer_windows.py", archive, "--test-ci")


if __name__ == "__main__":
    main()
