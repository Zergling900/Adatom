// @vitest-environment jsdom
import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { bindDevice, localKey } from "../src/localKeys";
import { readTerms, storeTerms } from "../src/personalTerms";
import {
  threads,
  selectThread,
  saveThread,
  removeThread,
  setRememberChats,
} from "../src/chatHistory";
import { exchange, TermChoices, type Channel } from "../src/personalSync";
import { join } from "../src/personalReplica";
import type { Message } from "../src/useAssistant";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const library = crypto.randomUUID();
let device = "A";
const files = new Map<string, string>();
const active = () => true;
const pair = (id: string) => {
  device = id;
  bindDevice(id);
};
function sample(q: string, a: string): Message {
  return {
    id: 1,
    provider: "Codex",
    question: q,
    answer: a,
    labels: ["hidden attachment"],
    status: "done",
    history: true,
    sources: [{ doc: crypto.randomUUID(), rev: crypto.randomUUID() }],
    terms: [{ source: "Co", translation: "钴" }],
    previousTerms: [],
    frame: {} as Message["frame"],
    plan: {} as Message["plan"],
  };
}
const sync = (kind: Channel = "chats", choices = {}) =>
  exchange(kind, library, active, choices);
const mark = (id: string, on = true) =>
  selectThread(id, on, threads().find((t) => t.id === id)!.updated);
const state = () => JSON.stringify([...files.values()]);
let afterWrite: (() => void) | undefined;
beforeEach(() => {
  pair("A");
  files.clear();
  afterWrite = undefined;
  invoke.mockImplementation(async (_cmd, { action: a }) => {
    const key = a.kind + "/" + device;
    if (a.op === "personalCopies") {
      const values = [...files.entries()]
        .filter(([k]) => k.startsWith(a.kind + "/"))
        .map(([, v]) => v);
      return {
        library,
        bytes: values.reduce((n, s) => n + s.length, 0),
        expected: files.get(key) ?? null,
        copies: values.map((s) => JSON.parse(s)),
      };
    }
    if (a.op !== "writePersonal") throw Error("unexpected action " + a.op);
    if ((files.get(key) ?? null) !== a.expected) throw Error("stale");
    const v = JSON.stringify(a.state);
    files.set(key, v);
    afterWrite?.();
    return {
      bytes: v.length,
      previous: a.expected?.length ?? 0,
      written: a.expected !== v,
    };
  });
});
afterEach(() => {
  localStorage.clear();
  bindDevice("unbound");
  invoke.mockReset();
});
test("only explicitly selected text and provenance cross devices, never operations, drafts or other chats", async () => {
  const one = sample("Paper discussion", "Equation one");
  saveThread("chosen", "codex", [
    one,
    { ...sample("Temporary", "not retained"), ephemeral: true },
  ]);
  saveThread("private", "codex", [sample("local question", "Secret answer")]);
  await sync();
  expect(files.size).toBe(0);
  mark("chosen");
  const before = localStorage.getItem(localKey("conversations"));
  const first = await sync();
  expect(localStorage.getItem(localKey("conversations"))).toBe(before);
  expect(first.count).toBe(1);
  expect(first.written).toBe(true);
  expect(state()).toContain("Equation one");
  expect(state()).not.toMatch(
    /hidden attachment|previousTerms|terms|frame|operation|plan|Secret answer|local question|not retained|Temporary/,
  );
  expect(state()).toContain(one.sources![0].rev);
  expect((await sync()).written).toBe(false);
  pair("B");
  expect((await sync()).written).toBe(false);
  expect(files.size).toBe(1);
  const t = threads()[0];
  expect(t.shared).toBeTruthy();
  expect(t.items[0].plan).toBeUndefined();
  expect(t.items[0].sources).toEqual(one.sources);
  saveThread(t.id, t.provider, [
    ...t.items,
    sample("Continue", "Equation two"),
  ]);
  expect((await sync()).written).toBe(true);
  pair("A");
  await sync();
  expect(threads()).toHaveLength(2);
  expect(
    threads()
      .find((t) => t.shared)
      ?.items.map((i) => i.answer),
  ).toEqual(["Equation one", "Equation two"]);
  expect(threads().find((t) => t.id === "private")?.items[0].answer).toBe(
    "Secret answer",
  );
});

test("a selected imported-model transcript syncs as text without sending permission", async () => {
  const message = {
    ...sample("How is the symbol defined?", "Its units are eV."),
    provider: "自定义",
    endpoint: "https://example.invalid/v1",
    model: "private-example",
    key: "memory-only",
  };
  saveThread("discussion", "custom", [message]);
  mark("discussion");
  expect((await sync()).written).toBe(true);
  expect(state()).toContain("自定义");
  expect(state()).not.toMatch(/example.invalid|private-example|memory-only/);
  pair("B");
  await sync();
  expect(threads()[0]).toMatchObject({
    provider: "custom",
    items: [
      { answer: "Its units are eV.", provider: "自定义", history: false },
    ],
  });
});

