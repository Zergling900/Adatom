#!/usr/bin/env python3
"""Check the publication guard against synthetic changes in a throwaway repo."""
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

guard = Path(__file__).resolve().with_name("check-publication.py")
with tempfile.TemporaryDirectory(prefix="adatom-guard-") as scratch:
    root = Path(scratch)
    env = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
    env.update({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "sample@example.invalid",
                "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "sample@example.invalid"})

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root, env=env, stderr=subprocess.STDOUT).decode().strip()

    git("init", "-q")
    git("config", "core.hooksPath", os.devnull)
    git("commit", "-qm", "Trusted starting point", "--allow-empty")
    base = git("rev-parse", "HEAD")

    def expect(allowed):
        result = subprocess.run([sys.executable, str(guard), base], cwd=root, env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode != (0 if allowed else 1):
            raise RuntimeError(result.stdout.decode() + result.stderr.decode())

    (root / "src").mkdir()
    source = root / "src" / "safe.ts"
    source.write_text("export const count = 1;\n")
    git("add", ".")
    expect(True)
    git("commit", "-qm", "Only code")
    disguised = root / "src" / "payload.ts"
    with sqlite3.connect(disguised) as db:
        db.execute("CREATE TABLE example (n INTEGER)")
    db.close()
    git("add", ".")
    expect(False)
    git("rm", "--cached", "-q", "src/payload.ts")
    disguised.unlink()
    expect(True)
    for name in ["sync-key-v1", "exchange.sealed", "export.csv", "paper.pdf",
                 "library.sqlite3", "data.json", "src/private.key", "notebook.ipynb"]:
        path = root / name
        path.write_text("fictional data")
        git("add", name)
        expect(False)
        git("rm", "-q", "--cached", name)
        path.unlink()
    expect(True)
    secret = root / "private.sqlite3"
    secret.write_text("not really a library")
    git("add", ".")
    git("commit", "-qm", "Simulated accidental commit")
    git("rm", "-q", "private.sqlite3")
    git("commit", "-qm", "Hidden from the latest tree only")
    expect(False)
    print("Publication checks passed, including removed history and disguised SQLite")
