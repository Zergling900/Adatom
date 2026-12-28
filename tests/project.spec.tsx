// @vitest-environment jsdom
import { setConfirmOrdinary } from "../src/chatBookmarks";
import { localKey } from "../src/localKeys";
import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup, waitFor } from "@testing-library/react";
import { useState } from "react";
import { useProject } from "../src/useProject";
import { useAssistant } from "../src/useAssistant";
import { useManuscript } from "../src/useManuscript";
import { draft } from "../src/writing";
import { blank, type Edit, type Row, type Manuscript } from "../src/model";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
beforeEach(() => {
  localStorage.clear();
  // Exercise the explicit preview/allow protocol, including follow-up reads.
  setConfirmOrdinary(true);
  invoke.mockReset();
});
afterEach(() => cleanup());
function defer() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}
function setup(empty = false, agentKey?: string) {
  const files = new Map([
    ["main.tex", "\\section{First}\nHello\n\\section{Second}\nWorld\n"],
    ["other.tex", "text from second file"],
    ["raw.csv", "x,y\n1,2\n3,4\n"],
  ]);
  const listing = () => ({
    id: "work",
    title: "Study",
    agentKey,
    entries: [...files].map(([path, text]) => ({
      path,
      kind: path.endsWith(".csv") ? "data" : "text",
      size: text.length,
      stamp: text,
    })),
    limited: false,
    skipped: 0,
  });
  const signals: boolean[] = [],
    reads: string[] = [],
    writes: string[][] = [],
    inputs: string[] = [],
    output: string[] = [];
  const gates = {
    read: Promise.resolve(),
    save: Promise.resolve(),
    model: Promise.resolve(),
  };
  const fail = vi.fn(),
    openDialog = vi.fn(),
    navigate = vi.fn(),
    library = vi.fn(),
    editorSave = vi.fn();
  invoke.mockImplementation(async (_, { action }) => {
    if (action.op === "writingAgent") {
      expect(["codex", "agy"]).toContain(action.provider);
      expect(action.consent).toBe(true);
      inputs.push(action.text);
      await gates.model;
      const answer = output.shift() || "Test answer";
      return answer;
    }
    if (action.op !== "workspace") throw Error("unexpected " + action.op);
    const r = action.request;
    switch (r.kind) {
      case "agentStatus":
      case "agentCancel":
        return null;
      case "list":
      case "open":
        return listing();
      case "close":
        return;
      case "dirty":
        signals.push(r.dirty);
        return;
      case "copyPath":
        if (!files.has(r.path)) throw Error("missing");
        return "/Study/" + r.path;
      case "rename":
      case "trash": {
        const bytes = files.get(r.path);
        if (
          bytes === undefined ||
          r.expected.stamp !== bytes ||
          r.expected.size !== bytes.length ||
          (r.expected.etag && r.expected.etag !== bytes)
        )
          throw Error("文件已变化");
        const next = r.path.slice(0, r.path.lastIndexOf("/") + 1) + r.name;
        if (r.kind === "rename") {
          if (files.has(next)) throw Error("重名");
          files.set(next, bytes);
        }
        files.delete(r.path);
        return listing().entries.find((e) => e.path === next);
      }
      case "compare":
      case "read": {
        reads.push(r.path);
        await gates.read;
        const text = files.get(r.path)!;
        if (text === undefined && r.kind === "compare") return null;
        if (text === undefined) throw Error("missing");
        return {
          text,
          size: text.length,
          truncated: false,
          etag: r.path === "raw.csv" ? null : text,
        };
      }
      case "save": {
        await gates.save;
        for (const c of r.changes)
          if ((files.get(c.path) ?? null) !== c.etag) throw Error("外部修改");
        writes.push(r.changes.map((c: { path: string }) => c.path));
        return {
          written: r.changes.map((c: { path: string; text: string }) => {
            files.set(c.path, c.text);
            return { path: c.path, etag: c.text };
          }),
        };
      }
      default:
        throw Error(r.kind);
    }
  });
  const paper = {
    doc: "p1",
    rev: "p-v1",
    parents: [],
    created: 1,
    device: "device",
    data: { ...blank(), citeKey: "Demo:1", title: "Paper" },
  };
  const row: Row<Manuscript> = {
    doc: "a",
    rev: "v1",
    parents: [],
    created: 2,
    device: "device",
    data: draft("article", "Library", "Example"),
  };
  const result = renderHook(() => {
    const [records, set] = useState<Row<Manuscript>[]>(empty ? [] : [row]);
    const editor = {
      notice: vi.fn(),
      refresh: vi.fn(),
      save: async (edits: Edit[]) => {
        editorSave(edits);
        const rows = edits.map((e, i) => ({
          ...e,
          device: "device",
          created: 2,
          rev: "version" + i,
        })) as Row[];
        for (const r of rows)
          if (r.data.kind === "manuscript") set([r as Row<Manuscript>]);
        return rows;
      },
    };
    const session = useManuscript(records, editor),
      p = useProject(session, fail);
    const [reviewing, showReview] = useState<string>();
    const chat = useAssistant({
      reviewing,
      preview: (files, index = 0) => showReview(files?.[index]?.path),
      workspace: p,
      view: { current: null },
      cursor: { path: p.active, line: 1, column: 1, head: 0, from: 0, to: 0 },
      editor,
      rows: [paper],
      papers: [paper],
      tools: { codex: true, agy: true },
      library,
      navigate,
      panel: vi.fn(),
      openDialog,
      focus: 0,
      clearAttachment: vi.fn(),
      close: vi.fn(),
      createDraft: (m) => session.add(m),
    });
    return { p, session, chat };
  }).result;
  return {
    files,
    signals,
    reads,
    writes,
    inputs,
    output,
    gates,
    editorSave,
    fail,
    openDialog,
    navigate,
    result,
    open: async () =>
      act(async () => {
        await result.current.p.openFolder();
      }),
    submit: async (q: string) =>
      act(async () => {
        await result.current.chat.submit(q);
      }),
    apply: async () =>
      act(async () => {
        const m = result.current.chat.review!;
        expect(m?.status).toBe("review");
        await result.current.chat.execute(m.id, m.plan!, m.frame!);
      }),
  };
}
test("rename keeps the main document, other edits and save destinations coherent", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const main = r.current.p.selected!;
  expect(await r.current.p.copyPath(main)).toBe("/Study/main.tex");
  await act(() => r.current.p.open("other.tex"));
  act(() => r.current.p.edit("other.tex", "do not lose"));
  await act(() => r.current.p.changeFile(main, "论文.tex"));
  expect(r.current.p.entry).toBe("论文.tex");
  expect(r.current.p.tabs).toEqual(["论文.tex", "other.tex"]);
  expect(r.current.p.active).toBe("other.tex");
  expect(r.current.p.dirty).toEqual(["other.tex"]);
  expect(r.current.p.text).toBe("do not lose");
  expect(s.files.has("main.tex")).toBe(false);
  await act(() => r.current.p.open("论文.tex"));
  expect(r.current.p.text).toContain("Hello");
  act(() => r.current.p.edit("论文.tex", "updated"));
  await act(() => r.current.p.save());
  expect(s.files.get("论文.tex")).toBe("updated");
  expect(s.files.get("other.tex")).toBe("do not lose");
  expect(s.files.has("main.tex")).toBe(false);
  await act(() => r.current.p.changeFile(r.current.p.selected!, null));
  expect(r.current.p.tabs).toEqual(["other.tex"]);
  expect(r.current.p.active).toBe("other.tex");
  expect(r.current.p.entry).toBe("");
  expect(s.files.has("论文.tex")).toBe(false);
  expect(s.editorSave).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).sort()).toEqual(
    [
      localKey("confirm-ordinary-chat"),
      localKey("writing-view/draft/a"),
    ].sort(),
  );
  expect(JSON.stringify(localStorage)).not.toMatch(
    /do not lose|updated|unsaved changes|Hello|other\.tex|text from second file/,
  );
});
test("file actions reject collisions, uncommitted edits, stale listings and paths", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const main = r.current.p.selected!;
  for (const name of [
    "Other.tex",
    "other.tex",
    "new/doc.tex",
    "../moved.tex",
    "PRN.txt",
    ".env",
    "~temp",
    "project.app",
  ]) {
    await expect(r.current.p.changeFile(main, name)).rejects.toThrow();
  }
  act(() => r.current.p.edit(main.path, "work in progress"));
  await expect(r.current.p.changeFile(main, null)).rejects.toThrow("未保存");
  await expect(r.current.p.changeFile(main, "new.tex")).rejects.toThrow(
    "未保存",
  );
  expect(r.current.p.text).toBe("work in progress");
  await act(() => r.current.p.save());
  await expect(r.current.p.changeFile(main, null)).rejects.toThrow("变化");
  const fresh = r.current.p.selected!;
  s.files.set(main.path, "external");
  await act(async () => {
    await expect(r.current.p.changeFile(fresh, null)).rejects.toThrow("已变化");
  });
  expect(r.current.p.folder?.changed).toContain("main.tex");
  expect(s.files.get("main.tex")).toBe("external");
  expect(r.current.p.text).toBe("work in progress");
});
test("renaming to a preview type reloads content read-only and handles unopened files", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  await act(() => r.current.p.changeFile(r.current.p.selected!, "sample.csv"));
  expect(r.current.p.selected?.kind).toBe("data");
  expect(r.current.p.active).toBe("sample.csv");
  expect(r.current.p.editable).toBe(false);
  expect(r.current.p.text).toContain("Hello");
  const other = r.current.p.entries.find((e) => e.path === "other.tex")!;
  await act(() => r.current.p.changeFile(other, null));
  expect(r.current.p.active).toBe("sample.csv");
  expect(s.reads).not.toContain("other.tex");
  expect(s.files.has("other.tex")).toBe(false);
});
test("in-library chapters use relative paths, leave main.tex fixed and never invoke disk operations", async () => {
  const s = setup(),
    r = s.result;
  const main = r.current.p.selected!;
  await expect(r.current.p.changeFile(main, null)).rejects.toThrow();
  act(() =>
    r.current.p.stage(
      [{ path: "chapters/test.tex", before: null, after: "chapter body" }],
      "add",
    ),
  );
  expect(await r.current.p.copyPath(r.current.p.selected!)).toBe(
    "chapters/test.tex",
  );
  await act(() => r.current.p.changeFile(r.current.p.selected!, "intro.tex"));
  expect(r.current.p.active).toBe("chapters/intro.tex");
  expect(r.current.p.text).toBe("chapter body");
  await act(() => r.current.p.changeFile(r.current.p.selected!, null));
  expect(r.current.p.active).toBe("main.tex");
  expect(r.current.p.get("chapters/intro.tex")).toBeUndefined();
  expect(s.writes).toEqual([]);
  expect(
    invoke.mock.calls.filter(([, p]) => p?.action?.op === "workspace"),
  ).toHaveLength(0);
});
test("coalesces reads, keeps an unsaved tab, and does not put project contents in library storage", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const gate = defer();
  s.gates.read = gate.promise;
  await act(async () => {
    const a = r.current.p.read("other.tex"),
      b = r.current.p.read("other.tex");
    gate.resolve();
    await Promise.all([a, b]);
  });
  expect(s.reads).toEqual(["main.tex", "other.tex"]);
  await act(async () => {
    r.current.p.edit("main.tex", "unsaved changes");
    await r.current.p.open("other.tex");
  });
  act(() => r.current.p.closeTab("main.tex"));
  expect(r.current.p.dirty).toEqual(["main.tex"]);
  await act(() => r.current.p.open("main.tex"));
  expect(r.current.p.text).toBe("unsaved changes");
  expect(s.reads.length).toBe(2);
  expect(s.editorSave).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).sort()).toEqual(
    [
      localKey("confirm-ordinary-chat"),
      localKey("writing-view/draft/a"),
    ].sort(),
  );
  expect(JSON.stringify(localStorage)).not.toMatch(
    /do not lose|updated|unsaved changes|Hello|other\.tex|text from second file/,
  );
  expect(s.signals).toEqual([true]);
  await expect(r.current.p.closeFolder()).rejects.toThrow(/先保存/);
  await act(() => r.current.p.save());
  expect(s.signals).toEqual([true, false]);
  await act(() => r.current.p.closeFolder());
  expect(r.current.p.text).toContain("documentclass");
  expect(s.files.get("main.tex")).toBe("unsaved changes");
});
test("a concurrent local keystroke survives a slow save and a remote conflict can be reconciled", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const gate = defer();
  s.gates.save = gate.promise;
  await act(async () => {
    r.current.p.edit("main.tex", "one");
    const save = r.current.p.save();
    r.current.p.edit("main.tex", "two");
    gate.resolve();
    await save;
  });
  expect(r.current.p.text).toBe("two");
  expect(s.files.get("main.tex")).toBe("one");
  expect(r.current.p.dirty).toEqual(["main.tex"]);
  s.files.set("main.tex", "remote");
  await act(async () => {
    await expect(r.current.p.save()).rejects.toThrow("外部修改");
  });
  expect(r.current.p.folder?.changed).toContain("main.tex");
  expect(r.current.p.text).toBe("two");
  const latest = await r.current.p.compare("main.tex");
  act(() => r.current.p.resolve("main.tex", latest, false, "two"));
  await act(() => r.current.p.save());
  expect(s.files.get("main.tex")).toBe("two");
  expect(r.current.p.folder?.changed).toEqual([]);
});
test("ordinary conversation stages and undoes a whole split, then saves dependencies before main", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const split = JSON.stringify({ actions: [{ op: "split" }] });
  s.output.push(split, split);
  await s.submit("请帮我按章节拆分成多个文件");
  expect(s.inputs).toEqual([]);
  await act(() => r.current.chat.confirm(true));
  expect(r.current.chat.items.at(-1)?.plan?.edits.length).toBe(3);
  await s.apply();
  expect(r.current.p.dirty.length).toBe(3);
  expect(s.writes).toEqual([]);
  expect(s.inputs).toHaveLength(1);
  act(() => r.current.chat.undo(r.current.chat.items.at(-1)!));
  expect(r.current.p.dirty.length).toBe(0);
  expect(r.current.p.text).toContain("section{First}");
  await s.submit("请帮我按章节拆分成多个文件");
  await s.apply();
  await act(() => r.current.p.save());
  expect(s.writes[0]).toEqual([
    "chapters/01-first.tex",
    "chapters/02-second.tex",
    "main.tex",
  ]);
  expect(r.current.p.undo).toBeUndefined();
  expect(s.editorSave).not.toHaveBeenCalled();
});
test("the live editor is read at send, not each keystroke; stale assistant edits cannot land", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  act(() => {
    r.current.p.edit("main.tex", "before");
    r.current.p.edit("main.tex", "latest buffer");
    r.current.chat.setReviewAll(true);
  });
  expect(s.inputs.length).toBe(0);
  s.output.push(
    JSON.stringify({
      message: "Improve",
      actions: [
        { op: "replace", path: "main.tex", old: "latest", text: "updated" },
      ],
    }),
  );
  await s.submit("Improve the file");
  expect(s.inputs).toEqual([]);
  await act(() => r.current.chat.confirm());
  expect(JSON.parse(s.inputs[0].split("\n").at(-1)!).evidence[0].text).toBe(
    "latest buffer",
  );
  expect(r.current.p.text).toBe("latest buffer");
  act(() => r.current.p.edit("main.tex", "newer buffer"));
  await s.apply();
  expect(r.current.p.text).toBe("newer buffer");
  expect(r.current.chat.items.at(-1)?.error).toContain("改变");
});

