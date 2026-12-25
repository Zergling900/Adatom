#!/usr/bin/env python3
"""Local, read-only release check. Review every intermediate tree, not just HEAD.

Run from the repository root with a trusted upstream ref. The output is a
checklist aid, not a guarantee that arbitrary source comments are safe.
No library, local credentials, network or shell is required.
"""
import functools
from pathlib import PurePosixPath
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", *args])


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
    ".gitignore", "Cargo.toml", "Cargo.lock", "package.json", "package-lock.json",
    "index.html", "tsconfig.json", "AGENTS.md", "ARCHITECTURE.md", "CHANGELOG.md",
    "DEVELOPMENT.md", "README.md", "ROADMAP.md",
}
EXACT = {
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
PRIVATE = re.compile(
    rb"SQLite format 3\x00|-----BEGIN[ ][A-Z ]*PRIVATE KEY-----"
    rb"|(?:gh[pousr]_|github[_]pat[_]|sk-)[A-Za-z0-9_-]{18,}"
    rb"|(?:[/]Users[/]|[/]home[/]|[A-Za-z]:\\Users\\)[^/\s\\]{2,}[/\\]"
    rb"|(?:^|\n)@(?:article|book|misc|inproceedings)\{[^\n]+,\s*\n"
    rb"|(?:^|\n)TY  - [A-Z]+\r?\n"
)


def allowed(name):
    if name in TOP or name in EXACT:
        return True
    path = PurePosixPath(name)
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


def main():
    base = revision(sys.argv[1] if len(sys.argv) > 1 else "origin/main")
    tip = revision("HEAD")
    subprocess.run(["git", "merge-base", "--is-ancestor", base, tip], check=True)
    baseline = {name: (mode, oid) for name, mode, oid in paths(base)}
    commits = git("rev-list", base + ".." + tip).decode().splitlines()
    issues = set()
    checked = set()
    for ref in [*commits, None]:
        if ref and PRIVATE.search(git("show", "-s", "--format=%B", ref)):
            issues.add(("commit message", ref[:12]))
        for name, mode, oid in paths(ref):
            if baseline.get(name) == (mode, oid):
                continue
            checked.add(name)
            if mode not in ("100644", "100755") or not allowed(name):
                issues.add(("unreviewed path or mode", name))
                continue
            problem = assess(oid)
            if problem:
                issues.add((problem, name))
    print("Reviewed", len(commits), "commits plus index,", len(checked), "changed paths,",
          assess.cache_info().currsize, "source blobs,", len(issues), "warnings")
    for problem, path in sorted(issues):
        print(problem, repr(path), file=sys.stderr)
    return 1 if issues else 0


if __name__ == "__main__":
    sys.exit(main())
