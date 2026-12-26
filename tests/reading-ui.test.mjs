import { test } from "node:test";
import assert from "node:assert/strict";
import { scanTeX, citationSpans } from "../src/texScan.ts";
import { due, flagged, tomorrow } from "../src/reminders.ts";
import { auditSources, matcher } from "../src/citationAudit.ts";
import { blank } from "../src/model.ts";

test("Han comment masking preserves offsets, escaped %, literal environments, editor directives and CRLF", () => {
  const s = [
    "% !TeX root = 中文.tex",
    "\\% 不是中文注释",
    "Body \\\\% 换行说明",
    "\\verb*|% 中文| \\lstinline!% 中文! \\cite[pp.1]{A,B}",
    "\\begin{minted}{latex}",
    "% 文本 \\cite{hidden}",
    "\\end{minted}",
    "% 中文 \\cite{other}",
    "\\textcite*{last}",
    "% English",
    "  % 末尾",
  ].join("\r\n");
  const { comments, clean } = scanTeX(s);
  assert.equal(clean.length, s.length);
  assert.equal(comments.length, 3);
  assert.deepEqual(
    citationSpans(clean).map((x) => s.slice(x.from, x.to)),
    ["A", "B", "last"],
  );
  let out = s;
  for (const c of comments.reverse())
    out = out.slice(0, c.from) + out.slice(c.to);
  assert.ok(out.startsWith("% !TeX root = 中文.tex"));
  assert.match(out, /不是中文注释/);
  assert.match(out, /% 文本/);
  assert.doesNotMatch(out, /末尾|换行说明|other/);
});
test("citation audit includes only actual dependencies and distinguishes DOI, key, title, ambiguity and unresolved items", async () => {
  const files = {
    "s/main.tex":
      "\\addbibresource{sources.bib}\n\\input{ch/body}\n\\cite{own,absent}",
    "s/ch/body.tex":
      "%\\cite{X}\n\\citep[see]{Other,Exact,External,duplicate}\\includegraphics{image.png}\n\\input{../../out}",
    "s/sources.bib":
      "% file header\n@article{Other,title={A long title},year={2020},doi={10.1234/doi}}\n@article{Exact,title={Same {Title}},year={1998}}\n@article{External,title={External},year={1998}}\n@article{duplicate,title={alpha}}\n@article{duplicate,title={beta}}",
  };
  const read = [];
  const a = await auditSources("s/main.tex", "s/ch/body.tex", async (p) => {
    read.push(p);
    return { text: files[p], size: files[p].length };
  });
  assert.equal(read.length, 3);
  assert.equal(a.warnings.length, 1);
  assert.equal(a.uses.get("Other")[0].line, 2);
  assert.equal(a.uses.size, 6);
  const papers = [
    {
      doc: "one",
      data: {
        ...blank(),
        citeKey: "own",
        title: "A local title",
        doi: "https://doi.org/10.1234/DOI",
      },
    },
    {
      doc: "two",
      data: { ...blank(), citeKey: "T", title: "same title", year: "1998" },
    },
  ];
  const find = matcher(papers, a.bib);
  assert.equal(find("Other").reason, "doi");
  assert.equal(find("Exact").reason, "title");
  assert.equal(find("External").reason, "external");
  assert.equal(find("own").reason, "key");
  assert.equal(find("absent").reason, "missing");
  assert.equal(find("duplicate").reason, "ambiguous");
  assert.equal(
    matcher([...papers, { ...papers[1], doc: "three" }], a.bib)("Exact").reason,
    "ambiguous",
  );
  assert.equal(
    matcher(
      [...papers, { doc: "bad", data: { ...blank(), citeKey: "Other" } }],
      a.bib,
    )("Other").reason,
    "ambiguous",
  );
});
test("priority reminders survive dismissal, deferral, reopening and monotonic library decisions", () => {
  const d = { state: "new", valueReview: { priority: true } };
  const now = new Date(2026, 11, 31, 21, 10).getTime();
  const remindAfter = tomorrow(now);
  assert.equal(new Date(remindAfter).getHours(), 9);
  assert.equal(new Date(remindAfter).getFullYear(), 2027);
  assert.equal(due(d, now), true);
  assert.equal(due({ ...d, remindAfter }, now), false);
  assert.equal(due({ ...d, remindAfter }, remindAfter), true);
  assert.equal(due({ ...d, reminder: "dismissed" }), false);
  assert.equal(due({ ...d, reminder: "keep", valueReview: undefined }), true);
  for (const state of ["saved", "ignored"])
    assert.equal(flagged({ ...d, state }), false);
  assert.equal(due({ state: "new", explanation: "不值得提醒" }), false);
});

test("only a genuinely absent generated references.bib can be resolved at build time", async () => {
  const main = {
    text: "\\bibliography{references,manual}\\input{body}",
    size: 48,
  };
  const a = await auditSources("docs/main.tex", "", async (p) =>
    p === "docs/main.tex" ? main : undefined,
  );
  assert.equal(a.generated, "docs/references.bib");
  assert.equal(a.warnings.length, 2);
  const b = await auditSources("docs/main.tex", "", async (p) => {
    if (p === "docs/main.tex") return main;
    throw Error("disk failure");
  });
  assert.equal(b.generated, undefined);
  assert.equal(b.warnings.length, 3);
});