test("chat reads an allowed file once, waits for multi-action approval and never saves to disk implicitly", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  act(() => {
    r.current.chat.setScope("project");
  });
  s.output.push(
    JSON.stringify({
      message: "read",
      actions: [{ op: "read", path: "other.tex" }],
    }),
    JSON.stringify({
      message: "change",
      actions: [
        { op: "replace", path: "other.tex", old: "second", text: "another" },
        { op: "open", path: "other.tex", line: 1 },
      ],
    }),
  );
  await s.submit("Look at the other file and change the wording");
  await act(() => r.current.chat.confirm());
  await act(() => r.current.chat.confirm());
  expect(s.inputs.length).toBe(2);
  expect(s.reads).toEqual(["main.tex", "other.tex"]);
  expect(r.current.p.get("other.tex")).toBe("text from second file");
  await s.apply();
  expect(r.current.p.text).toBe("text from another file");
  expect(s.files.get("other.tex")).toBe("text from second file");
  expect(s.writes).toEqual([]);
  act(() => r.current.chat.undo(r.current.chat.items.at(-1)!));
  expect(r.current.p.get("other.tex")).toBe("text from second file");
  s.output.push(
    JSON.stringify({
      actions: [{ op: "note", key: "Demo:1", text: "Please cross-check" }],
    }),
  );
  await s.submit("Please note that Demo:1 needs checking");
  await act(() => r.current.chat.confirm());
  expect(s.editorSave).not.toHaveBeenCalled();
  await s.apply();
  expect(s.editorSave.mock.calls[0][0][0].data.kind).toBe("note");
});
test("external context is locked by default, each model call has a new exact preview, decline sends nothing", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  act(() => {
    r.current.chat.select("codex");
    r.current.chat.setScope("project");
  });
  await s.submit("read more");
  expect(s.inputs).toEqual([]);
  expect(r.current.chat.pending?.routine).toBe(false);
  act(() => r.current.chat.decline());
  s.output.push(
    JSON.stringify({
      message: "read",
      actions: [{ op: "read", path: "other.tex" }],
    }),
  );
  await s.submit("read more");
  expect(r.current.chat.pending!.input.request).not.toContain(
    "text from second file",
  );
  const first = r.current.chat.pending!.input.request;
  await act(() => r.current.chat.confirm());
  expect(s.inputs).toEqual([first]);
  expect(r.current.chat.pending!.input.request).toContain(
    "text from second file",
  );
  act(() => r.current.chat.decline());
  expect(s.inputs.length).toBe(1);
  expect(r.current.chat.pending).toBeUndefined();
});
test("stop ignores late model answers, and clearing a chat revokes agent permission", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const gate = defer();
  s.gates.model = gate.promise;
  s.output.push(
    JSON.stringify({ actions: [{ op: "insert", text: "late change" }] }),
  );
  await s.submit("write");
  let task!: Promise<void>;
  await act(async () => {
    task = r.current.chat.confirm();
  });
  await waitFor(() => expect(s.inputs.length).toBe(1));
  act(() => r.current.chat.stop());
  await act(async () => {
    gate.resolve();
    await task;
  });
  expect(r.current.p.dirty.length).toBe(0);
  expect(r.current.chat.items[0].status).toBe("cancelled");
  act(() => r.current.chat.clear());
  expect(r.current.chat.direct).toBe(false);
  expect(r.current.chat.items).toEqual([]);
});
test("old library versions really remove chapters when restored and never change other projects", async () => {
  const s = setup(),
    r = s.result;
  const m = r.current.session.snapshot()!;
  s.output.push(JSON.stringify({ actions: [{ op: "split" }] }));
  await s.submit("Separate the major chapters, please");
  await act(() => r.current.chat.confirm());
  await s.apply();
  expect(Object.keys(r.current.session.snapshot()?.sources || {})).toHaveLength(
    4,
  );
  await act(() => r.current.p.save());
  act(() => r.current.session.recover(m));
  expect(Object.keys(r.current.session.snapshot()?.sources || {})).toHaveLength(
    0,
  );
  await act(() => r.current.p.save());
  expect(r.current.p.entries.map((x) => x.path)).toEqual(["main.tex"]);
  expect(s.writes).toEqual([]);
});

