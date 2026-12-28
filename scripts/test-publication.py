#!/usr/bin/env python3
"""Check the publication guard against synthetic changes in a throwaway repo."""
import json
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
    # License files still pass through the same content checks as source.
    for name in ["LICENSE", "docs/licenses/CPAL-1.0.txt"]:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("Example license notice")
        git("add", name)
        expect(True)
        path.write_text("sk-" + "mock" * 7)
        git("add", name)
        expect(False)
        git("rm", "-q", "--cached", name)
        path.unlink()
    disguised = root / "src" / "payload.ts"
    with sqlite3.connect(disguised) as db:
        db.execute("CREATE TABLE example (n INTEGER)")
    db.close()
    git("add", ".")
    expect(False)
    git("rm", "--cached", "-q", "src/payload.ts")
    disguised.unlink()
    expect(True)
    for name in ["docs/licenses/other.txt", "sync-key-v1", "exchange.sealed", "export.csv", "paper.pdf",
                 "library.sqlite3", "archive.tar.age", "archive.tar", "docs.archive.age", "data.json", "src/private.key", "notebook.ipynb"]:
        path = root / name
        path.write_text("fictional data")
        git("add", name)
        expect(False)
        git("rm", "-q", "--cached", name)
        path.unlink()
    expect(True)
    for payload in [
        "age-encryption.org/v1\n", "AGE-SECRET-KEY-" + "X" * 60,
        "%PDF-1.7\n", "version https://git-lfs.github.com/spec/v1\noid sha256:example\n",
        "PRAGMA foreign_keys=OFF;\n", 'INSERT INTO "records" VALUES(1);\n',
        json.dumps({"schema": ".".join(["adatom", "observations", "v1"]), "records": [{"id": "sample"}]}),
        "Z" * 5000, "sk-" + "mock" * 7,
    ]:
        disguised.write_text(payload)
        git("add", ".")
        expect(False)
        git("rm", "--cached", "-q", "src/payload.ts")
        disguised.unlink()
    expect(True)
    good_tip = git("rev-parse", "HEAD")
    secret = root / "private.sqlite3"
    secret.write_text("not really a library")
    git("add", ".")
    git("commit", "-qm", "Simulated accidental commit")
    git("rm", "-q", "private.sqlite3")
    git("commit", "-qm", "Hidden from the latest tree only")
    expect(False)
    bad_tip = git("rev-parse", "HEAD")
    git("branch", "contains-private-history", bad_tip)
    git("checkout", "-q", "-b", "safe", good_tip)

    # Push into a throwaway, local-only bare repository. The active branch is
    # safe throughout, while the other branch contains the deleted database.
    with tempfile.TemporaryDirectory(prefix="adatom-push-") as folder:
        target = str(Path(folder) / "destination.git")
        git("init", "--bare", "-q", target)
        hooks = Path(folder) / "hooks"
        hooks.mkdir()
        hook = hooks / "pre-push"
        hook.write_bytes(guard.read_bytes())
        hook.chmod(0o700)
        git("config", "core.hooksPath", str(hooks))

        def rejected(*refs):
            try:
                git("push", "-q", target, *refs)
            except subprocess.CalledProcessError:
                return
            raise AssertionError("Unsafe local push accepted")

        git("push", "-q", target, "safe:refs/heads/main")
        git("tag", "-a", "v1", "-m", "Safe release", good_tip)
        git("push", "-q", target, "refs/tags/v1")
        git("tag", "-a", "leak", "-m", "sk-" + "mock" * 7, good_tip)
        rejected("refs/tags/leak")
        rejected("contains-private-history:refs/heads/other")
        rejected("safe:refs/heads/new", "contains-private-history:refs/heads/bad")
        rejected(git("rev-parse", "HEAD:src/safe.ts") + ":refs/tags/direct-blob")
        git("commit", "-q", "--allow-empty", "-m", "sk-" + "mock" * 7)
        rejected("HEAD:refs/heads/main")
        actual = git("--git-dir", target, "for-each-ref", "--format=%(refname) %(objectname)")
        if actual.splitlines() != ["refs/heads/main " + good_tip, "refs/tags/v1 " + git("rev-parse", "v1")]:
            raise AssertionError("Unexpected remote content")
        git("push", "-q", target, ":refs/tags/v1")
    print("Publication checks passed, including disguised data, deleted history, branches and tags")
