import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createFrame,
  prepareInput,
  canReread,
  collect,
} from "../src/assistantContext.ts";
import {
  reviewFiles,
  decodeAnswer,
  makePlan,
  searchLibrary,
} from "../src/assistantPlan.ts";
import { blank } from "../src/model.ts";

const tex = "Before\n\\section{Intro}\nunsaved words\nAfter";
const paper = {
  doc: "p",
  rev: "previous",
  data: {
    ...blank(),
    title: "Demo Study",
    citeKey: "Demo:1",
    abstract: "secret",
  },
};
function scenario(scope = "auto", pins = []) {
  const texts = {
    "main.tex": tex,
    "chapters/file.tex": "initial",
    "data/run.csv": "x,y\n1,2\n3,4\n",
  };
  const reads = [];
  const p = {
    key: "project",
    active: "main.tex",
    entry: "main.tex",
    tabs: ["main.tex", "chapters/file.tex"],
    entries: Object.keys(texts).map((path) => ({
      path,
      kind: path.endsWith(".csv") ? "data" : "text",
      size: 0,
    })),
    get: (path) => (path === "data/run.csv" ? undefined : texts[path]),
    guard: (key) => assert.equal(key, "project"),
    read: async (path) => {
      reads.push(path);
      return { text: texts[path], truncated: false };
    },
  };
  const from = tex.indexOf("unsaved"),
    to = from + "unsaved words".length;
  const frame = createFrame(
    p,
    { path: p.active, head: to, line: 3, column: 1, from, to },
    [paper],
    scope,
    pins,
  );
  const state = {
    frame,
    scope,
    provider: "codex",
    prompt: "Edit the selection",
    clips: [],
    history: [],
    asked: [],
  };
  return { p, texts, frame, state, reads };
}
test("editor context is live, selection scoped and never implicitly includes library records", () => {
  const { state, frame } = scenario();
  const a = prepareInput(state, []);
  assert.equal(JSON.parse(a.payload).evidence[0].text, "unsaved words");
  assert.doesNotMatch(a.request, /After|initial|secret|run.csv/);
  const result = makePlan(
    { message: "", actions: [{ op: "insert", text: "new" }] },
    frame,
  );
  assert.equal(result.edits[0].after, tex.replace("unsaved words", "new"));
  assert.equal(result.edits[0].before, tex);
  assert.throws(
    () =>
      makePlan(
        {
          message: "",
          actions: [
            { op: "replace", path: "main.tex", old: "Before", text: "bad" },
          ],
        },
        frame,
      ),
    /原文/,
  );
  assert.throws(
    () =>
      makePlan(
        {
          message: "",
          actions: [
            {
              op: "replace",
              path: "chapters/file.tex",
              old: "initial",
              text: "bad",
            },
          ],
        },
        frame,
      ),
    /附到/,
  );
  const none = prepareInput(scenario("none").state, []);
  assert.doesNotMatch(none.payload, /main.tex|Before|After|secret/);
  const tabs = prepareInput(scenario("tabs").state, []);
  assert.match(tabs.payload, /unsaved words/);
  assert.match(tabs.payload, /initial/);
  assert.doesNotMatch(tabs.payload, /run.csv/);
});
test("project context reads only requested files and refuses repetitive or out-of-scope reads", async () => {
  const { state, reads, p, frame } = scenario("project");
  const initial = prepareInput(state, []);
  assert.match(initial.payload, /data\/run.csv/);
  assert.doesNotMatch(initial.payload, /x,y/);
  canReread(state, ["data/run.csv"]);
  await collect(state, ["data/run.csv"], p);
  await collect(state, ["data/run.csv"], p);
  assert.deepEqual(reads, ["data/run.csv"]);
  state.asked = ["data/run.csv"];
  const input = prepareInput(state, []);
  assert.match(input.payload, /x,y/);
  assert.throws(() => canReread(state, ["data/run.csv"]));
  assert.throws(() => canReread(state, ["main.tex"]));
  assert.throws(() => canReread(state, ["../outside"]));
  assert.throws(
    () =>
      makePlan(
        {
          message: "",
          actions: [
            {
              op: "replace",
              path: "data/run.csv",
              old: "x,y",
              text: "overwrite",
            },
          ],
        },
        frame,
      ),
    /只读/,
  );
  await assert.rejects(collect(state, ["other.tex"], p));
  assert.throws(() => canReread(scenario().state, ["data/run.csv"]));
});
test("row selection replaces the implicit file, local-only evidence is blocked for all providers", () => {
  const { state } = scenario("auto");
  state.clips = [{ name: "sample", path: "main.tex", text: "subset" }];
  const a = prepareInput(state, []);
  assert.match(a.payload, /subset/);
  assert.doesNotMatch(a.payload, /unsaved words/);
  state.clips[0].localOnly = true;
  for (const provider of ["codex", "agy", "claude", "custom"])
    assert.throws(() => prepareInput({ ...state, provider }, []), /仅限本机/);
});
test("bounded excerpts retain the cursor vicinity, valid UTF-8, and recent chat", () => {
  const { state, frame } = scenario("file");
  frame.snapshots.set(
    "main.tex",
    "文😀".repeat(12000) + "HERE" + "文😀".repeat(12000),
  );
  frame.cursor.head = 36000;
  state.history = [1, 2, 3, 4, 5, 6, 7].map((i) => ({
    user: "input-" + i,
    assistant: "previous-" + i,
  }));
  for (const provider of ["codex", "agy", "claude", "custom"]) {
    const input = prepareInput({ ...state, provider }, []);
    assert.ok(input.partial);
    assert.match(input.payload, /HERE/);
    assert.doesNotMatch(input.payload, /input-1|\\ud8|\\ude/i);
    assert.match(input.payload, /input-7/);
    assert.ok(Buffer.byteLength(input.request) <= 32768);
  }
});
test("prose, injected tool calls, unrecognized fields and path traversal cannot become applied actions", () => {
  const good = JSON.stringify({ message: "OK", actions: [{ op: "split" }] });
  assert.equal(decodeAnswer("Let us discuss /拆章 first").actions.length, 0);
  assert.equal(decodeAnswer("Example: " + good).actions.length, 0);
  assert.equal(
    decodeAnswer("\x60\x60\x60json\n" + good + "\n\x60\x60\x60").actions.length,
    1,
  );
  for (const a of [
    { op: "shell", text: "echo" },
    { op: "open", path: "../main.tex" },
    { op: "replace", path: "main.tex", old: "", text: "wipe" },
    { op: "split", sudo: true },
    { op: "show", view: "delete" },
    { op: "create", path: "hidden.db", text: "abc" },
    { op: "tag", key: "A", text: "", extra: "unknown" },
  ]) {
    assert.throws(() =>
      decodeAnswer(JSON.stringify({ message: "", actions: [a] })),
    );
  }
  assert.throws(() =>
    decodeAnswer('{"actions":[{"op":"read","path":"a.tex"},{"op":"split"}]}'),
  );
});
test("coalesces exact replacements and keeps library writes in their own confirmed transaction", () => {
  const { frame, state } = scenario("file");
  prepareInput(state, []);
  const edits = makePlan(
    {
      message: "ok",
      actions: [
        { op: "replace", path: "main.tex", old: "unsaved", text: "new" },
        { op: "replace", path: "main.tex", old: "After", text: "End" },
        { op: "create", path: "chapters/other.tex", text: "Example" },
      ],
    },
    frame,
  );
  assert.equal(edits.edits.length, 2);
  assert.equal(edits.manual, true);
  assert.match(edits.edits[0].after, /new words\nEnd/);
  const tag = { op: "tag", key: "Demo:1", text: "review" };
  const result = makePlan(
    {
      message: "",
      actions: [
        tag,
        { op: "status", key: "Demo:1", value: "done" },
        { op: "note", key: "Demo:1", text: "Evidence" },
      ],
    },
    frame,
  );
  assert.equal(result.manual, true);
  assert.equal(result.library.length, 2);
  assert.deepEqual(result.library[0].parents, ["previous"]);
  assert.equal(result.library[0].data.status, "done");
  assert.deepEqual(result.library[0].data.tags, ["review"]);
  assert.throws(() =>
    makePlan(
      { message: "", actions: [tag, { op: "insert", text: "new" }] },
      frame,
    ),
  );
  assert.throws(() =>
    makePlan(
      { message: "", actions: [{ op: "cite", key: "invented" }] },
      frame,
    ),
  );
  assert.equal(searchLibrary(frame.papers, "demo").length, 1);
});
test("generic file proposals create a private manuscript without prescribing paragraphs", () => {
  const { frame } = scenario();
  frame.entries = [];
  const actions = [
    {
      op: "create",
      path: "main.tex",
      text: "\\documentclass{ctexart}\n\\title{吸附机制}\n\\input{custom/method}",
    },
    {
      op: "create",
      path: "custom/method.tex",
      text: "\\section{计算}\n% 先说假设\n",
    },
  ];
  const plan = makePlan(decodeAnswer(JSON.stringify({ actions })), frame);
  assert.ok(plan.manual);
  assert.equal(plan.draft.private, true);
  assert.equal(plan.draft.engine, "xelatex");
  assert.equal(plan.draft.title, "吸附机制");
  assert.equal(plan.draft.sources["custom/method.tex"], actions[1].text);
  assert.equal(reviewFiles(plan).length, 2);
  assert.throws(
    () => makePlan({ actions: actions.slice(1) }, frame),
    /main.tex/,
  );
  assert.throws(
    () =>
      makePlan(
        {
          actions: [
            ...actions,
            { op: "create", path: "MAIN.tex", text: "collision" },
          ],
        },
        frame,
      ),
    /重名/,
  );
});
test("chat requires review for changed quantities, units and citation keys", () => {
  const { frame, state } = scenario();
  const old = "The energy is −2.5 eV \\cite{Demo:1}.";
  frame.snapshots.set("main.tex", old);
  frame.cursor.from = 0;
  frame.cursor.to = old.length;
  prepareInput(state, []);
  for (const text of [
    old.replace("−", ""),
    old.replace("eV", "J"),
    old.replace("Demo:1", "Other:1"),
  ]) {
    const p = makePlan(
      { actions: [{ op: "insert", text }], message: "" },
      frame,
    );
    assert.equal(p.manual, true);
    assert.match(p.labels[0], /请核对/);
  }
  frame.sent.set("main.tex", "The energy");
  assert.throws(
    () =>
      makePlan(
        { actions: [{ op: "insert", text: "Short" }], message: "" },
        frame,
      ),
    /未完整/,
  );
});
test("only supported provider adapters can assemble prompts, with bounded explicit additional requests", () => {
  const { state } = scenario("project");
  for (const provider of ["apple", "local", "https", "unrecognized"])
    assert.throws(() => prepareInput({ ...state, provider }, []), /Codex/);
  for (const provider of ["codex", "agy", "claude", "custom"]) {
    const input = prepareInput({ ...state, provider }, []);
    assert.match(input.payload, /unsaved words/);
    assert.throws(() =>
      canReread({ ...state, scope: "none" }, ["data/run.csv"]),
    );
    assert.throws(() => canReread(state, ["data/run.csv", "data/run.csv"]));
  }
});

