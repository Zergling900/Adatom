// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CitationCheck } from "../src/CitationCheck";
import { blank, type Article } from "../src/model";
import { type ProjectState } from "../src/useProject";
afterEach(cleanup);

function fixture() {
  const sources: Record<string, string> = {
    "main.tex": "\\bibliography{demo}\n\\cite{Own,A,B,Unknown}\n\\cite{B}",
    "demo.bib":
      "@article{A,title={Synthetic Alpha},year={1996}}\n@article{B,title={Synthetic Beta},year={1997}}",
  };
  const workspace = {
    active: "main.tex",
    key: "demo",
    entry: "main.tex",
    files: () => Object.keys(sources).map((path) => ({ path })),
    guard: vi.fn(),
    get: (path: string) => sources[path],
    read: async (path: string) => ({
      text: sources[path],
      size: sources[path].length,
    }),
  } as unknown as ProjectState;
  const own = {
    doc: "local",
    rev: "one",
    data: { ...blank(), citeKey: "Own", title: "Synthetic Library" },
  } as Article;
  const props = {
    workspace,
    requested: "",
    papers: [own],
    rows: [],
    open: vi.fn(),
    close: vi.fn(),
    library: vi.fn(),
    offset: 0,
  };
  return { props, sources };
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}
function selected() {
  return (
    screen.getByRole("combobox", { name: "核查引用键" }) as HTMLSelectElement
  ).value;
}
it("separates project bibliography items from missing keys, traverses only the filter and jumps to a precise use", async () => {
  const { props } = fixture();
  render(<CitationCheck {...props} />);
  await screen.findByText("4 个键 · 5 处");
  expect(selected()).toBe("Own");
  click("仅项目书目 2");
  expect(screen.getAllByRole("option")).toHaveLength(2);
  expect(selected()).toBe("A");
  click("下一个引用键");
  expect(selected()).toBe("B");
  click("下一个引用键");
  expect(selected()).toBe("A");
  click("上一个引用键");
  expect(selected()).toBe("B");
  click("待查 1");
  expect(selected()).toBe("Unknown");
  expect(screen.queryByRole("button", { name: "下一个引用键" })).toBeNull();
  click("已匹配 1");
  expect(selected()).toBe("Own");
  click("全部 4");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "B" } });
  click("main.tex · 3");
  expect(props.open).toHaveBeenCalledWith("main.tex", 3);
  expect(props.close).toHaveBeenCalledTimes(1);
  expect(props.library).not.toHaveBeenCalled();
});
it("retains the examined key when it becomes matched, then blocks stale results when the text changes", async () => {
  const { props, sources } = fixture();
  const { rerender } = render(<CitationCheck {...props} />);
  await screen.findByText("4 个键 · 5 处");
  click("待查 1");
  const papers = [
    ...props.papers,
    {
      ...props.papers[0],
      doc: "resolved",
      rev: "two",
      data: { ...blank(), citeKey: "Unknown", title: "Resolved Item" },
    },
  ];
  rerender(<CitationCheck {...props} papers={papers} />);
  expect(selected()).toBe("Unknown");
  expect(screen.getByText("Resolved Item")).toBeDefined();
  expect(
    screen.getByRole("button", { name: "全部 4" }).getAttribute("aria-pressed"),
  ).toBe("true");
  sources["main.tex"] = "\\cite{Own}";
  rerender(<CitationCheck {...props} papers={papers} />);
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByText(/有变化，请重新核查/)).toBeDefined();
  fireEvent.click(screen.getByTitle("重新核查"));
  await screen.findByText("1 个键 · 1 处");
  expect(selected()).toBe("Own");
  expect(screen.queryByRole("group", { name: "按匹配情况筛选" })).toBeNull();
});
