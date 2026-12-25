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
