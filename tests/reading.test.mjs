import { test } from "node:test";
import assert from "node:assert/strict";
import { readCurrent, readingFrame, readPages } from "../src/readingContext.ts";
import { prepareInput } from "../src/assistantContext.ts";
import { decodeAnswer, makePlan } from "../src/assistantPlan.ts";
import { planSelection } from "../src/translation.ts";

function demo() {
  const reads = [];
  const paper = {
    doc: "privateDoc",
    rev: "privateRev",
    data: {
      title: "Paper title",
      authors: ["Author"],
      abstract: "Abstract",
      localOnly: false,
      citeKey: "Demo",
      files: [{ hash: "article" }],
    },
  };
  const reading = {
    paper,
    hash: "article",
    pdf: {
      page: 2,
      total: 7,
      hash: "article",
      read: async (n) => {
        reads.push(n);
        return { text: "text " + n, ocr: n === 3 };
      },
    },
  };
  return { reading, reads, paper };
}
const state = (frame, clips, pages) => ({
  frame,
  provider: "codex",
  scope: "auto",
  prompt: "this page",
  history: [],
  clips,
  pages,
  asked: [],
});
test("PDF selection overrides current page; the request exposes page numbers but not hidden workspace or local IDs", async () => {
  const { reading, paper, reads } = demo();
  const { clip, pages } = await readCurrent({
    ...reading,
    clip: { text: "edge dislocation", hash: "article", page: 2 },
  });
  assert.deepEqual(reads, []);
  const frame = readingFrame("privateProject", [paper]);
  const a = prepareInput(state(frame, [clip], pages), []);
  assert.match(a.request, /edge dislocation/);
  assert.doesNotMatch(
    a.request,
    /privateDoc|privateRev|privateProject|Paper title|Abstract|availableFiles|main\.tex|text 2/,
  );
  assert.deepEqual(a.sources, [{ doc: paper.doc, rev: paper.rev }]);
  assert.deepEqual(JSON.parse(a.payload).pdf, {
    current: 2,
    total: 7,
    seen: [],
  });
  assert.throws(() => prepareInput(state(frame, [clip], pages), ["draft.tex"]));
  const book = await readCurrent({ paper });
  assert.match(book.clip.text, /Paper title/);
  assert.match(book.clip.text, /Abstract/);
});
test("reading another page cannot appear to read a stale selection, an unrelated PDF or a non-exportable paper", async () => {
  const { reading, paper, reads } = demo();
  for (const clip of [
    { hash: "elsewhere", page: 2, text: "X" },
    { hash: "article", page: 1, text: "Y" },
  ])
    assert.equal((await readCurrent({ ...reading, clip })).clip.text, "text 2");
  assert.deepEqual(reads, [2, 2]);
  await assert.rejects(readCurrent({ ...reading, hash: "someOtherPdf" }));
  await assert.rejects(readCurrent({ ...reading, pdf: undefined }));
  for (const data of [
    { localOnly: true },
    { localOnly: undefined },
    { deleted: true },
  ]) {
    const locked = {
      ...reading,
      paper: { ...paper, data: { ...paper.data, ...data } },
    };
    assert.deepEqual(await readCurrent(locked), {});
    await assert.rejects(readPages(locked, [3], []));
  }
  assert.deepEqual(reads, [2, 2]);
});
test("page reads are bounded, unique, annotated for OCR and linked to the approved paper revision", async () => {
  const { reading, reads } = demo();
  for (const pages of [[], [1, 2, 3, 4], [2], [8], [4, 4], [1.5], [0]])
    await assert.rejects(readPages(reading, pages, [2]));
  assert.deepEqual(reads, []);
  const clips = await readPages(reading, [1, 3], [2]);
  assert.deepEqual(reads, [1, 3]);
  assert.match(clips[1].name, /第 3 页 · OCR/);
  assert.equal(clips[1].source.rev, "privateRev");
  reading.pdf.read = async () => ({ text: " " });
  await assert.rejects(readPages(reading, [1], []), /没有可提取/);
});
test("reading frames cannot edit, read, undo or create hidden manuscripts", () => {
  const frame = readingFrame("key", []);
  for (const action of [
    { op: "read", path: "draft.tex" },
    { op: "create", path: "main.tex", text: "x" },
    { op: "undo" },
    { op: "show", view: "compile" },
    { op: "insert", text: "x" },
  ])
    assert.throws(
      () => makePlan({ message: "", actions: [action] }, frame),
      /后台稿件/,
    );
  for (const actions of [
    [{ op: "readPage", page: 0 }],
    [{ op: "readPage", page: 3, path: "hidden.tex" }],
    [
      { op: "readPage", page: 2 },
      { op: "find", query: "x" },
    ],
  ])
    assert.throws(() => decodeAnswer(JSON.stringify({ actions })));
});
test("dictionary proposals are literal, bounded and independent of paper and manuscript operations", () => {
  const term = { op: "term", source: "grain boundary", translation: "晶界" };
  const frame = readingFrame("key", []);
  const plan = (actions) =>
    makePlan(
      decodeAnswer(JSON.stringify({ message: "Check this", actions })),
      frame,
    );
  const accepted = plan([term]);
  assert.equal(accepted.manual, true);
  assert.deepEqual(accepted.edits, []);
  assert.deepEqual(accepted.library, []);
  assert.deepEqual(accepted.terms, [
    { source: term.source, translation: term.translation },
  ]);
  for (const extra of [
    { source: "" },
    { source: "=x" },
    { source: "x\ny" },
    { source: "x".repeat(97) },
    { translation: "x" },
    { translation: "多\n行" },
    { translation: "替\u202e换" },
    { path: "bad" },
  ])
    assert.throws(() => plan([{ ...term, ...extra }]));
  for (const actions of [
    [term, term],
    [term, { op: "find", query: "foo" }],
    [term, { op: "readPage", page: 1 }],
    Array(9).fill(term),
  ])
    assert.throws(() => plan(actions));
  const settings = {
    language: "简体中文",
    glossary: "grain boundary = 另一译法",
    personal: accepted.terms,
  };
  assert.equal(planSelection("grain\nboundary.", settings).exact, "晶界");
  assert.equal(
    planSelection("At the grain boundary, 7 eV.", settings).spans[1]
      .replacement,
    "晶界",
  );
  assert.equal(
    planSelection("grain boundary", { ...settings, language: "English" }).exact,
    "",
  );
});

test("case-sensitive technical symbols do not corrupt element names or ordinary words", () => {
  const personal = [
    { source: "Co", translation: "钴" },
    { source: "CO", translation: "一氧化碳" },
    { source: "DFT", translation: "密度泛函理论" },
    { source: "In", translation: "铟" },
  ];
  const settings = { language: "简体中文", glossary: "", personal };
  for (const v of personal)
    assert.equal(planSelection(v.source, settings).exact, v.translation);
  assert.equal(planSelection("in", settings).exact, "");
  assert.equal(planSelection("co", settings).exact, "");
  const text = "DFT for CO on Co in CO2 and CO₂.";
  const { spans } = planSelection(text, settings);
  assert.equal(spans.map((s) => s.text).join(""), text);
  assert.deepEqual(
    spans.flatMap((s) => (s.replacement ? [s.replacement] : [])),
    ["密度泛函理论", "一氧化碳", "钴"],
  );
});
