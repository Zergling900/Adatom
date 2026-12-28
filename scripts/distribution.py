"""Produce an audited Windows x64 desktop bundle from a native Release executable."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from guide import render
from notices import generate

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text("utf-8"))
PRODUCT = CONFIG["productName"]
EXE = PRODUCT + ".exe"
VERSION = CONFIG["version"]
STEM = f"{PRODUCT}-{VERSION}-windows-x64"
NOTICES = "Third-party notices.txt"
GUIDE = "开始使用.html"
ALLOWED = {EXE, NOTICES, GUIDE}


def require(check, message):
    if not check:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def check_pe(contents):
    if len(contents) < 64 or contents[:2] != b"MZ":
        raise ValueError("Expected a Windows x64 executable")
    offset = struct.unpack_from("<I", contents, 60)[0]
    if contents[offset : offset + 6] != b"PE\0\0\x64\x86":
        raise ValueError("Expected AMD64 machine type")
    return offset


def dll_imports(contents):
    """Read PE32+ imports. A string literal is not necessarily a runtime dependency."""
    pe = check_pe(contents)
    count = struct.unpack_from("<H", contents, pe + 6)[0]
    header_size = struct.unpack_from("<H", contents, pe + 20)[0]
    header = pe + 24
    if header_size < 128 or contents[header : header + 2] != b"\x0b\x02":
        raise ValueError("Missing PE32+ header")
    sections = [
        struct.unpack_from("<IIII", contents, header + header_size + 40 * i + 8) for i in range(count)
    ]

    def file_offset(address):
        for _, start, raw_size, offset in sections:
            if start <= address < start + raw_size:
                return offset + address - start
        raise ValueError("Malformed PE import address")

    directory, size = struct.unpack_from("<II", contents, header + 120)
    if not directory:
        return set()
    base = file_offset(directory)
    imports = set()
    for offset in range(base, base + min(size, 65536), 20):
        name = struct.unpack_from("<I", contents, offset + 12)[0]
        if not name:
            return imports
        addr = file_offset(name)
        end = contents.index(b"\0", addr, addr + 260)
        imports.add(contents[addr:end].decode("ascii").lower())
    raise ValueError("Unterminated PE import list")


def validate_binary(data):
    deps = dll_imports(data)
    require("webview2loader.dll" not in deps, "Use the MSVC build with static WebView2 loader")
    require(
        not deps.intersection({"libgcc_s_seh-1.dll", "libwinpthread-1.dll", "vcruntime140d.dll"}),
        "Unexpected debug or GNU runtime",
    )
    for marker in (
        b"CHALK_DESKTOP_OK",
        b"chalk-verification-",
        b"--adatom-fixture-window",
        b"ADATOM_DIAGNOSTIC",
    ):
        require(marker not in data, "Diagnostic code in production build")


def verify(path):
    with ZipFile(path) as z:
        expected = {PRODUCT + "/" + name for name in ALLOWED | {"manifest.json"}}
        require(
            len(z.namelist()) == len(expected) and set(z.namelist()) == expected,
            "Unexpected ZIP contents",
        )
        for f in z.infolist():
            require(
                0 < f.file_size < 220 * 1024 * 1024 and f.external_attr >> 28 not in (4, 10),
                "Invalid entry",
            )

        def read(name):
            return z.read(PRODUCT + "/" + name)

        manifest = json.loads(read("manifest.json"))
        require(
            manifest.get("version") == VERSION and manifest.get("target") == "x86_64-pc-windows-msvc",
            "Version mismatch",
        )
        require(
            manifest["files"] == {p: hashlib.sha256(read(p)).hexdigest() for p in ALLOWED},
            "Modified bundle",
        )
        validate_binary(read(EXE))
        require(
            PRODUCT in read(GUIDE).decode("utf-8") and b"npm  react " in read(NOTICES),
            "Missing guide or notices",
        )


def hosted():
    require(
        sys.platform == "win32"
        and os.environ.get("GITHUB_ACTIONS") == "true"
        and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted",
        "Only run installation checks on a disposable Windows runner",
    )


def gui_startup(folder):
    """Real production window, disposable hosted user only. Never target a local profile."""
    hosted()
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumWindows.argtypes = [callback, wintypes.LPARAM]
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    profile = Path(os.environ["APPDATA"]) / CONFIG["identifier"]
    db = profile / "libraries/local-v1/library.sqlite3"
    proc = subprocess.Popen([str(folder / EXE)], cwd=folder)
    window = []

    @callback
    def visible(hwnd, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == proc.pid and user32.IsWindowVisible(hwnd):
            window.append(hwnd)
        return True

    try:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            require(proc.poll() is None, "Production application exited early")
            window.clear()
            user32.EnumWindows(visible, 0)
            if window and db.is_file() and db.stat().st_size > 0:
                time.sleep(2)
                require(proc.poll() is None, "Desktop window exited during initialization")
                from resident_smoke import verify_resident

                verify_resident(proc, folder / EXE)
                print("PASS: production desktop window and isolated profile")
                return db
            time.sleep(0.4)
        raise RuntimeError(f"No initialized desktop window; visible={bool(window)}, db={db.is_file()}")
    finally:
        if proc.poll() is None:
            # Only this test application's process tree on the disposable hosted runner.
            subprocess.run(
                [
                    str(Path(os.environ["SystemRoot"]) / "System32/taskkill.exe"),
                    "/T",
                    "/F",
                    "/PID",
                    str(proc.pid),
                ],
                timeout=20,
                check=False,
            )
        proc.wait(timeout=20)


def build(exe, out, test_ci):
    if test_ci:
        hosted()
    target = out / (STEM + ".zip")
    hashes = target.with_suffix(".sha256")
    require(not target.exists() and not hashes.exists(), "Choose a new destination for this build")
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out, prefix="bundle-", ignore_cleanup_errors=True) as scratch:
        stage = Path(scratch) / PRODUCT
        stage.mkdir()
        data = exe.read_bytes()
        validate_binary(data)
        (stage / EXE).write_bytes(data)
        generate(stage / NOTICES, "x86_64-pc-windows-msvc")
        (stage / GUIDE).write_text(render("windows"), encoding="utf-8")
        files = {name: digest(stage / name) for name in sorted(ALLOWED)}
        manifest = dict(version=VERSION, target="x86_64-pc-windows-msvc", files=files)
        (stage / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        archive = Path(scratch) / target.name
        with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=7) as z:
            for name in sorted(ALLOWED | {"manifest.json"}):
                z.write(stage / name, PRODUCT + "/" + name)
        verify(archive)
        if test_ci:
            extracted = stage.parent / "本机 验收"
            with ZipFile(archive) as z:
                z.extractall(extracted)
            gui_startup(extracted / PRODUCT)
        archive.replace(target)
    hashes.write_text(f"{digest(target)}  {target.name}\n", encoding="ascii")
    print("PASS: portable archive, PE32+ imports, file manifest and checksum", target.name)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--exe", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--test-ci", action="store_true")
    args = p.parse_args()
    if sys.platform != "win32":
        p.error("Build on 64-bit Windows with MSVC and WebView2")
    build(args.exe.resolve(), args.out.resolve(), args.test_ci)