test("citations are revalidated locally for included turns only, no internal identifiers on the wire", () => {
  const { state } = scenario("none");
  const source = {
    doc: "LIB_PRIVATE_ID",
    rev: "REVISION_PRIVATE_ID",
    intent: ["INTENT_PRIVATE_ID", "INTENT_REVISION"],
  };
  const clip = { name: "Example", text: "Selected text", source };
  state.clips = [clip, clip];
  const one = prepareInput(state, []);
  assert.deepEqual(one.sources, [source]);
  assert.doesNotMatch(one.request, /PRIVATE_ID|INTENT_REVISION/);
  state.clips = [];
  state.history = [
    { user: "question", assistant: "reply", sources: one.sources },
  ];
  const follow = prepareInput(state, []);
  assert.deepEqual(follow.sources, one.sources);
  assert.doesNotMatch(follow.request, /PRIVATE_ID|INTENT_REVISION/);
  state.history.push(
    ...Array(6).fill({ user: "unrelated", assistant: "no citation" }),
  );
  assert.deepEqual(prepareInput(state, []).sources, []);
  state.history = [];
  assert.deepEqual(prepareInput(state, []).sources, []);
});

test("multi-edit, new files, paragraphs and longer replacements always wait for review", () => {
  const { frame, state } = scenario("file");
  prepareInput(state, []);
  const replace = (old, text) => ({
    op: "replace",
    path: "main.tex",
    old,
    text,
  });
  const plan = (...actions) => makePlan({ message: "", actions }, frame);
  assert.equal(plan(replace("unsaved", "clear")).manual, false);
  assert.ok(plan(replace("Before", "Intro"), replace("After", "End")).manual);
  assert.ok(plan(replace("unsaved", "a\nb")).manual);
  assert.ok(plan(replace("words", "words ".repeat(24))).manual);
  assert.ok(plan({ op: "create", path: "draft.tex", text: "one line" }).manual);
});
test("automatic context can request other TeX chapters but does not expose data or their names", async () => {
  const { state, frame, p, reads } = scenario();
  const first = prepareInput(state, []);
  assert.deepEqual(JSON.parse(first.payload).availableFiles, [
    "main.tex",
    "chapters/file.tex",
  ]);
  assert.doesNotMatch(first.payload, /initial|run\.csv/);
  canReread(state, ["chapters/file.tex"]);
  await collect(state, ["chapters/file.tex"], p);
  const next = prepareInput({ ...state, asked: ["chapters/file.tex"] }, []);
  assert.match(next.payload, /initial/);
  assert.deepEqual(reads, []);
  assert.equal(frame.sent.get("chapters/file.tex"), "initial");
  assert.throws(() => canReread(state, ["data/run.csv"]));
  assert.throws(() => canReread(state, ["main.tex"]));
});
test("conversation keeps the substance of the previous proposal and never treats its prose as a command", () => {
  const { state } = scenario();
  state.history = [
    { user: "只讨论", assistant: "讨论".repeat(400) + "段落重点" },
  ];
  const input = prepareInput(state, []);
  assert.match(input.payload, /段落重点/);
  assert.doesNotMatch(
    input.instructions,
    /paragraph goals|paragraphs|Methods|Introduction/,
  );
  assert.throws(() =>
    decodeAnswer(
      JSON.stringify({ actions: [{ op: "outline", chapters: ["fixed"] }] }),
    ),
  );
});

