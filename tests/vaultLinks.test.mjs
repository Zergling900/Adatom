import assert from "node:assert/strict";
import test from "node:test";
import { blank, intent } from "../src/model.ts";
import { evidenceFor } from "../src/evidence.ts";
import { newObservation, observationJSON } from "../src/observations.ts";
import {
  bindQuestion,
  linkedRecords,
  maxVaultBytes,
  parseQuestions,
  reconcile,
  stale,
  vaultKey,
} from "../src/vaultLinks.ts";

const q = { id: 7, title: "合成问题 A", sources: [1, 2] };
const q2 = { id: 9, title: "合成问题 B", sources: [] };
const topic = { id: "b".repeat(20), title: "合成课题", questions: [q, q2] };
const list = {
  schema: "research-vault.ailab3.v1",
  workspace: "a".repeat(32),
  topics: [topic],
};
const bytes = (data) =>
  new TextEncoder().encode("\uFEFF" + JSON.stringify(data)).buffer;
const row = (doc, data) => ({
  doc,
  data,
  rev: "rev-" + doc,
  device: "device",
  created: 1,
  parents: [],
});
const paper = row("article", {
  ...blank(),
  title: "Synthetic demo",
  citeKey: "Qdemo",
});
const observation = {
  ...newObservation(),
  quantity: "测试量",
  value: "2.000",
  runId: "sample-31",
};
const entries = evidenceFor([
  paper,
  row("note", { kind: "note", paper: paper.doc, text: "private" }),
  row("mention", {
    ...intent(paper.doc),
    observations: [observation, { ...observation, id: "B" }],
  }),
]);
const e = entries.find((item) => item.row.doc === "mention");
const attach = (targets = [e]) =>
  bindQuestion([], targets, "", list, topic.id, q.id);

test("accepts only selected questions and scoped IDs, preserves UTF-8 and BOM", () => {
  assert.deepEqual(parseQuestions(bytes(list)), list);
  const same = { ...list, topics: [topic, { ...topic, id: "c".repeat(20) }] };
  assert.deepEqual(parseQuestions(bytes(same)), same);
  for (const bad of [
    null,
    [],
    { ...list, workspace: "F".repeat(32) },
    { ...list, workspace: "a".repeat(31) },
    { ...list, workspace: 1 },
    { ...list, schema: "ailab3.review.v1" },
    { ...list, topics: [] },
    { ...list, topics: [topic, topic] },
    { ...list, model: "unexpected" },
    { ...list, topics: [{ ...topic, id: "other" }] },
    { ...list, topics: [{ ...topic, revision: "extra" }] },
    { ...list, topics: [{ ...topic, questions: [q, q] }] },
  ])
    assert.throws(() => parseQuestions(bytes(bad)));
  for (const patch of [
    { id: "K7" },
    { id: "T7" },
    { id: 0 },
    { id: 1.1 },
    { id: Number.MAX_SAFE_INTEGER + 1 },
    { title: "  " },
    { title: 3 },
    { sources: ["1"] },
    { sources: [0] },
    { sources: [-15] },
    { sources: false },
    { comment: "extra" },
    { title: "bad\u0000value" },
    { title: "bad\ud800" },
  ])
    assert.throws(() =>
      parseQuestions(
        bytes({
          ...list,
          topics: [{ ...topic, questions: [{ ...q, ...patch }] }],
        }),
      ),
    );
  assert.throws(() => parseQuestions(new Uint8Array([255]).buffer), /UTF-8/);
  assert.throws(
    () => parseQuestions(new ArrayBuffer(maxVaultBytes + 1)),
    /2 MiB/,
  );
  const many = (n) =>
    bytes({
      ...list,
      topics: [
        {
          ...topic,
          questions: Array.from({ length: n }, (_, i) => ({ ...q, id: i + 1 })),
        },
      ],
    });
  assert.equal(parseQuestions(many(10000)).topics[0].questions.length, 10000);
  assert.throws(() => parseQuestions(many(10001)), /10,000/);
});

