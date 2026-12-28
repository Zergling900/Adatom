// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useLayoutEffect, useRef } from "react";
import { FileTabs, Explorer } from "../src/Explorer";
import { useFileActions } from "../src/FileActions";
import type { ProjectState } from "../src/useProject";
import type { Entry } from "../src/project";

vi.mock("../src/ProjectData", () => ({ sizeLabel: () => "100 B" }));
vi.mock("../src/pdf", () => ({}));
const dir: Entry = { path: "tex", kind: "dir", size: 0 };
const first: Entry = {
  path: "tex/main.tex",
  kind: "text",
  size: 100,
  stamp: "12",
};
const other: Entry = {
  path: "tex/第 2 章.v1.tex",
  kind: "text",
  size: 50,
  stamp: "11",
};
const writeText = vi.fn(),
  open = vi.fn(),
  changeFile = vi.fn(),
  copyPath = vi.fn(),
  changed = vi.fn(),
  notice = vi.fn();
const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const os = (value: string) =>
  Object.defineProperty(navigator, "platform", { value, configurable: true });
beforeEach(() => {
  os("MacIntel");
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  for (const [name, desc] of [
    ["platform", platform],
    ["clipboard", original],
  ] as const) {
    if (desc) Object.defineProperty(navigator, name, desc);
    else Reflect.deleteProperty(navigator, name);
  }
});
function Example({
  visible = true,
  blocked = "",
  dirty = false,
}: {
  visible?: boolean;
  blocked?: string;
  dirty?: boolean;
}) {
  const project = {
    key: "example",
    active: first.path,
    entry: first.path,
    entries: [dir, first, other],
    tabs: [first.path, other.path],
    dirty: dirty ? [other.path] : [],
    changeFile,
    copyPath,
    folder: { id: "example", buffers: {}, changed: [] },
  } as unknown as ProjectState;
  const actions = useFileActions(project, visible, blocked, notice, changed);
  return (
    <>
      <Explorer
        open={open}
        project={project}
        actions={actions}
        add={vi.fn()}
        main={vi.fn()}
        close={vi.fn()}
        compare={vi.fn()}
        undo={vi.fn()}
        refresh={vi.fn()}
      />
      <FileTabs open={open} project={project} actions={actions} />
      {actions.controls}
    </>
  );
}
const row = () => screen.getByRole("treeitem", { name: /第 2 章/ });
const tab = () => screen.getByRole("tab", { name: other.path });
const action = (name: string) => screen.getByRole("menuitem", { name });
test("closing the first dialog cannot swallow a second rename in the same frame", async () => {
  function FastSwitch() {
    const project = {
      key: "one",
      folder: { changed: [] },
      dirty: [],
      changeFile,
    } as unknown as ProjectState;
    const actions = useFileActions(project, true, "", notice, changed);
    const previous = useRef(false);
    const trigger = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
      if (previous.current && !actions.controls)
        trigger.current?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        );
      previous.current = !!actions.controls;
    }, [actions.controls]);
    return (
      <>
        <button onKeyDown={(e) => actions.shortcut(e, first)}>First</button>
        <button ref={trigger} onKeyDown={(e) => actions.shortcut(e, other)}>
          Second
        </button>
        {actions.controls}
      </>
    );
  }
  render(<FastSwitch />);
  fireEvent.keyDown(screen.getByText("First"), { key: "Enter" });
  fireEvent.click(screen.getByText("取消"));
  expect((screen.getByLabelText("新文件名") as HTMLInputElement).value).toBe(
    "第 2 章.v1.tex",
  );
});
test.each([
  ["MacIntel", "Enter", "F2"],
  ["Win32", "F2", "Enter"],
  ["Linux x86_64", "F2", "Enter"],
])(
  "%s uses the platform key only on file controls",
  async (platform, key, otherKey) => {
    os(platform);
    render(<Example />);
    fireEvent.click(row());
    expect(document.activeElement).toBe(row());
    fireEvent.keyDown(row(), { key: otherKey });
    fireEvent.keyDown(row(), { key, ctrlKey: true });
    fireEvent.keyDown(row(), { key, isComposing: true });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key });
    fireEvent.keyDown(screen.getByRole("treeitem", { name: "tex" }), { key });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(row(), { key });
    const name = screen.getByLabelText("新文件名") as HTMLInputElement;
    expect(name.value.slice(name.selectionStart!, name.selectionEnd!)).toBe(
      "第 2 章.v1",
    );
    fireEvent.change(name, { target: { value: "new.tex" } });
    fireEvent.click(screen.getByRole("button", { name: "重命名" }));
    // The change callback runs before React commits the modal's dismissal.
    // Do not send a second shortcut behind a still-open modal.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(changed).toHaveBeenCalledWith(other.path, "tex/new.tex");
    expect(changeFile).toHaveBeenCalledWith(other, "new.tex");
    fireEvent.click(tab());
    expect(document.activeElement).toBe(tab());
    fireEvent.keyDown(tab(), { key });
    expect(screen.getByRole("dialog", { name: "重命名文件" })).toBeTruthy();
    fireEvent.click(screen.getByText("取消"));
    expect(changeFile).toHaveBeenCalledTimes(1);
  },
);
test("right click targets the clicked file, supports keyboard dismissal and never copies on menu open", async () => {
  const ui = render(<Example />);
  fireEvent.contextMenu(row(), { clientX: 40, clientY: 32 });
  expect(open).not.toHaveBeenCalled();
  expect(copyPath).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(action("重命名"));
  fireEvent.keyDown(action("重命名"), { key: "ArrowDown" });
  expect(document.activeElement).toBe(action("复制文件路径"));
  fireEvent.keyDown(action("复制文件路径"), { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(row());
  fireEvent.keyDown(tab(), { key: "F10", shiftKey: true });
  copyPath.mockResolvedValueOnce("D:\\example\\tex\\第 2 章.v1.tex");
  fireEvent.click(action("复制文件路径"));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith("D:\\example\\tex\\第 2 章.v1.tex"),
  );
  expect(copyPath).toHaveBeenCalledWith(other);
  fireEvent.contextMenu(screen.getByRole("treeitem", { name: "tex" }));
  expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  copyPath.mockResolvedValueOnce(null);
  fireEvent.click(action("复制文件夹路径"));
  await waitFor(() => expect(notice).toHaveBeenCalledTimes(2));
  expect(writeText).toHaveBeenCalledTimes(1);
  fireEvent.contextMenu(tab());
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.contextMenu(row());
  ui.rerender(<Example visible={false} />);
  expect(screen.queryByRole("menu")).toBeNull();
});
test("confirmation defaults to cancel and blocks dirty files, ongoing reviews and failed recycle", async () => {
  const ui = render(<Example dirty />);
  fireEvent.contextMenu(row());
  fireEvent.click(action("删除…"));
  const confirm = () =>
    screen.getByRole("button", { name: "移到废纸篓" }) as HTMLButtonElement;
  expect(document.activeElement).toBe(screen.getByText("取消"));
  expect(confirm().disabled).toBe(true);
  ui.rerender(<Example blocked="请先处理待审修改" />);
  expect(confirm().disabled).toBe(true);
  fireEvent.click(screen.getByText("取消"));
  expect(changeFile).not.toHaveBeenCalled();
  ui.rerender(<Example />);
  fireEvent.contextMenu(tab());
  fireEvent.click(action("删除…"));
  changeFile.mockRejectedValueOnce(Error("该卷不支持回收"));
  fireEvent.click(confirm());
  expect((await screen.findByRole("alert")).textContent).toContain(
    "不支持回收",
  );
  expect(changed).not.toHaveBeenCalled();
  expect(changeFile).toHaveBeenCalledWith(other, null);
  fireEvent.click(confirm());
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith(other.path, undefined),
  );
});
