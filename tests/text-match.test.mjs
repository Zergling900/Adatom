import assert from "node:assert/strict";
import test from "node:test";
import { matchRuns, pdfTerm } from "../src/textMatch.ts";
import { attachedText } from "../src/model.ts";
test("UTF-16 anchors survive surrogate pairs, split glyphs, full width and ligatures", () => {
  const runs = ["📚氦 气", "\n泡和钨表面", "W（１１０）", " diﬀu\u00adsion"];
  const found = matchRuns(runs, ["氦气泡", "W(110)", "DIFFUSION"]);
  assert.equal(found.length, 3);
  assert.deepEqual(found[0].first, { run: 0, start: 2, end: 3 });
  assert.deepEqual(found[0].last, { run: 1, start: 1, end: 2 });
  assert.equal(found[1].first.run, 2);
  assert.equal(found[2].last.end, runs[3].length);
  assert.equal(pdfTerm("拡 \n散"), "拡散");
});
test("untrusted empty terms and duplicates produce bounded highlights", () => {
  assert.equal(matchRuns(["abc"], [" ", ""]).length, 0);
  assert.equal(matchRuns(["abcabc"], ["aBC", "ABC"]).length, 2);
  assert.equal(matchRuns(["x".repeat(3000)], ["x"]).length, 500);
});
test("library keywords only index readable fields, not device IDs or model internals", () => {
  const data = {
    paper: "hidden ID",
    kind: "mark",
    text: "helium",
    comment: "review this",
    hash: "hidden hash",
  };
  assert.equal(attachedText(data), "helium review this");
  assert.equal(attachedText({ ...data, kind: "vector", model: "hidden" }), "");
});
