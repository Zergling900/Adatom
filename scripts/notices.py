"""Collect notices from installed dependency manifests, without including local paths."""

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def npm_dependencies():
    pending = [
        (ROOT, name)
        for name in json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["dependencies"]
    ]
    seen = set()
    modules = (ROOT / "node_modules").resolve()
    while pending:
        base, name = pending.pop()
        path = None
        for parent in [base, *base.parents]:
            if parent != ROOT and not parent.is_relative_to(modules):
                break
            directory = parent / "node_modules" / name
            if (directory / "package.json").is_file():
                path = directory.resolve()
                break
        if path is None:
            continue
        if path in seen or not path.is_relative_to(modules) or not (path / "package.json").exists():
            continue
        seen.add(path)
        data = json.loads((path / "package.json").read_text(encoding="utf-8"))
        pending.extend((path, item) for item in data.get("dependencies", {}))
        yield path, data["name"], data["version"], data.get("license", ""), "npm"


def rust_dependencies(target):
    meta = subprocess.check_output(
        [
            "cargo",
            "metadata",
            "--format-version",
            "1",
            "--locked",
            "--offline",
            "--filter-platform",
            target,
            "--manifest-path",
            str(ROOT / "src-tauri/Cargo.toml"),
        ],
        cwd=ROOT,
    )
    for crate in json.loads(meta)["packages"]:
        if (crate["source"] or "").startswith("registry+"):
            yield (
                Path(crate["manifest_path"]).parent,
                crate["name"],
                crate["version"],
                crate["license"],
                "crates.io",
            )


def generate(output, target):
    inventory = []
    texts = {}
    for path, name, version, license_name, source in sorted(
        [*npm_dependencies(), *rust_dependencies(target)], key=lambda row: (row[4], row[1], row[2])
    ):
        key = f"{source}  {name} {version}"
        inventory.append(f"{key}  {license_name or ''}")
        for item in sorted(path.iterdir()):
            if (
                not item.name.lower().startswith(("license", "licence", "notice", "copying"))
                or item.is_symlink()
                or not item.is_file()
                or item.stat().st_size > 250000
            ):
                continue
            body = item.read_text(encoding="utf-8", errors="replace").strip()
            if body:
                texts.setdefault(body, []).append(key + " / " + item.name)
    if not any(line.startswith("npm  react ") for line in inventory):
        raise RuntimeError("Install locked dependencies before packaging.")
    runtime = "macOS provides WebKit. Windows uses the system WebView2 runtime.\n"
    header = (
        "Adatom | Third-party software\n"
        "Dependency inventory and upstream notices. Includes some build-time components.\n"
        f"{runtime}"
        "Rust crate sources: https://crates.io/crates/<name>/<version>\n"
        "Frontend package sources: https://www.npmjs.com/package/<name>/v/<version>\n\n"
    )
    blocks = ["\n".join(labels) + "\n\n" + text for text, labels in texts.items()]
    output.write_text(
        header + "\n".join(inventory) + "\n\n" + "\n\n---\n\n".join(blocks), encoding="utf-8"
    )
