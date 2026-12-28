"""Offline release checks. These tests never call Git or GitHub."""

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import notices
import release


class Release(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(prefix="release-")
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.head = "4" * 40
        for folder, names in release.PACKAGES.items():
            (self.root / folder).mkdir()
            for name in names:
                package = self.root / folder / name
                package.write_bytes(b"test_" + name.encode())
                package.with_suffix(".sha256").write_text(
                    release.sha(package) + "  " + name + "\r\n", encoding="ascii"
                )

    @unittest.skipUnless((notices.ROOT / "node_modules").exists(), "run npm ci for notice checks")
    def test_notices_use_locked_citation_sources(self):
        output = self.root / "notices.txt"
        with patch.object(notices, "rust_dependencies", return_value=[]):
            notices.generate(output, "x86_64-pc-windows-msvc")
        text = output.read_text(encoding="utf-8")
        for path in (
            "LICENSE",
            "docs/licenses/CPAL-1.0.txt",
            "node_modules/citeproc/LICENSE",
            "node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT",
        ):
            self.assertIn((notices.ROOT / path).read_text(encoding="utf-8").strip(), text)
        self.assertIn("Copyright (c) 2026 Zergling900", text)
        self.assertIn("https://registry.npmjs.org/citeproc/-/citeproc-2.5.0.tgz", text)
        self.assertIn("npm  citeproc 2.5.0  CPAL-1.0\n", text)
        self.assertIn("https://creativecommons.org/licenses/by-sa/3.0/", text)
        self.assertIn("Brenton M. Wiernik", text)
        self.assertIn("Locale en-US", text)

    def test_ref_and_repository_gate(self):
        release.validate_ref("refs/tags/" + release.TAG)
        for ref in ("refs/heads/main", "refs/tags/v0", "refs/tags/" + release.TAG + "-draft"):
            with self.assertRaisesRegex(ValueError, "exact"):
                release.validate_ref(ref)
        with (
            patch.dict(os.environ, {"GITHUB_REF": "refs/tags/" + release.TAG}),
            patch.object(release, "api", return_value={"private": False}),
            patch.object(release, "command") as command,
            self.assertRaisesRegex(ValueError, "repository"),
        ):
            release.release_commit()
        command.assert_not_called()

    def test_release_requires_original_owner_repo_visibility_and_main_ancestry(self):
        env = {"GITHUB_REPOSITORY": "Zergling900/Adatom", "GITHUB_EVENT_NAME": "push",
               "GITHUB_REF": "refs/tags/" + release.TAG}
        repo = dict(full_name="Zergling900/Adatom", id=1510289735, fork=False,
                    private=False, visibility="public")
        with patch.dict(os.environ, env):
            for changed in ({"fork": True}, {"full_name": "other/copy"}, {"id": 42},
                            {"private": True}, {"visibility": "internal"}):
                with (patch.object(release, "api", return_value={**repo, **changed}),
                      self.assertRaisesRegex(ValueError, "repository")):
                    release.release_commit()
            with (patch.object(release, "api", side_effect=[repo, {"sha": self.head}]),
                  patch.object(release, "command", return_value=self.head) as cmd):
                self.assertEqual(release.release_commit(), self.head)
                cmd.assert_called_with("git", "merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/main")

    def test_packages_have_to_match_exactly(self):
        assets = release.checked_assets(self.root)
        self.assertEqual(len(assets), 6)
        dmg = next(p for p in assets.values() if p.suffix == ".dmg")
        dmg.write_bytes(b"wrong")
        with self.assertRaisesRegex(ValueError, "checksum"):
            release.checked_assets(self.root)
        (dmg.parent / "research.db").write_text("private")
        with self.assertRaisesRegex(ValueError, "inventory"):
            release.checked_assets(self.root)

    def test_no_reuse_from_a_preview_or_old_commit_and_no_partial_reuse(self):
        run = {
            "id": 21,
            "head_sha": self.head,
            "head_branch": "main",
            "event": "push",
            "conclusion": "success",
        }
        runs = [
            {**run, "id": 1, "head_branch": "windows/private-preview"},
            {**run, "id": 2, "head_sha": "2" * 40},
            {**run, "id": 3, "event": "pull_request"},
            {**run, "id": 4, "conclusion": "failure"},
            run,
        ]
        artifacts = [{"name": name, "expired": False} for name in release.PACKAGES]
        for keep, expected in ((True, "21"), (False, "")):
            artifacts[0]["expired"] = not keep
            with patch.object(
                release, "api", side_effect=[{"workflow_runs": runs}, {"artifacts": artifacts}]
            ) as api:
                self.assertEqual(release.tested_run(self.head), expected)
                api.assert_called_with("/actions/runs/21/artifacts")

    def test_only_verified_drafts_are_published(self):
        assets = release.checked_assets(self.root)
        draft = {
            "draft": True,
            "tag_name": release.TAG,
            "id": 1,
            "body": f"<!-- adatom-release {self.head} -->",
            "assets": [],
        }
        published = {
            **draft,
            "draft": False,
            "prerelease": False,
            "html_url": "fixture",
            "assets": [{"name": n, "size": p.stat().st_size} for n, p in assets.items()],
        }
        env = {
            "GITHUB_REPOSITORY": "example/fixture",
            "GITHUB_STEP_SUMMARY": str(self.root / "summary"),
        }
        for match in (False, True):
            calls = []

            def fake_gh(cli, group, verb, tag, *args, calls=calls, match=match, **kwargs):
                self.assertEqual((cli, group, tag), ("gh", "release", release.TAG))
                self.assertNotIn("--clobber", args)
                calls.append(verb)
                if verb == "download":
                    for name, p in assets.items():
                        (Path(args[-1]) / name).write_bytes(p.read_bytes() if match else b"wrong")
                elif verb == "create":
                    self.assertIn("--draft", args)
                    self.assertIn("--verify-tag", args)
                    self.assertIn(self.head, kwargs["stdin"])

            with (
                patch.dict(os.environ, env),
                patch.object(release, "current_release", side_effect=[None, None, None, draft]),
                patch.object(release.time, "sleep") as sleep,
                patch.object(release, "release_commit", return_value=self.head),
                patch.object(release, "command", side_effect=fake_gh),
                patch.object(release, "api", return_value=published),
                patch("builtins.print"),
            ):
                if match:
                    release.publish(self.head, assets)
                    self.assertEqual(calls, ["create", "upload", "download", "edit"])
                    self.assertEqual([c.args[0] for c in sleep.call_args_list], [1, 2])
                else:
                    with self.assertRaisesRegex(ValueError, "Upload verification"):
                        release.publish(self.head, assets)
                    self.assertNotIn("edit", calls)

    def test_preexisting_unrelated_release_is_never_modified(self):
        with (
            patch.object(release, "current_release", return_value={"body": "manual"}),
            patch.object(release, "command") as command,
            self.assertRaisesRegex(ValueError, "unrelated"),
        ):
            release.publish(self.head, release.checked_assets(self.root))
        command.assert_not_called()
