import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bibliography,
  citeKeys,
  outline,
  draft,
  prepare,
  templates,
} from "../src/writing.ts";
import { blank } from "../src/model.ts";

const a = {
  doc: "A",
  data: {
    ...blank(),
    title: "Demo",
    citeKey: "Test:2024",
    abstract: "unpublished sources",
  },
};
const b = {
  doc: "B",
  data: { ...blank(), title: "Other work", citeKey: "Other" },
};
test("citation scan handles comments, options, natbib, verbatim and groups", () => {
  const tex =
    "\\cite[p.~3]{Test:2024, B} % \\cite{ignore}\n5\\% \\citep[see][p.~1]{C}\n\\verb|\\cite{skip}|\\begin{verbatim}\\cite{skip}\\end{verbatim}\\parencite{D}\\nocite{E}";
  assert.deepEqual(citeKeys(tex), ["Test:2024", "B", "C", "D", "E"]);
  assert.equal(outline("%\\section{skip}\n\\section*{Results}")[0].line, 2);
});
test("project exports only cited metadata, without abstracts", () => {
  const m = draft("article", "Example", "Team");
  m.tex += "\\cite{Test:2024}";
  const project = prepare(m, [a, b]);
  assert.match(project.bib, /Test:2024/);
  assert.doesNotMatch(project.bib, /unpublished sources|Other work/);
  const report = bibliography(m.tex, [a, b]);
  assert.equal(report.incomplete.length, 1);
  assert.throws(() => prepare(m, [a, a]));
  assert.throws(() => prepare(m, [b]));
  m.tex += "\\nocite{*}";
  assert.throws(() => prepare(m, [a]));
});
test("templates are standalone with a resolvable bibliography source", () => {
  for (const k of Object.keys(templates)) {
    const m = draft(k, "", "");
    assert.ok(
      m.tex.includes("references") && m.tex.includes("\\end{document}"),
    );
    assert.equal(prepare(m, []).bib, "");
    assert.equal(outline(m.tex).length, 4);
  }
});