test("only explicit exports add identifiers, observation overrides are scoped and removable", () => {
  const before = observationJSON(entries);
  const base = attach();
  const links = bindQuestion(base, [e], "B", list, topic.id, 9);
  const out = linkedRecords(entries, links, "");
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].ailab3, {
    workspace: list.workspace,
    topic: topic.id,
    question: 7,
  });
  assert.equal(out[1].ailab3.question, 9);
  assert.equal(out[0].value, "2.000");
  assert.equal(out[0].runId, "sample-31");
  assert.equal(observationJSON(entries), before);
  assert.doesNotMatch(JSON.stringify(out), /合成问题|合成课题|private|sources/);
  assert.deepEqual(linkedRecords(entries, links, "B"), [out[1]]);
  assert.equal(linkedRecords(entries, base, "B")[0].ailab3.question, 7);
  assert.deepEqual(linkedRecords(entries, [], ""), []);
  assert.throws(() => attach([]));
  assert.throws(() => attach(entries)); // Includes a private note.
  assert.throws(() => bindQuestion([], [e], "invalid", list, topic.id, 9));
  assert.throws(() =>
    bindQuestion([], [e], "", list, topic.id, 9, new Set(["article"])),
  );
  assert.equal(bindQuestion(links, [e], "", list, topic.id, 7).length, 1);
});

test("changed revisions, conflicts and changed questions block stale exports", () => {
  const links = bindQuestion(attach(), [e], "B", list, topic.id, 9);
  for (const change of [
    { ...e, row: { ...e.row, rev: "new" } },
    { ...e, paper: { ...e.paper, rev: "updated" } },
    { ...e, paper: { ...e.paper, doc: "elsewhere" } },
  ])
    assert.deepEqual(linkedRecords([change], links, ""), []);
  assert.equal(stale(links[0], e), false);
  assert.deepEqual(linkedRecords([e], links, "", new Set(["mention"])), []);
  const revised = {
    ...list,
    topics: [{ ...topic, questions: [q, { ...q2, sources: [3] }] }],
  };
  const updated = reconcile(links, revised);
  assert.equal(updated[0].review, false);
  assert.equal(updated[1].review, true);
  assert.deepEqual(linkedRecords([e], updated, "B"), []);
  assert.equal(linkedRecords([e], updated, "").length, 1);
  assert.equal(reconcile(updated, list)[1].review, true);
  assert.equal(
    reconcile(links, { ...revised, workspace: "f".repeat(32) })[1].review,
    false,
  );
  assert.notEqual(
    vaultKey({ device: "1", library: "2" }),
    vaultKey({ device: "2", library: "1" }),
  );
  assert.equal(vaultKey({ device: "unbound", library: "2" }), "");
});

test("a missing question in an included topic blocks only its own links until explicitly rebound", () => {
  const links = bindQuestion(attach(), [e], "B", list, topic.id, q2.id);
  const remaining = { ...topic, questions: [q] };
  const other = { ...topic, id: "d".repeat(20), questions: [q2] };
  const subset = { ...list, topics: [remaining, other] };
  for (const unrelated of [
    { ...subset, workspace: "f".repeat(32) },
    { ...list, topics: [other] },
  ]) {
    const unchanged = reconcile(links, parseQuestions(bytes(unrelated)));
    assert.deepEqual(unchanged, links);
    assert.equal(linkedRecords([e], unchanged, "").length, 2);
  }
  const pending = reconcile(links, parseQuestions(bytes(subset)));
  assert.equal(pending[0], links[0]);
  assert.equal(pending[1].review, true);
  assert.equal(pending[1].title, q2.title);
  // The missing specific override must not silently inherit the whole citation.
  assert.deepEqual(linkedRecords([e], pending, "B"), []);
  assert.equal(linkedRecords([e], pending, "").length, 1);
  assert.deepEqual(reconcile(pending, list), pending);
  const rebound = bindQuestion(pending, [e], "B", list, topic.id, q2.id);
  assert.equal(linkedRecords([e], rebound, "B")[0].ailab3.question, q2.id);
  const empty = parseQuestions(
    bytes({
      ...list,
      topics: [{ ...topic, questions: [] }],
    }),
  );
  const allPending = reconcile(links, empty);
  assert.equal(
    allPending.every((l) => l.review),
    true,
  );
  assert.deepEqual(linkedRecords([e], allPending, ""), []);
});
