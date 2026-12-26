// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  LiteratureTools,
  LiteratureSettings,
  ReadingProgress,
} from "../src/LiteratureTools";
import { blank, type Snapshot, type Editor } from "../src/model";
const invoke = vi.hoisted(() => vi.fn());
const index = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/pdf", () => ({ indexPDF: index }));
const editor: Editor = { notice: vi.fn(), refresh: vi.fn(), save: vi.fn() };
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const settings = {
  auto: true,
  provider: "codex",
  choice: { model: "gpt-6.3-astra", effort: "low" },
};
const snapshot = {
  available: [],
  indexed: [],
  revisions: [],
} as unknown as Snapshot;
const view = (snap = snapshot, metadataBusy = false) => (
  <LiteratureTools editor={editor} snap={snap} metadataBusy={metadataBusy}>
    <ReadingProgress doc="paper" />
    <LiteratureSettings job="reading" />
    <LiteratureSettings job="discovery" />
  </LiteratureTools>
);
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});
it("does not send while metadata is running, handles a burst serially and publishes once using only saved settings", async () => {
  let count = 3;
  const runs: string[] = [],
    event = vi.fn();
  window.addEventListener("adatom:metadata-ready", event);
  try {
    invoke.mockImplementation(async (_cmd, { action: a }) => {
      if (a.op === "literatureStatus")
        return {
          settings,
          count: a.job === "reading" ? count : 0,
          upNext: "paper",
        };
      expect(a).toEqual({ op: "runLiterature", job: "reading", settings });
      runs.push(a.job);
      count--;
      return true;
    });
    const ui = render(view(snapshot, true));
    await advance(260);
    await advance(5000);
    expect(runs).toHaveLength(0);
    expect(screen.getByText("已排入全文阅读")).toBeTruthy();
    ui.rerender(view());
    await advance(3300);
    await advance(3300);
    expect(runs).toHaveLength(2);
    expect(event).not.toHaveBeenCalled();
    await advance(3300);
    expect(runs).toHaveLength(3);
    expect(event).toHaveBeenCalledTimes(1);
    await advance(320000);
    expect(event).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("adatom:metadata-ready", event);
  }
});
it("skips protected shared and conflicting attachments when scheduling local indexing, pauses failures without a loop", async () => {
  const data = (doc: string, hash: string, rev: string, localOnly = false) => ({
    doc,
    rev,
    data: { ...blank(), localOnly, files: [{ hash, name: "PRIVATE" }] },
  });
  const snap = {
    ...snapshot,
    available: ["shared", "conflict", "public"],
    revisions: [
      data("a", "shared", "a"),
      data("b", "shared", "b", true),
      data("c", "conflict", "c1"),
      data("c", "conflict", "c2"),
      data("d", "public", "d"),
    ],
  } as unknown as Snapshot;
  invoke.mockResolvedValue({ settings, count: 0 });
  index.mockRejectedValueOnce(Error("bad test PDF"));
  render(view(snap));
  await advance(300);
  await advance(2000);
  await advance(120000);
  expect(index).toHaveBeenCalledExactlyOnceWith("public");
  expect(screen.getByRole("alert").textContent).toContain("bad test PDF");
  expect(JSON.stringify(invoke.mock.calls)).not.toContain("PRIVATE");
  fireEvent.click(screen.getByText("继续处理"));
  await advance(2000);
  expect(index).toHaveBeenCalledTimes(2);
});
it("requires explicit approval separately, and does not retry a provider failure until asked", async () => {
  let grant = false;
  const attempts: string[] = [];
  invoke.mockImplementation(async (_cmd, { action: a }) => {
    if (a.op === "literatureStatus")
      return {
        settings: { ...settings, auto: grant && a.job === "reading" },
        count: 1,
      };
    if (a.op === "configureLiterature") {
      expect(a.job).toBe("reading");
      grant = a.consent;
      return;
    }
    if (a.op === "runLiterature") {
      attempts.push(a.job);
      throw Error("Provider unavailable");
    }
  });
  render(view());
  await advance(300);
  await advance(6000);
  expect(attempts).toEqual([]);
  fireEvent.click(screen.getAllByText("开启并选择模型")[0]);
  await advance(5000);
  expect(attempts).toEqual([]);
  fireEvent.click(screen.getByText("允许自动发送并使用订阅"));
  await advance(1);
  await advance(3600);
  await advance(200000);
  expect(attempts).toEqual(["reading"]);
  fireEvent.click(screen.getByText("停用"));
  await advance(1);
  await advance(12000);
  expect(grant).toBe(false);
  expect(attempts).toEqual(["reading"]);
});