test("the current manuscript owns relative chapter creation and auto context", () => {
  const entry = "Write/English/tex/main.tex";
  const paths = [
    entry,
    "Write/English/tex/chapters/intro.tex",
    "Write/Archive/tex/main.tex",
    "data/private.tex",
  ];
  const p = {
    key: "root",
    entry,
    active: entry,
    folder: {},
    entries: paths.map((path) => ({ kind: "text", path, size: 20 })),
    get: () => "draft",
  };
  const frame = createFrame(p, undefined, [], "auto", []);
  assert.deepEqual([...frame.permitted], paths.slice(0, 2));
  const plan = makePlan(
    {
      message: "new chapter",
      actions: [
        { op: "create", path: "chapters/new.tex", text: "next" },
        { op: "open", path: "chapters/new.tex" },
      ],
    },
    frame,
  );
  assert.equal(plan.edits[0].path, "Write/English/tex/chapters/new.tex");
  assert.equal(plan.actions[0].path, plan.edits[0].path);
  assert.ok(plan.manual);
  assert.throws(() =>
    makePlan(
      {
        message: "unsafe",
        actions: [{ op: "create", path: "../chapter.tex", text: "bad" }],
      },
      frame,
    ),
  );
  const prepared = prepareInput(
    {
      frame,
      scope: "auto",
      provider: "claude",
      prompt: "Discuss",
      clips: [],
      history: [],
      asked: [],
    },
    [],
  );
  assert.doesNotMatch(prepared.request, /Archive|private\.tex/);
});
