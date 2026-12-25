import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, collectionPaths, compareDuplicateKeys } from "../src/model.ts";
import {
  formatPapers,
  importCitations,
  fromCrossref,
} from "../src/citations.ts";
const p = {
  ...blank(),
  citeKey: "Demo2026",
  title: "Surface diffusion on W(110)",
  authors: ["Demo, Alex", "山田, 太郎", "张, 三"],
  doi: "10.1234/demo",
  year: "2026",
  journal: "Test Journal",
  pages: "1-4",
  issue: "1",
  volume: "8",
};
for (const format of ["bibtex", "ris", "json", "biblatex"]) {
  test(format + " export and re-import", () => {
    const s = formatPapers([p], format);
    assert.ok(s.includes("Demo2026"));
    const [copy] = importCitations(s);
    assert.equal(copy.year, "2026");
    assert.deepEqual(copy.authors, p.authors);
    assert.equal(copy.doi, p.doi);
    assert.match(copy.title, /diffusion/);
  });
}
test("BibTeX keeps punctuation in cite keys and escapes literal metadata", () => {
  const record = {
    ...p,
    citeKey: "W_110:demo+2.1",
    title: "Stress & strain at 2% on W_110 #1",
    journal: "A & B",
  };
  for (const fmt of ["bibtex", "biblatex"]) {
    const raw = formatPapers([record], fmt);
    assert.ok(raw.startsWith("@article{W_110:demo+2.1,"));
    assert.ok(
      raw.includes("\\&") && raw.includes("\\%") && raw.includes("\\_"),
    );
    assert.equal(importCitations(raw)[0].citeKey, record.citeKey);
  }
});
test("long imported cite keys survive both TeX formats without truncation", () => {
  const key = "A".repeat(101) + ":journal";
  for (const f of ["bibtex", "biblatex", "json"]) {
    const output = formatPapers([{ ...p, citeKey: key }], f);
    assert.equal(importCitations(output)[0].citeKey, key);
  }
  for (const key of ["a,b", "a}", "x\n\\input{data}", "a".repeat(1025)])
    assert.throws(() => formatPapers([{ ...p, citeKey: key }], "bibtex"));
});
test("RIS preserves full keys, publisher and abstracts without injecting new records", () => {
  const row = {
    ...p,
    citeKey: "A".repeat(101),
    publisher: "Publisher",
    abstract: "First\nER  -\nTY  - GEN\nLast",
  };
  const records = importCitations(formatPapers([row], "ris"));
  assert.equal(records.length, 1);
  assert.equal(records[0].citeKey, row.citeKey);
  assert.equal(records[0].publisher, row.publisher);
  assert.match(records[0].abstract, /Last/);
});
test("BibTeX includes the author abstract with LaTeX-safe punctuation", () => {
  const paper = { ...p, abstract: "Study of 5% & W_110" };
  assert.equal(
    importCitations(formatPapers([paper], "bibtex"))[0].abstract,
    paper.abstract,
  );
});
test("local CSL styles", () => {
  for (const f of ["apa", "vancouver", "harvard1"])
    assert.match(formatPapers([p], f), /diffusion/);
  assert.throws(() => formatPapers([p, p], "bibtex"));
});
test("nested collections and duplicate DOI", () => {
  assert.deepEqual(collectionPaths({ ...p, collections: ["A / B", "A / C"] }), [
    "A",
    "A / B",
    "A / C",
  ]);
  assert.equal(
    compareDuplicateKeys([
      { doc: "a", data: p },
      { doc: "b", data: { ...p, doi: "https://doi.org/" + p.doi } },
    ]).size,
    2,
  );
});
test("Crossref preview", () => {
  const paper = fromCrossref({
    title: ["A &amp; B"],
    DOI: "10.1000/X",
    "container-title": ["J"],
    issued: { "date-parts": [[2020]] },
  });
  assert.equal(paper.title, "A & B");
  assert.equal(paper.year, "2020");
  assert.equal(paper.doi, "10.1000/x");
});

test("CSL particles, suffixes and organizations survive import", () => {
  const [q] = importCitations(
    JSON.stringify([
      {
        type: "book",
        title: "Example",
        author: [
          { family: "Demo", given: "Max", "non-dropping-particle": "van der" },
          { family: "Test", given: "Kai", suffix: "Jr." },
          { literal: "Research Group" },
        ],
      },
    ]),
  );
  assert.deepEqual(q.authors, [
    "van der Demo, Max",
    "Test, Jr., Kai",
    "Research Group",
  ]);
  assert.deepEqual(
    importCitations(formatPapers([q], "json"))[0].authors,
    q.authors,
  );
});
for (const format of ["bibtex", "biblatex"]) {
  test(
    format +
      " preserves preprints, site names, literal punctuation and surname particles",
    () => {
      for (const type of ["article", "webpage"]) {
        const q = {
          ...p,
          type,
          title: "Title " + String.fromCharCode(96).repeat(2) + "test",
          authors: ["van der Example, A", "de Test, M"],
          abstract: "A -- B -- C",
          journal: "Sample & Demo",
        };
        const [v] = importCitations(formatPapers([q], format));
        for (const k of ["type", "title", "authors", "abstract", "journal"])
          assert.deepEqual(v[k], q[k]);
      }
    },
  );
}
