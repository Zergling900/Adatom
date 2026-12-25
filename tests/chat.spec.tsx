// @vitest-environment jsdom
import { expect, test, vi, beforeAll, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { useState } from "react";
import Writer from "../src/Writer";
import type { Edit, Row } from "../src/model";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/pdf", () => ({ openPDF: vi.fn(), pageText: vi.fn() }));
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  cleanup();
  invoke.mockReset();
  localStorage.clear();
});

function fixture() {
  const messages: string[] = [];
  const replies: string[] = [];
  const saves: Edit[][] = [];
  invoke.mockImplementation(async (_cmd, { action }) => {
    if (action.op === "writeTools") return { codex: true, agy: true };
    if (action.op !== "writingAgent")
      throw Error("unexpected IPC: " + action.op);
    if (!action.consent || !replies.length) throw Error("unexpected call");
    messages.push(action.text);
    return replies.shift();
  });
  function Host() {
    const [rows, setRows] = useState<Row[]>([]);
    return (
      <Writer
        active
        rows={rows}
        library={vi.fn()}
        navigate={vi.fn()}
        editor={{
          notice: vi.fn(),
          refresh: vi.fn(),
          save: async (edits: Edit[]) => {
            saves.push(edits);
            const next = edits.map((e) => ({
              ...e,
              created: saves.length,
              device: "device",
              rev: crypto.randomUUID(),
            }));
            setRows((old) => [
              ...next,
              ...old.filter((e) => !next.some((y) => y.doc === e.doc)),
            ]);
            return next;
          },
        }}
      />
    );
  }
  render(<Host />);
  const click = async (name: string) =>
    fireEvent.click(await screen.findByRole("button", { name }));
  const send = async (question: string) => {
    fireEvent.change(screen.getByLabelText("向助手提问"), {
      target: { value: question },
    });
    await click("发送给助手");
  };
  return { saves, messages, replies, send, click };
}

test("one sidebar carries a discussion across new manuscript acceptance but not a sending permission", async () => {
  const { saves, messages, replies, send, click } = fixture();
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(screen.queryByLabelText("助手模式")).toBeNull();
  expect(document.querySelector(".chatIntro button")).toBeNull();
  fireEvent.change(screen.getByLabelText("写作助手"), {
    target: { value: "agy" },
  });
  replies.push(
    "Start with the substrate.",
    JSON.stringify({
      message: "Initial files",
      actions: [
        {
          op: "create",
          path: "main.tex",
          text: "\\documentclass{article}\n\\title{Model surface}\n\\input{parts/context}",
        },
        {
          op: "create",
          path: "parts/context.tex",
          text: "\\section{Context}\nState the open question.",
        },
      ],
    }),
    JSON.stringify({
      message: "Revised second file",
      actions: [
        {
          op: "revise",
          index: 2,
          old: "State the open question.",
          text: "Explain the substrate choice.",
        },
      ],
    }),
  );
  await send("先聊一下写作结构");
  expect(messages).toHaveLength(0);
  fireEvent.click(await screen.findByLabelText(/本次对话直接发送问题/));
  await click("允许并发送");
  await screen.findByText("Start with the substrate.");
  await send("按刚才的意见创建文件");
  const review = await screen.findByLabelText("查看修改的文件");
  expect(saves).toHaveLength(0);
  fireEvent.change(review, { target: { value: "1" } });
  await screen.findByLabelText("修改对照 · parts/context.tex");
  await send("这段再具体一点");
  await screen.findByText("Revised second file");
  const body = JSON.parse(messages[2].split("\n").at(-1)!);
  expect(body.unapplied.viewing).toBe("parts/context.tex");
  expect(body.unapplied.suggestions[0].index).toBe(2);
  expect(saves).toHaveLength(0);
  await click("全部接受");
  await waitFor(() =>
    expect(screen.queryByLabelText("待确认的修改")).toBeNull(),
  );
  expect(saves).toHaveLength(1);
  expect(saves[0][0].data).toMatchObject({
    kind: "manuscript",
    private: true,
    title: "Model surface",
    sources: {
      "parts/context.tex": "\\section{Context}\nExplain the substrate choice.",
    },
  });
  expect((screen.getByLabelText("写作助手") as HTMLSelectElement).value).toBe(
    "agy",
  );
  expect(screen.getByText("Start with the substrate.")).toBeDefined();
  expect(screen.queryByText("直发中")).toBeNull();
  expect(screen.getByLabelText("LaTeX 源码")).toBeDefined();
  await send("沿用刚才讨论的用语");
  await screen.findByText("仅发送本轮");
  expect(document.querySelector(".outgoingRequest")?.textContent).toContain(
    "Start with the substrate.",
  );
  expect(messages).toHaveLength(3);
  await click("取消");
  await click("新建对话");
  fireEvent.click(
    document.querySelector<HTMLButtonElement>("dialog[open] footer .primary")!,
  );
  expect(screen.queryByText("Start with the substrate.")).toBeNull();
  expect(screen.getByLabelText("LaTeX 源码").textContent).toContain(
    "Model surface",
  );
});
