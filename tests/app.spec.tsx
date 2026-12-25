// @vitest-environment jsdom
import { expect, it, vi, beforeAll } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const memory = vi.hoisted(() => ({ revisions: [] as any[] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, { action }: any) => {
    if (command !== "library") throw Error("unexpected IPC");
    if (action.op === "snapshot")
      return {
        revisions: memory.revisions,
        library: "fixture",
        device: "A",
        pending: 0,
        indexed: [],
        pinned: [],
        available: [],
        progress: [],
        idleMinutes: 5,
      };
    if (action.op === "search") return [];
    if (action.op === "save") {
      const saved = action.edits.map((v: any) => ({
        ...v,
        created: Date.now(),
        rev: crypto.randomUUID(),
        device: "A",
      }));
      memory.revisions = memory.revisions
        .filter((r) => !saved.some((s: any) => s.doc === r.doc))
        .concat(saved);
      return saved;
    }
    throw Error("unexpected action " + action.op);
  },
}));
vi.mock("../src/pdf", () => ({
  importPDF: vi.fn(),
  indexPDF: vi.fn(),
  openPDF: vi.fn(),
  pageText: vi.fn(),
  readPDF: vi.fn(),
}));

beforeAll(async () => {
  document.body.innerHTML = '<div id="root"></div>';
  Element.prototype.scrollTo = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  await import("../src/main");
});
it("creates a paper, two intents, a project, status and a note", async () => {
  const u = userEvent.setup();
  const button = (name: string) => screen.getByRole("button", { name });
  await u.click(
    await screen
      .findByRole("button", { name: "添加文献" })
      .catch(() => screen.getAllByText("添加文献")[0]),
  );
  await u.click(await screen.findByText("手动新建书目"));
  await u.type(screen.getByLabelText("题名"), "Tungsten surface dynamics");
  await u.type(screen.getByLabelText(/作者（/), "Zhang, Wei; Demo, A");
  await u.type(screen.getByLabelText("标签"), "W; MD");
  await u.click(button("保存书目"));
  await u.click(await screen.findByRole("button", { name: "标记待引用" }));
  await u.click(await screen.findByText("再加一条引用意图"));
  await waitFor(() =>
    expect(
      memory.revisions.filter((r) => r.data.kind === "intent"),
    ).toHaveLength(2),
  );
  await u.click(screen.getAllByText("编辑引用意图")[0]);
  await u.type(screen.getByLabelText("研究项目"), "W-Fuzz");
  await u.type(screen.getByLabelText("章节"), "Discussion");
  await u.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }),
  );
  await waitFor(() =>
    expect(memory.revisions.some((r) => r.data.project === "W-Fuzz")).toBe(
      true,
    ),
  );
  await u.click(document.querySelector(".intent .checkbox")!);
  await waitFor(() =>
    expect(memory.revisions.filter((r) => r.data.cited)).toHaveLength(1),
  );
  await u.click(screen.getByRole("button", { name: /^笔记/ }));
  await u.click(button("新建 Markdown 笔记"));
  await u.type(screen.getByLabelText("正文"), "# First note");
  await u.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "保存" }),
  );
  await waitFor(() =>
    expect(memory.revisions.some((r) => r.data.text === "# First note")).toBe(
      true,
    ),
  );
  fireEvent.change(screen.getByLabelText("阅读状态"), {
    target: { value: "done" },
  });
  await waitFor(() =>
    expect(memory.revisions.some((r) => r.data.status === "done")).toBe(true),
  );
  await u.type(screen.getByLabelText("搜索文献"), "no-result");
  expect(await screen.findByText("这里还没有匹配的文献")).toBeTruthy();
  await u.clear(screen.getByLabelText("搜索文献"));
  await u.type(screen.getByLabelText("搜索文献"), "First note");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
}, 20000);
