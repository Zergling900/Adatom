"""Collect notices from installed dependency manifests, without including local paths."""

import json
import subprocess
from pathlib import Path
from xml.etree import ElementTree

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


def csl_credits(path, version):
    """Credit the CSL resources separately from the Citation.js code."""
    lines = [
        f"Citation Style Language styles and locales, as supplied by @citation-js/plugin-csl {version}",
        f"https://registry.npmjs.org/@citation-js/plugin-csl/-/plugin-csl-{version}.tgz",
        "CC BY-SA 3.0 | https://creativecommons.org/licenses/by-sa/3.0/",
    ]
    for filename in ("styles.json", "locales.json"):
        data = json.loads((path / "lib-mjs" / filename).read_text(encoding="utf-8"))
        for key, xml in sorted(data.items()):
            info = ElementTree.fromstring(xml).find("{*}info")
            rights = info.find("{*}rights") if info is not None else None
            if rights is None or not rights.get("license", "").endswith("/by-sa/3.0/"):
                raise RuntimeError(f"Review CSL license for {key} before distribution.")
            names = [item.text for item in info.findall("*/{*}name") if item.text]
            title = info.findtext("{*}title") or f"Locale {key}"
            origin = info.findtext("{*}id") or (
                f"https://github.com/citation-style-language/locales/blob/master/locales-{key}.xml"
            )
            lines.append(f"{title} | {', '.join(names)} | {origin}")
    return "\n".join(lines)


def generate(output, target):
    inventory = []
    texts = {}
    mpl_sources = []
    citeproc = None
    credits = None
    for path, name, version, license_name, source in sorted(
        [*npm_dependencies(), *rust_dependencies(target)], key=lambda row: (row[4], row[1], row[2])
    ):
        key = f"{source}  {name} {version}"
        if source == "crates.io" and "MPL-2.0" in (license_name or ""):
            mpl_sources.append(f"https://crates.io/crates/{name}/{version}")
        if source == "npm" and name == "@citation-js/plugin-csl":
            credits = csl_credits(path, version)
        if source == "npm" and name == "citeproc":
            # The upstream LICENSE offers CPAL 1.0 or later as one of two options.
            license_name = "CPAL-1.0"
            citeproc = (path, version)
        inventory.append(f"{key}  {license_name or ''}")
        files = list(path.iterdir())
        if source == "npm" and name == "pdfjs-dist":
            # These assets are copied by scripts/pdf-assets.mjs.
            for directory in ("cmaps", "standard_fonts", "wasm", "iccs"):
                files.extend((path / directory).glob("LICENSE*"))
        for item in sorted(files):
            if (
                not item.name.lower().startswith(("license", "licence", "notice", "copying"))
                or item.is_symlink()
                or not item.is_file()
                or item.stat().st_size > 250000
            ):
                continue
            body = item.read_text(encoding="utf-8", errors="replace").strip()
            if body:
                texts.setdefault(body, []).append(key + " / " + item.relative_to(path).as_posix())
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
    blocks = []
    if mpl_sources:
        blocks.insert(
            0,
            "Source for MPL-2.0 components is available under the MPL at these URLs:\n"
            + "\n".join(mpl_sources),
        )
    if citeproc is None or not credits:
        raise RuntimeError("Missing citeproc or CSL resources. Check the locked install.")
    package, version = citeproc
    upstream = (package / "LICENSE").read_text(encoding="utf-8").strip()
    if upstream not in texts or "Common Public Attribution License" not in upstream:
        raise RuntimeError("Review citeproc licensing before distribution.")
    header += (
        f"citeproc-js {version} (npm citeproc) | CPAL-1.0\n"
        "The original source is available under the Common Public Attribution License 1.0 at\n"
        f"https://registry.npmjs.org/citeproc/-/citeproc-{version}.tgz\n"
        "See package/citeproc_commonjs.js and package/LICENSE inside the archive.\n"
        "The upstream notice, licensing options and CPAL text follow the inventory.\n\n"
        + credits
        + "\n\n"
    )
    blocks.insert(
        0,
        "\n".join(texts.pop(upstream))
        + "\n\n"
        + upstream
        + "\n\n"
        + (ROOT / "docs/licenses/CPAL-1.0.txt").read_text(encoding="utf-8").strip(),
    )
    blocks.extend("\n".join(labels) + "\n\n" + text for text, labels in texts.items())
    original = (ROOT / "LICENSE").read_text(encoding="utf-8").strip()
    output.write_text(
        "Adatom | Original work\n\n"
        + original
        + "\n\n---\n\n"
        + header
        + "\n".join(inventory)
        + "\n\n"
        + "\n\n---\n\n".join(blocks),
        encoding="utf-8",
    )
