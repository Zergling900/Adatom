#!/usr/bin/env python3
"""Local, read-only release check. Review every intermediate tree, not just HEAD.

Use a trusted upstream, --all, or install a reviewed copy as pre-push. The output is a
checklist aid, not a guarantee that arbitrary source comments are safe.
No library, local credentials, network or shell is required.
"""
import functools
import hashlib
from pathlib import PurePosixPath
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", *args])


def revision(value):
    return git("rev-parse", "--verify", "--end-of-options", value + "^{commit}").decode().strip()


def paths(ref):
    listing = git("ls-files", "-s", "-z") if ref is None else git("ls-tree", "-r", "-z", ref)
    for row in listing.split(b"\0"):
        if not row:
            continue
        info, name = row.split(b"\t", 1)
        fields = info.decode("ascii").split()
        if ref is None and fields[2] != "0":
            raise ValueError("Resolve index conflicts before publishing")
        yield name.decode(), fields[0], fields[1 if ref is None else 2]


# Explicit source names. SQL is limited to checked-in schema / migration files.
TOP = {
    ".gitignore", ".gitattributes", "Cargo.toml", "Cargo.lock", "package.json", "package-lock.json",
    "index.html", "rust-toolchain.toml", "tsconfig.json", "AGENTS.md", "ARCHITECTURE.md", "CHANGELOG.md",
    "DEVELOPMENT.md", "README.md", "ROADMAP.md", "LICENSE",
}
EXACT = {
    "docs/licenses/CPAL-1.0.txt",
    "examples/local-model.json", "examples/pine.adatom-theme.json", "examples/review.mjs",
    ".github/workflows/ci.yml", ".github/workflows/release.yml", "postcss.config.mjs",
    "scripts/installer.iss", "src/font-sources.json",
    "crates/store/src/schema.sql", "crates/store/src/v2.sql", "scripts/dev",
    "scripts/linux/aarch64_unknown_linux_musl-cc",
    "scripts/linux/x86_64_unknown_linux_musl-cc", "scripts/linux/zig-ar",
    "scripts/linux/Guest.entitlements", "src/mark.svg",
    "src-tauri/tauri.conf.json", "src-tauri/tauri.windows.conf.json",
    "src-tauri/tauri.macos.conf.json", "src-tauri/capabilities/default.json",
}
EXTENSIONS = {
    "crates": {".rs", ".toml"}, "docs": {".md"}, "scripts": {".py", ".mjs", ".sh", ".swift"},
    "tests": {".mjs", ".tsx"}, "src": {".ts", ".tsx", ".css"},
    "src-tauri": {".rs", ".swift", ".toml"},
}
BLOCKED = {"node_modules", "target", "dist", "data", "objects", "backups", "storage",
           "credentials", "library", "libraries", "research", "adatom-v1", "attachments"}
# The original three app icons are the only accepted binary files.
ICONS = {
    "src-tauri/icons/icon.icns": "8e992522866c82721271fa5d731cd1c30a7965937aa7716fa02dca88a6129926",
    "src-tauri/icons/icon.ico": "87480bcb86009e37cc6e205d1f7b6a94fec409af9b72091bd144b831b1ae80fc",
    "src-tauri/icons/icon.png": "cb2d4509e4762b62426ab63cc9545dc4e5d30d0eb411462a6c9a6db51b413cd9",
}
SUSPICIOUS_NAME = re.compile(
    r"\.(?:db|db3|sqlite\d*|pdf|bib|ris|dump|csv|tsv|pem|key|sealed|parquet|jsonl|age|tar)(?:\.|$)",
    re.I,
)
PRIVATE = re.compile(
    rb"SQLite format 3\x00|-----BEGIN[ ][A-Z ]*PRIVATE KEY-----"
    rb"|(?:gh[pousr]_|github[_]pat[_]|sk-)[A-Za-z0-9_-]{18,}"
    rb"|(?:[/]Users[/]|[/]home[/]|[A-Za-z]:\\Users\\)[^/\s\\]{2,}[/\\]"
    rb"|(?:^|\n)@(?:article|book|misc|inproceedings)\{[^\n]+,\s*\n"
    rb"|(?:^|\n)TY  - [A-Z]+\r?\n"
    rb"|(?:^|\n)(?:%PDF-[0-9]|age-encryption\.org/v1\b|AGE-SECRET-KEY-[A-Z0-9]+|version https://git-lfs\.github\.com/spec/v1\b)"
    rb"|(?:^|\n)(?i:PRAGMA foreign_keys[ ]*=[ ]*OFF;|INSERT INTO [^\n]{1,180} VALUES\()"
    rb'|"schema"\s*:\s*"adatom\.observations\.v1"\s*,\s*"records"\s*:\s*\['
    rb"|(?:^|\n)[A-Za-z0-9+/]{4096}"
)