test("Codex is the default and chat history never crosses models or a disabled history switch", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  expect(r.current.chat.provider).toBe("codex");
  for (const phrase of [
    "请不要拆章",
    "请帮我按章节拆分成多个文件",
    "汇总这份数据",
    "/拆章",
    "分析当前数据",
  ]) {
    await s.submit(phrase);
    expect(r.current.chat.pending?.state.prompt).toBe(phrase);
    expect(r.current.p.dirty).toEqual([]);
    act(() => r.current.chat.decline());
  }
  expect(s.inputs).toEqual([]);
  await s.submit("first unique prompt");
  await act(() => r.current.chat.confirm());
  await s.submit("second");
  expect(r.current.chat.pending?.input.request).toContain(
    "first unique prompt",
  );
  act(() => r.current.chat.decline());
  act(() => r.current.chat.includeHistory(false));
  await s.submit("third");
  expect(r.current.chat.pending?.input.request).not.toContain(
    "first unique prompt",
  );
  act(() => r.current.chat.decline());
  act(() => {
    r.current.chat.includeHistory(true);
    r.current.chat.select("agy");
  });
  await s.submit("fourth");
  expect(r.current.chat.pending?.state.provider).toBe("agy");
  expect(r.current.chat.pending?.input.request).not.toContain(
    "first unique prompt",
  );
  act(() => r.current.chat.decline());
  expect(s.inputs.length).toBe(1);
});

