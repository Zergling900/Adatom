import assert from "node:assert/strict";
import { test } from "node:test";
import { blank, intent } from "../src/model.ts";
import {
  citationCommand,
  evidenceFor,
  filterEvidence,
  evidenceMarkdown,
  markIntent,
} from "../src/evidence.ts";

const record = (doc, data) => ({
  doc,
  data,
  rev: doc + "v",
  created: 10,
  parents: [],
  device: "A",
});
const hash = "f".repeat(64);
const paper = record("paper", {
  ...blank(),
  title: "Surface | simulation",
  citeKey: "Ref_2026",
  files: [{ hash, size: 75, name: "demo.pdf" }],
});
const clip = { page: 8, hash, text: "Original", rects: [[1, 2, 4, 6]] };
const rows = [
  paper,
  record("first", {
    ...intent(paper.doc, clip),
    project: "project A",
    section: "Methods",
    comment: "Check",
  }),
  record("second", {
    ...intent(paper.doc, clip),
    project: "project A",
    section: "Results",
    cited: true,
  }),
  record("mark", {
    kind: "mark",
    paper: paper.doc,
    ...clip,
    style: "highlight",
    comment: "See figure",
  }),
  record("note", {
    kind: "note",
    paper: paper.doc,
    text: "note | cell\n<img src='x'> ![x](https://example.invalid)",
  }),
  record("ignore", {
    kind: "note",
    paper: paper.doc,
    text: "removed",
    deleted: true,
  }),
  record("model", {
    kind: "summary",
    paper: paper.doc,
    text: "AI output",
    model: "demo",
    version: "v1",
    evidence: [{ page: 1, excerpt: "text" }],
  }),
];
test("evidence separates user work and generated summaries, preserving independent intents", () => {
  const all = evidenceFor(rows);
  assert.equal(all.length, 5);
  const own = filterEvidence(all, "all", "", "");
  assert.equal(own.length, 4);
  assert.equal(filterEvidence(all, "all", "project A", "").length, 2);
  assert.equal(
    filterEvidence(all, "pending", "project A", "methods Ref_2026").length,
    1,
  );
  assert.equal(filterEvidence(all, "cited", "project A", "").length, 1);
  assert.equal(citationCommand(own), "\\cite{Ref_2026}");
  assert.doesNotMatch(evidenceMarkdown(own), /AI output|removed|<img|!\[x\]/);
  assert.match(evidenceMarkdown(own), /note \\\| cell/);
  assert.match(
    evidenceMarkdown(filterEvidence(all, "summary", "", "")),
    /AI 摘要须与原文/,
  );
  assert.equal(
    evidenceFor([
      { ...paper, data: { ...paper.data, deleted: true } },
      ...rows.slice(1),
    ]).length,
    0,
  );
});
test("annotations become page-specific intents and ambiguous cite keys fail closed", () => {
  const [item] = filterEvidence(evidenceFor(rows), "mark", "", "");
  const d = markIntent(item);
  assert.deepEqual(
    { hash: d.hash, page: d.page, text: d.text, rects: d.rects },
    clip,
  );
  assert.equal(d.comment, "See figure");
  assert.throws(() =>
    citationCommand([item, { ...item, paper: { ...paper, doc: "other" } }]),
  );
});

import {
  observationJSON,
  observationCSV,
  observations,
  newObservation,
} from "../src/observations.ts";

test("scientific excerpts keep literal values, lineage and conditions without exporting unrelated notes", () => {
  const observation = {
    ...newObservation(),
    quantity: "势垒",
    value: "0.420",
    unit: "eV",
    uncertainty: "±0.015",
    method: "DFT",
    runId: "sample-01",
    conditions: '   =1+1, "demo"\nsecond line',
  };
  const demo = record("experiment", {
    ...intent(paper.doc, clip),
    project: "A",
    figure: "Fig. 2",
    observations: [
      observation,
      {
        ...observation,
        id: crypto.randomUUID(),
        value: "-1.23e-5",
        origin: "estimated",
      },
    ],
  });
  const all = evidenceFor([...rows, demo]);
  const selected = filterEvidence(all, "data", "A", "DFT sample-01");
  assert.deepEqual(
    selected.map((e) => e.row.doc),
    ["experiment"],
  );
  const payload = JSON.parse(observationJSON(all));
  assert.equal(payload.schema, "adatom.observations.v1");
  assert.deepEqual(payload.records, observations(selected));
  assert.equal(payload.records.length, 2);
  const measurement = payload.records[0];
  assert.equal(measurement.value, "0.420");
  assert.equal(measurement.unit, "eV");
  assert.equal(measurement.intentRevision, demo.rev);
  assert.equal(measurement.pdfSha256, hash);
  assert.equal(measurement.excerpt, "Original");
  assert.equal(measurement.page, 8);
  assert.equal(measurement.conditions, observation.conditions);
  assert.equal(payload.records[1].origin, "estimated");
  assert.match(evidenceMarkdown(selected), /0\.420 eV/);
  const csv = observationCSV(all);
  assert.ok(csv.includes('"\'   =1+1, ""demo""\nsecond line"'));
  assert.ok(csv.includes('"-1.23e-5"'));
  assert.throws(() => observationCSV(evidenceFor(rows)));
  assert.equal(filterEvidence(all, "data", "B", "").length, 0);
});