def allowed(name):
    if name in TOP or name in EXACT:
        return True
    path = PurePosixPath(name)
    if not name.isprintable() or SUSPICIOUS_NAME.search(name) or PRIVATE.search(name.encode()):
        return False
    if any(part.startswith(".") or part.lower() in BLOCKED for part in path.parts):
        return False
    return path.suffix in EXTENSIONS.get(path.parts[0], set())


@functools.lru_cache(maxsize=None)
def assess(oid):
    if int(git("cat-file", "-s", oid)) > 2 * 1024 * 1024:
        return "oversized source file"
    data = git("cat-file", "blob", oid)
    if b"\0" in data or PRIVATE.search(data):
        return "binary, personal path, credential or dataset pattern"
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return "non-UTF8 content"
    return ""


@functools.lru_cache(maxsize=None)
def icon_matches(name, oid):
    return (int(git("cat-file", "-s", oid)) < 1024 * 1024
            and hashlib.sha256(git("cat-file", "blob", oid)).hexdigest() == ICONS[name])


def inspect(commits, baseline, include_index):
    issues = set()
    checked = set()
    for ref in [*commits, *([None] if include_index else [])]:
        if ref and PRIVATE.search(git("cat-file", "commit", ref)):
            issues.add(("commit metadata or message", ref[:12]))
        for name, mode, oid in paths(ref):
            if baseline.get(name) == (mode, oid):
                continue
            checked.add(name)
            if name in ICONS and mode == "100644" and icon_matches(name, oid):
                continue
            if mode not in ("100644", "100755") or not allowed(name):
                issues.add(("unreviewed path or mode", name))
                continue
            problem = assess(oid)
            if problem:
                issues.add((problem, name))
    print("Reviewed", len(commits), "commits" + (" plus index," if include_index else ","),
          len(checked), "paths,", assess.cache_info().currsize, "source blobs,",
          len(issues), "warnings")
    for problem, path in sorted(issues):
        print(problem, repr(path), file=sys.stderr)
    return 1 if issues else 0


def pushed_commits():
    """Read Git's advertised updates, including other branches and annotated tags."""
    tips = set()
    for line in sys.stdin.buffer:
        _, local, remote_ref, _ = line.split()
        if not re.fullmatch(rb"(?:[0-9a-f]{40}|[0-9a-f]{64})", local):
            raise ValueError("Invalid object in pre-push input")
        if not local.strip(b"0"):  # A deletion sends no local history.
            continue
        if PRIVATE.search(remote_ref):
            raise ValueError("Check the proposed remote ref for private data")
        oid = local.decode()
        while git("cat-file", "-t", oid).strip() == b"tag":
            if int(git("cat-file", "-s", oid)) > 1024 * 1024:
                raise ValueError("Oversized annotated tag")
            tag = git("cat-file", "tag", oid)
            if PRIVATE.search(tag):
                raise ValueError("Review annotated tag for private data")
            target = re.match(rb"object ([0-9a-f]{40}|[0-9a-f]{64})\n", tag)
            if target is None:
                raise ValueError("Malformed annotated tag")
            oid = target[1].decode()
        if git("cat-file", "-t", oid).strip() != b"commit":
            raise ValueError("Only reviewed commit histories can be pushed")
        tips.add(oid)
    return git("rev-list", *sorted(tips)).decode().splitlines() if tips else []


def main():
    if PurePosixPath(sys.argv[0]).name == "pre-push" or sys.argv[1:] == ["--pre-push"]:
        return inspect(pushed_commits(), {}, False)
    tip = revision("HEAD")
    if sys.argv[1:] == ["--all"]:
        return inspect(git("rev-list", tip).decode().splitlines(), {}, True)
    base = revision(sys.argv[1] if len(sys.argv) > 1 else "origin/main")
    git("merge-base", "--is-ancestor", base, tip)
    baseline = {name: (mode, oid) for name, mode, oid in paths(base)}
    return inspect(git("rev-list", base + ".." + tip).decode().splitlines(), baseline, True)


if __name__ == "__main__":
    sys.exit(main())