test("keep both creates a noncolliding local copy and leaves the synchronized source untouched", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  act(() => r.current.p.edit("main.tex", "my local chapter"));
  s.files.set("main.tex", "outside edit");
  s.files.set("MAIN-local.tex", "existing sibling");
  await act(() => r.current.p.refresh());
  const latest = await r.current.p.compare("main.tex");
  act(() =>
    r.current.p.resolve("main.tex", latest, "both", "my local chapter"),
  );
  expect(r.current.p.active).toBe("main-local-2.tex");
  expect(r.current.p.get("main.tex")).toBe("outside edit");
  expect(r.current.p.dirty).toEqual(["main-local-2.tex"]);
  await act(() => r.current.p.save());
  expect(s.files.get("main-local-2.tex")).toBe("my local chapter");
  expect(s.files.get("main.tex")).toBe("outside edit");
  expect(s.files.get("MAIN-local.tex")).toBe("existing sibling");
});
test("a deleted chapter can be restored without clobbering a reappearing file, or discarded", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  act(() => r.current.p.edit("main.tex", "recover me"));
  s.files.delete("main.tex");
  await act(() => r.current.p.refresh());
  const latest = await r.current.p.compare("main.tex");
  expect(latest).toBeNull();
  act(() => r.current.p.resolve("main.tex", latest, false, "recover me"));
  s.files.set("main.tex", "remote is back");
  await act(async () => {
    await expect(r.current.p.save()).rejects.toThrow("外部修改");
  });
  expect(s.files.get("main.tex")).toBe("remote is back");
  expect(r.current.p.text).toBe("recover me");
  s.files.delete("main.tex");
  await act(() => r.current.p.refresh());
  await act(() => r.current.p.save());
  expect(s.files.get("main.tex")).toBe("recover me");
  s.files.delete("main.tex");
  await act(() => r.current.p.refresh());
  act(() => r.current.p.resolve("main.tex", null, true, "recover me"));
  expect(r.current.p.tabs).not.toContain("main.tex");
  expect(r.current.p.get("main.tex")).toBeUndefined();
});
test("an externally deleted dataset stays read-only until discarded", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  await act(() => r.current.p.open("raw.csv"));
  s.files.delete("raw.csv");
  await act(() => r.current.p.refresh());
  expect(r.current.p.selected?.kind).toBe("data");
  expect(r.current.p.editable).toBe(false);
  const txt = r.current.p.text;
  expect(() => r.current.p.resolve("raw.csv", null, false, txt)).toThrow(
    "只读",
  );
  act(() => r.current.p.resolve("raw.csv", null, true, txt));
  expect(r.current.p.dirty).toEqual([]);
  expect(r.current.p.folder?.changed).toEqual([]);
});

