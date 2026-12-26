// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DiscoveryFile } from "../src/DiscoveryFile";
import { blank, type Article, type Candidate, type Row } from "../src/model";
const invoke = vi.hoisted(() => vi.fn());
const attach = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/pdf", () => ({ importPDF: attach }));
const editor = { notice: vi.fn(), refresh: vi.fn(), save: vi.fn() };
const url = "http://arxiv.org/abs/2301.12345v2";
const candidate = {
  doc: "c",
  rev: "r",
  data: {
    kind: "candidate",
    state: "saved",
    provider: "arxiv",
    entry: { url },
    project: "PRIVATE",
  },
} as Row<Candidate>;
const paper = {
  doc: "p",
  rev: "v",
  data: { ...blank(), url, title: "PRIVATE", source: "discovery:c" },
} as Article;
const visit = vi.fn();
const view = (article = paper, result = candidate) => (
  <DiscoveryFile
    editor={editor}
    paper={article}
    candidate={result}
    visit={visit}
  />
);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
test("a saved candidate never downloads until clicked, and sends only IDs to the native command", async () => {
  invoke.mockResolvedValueOnce(new ArrayBuffer(10));
  attach.mockResolvedValueOnce({ indexed: true });
  render(view());
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("下载公开 PDF"));
  await waitFor(() => expect(editor.refresh).toHaveBeenCalledTimes(1));
  expect(invoke).toHaveBeenCalledExactlyOnceWith("arxiv_pdf", {
    request: {
      candidate: "c",
      revision: "r",
      paper: "p",
      paperRev: "v",
      confirmed: true,
    },
  });
  expect(attach.mock.calls[0][0].name).toBe("arXiv-2301.12345v2.pdf");
  expect(attach.mock.calls[0].slice(1)).toEqual([
    "p",
    undefined,
    undefined,
    "v",
  ]);
  fireEvent.click(screen.getByText("文献详情"));
  expect(visit).toHaveBeenCalledWith("p");
});
test("private entries and other sources allow an explicit local attachment only", async () => {
  const ui = render(
    view({ ...paper, data: { ...paper.data, localOnly: true } }),
  );
  expect(screen.queryByText("下载公开 PDF")).toBeNull();
  ui.rerender(
    view(paper, { ...candidate, data: { ...candidate.data, provider: "rss" } }),
  );
  expect(screen.queryByText("下载公开 PDF")).toBeNull();
  ui.rerender(
    view({ ...paper, data: { ...paper.data, url: "https://example.org" } }),
  );
  expect(screen.queryByText("下载公开 PDF")).toBeNull();
  attach.mockRejectedValueOnce(Error("stale record"));
  const file = new File(["%PDF-stub"], "research.pdf");
  fireEvent.change(screen.getByLabelText("选择已收藏文献的 PDF"), {
    target: { files: [file] },
  });
  expect((await screen.findByRole("alert")).textContent).toBe("stale record");
  expect(invoke).not.toHaveBeenCalled();
  expect(editor.refresh).not.toHaveBeenCalled();
  ui.rerender(
    view({
      ...paper,
      data: {
        ...paper.data,
        files: [{ hash: "existing", size: 10, name: "test.pdf" }],
      },
    }),
  );
  expect(screen.queryByText("下载公开 PDF")).toBeNull();
  expect(screen.queryByText("添加已有 PDF")).toBeNull();
});