test("unselect retires known versions, preserves other computers' local copies and excludes later local questions", async () => {
  saveThread("orig", "codex", [sample("Title", "shared")]);
  mark("orig");
  await sync();
  pair("B");
  await sync();
  mark(threads()[0].id, false);
  saveThread(threads()[0].id, "codex", [sample("local", "only on B")]);
  await sync();
  pair("A");
  await sync();
  expect(threads()[0].shared).toBeUndefined();
  expect(threads()[0].items[0].answer).toBe("shared");
  expect(state()).not.toMatch(/only on B|shared/);
  pair("C");
  await sync();
  expect(threads()).toHaveLength(0);
  pair("B");
  await sync();
  expect(threads()[0].items[0].answer).toBe("only on B");
});

test("two offline continuations survive as independent histories, with no duplicates on re-exchange", async () => {
  saveThread("initial", "codex", [sample("paper", "base")]);
  mark("initial");
  await sync();
  pair("B");
  await sync();
  const append = (a: string) => {
    const t = threads()[0];
    saveThread(t.id, t.provider, [...t.items, sample("continue", a)]);
  };
  append("B");
  pair("A");
  append("A");
  await sync();
  pair("B");
  await sync();
  for (const d of ["A", "B", "C", "A", "B"]) {
    pair(d);
    await sync();
    expect(
      threads()
        .map((t) => t.items.at(-1)?.answer)
        .sort(),
    ).toEqual(["A", "B"]);
    expect(new Set(threads().map((t) => t.id)).size).toBe(2);
  }
  removeThread(threads()[0].id);
  await sync();
  pair("A");
  await sync();
  expect(threads().filter((t) => t.shared)).toHaveLength(1);
  expect(threads()).toHaveLength(2);
  expect(
    threads()
      .map((t) => t.items.at(-1)?.answer)
      .sort(),
  ).toEqual(["A", "B"]);
});

test.each([1, 24])(
  "a withdrawn branch stays local while its sibling continues after %i opening turns",
  async (count) => {
    saveThread(
      "draft",
      "codex",
      Array.from({ length: count }, (_, i) => sample("paper", "common " + i)),
    );
    mark("draft");
    await sync();
    pair("B");
    await sync();
    for (const d of ["A", "B"]) {
      pair(d);
      const t = threads()[0];
      saveThread(t.id, t.provider, [...t.items, sample("continue", d)]);
      await sync();
    }
    pair("A");
    await sync();
    const both = threads();
    expect(both).toHaveLength(2);
    const keep = both.find((t) => t.items.at(-1)?.answer === "A")!;
    const withdraw = both.find((t) => t.id !== keep.id)!;
    mark(withdraw.id, false);
    saveThread(keep.id, "codex", [
      ...keep.items,
      sample("second", "more text"),
    ]);
    await sync();
    pair("B");
    await sync();
    await sync();
    expect(threads()).toHaveLength(2);
    expect(
      threads()
        .find((t) => t.shared)
        ?.items.at(-1)?.answer,
    ).toBe("more text");
    expect(
      threads()
        .find((t) => !t.shared)
        ?.items.at(-1)?.answer,
    ).toBe("B");
  },
);