test("talk through the structure first and use a follow-up to create the exact files", async () => {
  const s = setup(true),
    r = s.result;
  expect(r.current.p.data).toBeUndefined();
  act(() => r.current.chat.select("agy"));
  s.output.push(
    "Introduce the question, then discuss the method.",
    JSON.stringify({
      message: "Use these two files",
      actions: [
        {
          op: "create",
          path: "main.tex",
          text: "\\title{Binding energy}\n\\input{chapters/custom.tex}",
        },
        {
          op: "create",
          path: "chapters/custom.tex",
          text: "\\section{Methods}\n% List input geometries",
        },
      ],
    }),
  );
  await s.submit("先讨论结构，先别动文件。");
  expect(r.current.chat.pending?.state.provider).toBe("agy");
  expect(
    JSON.parse(r.current.chat.pending!.input.payload).active,
  ).toBeUndefined();
  await act(() => r.current.chat.confirm(true));
  expect(s.editorSave).not.toHaveBeenCalled();
  await s.submit("就按这个方案建文件");
  expect(s.inputs[1]).toContain("Introduce the question");
  expect(r.current.chat.review).toBeDefined();
  expect(s.editorSave).not.toHaveBeenCalled();
  await s.apply();
  expect(
    r.current.session.snapshot()?.sources?.["chapters/custom.tex"],
  ).toContain("% List input geometries");
  expect(r.current.session.snapshot()?.private).toBe(true);
  expect(r.current.chat.direct).toBe(false);
});
test("a permission for this conversation never includes a new attachment, a file requested by the agent, or a new provider", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  await s.submit("talk");
  await act(() => r.current.chat.confirm(true));
  expect(r.current.chat.direct).toBe(true);
  expect(r.current.p.data?.private).toBe(true);
  s.output.push(
    JSON.stringify({ actions: [{ op: "read", path: "other.tex" }] }),
  );
  await s.submit("Check the other chapter");
  expect(s.inputs.length).toBe(2);
  expect(r.current.chat.pending?.input.request).toContain(
    "text from second file",
  );
  expect(r.current.chat.pending?.routine).toBe(false);
  act(() => r.current.chat.decline());
  act(() =>
    r.current.chat.attach({ name: "data", text: "private attachment" }),
  );
  await s.submit("Discuss these values");
  expect(s.inputs.length).toBe(2);
  expect(r.current.chat.pending?.routine).toBe(false);
  act(() => r.current.chat.decline());
  act(() => r.current.chat.select("agy"));
  expect(r.current.chat.direct).toBe(false);
});
test("review an entire batch, discuss it and reject the revised batch without touching originals", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const source = r.current.p.text;
  const batch = (text: string) =>
    JSON.stringify({
      actions: [
        { op: "replace", path: "main.tex", old: "Hello", text },
        {
          op: "replace",
          path: "main.tex",
          old: "World",
          text: "Revised ending",
        },
      ],
    });
  s.output.push(
    batch("First version"),
    "Yes, we can adjust it.",
    batch("Second version"),
  );
  await s.submit("Revise the paragraphs");
  await act(() => r.current.chat.confirm(true));
  const first = r.current.chat.review!.id;
  expect(r.current.p.text).toBe(source);
  await s.submit("Can we change the beginning?");
  expect(r.current.chat.review?.id).toBe(first);
  expect(s.inputs[1]).toContain("First version");
  await s.submit("Please go ahead");
  expect(r.current.chat.review?.id).not.toBe(first);
  expect(r.current.chat.review?.plan?.edits[0].after).toContain(
    "Second version",
  );
  expect(r.current.chat.items[0].status).toBe("cancelled");
  act(() => r.current.chat.discard(r.current.chat.review!.id));
  expect(r.current.p.text).toBe(source);
  expect(r.current.p.dirty).toEqual([]);
  expect(s.writes).toHaveLength(0);
});
test("the short edit path still offers undo and never interprets a sentence locally", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const before = r.current.p.text;
  s.output.push(
    "Let's discuss this first.",
    JSON.stringify({
      actions: [
        { op: "replace", path: "main.tex", old: "World", text: "Study" },
      ],
    }),
  );
  await s.submit("按章节拆分");
  await act(() => r.current.chat.confirm(true));
  expect(r.current.chat.review).toBeUndefined();
  expect(r.current.p.text).toBe(before);
  await s.submit("先把 World 改为 Study");
  expect(r.current.p.text).toBe(before.replace("World", "Study"));
  expect(r.current.chat.review).toBeUndefined();
  act(() => r.current.chat.undo(r.current.chat.items.at(-1)!));
  expect(r.current.p.text).toBe(before);
  expect(s.writes).toEqual([]);
});

