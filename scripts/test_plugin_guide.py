"""The shipping guide keeps JSON samples exact and can be read without a connection."""

from html import unescape
from pathlib import Path
import json
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from guide import render


class PluginGuideTest(unittest.TestCase):
    def test_resident_and_update_instructions(self):
        label = "「文献库设置」"
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn(label + "中点「检查更新」", readme)
        for platform in ("windows", "macos"):
            with self.subTest(platform=platform):
                body = render(platform)
                self.assertIn(label + "中可以检查更新", body)
                self.assertIn(label + "点「检查更新」", body)
                self.assertIn("左键", body)
                self.assertIn("右键", body)

    def test_offline_plugin_examples(self):
        source = (ROOT / "docs/PLUGINS.md").read_text(encoding="utf-8")
        examples = re.findall(r"^```json\n(.*?)\n```$", source, re.DOTALL | re.MULTILINE)
        self.assertGreaterEqual(len(examples), 1)
        for platform in ("windows", "macos"):
            body = render(platform)
            self.assertEqual(body.count('id="plugins"'), 1)
            self.assertIn('href="#plugins"', body)
            self.assertNotIn("<script", body.lower())
            self.assertIn("从文献导出到 AILab 复核", body)
            # The CLI example splits one procedure into two HTML lists.
            # Preserve step 3 so references to steps 1 and 4 stay meaningful.
            self.assertRegex(body, r'<ol start="3">\s*<li>打开 <code>review\.md</code>')
            self.assertNotIn("```", body)
            blocks = [
                unescape(data)
                for data in re.findall(r"<pre><code>(.*?)</code></pre>", body, re.DOTALL)
            ]
            for raw in examples:
                self.assertIsInstance(json.loads(raw), dict)
                self.assertIn(raw, blocks)
