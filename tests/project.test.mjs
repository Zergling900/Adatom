import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assemble,
  splitChapters,
  splitDraft,
  resolveFile,
  checkPath,
  validateBatch,
  defaultEntry,
} from "../src/project.ts";
import { draft, templates } from "../src/writing.ts";
import { blank } from "../src/model.ts";

function fixture(files, entry = "writing/main.tex") {
  const reads = [];
  const source = {
    id: "example",
    entry,
    engine: "pdflatex",
    entries: Object.keys(files).map((path) => ({
      path,
      kind: path.endsWith(".png") ? "image" : "text",
      size: 0,
    })),
    read: async (path) => {
      reads.push(path);
      return { text: files[path], size: 0, truncated: false };
    },
  };
  return { source, reads };
}
test("all five templates split without losing text, citations, Chinese or main metadata", async () => {
  for (const name of Object.keys(templates)) {
    const m = draft(name, "Draft", "Study");
    const next = splitDraft(m);
    assert.equal(Object.keys(next.sources).length, 4);
    const merged = next.tex.replace(
      /\\input{([^}]+)}\n/g,
      (_, path) => next.sources[path],
    );
    assert.equal(merged, m.tex);
    const { source } = fixture(
      { "main.tex": next.tex, ...next.sources },
      "main.tex",
    );
    assert.deepEqual((await assemble(source, [])).project.files, next.sources);
  }
});
test("split recognises real chapters, ignores examples and never overwrites a file", () => {
  const tex = [
    "\\documentclass{book}",
    "\\newcommand{\\demo}{\\chapter{Demo}}",
    "\\begin{document}",
    "% \\chapter{Ignore me}",
    "\\begin{verbatim}",
    "\\chapter{Test}",
    "\\end{verbatim}",
    "\\chapter{One}",
    "\\section{Nested}",
    "Body.",
    "\\chapter*{Two}",
    "More.",
    "\\bibliographystyle{plain}",
    "\\bibliography{references}",
    "\\end{document}",
  ].join("\n");
  const edits = splitChapters("paper/main.tex", tex, [
    "paper/chapters/01-one.tex",
  ]);
  assert.equal(edits.length, 3);
  assert.equal(edits[0].path, "paper/chapters/01-one-2.tex");
  assert.match(edits[0].after, /Nested/);
  assert.match(edits[1].after, /More/);
  assert.doesNotMatch(edits[1].after, /bibliography/);
  assert.match(edits.at(-1).after, /\\bibliography/);
  assert.throws(
    () => splitChapters("main.tex", edits.at(-1).after, []),
    /未找到/,
  );
});
test("a nested paper compiles with its explicit data and illustrations only", async () => {
  const { source, reads } = fixture({
    "writing/main.tex":
      "\\documentclass{article}\n\\input{sections/one}\n\\bibliography{custom}\n",
    "writing/sections/one.tex":
      "\\cite{external,library}\n\\includegraphics[width=4cm]{../images/plot}\n\\addplot table {../data/values.csv}\n",
    "writing/custom.bib": "@misc{external,title={Example}}",
    "images/plot.png": "",
    "data/values.csv": "x,y\n1,2",
    "data/unrelated.csv": "NEVER READ",
    "writing/other.tex": "\\cite{absent}",
  });
  const a = {
    doc: "A",
    data: {
      ...blank(),
      title: "Library test",
      citeKey: "library",
      abstract: "hidden",
    },
  };
  const { project, map } = await assemble(source, [a]);
  assert.equal(defaultEntry(source.entries), "writing/main.tex");
  assert.equal(map["sections/one.tex"], "writing/sections/one.tex");
  assert.match(
    project.files["sections/one.tex"],
    /adatom-shared\/images\/plot.png/,
  );
  assert.equal(
    project.linked["adatom-shared/images/plot.png"].path,
    "images/plot.png",
  );
  assert.equal(project.files["adatom-shared/data/values.csv"], "x,y\n1,2");
  assert.match(project.files["custom.bib"], /library/);
  assert.match(project.files["custom.bib"], /external/);
  assert.doesNotMatch(JSON.stringify(project), /hidden|NEVER READ|absent/);
  assert.equal(project.bib, "");
  assert.deepEqual(reads, [
    "writing/main.tex",
    "writing/sections/one.tex",
    "data/values.csv",
    "writing/custom.bib",
  ]);
});
test("project inputs reject escapes, missing files and cycles before invoking TeX", async () => {
  assert.equal(
    resolveFile("writing/main.tex", "../data/one.csv"),
    "data/one.csv",
  );
  for (const name of [
    "/etc",
    "../test",
    "./test",
    "x/.git/a",
    "a\\b",
    "b:foo",
    "db.sqlite",
    "a//b",
    "./file.tex",
    "AUX.tex",
  ])
    assert.throws(() => checkPath(name, false), name);
  for (const [input, match] of [
    ["\\input{main}", /循环/],
    ["\\input{../../other}", /超出/],
    ["\\input{missing}", /没有找到/],
  ]) {
    const { source } = fixture({ "writing/main.tex": input });
    await assert.rejects(assemble(source, []), match);
  }
});
test("validate one complete edit plan before staging any file", () => {
  const existing = [{ path: "main.tex", kind: "text" }];
  const edit = { path: "main.tex", before: "old", after: "new" };
  validateBatch([edit], existing, () => "old");
  assert.throws(
    () => validateBatch([edit], existing, () => "changed"),
    /已改变/,
  );
  assert.throws(
    () =>
      validateBatch(
        [edit, { path: "MAIN.tex", before: null, after: "" }],
        existing,
        () => "old",
      ),
    /重名/,
  );
  assert.throws(
    () =>
      validateBatch(
        [{ path: "main.tex/foo.tex", before: null, after: "" }],
        existing,
        () => "old",
      ),
    /同名/,
  );
  assert.throws(
    () =>
      validateBatch(
        [{ path: "data.csv", before: null, after: "" }],
        existing,
        () => "old",
      ),
    /新建/,
  );
});

test("a lazy research tree resolves chapter, figures and bibliography beside the entry", async () => {
  const base = "Write/article/tex/";
  const { source, reads } = fixture(
    {
      [base + "main.tex"]:
        "\\documentclass{article}\n\\begin{document}\\input{chapters/one}\\bibliography{refs/cited}\\end{document}",
      [base + "chapters/one.tex"]: "Hello \\includegraphics{figures/demo.png}",
      [base + "figures/demo.png"]: "image",
      [base + "refs/cited.bib"]: "@article{demo,title={Sample}}",
      "raw/out.csv": "private",
    },
    base + "main.tex",
  );
  const all = source.entries;
  source.entries = all.slice(0, 1);
  const requested = [];
  source.loadParent = async (dir) => {
    requested.push(dir);
    return all.filter((e) => e.path.startsWith(dir + "/"));
  };
  const bundle = await assemble(source, []);
  assert.deepEqual(requested, [
    base + "chapters",
    base + "figures",
    base + "refs",
  ]);
  assert.equal(
    bundle.project.linked["figures/demo.png"].path,
    base + "figures/demo.png",
  );
  assert.ok(!reads.includes("raw/out.csv"));
  assert.ok(!reads.includes(base + "figures/demo.png"));
});