test("only an exposed suggestion can be refined; its neighbors and all originals survive unchanged", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  const original = r.current.p.text;
  s.output.push(
    JSON.stringify({
      message: "Suggested",
      actions: [
        {
          op: "replace",
          path: "main.tex",
          old: "Hello",
          text: "Opening about the surface",
        },
        {
          op: "create",
          path: "chapters/addendum.tex",
          text: "Discussion of another possible explanation.",
        },
      ],
    }),
    JSON.stringify({
      message: "Shorter",
      actions: [
        {
          op: "revise",
          index: 2,
          old: "another possible explanation",
          text: "an alternative",
        },
      ],
    }),
  );
  await s.submit("改一下开头，再建一个附录");
  await act(() => r.current.chat.confirm(true));
  const prior = r.current.chat.review!;
  expect(prior.plan?.edits).toHaveLength(2);
  await s.submit("附录再精简一点，别动开头");
  expect(r.current.p.text).toBe(original);
  const after = r.current.chat.review!;
  expect(after.id).not.toBe(prior.id);
  expect(after.plan?.edits[0]).toEqual(prior.plan?.edits[0]);
  expect(after.plan?.edits[1].after).toBe("Discussion of an alternative.");
  expect(prior.plan?.edits[1].after).toContain("another possible explanation");
  await s.apply();
  expect(r.current.p.get("chapters/addendum.tex")).toBe(
    "Discussion of an alternative.",
  );
  expect(r.current.p.get("main.tex")).toBe(
    original.replace("Hello", "Opening about the surface"),
  );
  expect(s.writes).toEqual([]);
  act(() => r.current.chat.undo(r.current.chat.items.at(-1)!));
  expect(r.current.p.get("main.tex")).toBe(original);
  expect(r.current.p.get("chapters/addendum.tex")).toBeUndefined();
});
test("one stale file blocks the entire batch, including newly proposed files", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  s.output.push(
    JSON.stringify({
      actions: [
        { op: "create", path: "fresh.tex", text: "new draft" },
        {
          op: "replace",
          path: "main.tex",
          old: "Hello",
          text: "New introduction",
        },
      ],
    }),
  );
  await s.submit("将引言更新并新建另一个文件");
  await act(() => r.current.chat.confirm());
  act(() => r.current.p.edit("main.tex", "independent edit"));
  await s.apply();
  expect(r.current.p.get("fresh.tex")).toBeUndefined();
  expect(r.current.p.text).toBe("independent edit");
  expect(r.current.chat.review?.error).toContain("改变");
  expect(s.writes).toEqual([]);
});

