// @vitest-environment jsdom
import { expect, test, vi, beforeAll, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { useState } from "react";
import { refreshPacks } from "../src/ModelPacks";
import Writer from "../src/Writer";
import { blank, type Article, type Edit, type Row } from "../src/model";
import { saveThread, threads, removeThread } from "../src/chatHistory";
import { readTerms, storeTerms } from "../src/personalTerms";
import { bindDevice, localKey } from "../src/localKeys";
import {
  recentLinks,
  rememberLink,
  forgetLink,
  readNative,
  nativeTurn,
} from "../src/nativeSessions";
import type { ReadingHost } from "../src/readingContext";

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
  bindDevice("unbound");
});

test("changing imported endpoints always previews a single request and excludes earlier history", async () => {
  const { messages, replies, click, send } = fixture();
  const core = invoke.getMockImplementation()!;
  const entries = ["a", "b"].map((host) => ({
    id: host.repeat(32),
    hasKey: true,
    remaining: 8,
    local: false,
    spec: {
      name: "Sample",
      model: "example",
      protocol: "openai",
      baseUrl: `https://${host}.invalid/v1`,
    },
  }));
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  invoke.mockImplementation((cmd, args) =>
    cmd === "pack_command" ? Promise.resolve(entries) : core(cmd, args),
  );
  try {
    await act(async () => {
      await refreshPacks();
    });
    replies.push("Visible in A only", "Fresh context");
    for (const [index, entry] of entries.entries()) {
      fireEvent.change(screen.getByLabelText("写作助手"), {
        target: { value: "custom:" + entry.id },
      });
      await send(index ? "Second request" : "First request");
      expect(messages).toHaveLength(index);
      expect(screen.queryByLabelText(/本次对话直接发送问题/)).toBeNull();
      expect(
        await screen.findByText(
          new RegExp("核对发送给.*" + entry.spec.baseUrl),
        ),
      ).toBeTruthy();
      await click("仅发送本轮");
      await screen.findByText(index ? "Fresh context" : "Visible in A only");
    }
    expect(messages[1]).not.toMatch(/First request|Visible in A only/);
    expect(messages[1]).toContain("Second request");
    expect(
      threads()[0].items.every((m) => m.provider === "自定义" && !m.history),
    ).toBe(true);
    expect(localStorage.getItem(localKey("conversations"))).not.toMatch(
      /invalid\/v1/,
    );
  } finally {
    entries.length = 0;
    await act(async () => {
      await refreshPacks();
    });
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
});

async function optInForThisConversation() {
  // A label can already exist before showModal() and the per-request
  // consent reset have run. Click only the control in the open dialog.
  await screen.findByRole("dialog", { name: /核对发送给/ });
  const box = screen.getByRole<HTMLInputElement>("checkbox", {
    name: /本次对话直接发送问题/,
  });
  expect(box.closest("dialog[open]")).not.toBeNull();
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  expect(box.checked).toBe(true);
}

test("an ordinary first message is direct by default and the user can opt into previews", async () => {
  const { send, messages, replies, click } = fixture(false);
  replies.push("First answer");
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  await send("First question");
  await screen.findByText("First answer");
  expect(messages).toHaveLength(1);
  expect(screen.queryByText("仅发送本轮")).toBeNull();
  await click("直发中");
  await send("Second question");
  await screen.findByText("仅发送本轮");
  expect(messages).toHaveLength(1);
  expect(localStorage.getItem(localKey("confirm-ordinary-chat"))).toBe("on");
});
test.each(["pick", "paste"])(
  "Word %s stays in this request and obeys the preview setting",
  async (mode) => {
    const { archive } = await import("../scripts/worksheet-fixture.mjs");
    const { messages, send, click } = fixture();
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    const data = archive(
      {
        "word/document.xml":
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>For one turn only</w:t></w:r></w:p></w:body></w:document>',
        "word/comments.xml": "private comments",
      },
      false,
    );
    const files = [
      {
        name: "Example.docx",
        size: data.byteLength,
        arrayBuffer: async () => data,
      },
    ];
    if (mode === "pick") {
      fireEvent.change(screen.getByLabelText("选择本机附件"), {
        target: { files },
      });
    } else {
      const pasted = fireEvent.paste(screen.getByLabelText("向助手提问"), {
        clipboardData: { files },
      });
      expect(pasted).toBe(false);
    }
    await waitFor(() =>
      expect(document.querySelector(".contextChips")?.textContent).toContain(
        "Example.docx",
      ),
    );
    expect(messages).toHaveLength(0);
    await send("Please check the attached example");
    await screen.findByText("仅发送本轮");
    const text = document.querySelector(".outgoingRequest")!.textContent;
    expect(text).toContain("For one turn only");
    expect(text).not.toContain("private comments");
    expect(JSON.stringify(localStorage)).not.toContain("For one turn only");
    await click("取消");
    expect(messages).toHaveLength(0);
  },
);
function fixture(preview = true) {
  // Most cases inspect the exact outgoing request before approving it.
  if (preview) localStorage.setItem(localKey("confirm-ordinary-chat"), "on");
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
  function Host({ reading }: { reading?: ReadingHost }) {
    const [rows, setRows] = useState<Row[]>([]);
    const [personal, setPersonal] = useState(readTerms);
    return (
      <Writer
        active={!reading}
        reading={reading}
        dictionary={{
          personal,
          glossary: "",
          saveTerms: (next) => setPersonal(storeTerms(personal, next)),
        }}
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
  const root = render(<Host />);
  const target = document.createElement("div");
  root.container.appendChild(target);
  const view = (reading?: Omit<ReadingHost, "target">) =>
    root.rerender(<Host reading={reading && { ...reading, target }} />);
  const click = async (name: string) =>
    fireEvent.click(await screen.findByRole("button", { name }));
  const send = async (question: string) => {
    fireEvent.change(screen.getByLabelText("向助手提问"), {
      target: { value: question },
    });
    await click("发送给助手");
  };
  return { saves, messages, replies, send, click, view };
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
  await optInForThisConversation();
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

function reading(locked = false) {
  const paper = {
    doc: "paper-doc",
    rev: "paper-revision",
    created: 0,
    device: "device",
    data: {
      ...blank(),
      citeKey: "Fixture",
      title: "Private Title",
      localOnly: locked,
      files: [{ hash: "file-id" }],
    },
  } as Article;
  const read = vi.fn(async (n: number) => ({
    text: "Unquoted original page " + n,
    ocr: false,
  }));
  return {
    paper,
    hash: "file-id",
    pdf: {
      hash: "file-id",
      page: 1,
      total: 9,
      read,
      search: vi.fn(async () => [3, 7]),
    },
    edit: vi.fn(),
    close: vi.fn(),
    research: vi.fn(),
  };
}
const payload = () =>
  JSON.parse(
    document
      .querySelector(".outgoingRequest")!
      .textContent!.split("\n")
      .at(-1)!,
  );
const proposal = JSON.stringify({
  message: "Here is the candidate.",
  actions: [{ op: "term", source: "kink site", translation: "扭折位点" }],
});

test("the same conversation follows reading, requires approval per page group and keeps only text and provenance on restart", async () => {
  const app = fixture(),
    r = reading();
  app.replies.push(
    "First response",
    JSON.stringify({ message: "", actions: [{ op: "readPage", page: 2 }] }),
    proposal,
  );
  await app.send("A scientific question");
  await optInForThisConversation();
  await app.click("允许并发送");
  await screen.findByText("First response");
  app.view(r);
  expect(screen.getByText("First response")).toBeDefined();
  expect(screen.queryByText("直发中")).toBeNull();
  expect(r.pdf.read).not.toHaveBeenCalled();
  await app.send("Compare and remember");
  await screen.findByText("仅发送本轮");
  expect(payload().recentConversation).toHaveLength(1);
  expect(payload().evidence[0].text).toContain("page 1");
  expect(r.pdf.read).toHaveBeenCalledTimes(1);
  expect(app.messages).toHaveLength(1);
  await app.click("仅发送本轮");
  await screen.findByText(/助手希望补读 PDF/);
  expect(payload().evidence).toHaveLength(2);
  expect(app.messages).toHaveLength(2);
  await app.click("仅发送本轮");
  await screen.findByText("加入本机词典");
  expect(readTerms()).toEqual([]);
  await app.click("加入本机词典");
  expect(readTerms()[0].translation).toEqual("扭折位点");
  app.view();
  await app.click("撤销词典修改");
  expect(readTerms()).toEqual([]);
  await app.click("加入本机词典");
  expect(app.saves).toEqual([]);
  const raw = localStorage.getItem(localKey("conversations"))!;
  expect(raw).not.toMatch(
    /Unquoted original|Private Title|file-id|suggestions|frame|plan|"terms"|candidate.*source.*kink/,
  );
  expect(threads()).toHaveLength(1);
  expect(threads()[0].items[1].sources).toEqual([
    { doc: "paper-doc", rev: "paper-revision" },
  ]);
  cleanup();
  const fresh = fixture();
  // A restart restores this exact saved thread without an additional click.
  await screen.findByText("A scientific question", {
    selector: ".userMessage",
  });
  await screen.findByText("First response");
  expect(screen.queryByText("加入本机词典")).toBeNull();
  expect(fresh.messages).toEqual([]);
  fresh.replies.push("New answer");
  await fresh.send("Follow up");
  await screen.findByText("仅发送本轮");
  expect(payload().recentConversation).toHaveLength(2);
  expect(payload().evidence).toHaveLength(0);
  await fresh.click("仅发送本轮");
  await screen.findByText("New answer");
  const sent = invoke.mock.calls.at(-1)?.[1].action;
  expect(sent.sources).toEqual([{ doc: "paper-doc", rev: "paper-revision" }]);
  expect(sent.text).not.toContain("paper-doc");
  await fresh.click("历史对话");
  await fresh.click("删除对话 A scientific question");
  await fresh.click("确认删除对话 A scientific question");
  expect(threads()).toHaveLength(0);
  expect(readTerms()).toHaveLength(1);
});

test("a protected paper never supplies page, title or excerpt; typed terms can still be proposed from either pane", async () => {
  const app = fixture(),
    r = reading(true);
  app.view({
    ...r,
    clip: { page: 1, hash: r.hash, text: "LOCKED", rects: [] },
  });
  expect(screen.getByText(/仅本机 · 未附原文/)).toBeTruthy();
  app.replies.push(proposal);
  await app.send("请把 kink site 记到词典");
  await screen.findByText("仅发送本轮");
  expect(payload().evidence).toEqual([]);
  expect(JSON.stringify(payload())).not.toMatch(/LOCKED|Fixture|Private Title/);
  expect(r.pdf.read).not.toHaveBeenCalled();
  await app.click("仅发送本轮");
  await app.click("加入本机词典");
  app.view();
  app.replies.push(
    JSON.stringify({
      message: "Updated term",
      actions: [{ op: "term", source: "Kink site", translation: "扭折位置" }],
    }),
  );
  await app.send("改一下译法");
  await app.click("仅发送本轮");
  await app.click("更新本机词典");
  expect(readTerms()).toEqual([
    { source: "Kink site", translation: "扭折位置" },
  ]);
  await app.click("聊天设置与权限");
  fireEvent.click(await screen.findByText(/本机词典 · 1/));
  await app.click("移除译法 Kink site");
  await app.click("移除译法 Kink site");
  expect(readTerms()).toEqual([]);
});

test("switching panes preserves an unaccepted manuscript proposal while a separate glossary entry is reviewed", async () => {
  const app = fixture(),
    r = reading();
  app.replies.push(
    JSON.stringify({
      message: "A proposed file",
      actions: [{ op: "create", path: "main.tex", text: "PRIVATE SOURCE" }],
    }),
    proposal,
  );
  await app.send("Write a file");
  await app.click("仅发送本轮");
  await screen.findByText("全部接受");
  app.view(r);
  expect(screen.queryByText("全部接受")).toBeNull();
  await app.send("add a term");
  await screen.findByText("仅发送本轮");
  expect(payload().unapplied).toBeUndefined();
  expect(JSON.stringify(payload())).not.toContain("PRIVATE SOURCE");
  await app.click("仅发送本轮");
  await app.click("加入本机词典");
  app.view();
  await screen.findByText("全部接受");
  expect(app.saves).toEqual([]);
  await app.click("全部拒绝");
  expect(readTerms()).toHaveLength(1);
});

test("turns sent with device history disabled never enter a later archive and new conversations can be searched", async () => {
  const app = fixture();
  await app.click("聊天设置与权限");
  fireEvent.click(await screen.findByLabelText(/在本机保存对话/));
  await app.click("完成");
  app.replies.push("Do not persist", "A public sample");
  await app.send("Unsaved question");
  await app.click("仅发送本轮");
  await screen.findByText("Do not persist");
  expect(threads()).toEqual([]);
  await app.click("聊天设置与权限");
  fireEvent.click(await screen.findByLabelText(/在本机保存对话/));
  await app.click("完成");
  await app.send("Saved question");
  await app.click("仅发送本轮");
  await screen.findByText("A public sample");
  const history = threads();
  expect(history).toHaveLength(1);
  expect(history[0].items).toHaveLength(1);
  expect(JSON.stringify(history)).not.toMatch(/Unsaved|Do not persist/);
  await app.click("历史对话");
  const box = screen.getByLabelText("搜索历史对话");
  fireEvent.change(box, { target: { value: "no-match" } });
  expect(screen.getByText("没有找到匹配的对话")).toBeDefined();
  fireEvent.change(box, { target: { value: "public sample" } });
  expect(document.querySelector(".threadRow b")?.textContent).toEqual(
    "Saved question",
  );
});

test("archived turns are bounded by profile, refuse damaged provenance and never re-enable a previous provider", () => {
  const item = {
    id: 1,
    provider: "Codex",
    question: "First",
    answer: "Answer",
    labels: ["filename"],
    history: true,
    status: "done" as const,
  };
  bindDevice("fixture-alpha");
  for (let i = 0; i < 35; i++) saveThread("c-" + i, "agy", [item]);
  expect(threads()).toHaveLength(32);
  expect(threads()[0].id).toBe("c-34");
  expect(threads()[0].items[0].history).toBe(false);
  expect(threads()[0].items[0].labels).toHaveLength(0);
  bindDevice("fixture-beta");
  expect(threads()).toEqual([]);
  saveThread("only-one", "codex", Array(28).fill(item));
  expect(threads()[0].items).toHaveLength(24);
  removeThread("only-one");
  expect(threads()).toEqual([]);
  bindDevice("fixture-alpha");
  expect(threads()).toHaveLength(32);
  const damaged = threads();
  damaged[0].items[0].sources = [{ doc: "paper", rev: "" }];
  localStorage.setItem(localKey("conversations"), JSON.stringify(damaged));
  expect(() => threads()).toThrow("来源");
});

test("approval remains bound to the paper and page which produced its preview", async () => {
  const app = fixture(),
    r = reading();
  app.view(r);
  app.replies.push(JSON.stringify({ actions: [{ op: "readPage", page: 2 }] }));
  await app.send("Locate the result");
  await app.click("仅发送本轮");
  await screen.findByText(/助手希望补读 PDF/);
  app.view({ ...r, pdf: { ...r.pdf, page: 4 } });
  app.replies.push("Wrong page");
  await app.click("仅发送本轮");
  await screen.findByText(/当前视图或文献已变化/);
  expect(app.messages).toHaveLength(1);
  expect(app.messages[0]).not.toContain("Unquoted original page 2");
  expect(threads()).toHaveLength(0);
});

test("a paper refreshed during its initial preview requires a new question", async () => {
  const app = fixture(),
    r = reading();
  app.view(r);
  await app.send("What is this?");
  await screen.findByText("仅发送本轮");
  app.view({ ...r, paper: { ...r.paper, rev: "replacement" } });
  app.replies.push("Wrong revision");
  await app.click("仅发送本轮");
  await screen.findByText(/当前视图或文献已变化/);
  expect(app.messages).toEqual([]);
});

test("two page requests require separate approval and excessive reads stop locally", async () => {
  const app = fixture(),
    r = reading();
  app.view(r);
  app.replies.push(
    ...[2, 3, 4].map((page) =>
      JSON.stringify({ actions: [{ op: "readPage", page }] }),
    ),
  );
  await app.send("Compare pages");
  for (let step = 0; step < 3; step++) {
    await screen.findByText("仅发送本轮");
    expect(payload().evidence).toHaveLength(step + 1);
    expect(app.messages).toHaveLength(step);
    await app.click("仅发送本轮");
  }
  await screen.findByText(/已补读两轮/);
  expect(r.pdf.read.mock.calls.flat()).toEqual([1, 2, 3]);
  expect(app.messages).toHaveLength(3);
  expect(threads()).toHaveLength(0);
});

test("a scoped index lookup proposes only matching pages and can be declined without sending them", async () => {
  const app = fixture(),
    r = reading();
  app.view(r);
  app.replies.push(
    JSON.stringify({ actions: [{ op: "searchPages", query: "methods" }] }),
  );
  await app.send("Find the methodology");
  expect(r.pdf.search).not.toHaveBeenCalled();
  await app.click("仅发送本轮");
  await screen.findByText(/助手希望补读 PDF/);
  expect(r.pdf.search).toHaveBeenCalledWith("methods", [1]);
  expect(r.pdf.read.mock.calls.flat()).toEqual([1, 3, 7]);
  expect(payload().evidence[1].source).toContain("命中「methods」");
  expect(payload().pdf.seen).toEqual([1, 3, 7]);
  await app.click("取消");
  expect(app.messages).toHaveLength(1);
  expect(app.messages[0]).not.toContain("Unquoted original page 3");
});

test("manually share one saved thread, ask a temporary reading question and return without a trace of it", async () => {
  const app = fixture();
  app.replies.push(
    "Initial draft answer",
    "Confidential sample response",
    "Continue the draft",
  );
  await app.send("Discuss the paper");
  await app.click("仅发送本轮");
  await screen.findByText("Initial draft answer");
  await app.click("历史对话");
  const box = (await screen.findByLabelText(
    "同步对话 Discuss the paper",
  )) as HTMLInputElement;
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  expect(threads()[0].shared).toBeTruthy();
  await app.click("关闭");
  await screen.findByText("已选同步");
  await app.click("新建对话");
  await app.click("临时对话");
  app.view(reading());
  await screen.findByText("临时对话");
  await app.send("One-off lookup");
  await screen.findByText("仅发送本轮");
  expect(payload().recentConversation).toEqual([]);
  await app.click("仅发送本轮");
  await screen.findByText("Confidential sample response");
  app.view();
  await screen.findByText("Confidential sample response");
  expect(threads()).toHaveLength(1);
  expect(localStorage.getItem(localKey("conversations"))).not.toMatch(
    /One-off|Confidential sample response/,
  );
  await app.click("历史对话");
  fireEvent.click(await screen.findByText("Discuss the paper"));
  await screen.findByText("Initial draft answer");
  expect(screen.queryByText("Confidential sample response")).toBeNull();
  await app.send("Continue");
  await screen.findByText("仅发送本轮");
  expect(payload().recentConversation).toHaveLength(1);
  expect(JSON.stringify(payload())).not.toMatch(
    /Confidential sample response|One-off lookup/,
  );
  await app.click("仅发送本轮");
  await screen.findByText("Continue the draft");
  expect(threads()[0].items).toHaveLength(2);
  expect(threads()[0].shared).toBeTruthy();
  await app.click("历史对话");
  fireEvent.click(await screen.findByLabelText("同步对话 Discuss the paper"));
  expect(threads()[0].shared).toBeUndefined();
});

const remoteId = "10000000-1111-4111-8111-222222222222";
function nativeFixture() {
  const app = fixture();
  const history: Record<string, unknown>[] = [];
  const desktop = { revision: "a".repeat(64) };
  const calls: {
    kind: string;
    provider?: string;
    id?: string;
    text?: string;
    consent?: boolean;
    revision?: string;
    choice?: { model: string; effort: string };
  }[] = [];
  invoke.mockImplementation(async (_cmd, { action }) => {
    if (action.op === "writeTools") return { codex: true, agy: true };
    if (action.op === "writingAgent") {
      app.messages.push(action.text);
      return "Temporary answer";
    }
    if (action.op !== "nativeSession") throw Error("unexpected call");
    const req = action.request;
    calls.push(req);
    switch (req.kind) {
      case "list":
        return {
          entries: [{ id: remoteId, title: "Project sample", updated: 1234 }],
        };
      case "read":
        return {
          id: req.id,
          lines: history.slice(),
          revision:
            req.provider === "agyDesktop" ? desktop.revision : undefined,
        };
      case "openCodex":
        return null;
      case "turn":
        if (req.provider === "agyDesktop") {
          if (req.id && req.revision !== desktop.revision)
            throw Error(
              "桌面会话已更新，请刷新原生记录，核对后再发送。本次未发送",
            );
          desktop.revision = (
            desktop.revision === "b".repeat(64) ? "c" : "b"
          ).repeat(64);
        }
        return {
          id: remoteId,
          revision:
            req.provider === "agyDesktop" ? desktop.revision : undefined,
          answer:
            "Server reply " + calls.filter((x) => x.kind === "turn").length,
        };
      default:
        throw Error("unexpected request");
    }
  });
  return { ...app, history, calls, desktop };
}

test("a desktop original shares the Gemini picker but never the CLI shortcut or temporary channel", async () => {
  const { history, calls, click, send, messages } = nativeFixture();
  const sample = "Earlier reply only on desktop";
  history.push({ role: "assistant", text: sample });
  await click("历史对话");
  await click("Antigravity 桌面版");
  await screen.findByText("Project sample");
  fireEvent.change(screen.getByLabelText("搜索原生会话"), {
    target: { value: remoteId.slice(0, 10) },
  });
  fireEvent.click(screen.getByText("Project sample"));
  await screen.findByText(sample);
  expect(calls.map((x) => [x.kind, x.provider])).toEqual([
    ["list", "agyDesktop"],
    ["read", "agyDesktop"],
  ]);
  expect((screen.getByLabelText("写作助手") as HTMLSelectElement).value).toBe(
    "agy",
  );
  expect(screen.queryByText("复制续聊命令")).toBeNull();
  expect(screen.getByText("复制标题")).toBeDefined();
  expect(screen.queryByText("在 Codex 中继续")).toBeNull();
  fireEvent.change(screen.getByLabelText("写作助手"), {
    target: { value: "agy:gemini-4-neon" },
  });
  fireEvent.change(screen.getByLabelText("写作助手思考强度"), {
    target: { value: "high" },
  });
  await send("Discuss the sample");
  await screen.findByText("仅发送本轮");
  expect(document.querySelector(".nativeNotice")?.textContent).toContain(
    "Antigravity 桌面版",
  );
  expect(document.querySelector(".outgoingRequest")?.textContent).not.toContain(
    sample,
  );
  expect(calls).toHaveLength(2);
  await click("仅发送本轮");
  await screen.findByText("Server reply 1");
  expect(calls[2].choice).toEqual({ model: "gemini-4-neon", effort: "high" });
  expect(calls[2]).toMatchObject({
    kind: "turn",
    provider: "agyDesktop",
    id: remoteId,
    revision: "a".repeat(64),
    consent: true,
  });
  await send("Continue the isolated native desktop example");
  await click("仅发送本轮");
  await screen.findByText("Server reply 2");
  expect(calls[3].revision).toBe("b".repeat(64));
  expect(calls[3].text).not.toContain("Server reply 1");
  await click("刷新原生记录");
  await waitFor(() => expect(calls.at(-1)?.kind).toBe("read"));
  expect(screen.queryByText("Server reply 2")).not.toBeNull();
  expect(threads()).toEqual([]);
  expect(localStorage.getItem(localKey("nativeLinks"))).toBeNull();
  const stored = localStorage.getItem(localKey("nativeDesktopLinks"))!;
  expect(stored).not.toContain(sample);
  expect(stored).not.toContain("revision");
  expect(stored).not.toContain("Discuss the sample");
  await click("新建对话");
  await click("临时对话");
  await send("Separate temporary task");
  await click("仅发送本轮");
  await screen.findByText("Temporary answer");
  expect(messages).toHaveLength(1);
  expect(messages[0]).not.toContain(sample);
  expect(messages[0]).not.toContain(
    "Continue the isolated native desktop example",
  );
  expect(calls).toHaveLength(5);
});

test("focus reloads only a linked idle desktop history, preserving drafts and never resubmitting on conflict", async () => {
  const { history, calls, click, send, desktop } = nativeFixture();
  history.push({ role: "assistant", text: "First reply" });
  await click("历史对话");
  await click("Antigravity 桌面版");
  fireEvent.click(await screen.findByText("Project sample"));
  await screen.findByText("First reply");
  const input = screen.getByLabelText("向助手提问") as HTMLTextAreaElement;
  await click("历史对话");
  await click("移除关联 Project sample");
  fireEvent.focus(window);
  await new Promise((r) => setTimeout(r, 530));
  expect(calls).toHaveLength(2);
  await click("关闭");
  fireEvent.change(input, { target: { value: "Unsent draft" } });
  history.push({ role: "assistant", text: "Another reply" });
  desktop.revision = "b".repeat(64);
  fireEvent.focus(window);
  fireEvent.focus(window);
  await screen.findByText("Another reply", {}, { timeout: 2400 });
  expect(input.value).toBe("Unsent draft");
  expect(recentLinks()).toEqual([]);
  expect(calls.map((c) => c.kind)).toEqual(["list", "read", "read"]);
  await send("Keep this question");
  await screen.findByText("仅发送本轮");
  desktop.revision = "c".repeat(64);
  history.push({ role: "assistant", text: "Reply during preview" });
  fireEvent.focus(window);
  await new Promise((r) => setTimeout(r, 530));
  expect(calls).toHaveLength(3);
  await click("仅发送本轮");
  await screen.findByText(/桌面会话已更新/);
  expect(input.value).toBe("Keep this question");
  expect(calls.at(-1)).toMatchObject({
    kind: "turn",
    revision: "b".repeat(64),
  });
  await click("刷新原生记录");
  await screen.findByText("Reply during preview");
  expect(input.value).toBe("Keep this question");
  expect(calls.filter((c) => c.kind === "turn")).toHaveLength(1);
  await click("发送给助手");
  await click("仅发送本轮");
  await screen.findByText("Server reply 2");
  expect(calls.at(-1)).toMatchObject({
    kind: "turn",
    revision: "c".repeat(64),
  });
});
test("a hidden assistant does not load desktop records on focus", async () => {
  const { history, click, calls } = nativeFixture();
  history.push({ role: "user", text: "Linked question" });
  await click("历史对话");
  await click("Antigravity 桌面版");
  fireEvent.click(await screen.findByText("Project sample"));
  await screen.findByText("Linked question");
  await click("隐藏聊天栏");
  fireEvent.focus(window);
  await new Promise((r) => setTimeout(r, 530));
  expect(calls.map((x) => x.kind)).toEqual(["list", "read"]);
});

test("an ordinary Gemini discussion may explicitly start a desktop history on its next approved turn", async () => {
  const { click, calls, send } = nativeFixture();
  fireEvent.change(screen.getByLabelText("写作助手"), {
    target: { value: "agy" },
  });
  await send("Local conversation marker");
  await click("仅发送本轮");
  await screen.findByText("Temporary answer");
  const before = threads();
  await click("聊天设置与权限");
  await click("从下一轮保留到 Antigravity 桌面版");
  expect(calls).toEqual([]);
  await send("Next question");
  await screen.findByText("仅发送本轮");
  expect(document.querySelector(".outgoingRequest")?.textContent).toContain(
    "Local conversation marker",
  );
  await click("仅发送本轮");
  await screen.findByText("Server reply 1");
  expect(calls[0]).toMatchObject({
    provider: "agyDesktop",
    id: null,
    kind: "turn",
    consent: true,
  });
  expect(threads()).toEqual(before);
});

test("desktop chats are created on confirmed first send only", async () => {
  const { click, send, calls } = nativeFixture();
  await click("新建对话");
  await click("新建 Antigravity 桌面会话");
  await send("New desktop question");
  await click("取消");
  expect(calls).toHaveLength(0);
  await send("First approved question");
  await click("仅发送本轮");
  await screen.findByText("Server reply 1");
  expect(calls[0]).toMatchObject({
    kind: "turn",
    provider: "agyDesktop",
    id: null,
    title: "First approved question",
    consent: true,
  });
  expect(calls[0]).not.toHaveProperty("revision");
  expect(recentLinks()[0]).toMatchObject({
    provider: "agyDesktop",
    id: remoteId,
  });
  expect(threads()).toEqual([]);
});
test("desktop and CLI shortcuts with identical IDs remain isolated, including on rollback", () => {
  const chat = { title: "Example", id: remoteId, lines: [] };
  rememberLink({ ...chat, provider: "agy" });
  const legacy = localStorage.getItem(localKey("nativeLinks"));
  rememberLink({ ...chat, provider: "agyDesktop", revision: "a".repeat(64) });
  expect(localStorage.getItem(localKey("nativeLinks"))).toBe(legacy);
  expect(recentLinks()).toHaveLength(2);
  forgetLink({ ...chat, provider: "agyDesktop", updated: 0 });
  expect(recentLinks().map((v) => v.provider)).toEqual(["agy"]);
  bindDevice("elsewhere");
  expect(recentLinks()).toEqual([]);
});
test("missing desktop revisions and different session IDs fail closed", async () => {
  const chat = {
    id: remoteId,
    provider: "agyDesktop" as const,
    title: "Sample",
    lines: [],
  };
  const input = { request: "test", sources: [] } as Parameters<
    typeof nativeTurn
  >[2];
  const choice = { model: "", effort: "" };
  await expect(nativeTurn(chat, "test", input, choice)).rejects.toThrow(/核对/);
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockResolvedValueOnce({ id: remoteId, lines: [] });
  await expect(readNative("agyDesktop", remoteId)).rejects.toThrow(/核对/);
  invoke.mockResolvedValueOnce({
    id: "other",
    lines: [],
    revision: "a".repeat(64),
  });
  await expect(readNative("agyDesktop", remoteId)).rejects.toThrow(/编号/);
  invoke.mockResolvedValueOnce({
    id: remoteId.replace("1000", "2000"),
    answer: "No",
    revision: "b".repeat(64),
  });
  await expect(
    nativeTurn({ ...chat, revision: "a".repeat(64) }, "test", input, choice),
  ).rejects.toThrow(/编号/);
  expect(invoke).toHaveBeenCalledTimes(3);
});

test("an existing ACP thread reopens with only a local shortcut, no replay, implicit send or cross-provider retry", async () => {
  const { history, calls, click, send, messages, saves } = nativeFixture();
  const old = "Archived reply with private snippet";
  history.push(
    { role: "user", text: "Original question" },
    { role: "assistant", text: old },
  );
  await click("历史对话");
  expect(calls).toHaveLength(0);
  await click("Antigravity CLI");
  await screen.findByText("Project sample");
  fireEvent.change(screen.getByLabelText("搜索原生会话"), {
    target: { value: "sample" },
  });
  fireEvent.click(screen.getByText("Project sample"));
  await screen.findByText(old);
  expect(calls.map((c) => c.kind)).toEqual(["list", "read"]);
  expect(saves).toEqual([]);
  expect(threads()).toEqual([]);
  expect(localStorage.getItem(localKey("nativeLinks"))).not.toContain(old);
  expect(
    screen.getByLabelText("写作助手").querySelector("option[value=codex]"),
  ).toBeNull();
  await send("Continue writing");
  await screen.findByText("仅发送本轮");
  expect(document.querySelector(".outgoingRequest")?.textContent).not.toContain(
    old,
  );
  expect(screen.queryByText(/本次对话直接发送/)).toBeNull();
  await click("仅发送本轮");
  await screen.findByText("Server reply 1");
  expect(calls.at(-1)).toMatchObject({
    kind: "turn",
    provider: "agy",
    id: remoteId,
    consent: true,
  });
  expect(calls.at(-1)?.text).not.toContain(old);
  expect(threads()).toEqual([]);
  expect(messages).toEqual([]);
  history.push({ role: "assistant", text: "New CLI answer" });
  await click("刷新原生记录");
  await screen.findByText("New CLI answer");
  expect(calls.at(-1)?.kind).toBe("read");
  await click("新建对话");
  await click("临时对话");
  await send("New temporary");
  await click("仅发送本轮");
  await screen.findByText("Temporary answer");
  expect(messages).toHaveLength(1);
  expect(messages[0]).not.toContain("New CLI answer");
  expect(messages[0]).not.toContain(old);
  expect(calls.filter((c) => c.kind === "turn")).toHaveLength(1);
  await click("历史对话");
  expect(screen.getByText("最近关联 · 仅此设备")).toBeDefined();
  await click("移除关联 Project sample");
  expect(localStorage.getItem(localKey("nativeLinks"))).toBe("[]");
  expect(calls.at(-1)?.kind).toBe("read");
});
test("a new Codex native chat keeps its id, supports a deep link and is separate from shared records", async () => {
  const { calls, click, send } = nativeFixture();
  await click("新建对话");
  await click("新建 Codex 会话");
  expect(calls).toHaveLength(0);
  await send("Remember label");
  await click("仅发送本轮");
  await screen.findByText("Server reply 1");
  expect(calls[0]).toMatchObject({
    kind: "turn",
    provider: "codex",
    id: null,
    title: "Remember label",
    consent: true,
  });
  await send("Which label?");
  await click("仅发送本轮");
  await screen.findByText("Server reply 2");
  expect(calls[1]).toMatchObject({
    kind: "turn",
    provider: "codex",
    id: remoteId,
    consent: true,
  });
  expect(calls[1].text).not.toContain("Server reply 1");
  await click("在 Codex 中继续");
  expect(calls[2]).toEqual({ kind: "openCodex", id: remoteId });
  expect(threads()).toEqual([]);
  expect(
    JSON.parse(localStorage.getItem(localKey("nativeLinks"))!),
  ).toHaveLength(1);
  bindDevice("other-device");
  expect(localStorage.getItem(localKey("nativeLinks"))).toBeNull();
});
test("leaving native history during a read does not replace a draft with a late response", async () => {
  const { calls, click } = nativeFixture();
  fireEvent.change(screen.getByLabelText("向助手提问"), {
    target: { value: "My draft" },
  });
  await click("历史对话");
  await click("Codex");
  await screen.findByText("Project sample");
  let release: (page: unknown) => void = () => {};
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  fireEvent.click(screen.getByText("Project sample"));
  await screen.findByText(/正在读取原生对话/);
  await click("关闭");
  release({ id: remoteId, lines: [{ role: "user", text: "Late answer" }] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByText("Late answer")).toBeNull();
  expect(
    (screen.getByLabelText("向助手提问") as HTMLTextAreaElement).value,
  ).toBe("My draft");
  expect(calls).toHaveLength(1);
});

test.each([false, true])(
  "a manual file is scoped to one turn, metadata-only option %s",
  async (defer) => {
    if (defer) localStorage.setItem(localKey("defer-files"), "on");
    const { messages, send, replies } = fixture(false);
    const core = invoke.getMockImplementation()!;
    const { File } = await import("node:buffer");
    const marker = "UNIQUE_SELECTED_ATTACHMENT";
    const file = new File([marker], "sample.in");
    const read = vi.spyOn(file, "slice");
    let path = "";
    invoke.mockImplementation((command, opts) => {
      if (
        opts.action.op === "writingAgent" &&
        opts.action.text.includes("READ_SAMPLE") &&
        !path
      ) {
        const payload = JSON.parse(opts.action.text.split("\n\n").at(-1));
        path = payload.attachments[0].path;
        if (defer)
          replies.push(
            JSON.stringify({
              message: "",
              actions: [{ op: "readAttachment", path, part: 1 }],
            }),
          );
        replies.push("Read the selected attachment.");
      }
      return core(command, opts);
    });
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    fireEvent.drop(screen.getByLabelText("向助手提问"), {
      dataTransfer: { types: ["Files"], files: [file] },
    });
    await waitFor(() =>
      expect(document.querySelector(".contextChips")?.textContent).toContain(
        "sample.in",
      ),
    );
    expect(messages).toHaveLength(0);
    if (defer) expect(read).not.toHaveBeenCalled();
    await send("READ_SAMPLE");
    await screen.findByText("Read the selected attachment.");
    expect(messages).toHaveLength(defer ? 2 : 1);
    expect(messages[0].includes(marker)).toBe(!defer);
    expect(messages.at(-1)).toContain(marker);
    expect(path).toMatch(/^attachment:\/\/[0-9a-f]{16}$/);
    expect(document.querySelector(".contextChips")?.textContent).not.toContain(
      "sample.in",
    );
    expect(JSON.stringify(localStorage)).not.toContain(marker);
    expect(JSON.stringify(localStorage)).not.toContain(path);
    const count = read.mock.calls.length;
    replies.push(
      JSON.stringify({
        message: "",
        actions: [{ op: "readAttachment", path, part: 1 }],
      }),
    );
    await send("Try a stale handle");
    await screen.findByText(/附件地址已过期/);
    expect(read).toHaveBeenCalledTimes(count);
    expect(messages.at(-1)).not.toContain(path);
    expect(messages.at(-1)).not.toContain(marker);
  },
);
test("a raw binary header is previewed and cannot be confused with decoded text", async () => {
  const { send, messages } = fixture(false);
  const { File } = await import("node:buffer");
  const files = [new File([new Uint8Array([1, 0, 3])], "opaque.raw")];
  fireEvent.change(screen.getByLabelText("选择本机附件"), {
    target: { files },
  });
  await screen.findByText(/含二进制文件/);
  await send("Read this");
  await screen.findByText("仅发送本轮");
  expect(messages).toHaveLength(0);
  expect(document.querySelector(".outgoingRequest")!.textContent).toContain(
    "01 00 03",
  );
});

test.each(["允许这一次", "拒绝", "关闭对话框"])(
  "writing sidebar asks about a real tool event, then refreshes the editor · %s",
  async (decision) => {
    const { send, click } = fixture(false);
    const core = invoke.getMockImplementation()!;
    const identity = "2".repeat(64);
    let text = "Original text",
      run = "",
      question = true;
    let done!: (v: string) => void;
    const answer = new Promise<string>((resolve) => {
      done = resolve;
    });
    const choice = vi.fn();
    const requestText = "Test terminal request · check-for-writing";
    invoke.mockImplementation(async (cmd, { action }) => {
      if (action.op === "writingAgent") {
        expect(action.project.identity).toEqual(identity);
        expect(action.project.active).toEqual("main.tex");
        expect(action.project.versions).toEqual([
          ["main.tex", "Original text"],
        ]);
        run = action.project.run;
        return answer;
      }
      if (action.op !== "workspace") return core(cmd, { action });
      const r = action.request;
      switch (r.kind) {
        case "open":
        case "list":
          return {
            id: "folder",
            title: "Manuscript",
            agentKey: identity,
            entries: [
              {
                path: "main.tex",
                kind: "text",
                stamp: text,
                size: text.length,
              },
            ],
            limited: false,
            skipped: 0,
          };
        case "compare":
        case "read":
          return { text, size: text.length, etag: text, truncated: false };
        case "dirty":
          return;
        case "agentStatus":
          return run && question
            ? {
                phase: "使用终端",
                events: ["使用终端"],
                approval: { key: "once", detail: requestText },
              }
            : null;
        case "agentDecision":
          choice(r);
          question = false;
          if (r.allow) text = "Edited directly";
          done(r.allow ? "Edit complete" : "Operation declined");
          return null;
        default:
          throw Error("Unexpected workspace request: " + r.kind);
      }
    });
    await click("打开项目");
    await click("启用项目助手");
    await send("请检查并修改 main.tex");
    const dialog = await screen.findByRole("dialog", {
      name: "项目助手申请权限",
    });
    expect(dialog.textContent).toContain(requestText);
    expect(run).toMatch(/^[a-f\d-]{36}$/i);
    expect(choice).not.toHaveBeenCalled();
    await click(decision);
    const allow = decision === "允许这一次";
    await screen.findByText(allow ? "Edit complete" : "Operation declined");
    expect(
      screen.queryByRole("dialog", { name: "项目助手申请权限" }),
    ).toBeNull();
    expect(choice).toHaveBeenCalledExactlyOnceWith({
      kind: "agentDecision",
      id: "folder",
      run,
      key: "once",
      allow,
    });
    expect(document.querySelector(".cm-content")?.textContent).toContain(
      allow ? "Edited directly" : "Original text",
    );
    expect(JSON.stringify(localStorage)).not.toContain(requestText);
    expect(JSON.stringify(localStorage)).not.toContain(run);
    expect(localStorage.getItem(localKey("assistant-access/" + identity))).toBe(
      "agent",
    );
    if (allow) {
      await click("撤销已打开文件的修改");
      await waitFor(() =>
        expect(document.querySelector(".cm-content")?.textContent).toContain(
          "Original text",
        ),
      );
      expect(text).toEqual("Edited directly");
    }
  },
);
