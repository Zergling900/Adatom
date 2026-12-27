"""One offline HTML guide from the same reviewed Markdown as the project docs.

Only the headings, lists, code, tables and HTTPS links used in these documents
are supported. No script, web font, remote image, or arbitrary HTML is copied.
"""

import re
from html import escape
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"


def inline(text):
    value = re.sub(r"`([^`]+)`", r"<code>\1</code>", escape(text))
    value = re.sub(r"\[([^]]+)\]\(PLUGINS\.md\)", r'<a href="#plugins">\1</a>', value)
    return re.sub(
        r"\[([^]]+)\]\((https://[A-Za-z0-9.:/?&=_%#-]+)\)",
        r'<a href="\2" rel="noreferrer">\1</a>',
        value,
    )


def render(platform="windows"):
    first = {"windows": "WINDOWS.md", "macos": "MACOS.md"}[platform]
    toc, body = [], []
    for file in [first, "USER_GUIDE.md", "FONTS.md", "MODEL_PACKS.md", "PLUGINS.md"]:
        lines = (DOCS / file).read_text(encoding="utf-8").splitlines()
        active = ""
        block = None
        for line in [*lines, ""]:
            if line.startswith("```"):
                if active:
                    body.append(f"</{active}>")
                    active = ""
                if block is None:
                    block = []
                else:
                    body.append("<pre><code>" + escape("\n".join(block)) + "</code></pre>")
                    block = None
                continue
            if block is not None:
                block.append(line)
                continue
            kind = (
                "ul"
                if line.startswith("- ")
                else ("ol" if re.match(r"^\d+\. ", line) else ("table" if line.startswith("|") else ""))
            )
            previous = active
            if active != kind:
                if active:
                    body.append(f"</{active}>")
                active = kind
                if active:
                    # A fenced example can interrupt a numbered procedure.
                    start = line.split(".", 1)[0] if active == "ol" else "1"
                    attr = f' start="{int(start)}"' if start != "1" else ""
                    body.append(f"<{active}{attr}>")
            if not line:
                continue
            if line.startswith(("# ", "## ")):
                tag = "h1" if line.startswith("# ") else "h2"
                title = escape(line.lstrip("# "))
                key = "part" + str(len(toc))
                if file == "PLUGINS.md" and tag == "h1":
                    key = "plugins"
                toc.append(f'<a class="{tag}" href="#{key}">{title}</a>')
                body.append(f'<{tag} id="{key}">{title}</{tag}>')
            elif line.startswith("### "):
                body.append(f"<h3>{inline(line[4:])}</h3>")
            elif active in ("ul", "ol"):
                body.append("<li>" + inline(line.split(" ", 1)[1]) + "</li>")
            elif active == "table":
                if line.startswith("| ---"):
                    continue
                tag = "td" if previous == "table" else "th"
                body.append(
                    "<tr>"
                    + "".join(f"<{tag}>{inline(x.strip())}</{tag}>" for x in line.strip("|").split("|"))
                    + "</tr>"
                )
            else:
                body.append(f"<p>{inline(line)}</p>")
        if block is not None:
            raise ValueError(f"Unclosed code block in {file}")
    header = HEADER.replace("Ctrl+F", "⌘F") if platform == "macos" else HEADER
    return header + "\n".join(toc) + "</nav><main>" + "\n".join(body) + FOOTER


HEADER = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Adatom · 从第一篇文献开始</title>
<style>
:root{color-scheme:light dark;--paper:#fcfbf6;--ink:#1c302d;--base:#eaf1ec;--link:#096659}
@media(prefers-color-scheme:dark){:root{--paper:#152823;--ink:#ebf2e9;--base:#203b32;--link:#83dec8}}
*{box-sizing:border-box}body{max-width:1160px;margin:auto;display:grid;grid-template-columns:286px 1fr;
font:17px/1.85 system-ui,"Microsoft YaHei",sans-serif;color:var(--ink);background:var(--paper)}
nav{padding:26px 20px;align-self:start;position:sticky;top:0;max-height:100vh;overflow:auto;background:var(--base)}
nav a{display:block;margin:7px 0;text-decoration:none;font-size:14px;line-height:1.6}
nav .h1{font-weight:700;margin-top:20px;font-size:16px}nav a:hover{text-decoration:underline}
main{padding:20px 6% 80px;min-width:0;overflow-wrap:anywhere}h1{font-size:1.8em;line-height:1.35}
h2{margin-top:2em;font-size:1.35em;color:var(--link)}h3{font-size:1.05em}
a{color:var(--link);text-underline-offset:4px}li{margin:.6em 0}code{background:var(--base);padding:2px 5px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;font-size:.9em;padding:16px;
background:var(--base);border-radius:10px}pre code{padding:0;color:inherit}
table{border-collapse:collapse;width:100%;text-align:left}th{background:var(--base)}
th,td{padding:8px;border-bottom:1px solid var(--base)}h1,h2{scroll-margin-top:22px}
@media(max-width:800px),print{body{display:block}nav{position:static;max-height:none}main{padding:18px}}
@media print{nav,.top{display:none}h1,h2,h3{break-after:avoid}li{break-inside:avoid}}
</style><body id="start"><nav aria-label="目录"><strong>Adatom　·　离线指南</strong><br>用 Ctrl+F 搜索手册
"""
FOOTER = '<p class="top"><a href="#start">回到目录</a></p></main></body></html>\n'