test("switching providers preserves the review while preventing history or draft leakage", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  s.output.push(
    JSON.stringify({
      message: "secret suggestion",
      actions: [{ op: "create", path: "extra.tex", text: "private proposal" }],
    }),
  );
  await s.submit("Please write the note");
  await act(() => r.current.chat.confirm(true));
  const id = r.current.chat.review?.id;
  expect(id).toBeDefined();
  act(() => r.current.chat.select("agy"));
  expect(r.current.chat.review?.id).toBe(id);
  expect(r.current.chat.direct).toBe(false);
  await s.submit("Give a separate opinion");
  const request = r.current.chat.pending!.input.request;
  expect(request).not.toContain("private proposal");
  expect(request).not.toContain("secret suggestion");
  expect(request).not.toContain("extra.tex");
  act(() => r.current.chat.decline());
  await s.apply();
  expect(r.current.p.get("extra.tex")).toBe("private proposal");
  expect(s.inputs).toHaveLength(1);
});
test("the last pending review survives further discussion beyond the chat display limit", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  s.output.push(
    JSON.stringify({
      actions: [{ op: "create", path: "context.tex", text: "draft" }],
    }),
  );
  await s.submit("New chapter");
  await act(() => r.current.chat.confirm(true));
  for (let i = 0; i < 25; i++) await s.submit("Follow-up " + i);
  expect(r.current.chat.review?.id).toBe(1);
  expect(r.current.chat.items.length).toBeLessThanOrEqual(25);
  await s.apply();
  expect(r.current.p.get("context.tex")).toBe("draft");
});

test("discussing a proposed file after a table selection cannot attach the hidden raw table", async () => {
  const s = setup(),
    r = s.result;
  await s.open();
  await act(() => r.current.p.open("raw.csv"));
  r.current.p.visibleExcerpt.current = {
    path: "raw.csv",
    read: async () => ({
      name: "Selected line",
      path: "raw.csv",
      text: "x,y\n1,2",
    }),
  };
  s.output.push(
    JSON.stringify({
      actions: [
        {
          op: "create",
          path: "result.tex",
          text: "Statement based on row one.",
        },
      ],
    }),
  );
  await s.submit("Use this row in a paragraph");
  expect(r.current.chat.pending?.input.request).not.toContain("3,4");
  await act(() => r.current.chat.confirm());
  expect(r.current.chat.review).toBeDefined();
  r.current.p.visibleExcerpt.current = undefined;
  await s.submit("Will the proposed sentence fit?");
  const second = JSON.parse(r.current.chat.pending!.input.payload);
  expect(second.unapplied.viewing).toBe("result.tex");
  expect(second.evidence).toEqual([]);
  expect(JSON.stringify(second)).not.toContain("3,4");
  expect(second.active).toBeUndefined();
});

