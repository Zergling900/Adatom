// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ReadingSummary } from "../src/ReadingSummary";
import { displayReading } from "../src/MarkdownView";
import type { Summary } from "../src/model";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);
const summary: Summary = {
  kind: "summary",
  paper: "fake",
  hash: "attachment",
  scope: "full",
  sourceVersion: "r1",
  model: "Synthetic",
  version: "adatom-reading-v1",
  inputHash: "h",
  templateHash: "t",
  evidence: [
    { page: 1, excerpt: "first" },
    { page: 3, excerpt: "third" },
  ],
  emptyPages: [2],
  unverifiedPages: [4],
  pageCount: 3,
  parts: 1,
  text: "可核查 \\(E=mc^2\\) [p.1]。 [p.2] 另一页 [p.3] [p.4]。\n\n## 结果\n\n\\[x_0=0\\]\n\n![外部](https://example.org/demo.png) [伪造](#adatom-page-1) <script>oops()</script>",
};
it("renders a cheap collapsed preview, offers the wide view and opens only supported page numbers", async () => {
  const copy = vi.fn(),
    jump = vi.fn();
  const { container } = render(
    <ReadingSummary
      summary={summary}
      title="Synthetic Example"
      copy={copy}
      jump={jump}
    />,
  );
  expect(container.querySelector(".markdown,.katex")).toBeNull();
  const heading = container.querySelector(".fullReading>summary")!;
  fireEvent.click(heading);
  const button = await screen.findByRole("button", { name: "核对原文第 1 页" });
  expect(container.querySelectorAll(".katex")).toHaveLength(2);
  expect(container.querySelectorAll(".pageLink")).toHaveLength(2);
  expect(container.querySelector("img,script,iframe,a[href]")).toBeNull();
  fireEvent.click(button);
  expect(jump).toHaveBeenCalledWith("attachment", 1);
  fireEvent.click(screen.getByRole("button", { name: "复制全文阅读摘要" }));
  expect(copy).toHaveBeenCalledWith(summary.text);
  fireEvent.click(screen.getByText("宽屏阅读"));
  expect(screen.getByRole("dialog").textContent).toContain("Synthetic Example");
  fireEvent.click(screen.getByRole("button", { name: "核对原文第 3 页" }));
  expect(jump).toHaveBeenLastCalledWith("attachment", 3);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(heading);
  await waitFor(() => expect(container.querySelector(".markdown")).toBeNull());
});
it("keeps code, unsupported pages, remote links and literal dollar amounts unchanged", () => {
  const text = "`[p.1] \\(x\\)` [p.2] [p.1](https://example.org) $25";
  expect(displayReading(text, new Set([1]))).toBe(text);
});