test("preference, stale view and device changes fail closed; no new records on partial transfers", async () => {
  saveThread("1", "codex", [sample("test", "remote")]);
  mark("1");
  setRememberChats(false);
  await expect(sync()).rejects.toThrow("暂停");
  expect(invoke).not.toHaveBeenCalled();
  setRememberChats(true);
  await expect(exchange("chats", "different", active)).rejects.toThrow(
    "文献库",
  );
  expect(files.size).toBe(0);
  afterWrite = () => saveThread("1", "codex", [sample("new", "newer")]);
  await expect(sync()).rejects.toThrow("修改");
  expect(threads()[0].items[0].answer).toBe("newer");
  afterWrite = undefined;
  await sync();
  expect(state()).toContain("newer");
  expect(state()).not.toContain("remote");
  await expect(exchange("chats", library, () => false)).rejects.toThrow("设置");
  pair("B");
  localStorage.setItem(localKey("conversations"), "corrupt");
  await expect(sync()).rejects.toThrow();
  expect(localStorage.getItem(localKey("conversations"))).toBe("corrupt");
});
test("dictionary-only opt-in handles edits, removals, symbol case and manual conflict resolution", async () => {
  const co = { source: "Co", translation: "钴" },
    CO = { source: "CO", translation: "一氧化碳" };
  const phrase = { source: "work function", translation: "功函数" };
  storeTerms([], [co, CO, phrase]);
  saveThread("private", "codex", [sample("never sent", "no disclosure")]);
  mark("private");
  await sync("terms");
  expect(state()).not.toMatch(/never sent|no disclosure/);
  pair("B");
  await sync("terms");
  expect(readTerms()).toEqual(expect.arrayContaining([co, CO, phrase]));
  const altB = { ...phrase, translation: "逸出功" },
    altA = { ...phrase, translation: "电子逸出功" };
  storeTerms(readTerms(), [co, CO, altB]);
  pair("A");
  storeTerms(readTerms(), [co, altA]);
  await sync("terms");
  pair("B");
  const conflict = await sync("terms").catch((e) => e);
  expect(conflict).toBeInstanceOf(TermChoices);
  expect(readTerms()).toContainEqual(altB);
  const c = conflict.choices[0];
  await sync("terms", {
    [c.key]: c.options.find(
      (o: { translation: string }) => o.translation === altB.translation,
    ).id,
  });
  expect(readTerms()).toEqual(expect.arrayContaining([co, altB]));
  expect(readTerms()).not.toContainEqual(CO);
  pair("A");
  await sync("terms");
  expect(readTerms()).toHaveLength(2);
  expect(readTerms()).toContainEqual(altB);
  expect((await sync("terms")).written).toBe(false);
});
test("capacity and malformed causal state preserve the original dictionaries", async () => {
  const corpus = Array.from({ length: 512 }, (_, i) => ({
    source: "surface " + i,
    translation: "晶面 " + i,
  }));
  storeTerms([], corpus);
  await sync("terms");
  const prior = state();
  pair("B");
  const other = { source: "translation", translation: "翻译" };
  storeTerms([], [other]);
  await expect(sync("terms")).rejects.toThrow("512");
  expect(readTerms()).toEqual([other]);
  expect(state()).toEqual(prior);
  const by = crypto.randomUUID();
  const a = {
    v: 1 as const,
    seen: { [by]: 1 },
    rows: [{ by, n: 1, value: "one" }],
  };
  expect(() => join([a, { ...a, rows: [{ by, n: 1, value: "two" }] }])).toThrow(
    "不同内容",
  );
  expect(() => join([{ ...a, seen: {} }])).toThrow("不完整");
  expect(() => join([{ ...a, rows: [...a.rows, ...a.rows] }])).toThrow(
    "不完整",
  );
  expect(join([{ ...a, rows: [] }, a])).toEqual({ ...a, rows: [] });
});

test("receiving a selected discussion leaves a full archive intact until there is space", async () => {
  saveThread("article", "codex", [sample("article", "draft")]);
  mark("article");
  await sync();
  pair("B");
  for (let i = 0; i < 32; i++)
    saveThread("local-" + i, "codex", [sample("local question", String(i))]);
  const before = threads();
  const server = state();
  await expect(sync()).rejects.toThrow("本机历史容量");
  expect(threads()).toEqual(before);
  expect(state()).toBe(server);
  removeThread("local-0");
  await sync();
  expect(threads()).toHaveLength(32);
  expect(
    threads()
      .filter((t) => t.shared)
      .map((t) => t.title),
  ).toEqual(["article"]);
  expect(state()).toBe(server);
});

test("local history rotation keeps chosen writing discussions, never opts in a new conversation", async () => {
  saveThread("paper", "codex", [sample("paper", "important")]);
  mark("paper");
  for (let i = 0; i < 50; i++)
    saveThread("q" + i, "codex", [sample("side question", "answer " + i)]);
  expect(threads()).toHaveLength(32);
  expect(
    threads()
      .filter((t) => t.shared)
      .map((t) => t.id),
  ).toEqual(["paper"]);
  await sync();
  expect(state()).toContain("important");
  expect(state()).not.toContain("side question");
});

test("Claude conversations still need individual opt-in and preserve the provider", async () => {
  saveThread("claude-thread", "claude", [
    { ...sample("Sample", "Clarity"), provider: "Claude" },
  ]);
  await sync();
  expect(files.size).toBe(0);
  mark("claude-thread");
  expect((await sync()).written).toBe(true);
  pair("B");
  await sync();
  expect(threads()).toHaveLength(1);
  expect(threads()[0].provider).toBe("claude");
  expect(threads()[0].items[0].provider).toBe("Claude");
  expect(threads()[0].items[0].answer).toBe("Clarity");
});