function setupAgent() {
  setConfirmOrdinary(false);
  return setup(false, "a".repeat(64));
}
test("IDE access is per-folder, has no availableFiles restriction, and never replays final JSON", async () => {
  const s = setupAgent(),
    r = s.result;
  await s.open();
  expect(r.current.chat.projectAgent).toBe(false);
  act(() => r.current.chat.chooseAccess("agent"));
  expect(r.current.chat.projectAgent).toBe(true);
  const reply = JSON.stringify({
    message: "Example",
    actions: [
      {
        op: "replace",
        path: "main.tex",
        old: "Hello",
        text: "not a second edit",
      },
    ],
  });
  s.output.push(reply);
  await s.submit("Compare the sibling draft");
  const call = invoke.mock.calls.find(
    ([, v]) => v.action.op === "writingAgent",
  )?.[1].action;
  expect(call.project).toMatchObject({
    id: "work",
    active: "main.tex",
    entry: "main.tex",
    identity: "a".repeat(64),
  });
  expect(call.text).toContain("AGENTS.md");
  expect(call.text).not.toContain('"availableFiles"');
  expect(call.text).not.toContain("No shell");
  expect(call.text).not.toContain("Hello");
  expect(r.current.chat.items[0].answer).toBe(reply);
  expect(r.current.p.text).toContain("Hello");
  expect(r.current.p.dirty).toEqual([]);
  expect(r.current.chat.hasReview).toBe(false);
  expect(JSON.stringify(localStorage)).not.toContain(call.project.run);
  act(() => r.current.chat.setScope("none"));
  expect(r.current.chat.projectAgent).toBe(false);
  s.output.push("ok");
  await s.submit("Question only");
  expect(
    invoke.mock.calls
      .filter(([, v]) => v.action.op === "writingAgent")
      .at(-1)?.[1].action.project,
  ).toBeUndefined();
  act(() => r.current.chat.setScope("auto"));
  act(() => r.current.chat.chooseAccess("limited"));
  expect(r.current.chat.projectAgent).toBe(false);
  expect(
    localStorage.getItem(localKey("assistant-access/" + "a".repeat(64))),
  ).toBe("limited");
});
test("reload changes and new files after direct edits and offer a bounded undo of loaded files", async () => {
  const s = setupAgent(),
    r = s.result;
  await s.open();
  act(() => r.current.chat.chooseAccess("agent"));
  const writing = defer();
  s.gates.model = writing.promise;
  s.output.push("Done");
  const before = s.files.get("main.tex");
  let completed!: Promise<void>;
  act(() => {
    completed = r.current.chat.submit("Edit in place");
  });
  await waitFor(() => expect(s.inputs).toHaveLength(1));
  expect(r.current.p.busy).toBe(true);
  await expect(r.current.p.save()).rejects.toThrow();
  s.files.set("main.tex", "Edited directly\n");
  s.files.set("created.tex", "Another\n");
  await act(async () => {
    writing.resolve();
    await completed;
  });
  expect(r.current.p.busy).toBe(false);
  expect(r.current.p.text).toBe("Edited directly\n");
  expect(r.current.p.selected?.stamp).toBe("Edited directly\n");
  expect(r.current.p.entries.some((e) => e.path === "created.tex")).toBe(true);
  expect(r.current.p.dirty).toEqual([]);
  expect(r.current.p.folder?.changed).toEqual([]);
  expect(r.current.chat.items[0].agentUndo?.edits).toHaveLength(1);
  expect(s.writes).toEqual([]);
  act(() => r.current.p.undoLast());
  expect(r.current.p.text).toBe(before);
  expect(r.current.p.dirty).toEqual(["main.tex"]);
  expect(s.files.get("main.tex")).toBe("Edited directly\n");
  expect(s.files.get("created.tex")).toBe("Another\n");
});
test("dirty buffers need explicit save, and new typing during a project run survives a conflicting disk edit", async () => {
  const s = setupAgent(),
    r = s.result;
  await s.open();
  act(() => {
    r.current.chat.chooseAccess("agent");
    r.current.p.edit("main.tex", "user draft");
  });
  await s.submit("Check");
  expect(s.inputs).toEqual([]);
  expect(r.current.chat.problem).toContain("保存并发送");
  const gate = defer();
  s.gates.model = gate.promise;
  let completed!: Promise<void>;
  act(() => {
    completed = r.current.chat.submit("Check", true);
  });
  await waitFor(() => expect(s.inputs).toHaveLength(1));
  expect(s.files.get("main.tex")).toBe("user draft");
  act(() => r.current.p.edit("main.tex", "new typing"));
  s.files.set("main.tex", "agent update");
  await act(async () => {
    gate.resolve();
    await completed;
  });
  expect(r.current.p.text).toBe("new typing");
  expect(r.current.p.folder?.changed).toEqual(["main.tex"]);
  expect(r.current.chat.items[0].projectReport).toContain("保留本机版本");
  expect(r.current.p.dirty).toEqual(["main.tex"]);
  expect(r.current.p.undo).toBeUndefined();
  await s.submit("Continue");
  expect(s.inputs).toHaveLength(1);
});
test("a stopped project call actually cancels the child and rescans completed disk edits", async () => {
  const s = setupAgent(),
    r = s.result;
  await s.open();
  act(() => r.current.chat.chooseAccess("agent"));
  const gate = defer();
  s.gates.model = gate.promise;
  let completed!: Promise<void>;
  act(() => {
    completed = r.current.chat.submit("Edit");
  });
  await waitFor(() => expect(s.inputs).toHaveLength(1));
  s.files.set("main.tex", "already on disk");
  act(() => r.current.chat.stop());
  const cancelled = invoke.mock.calls.find(
    ([, v]) => v.action.request?.kind === "agentCancel",
  );
  expect(cancelled?.[1].action.request.run).toBe(
    invoke.mock.calls.find(([, v]) => v.action.op === "writingAgent")?.[1]
      .action.project.run,
  );
  await act(async () => {
    gate.resolve();
    await completed;
  });
  expect(r.current.p.text).toBe("already on disk");
  expect(r.current.chat.items[0].status).toBe("cancelled");
  expect(r.current.chat.busy).toBe(false);
  expect(r.current.p.busy).toBe(false);
});
test("project mode never carries into a custom API, and a pre-send preview can be declined", async () => {
  const s = setup(false, "b".repeat(64)),
    r = s.result;
  await s.open();
  act(() => r.current.chat.chooseAccess("agent"));
  await s.submit("Review");
  expect(r.current.chat.pending?.state.projectAgent).toBeDefined();
  expect(s.inputs).toHaveLength(0);
  act(() => r.current.chat.decline());
  act(() => r.current.chat.select("custom"));
  expect(r.current.chat.supportsAgent).toBe(false);
  expect(r.current.chat.projectAgent).toBe(false);
  await s.submit("Custom");
  expect(r.current.chat.pending?.state.projectAgent).toBeUndefined();
});
