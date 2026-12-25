// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import {
  SelectionTranslation,
  SelectionContext,
} from "../src/SelectionTranslation";
import { defaultConfig } from "../src/semantic";
import {
  googleTranslation,
  localTranslation,
  resumeTranslation,
} from "../src/translation";
import {
  literalTerm,
  readTerms,
  storeTerms,
  mergeTerms,
} from "../src/personalTerms";
import { localKey } from "../src/localKeys";
import { ModelDialog, useResearch } from "../src/Research";
import type { Article, Editor } from "../src/model";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
  resumeTranslation("简体中文");
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  invoke.mockReset();
  localStorage.clear();
});
const value = (text: string) => ({
  model: "Apple 翻译",
  version: "en/zh-Hans",
  text,
});

it("debounces input, ignores superseded replies and never replays an automatic selection in Google", async () => {
  let resolve!: (result: ReturnType<typeof value>) => void;
  const google = vi.fn();
  invoke
    .mockReturnValueOnce(new Promise((r) => (resolve = r)))
    .mockResolvedValueOnce(value("新译文"));
  const { rerender } = render(
    <SelectionTranslation text="drag" google={google} />,
    {
      wrapper: ({ children }) => (
        <SelectionContext value={{ ...defaultConfig, appleTranslation: true }}>
          {children}
        </SelectionContext>
      ),
    },
  );
  rerender(<SelectionTranslation text="first" google={google} />);
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(invoke.mock.calls[0]).toEqual([
    "library",
    {
      action: {
        op: "translateApple",
        request: { target: "zh-Hans", spans: [{ text: "first" }] },
      },
    },
  ]);
  rerender(<SelectionTranslation text="new" google={google} />);
  await act(async () => resolve(value("旧译文")));
  expect(await screen.findByText("新译文")).toBeTruthy();
  expect(screen.queryByText("旧译文")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(google).not.toHaveBeenCalled();
});

it("a disabled option or empty, numeric or very long selection does not start a worker", async () => {
  const { rerender, container } = render(
    <SelectionContext value={{ ...defaultConfig, autoTranslate: false }}>
      <SelectionTranslation text="apple" />
    </SelectionContext>,
  );
  expect(container.textContent).toBe("");
  for (const text of ["", "   ", "12.345", "x".repeat(8001)]) {
    rerender(<SelectionTranslation text={text} />);
    expect(container.textContent).toBe("");
  }
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
  expect(invoke).not.toHaveBeenCalled();
});

it("an unavailable Apple language does not send text or silently switch to the configured external model", async () => {
  const google = vi.fn();
  invoke.mockRejectedValueOnce(Error("缺少语言包"));
  render(
    <SelectionContext
      value={{
        ...defaultConfig,
        appleTranslation: true,
        provider: "https",
        token: "private",
        base: "https://unused.example",
        glossary: "private notes",
      }}
    >
      <SelectionTranslation text="mechanism" google={google} />
    </SelectionContext>,
  );
  expect(await screen.findByText("缺少语言包")).toBeTruthy();
  expect(google).not.toHaveBeenCalled();
  expect(invoke.mock.calls).toEqual([
    [
      "library",
      {
        action: {
          op: "translateApple",
          request: { target: "zh-Hans", spans: [{ text: "mechanism" }] },
        },
      },
    ],
  ]);
});

it("an explicit click sends the original alone, keeps the local result and consumes no second click", async () => {
  const source = "work\nfunction";
  const article = {
    doc: "local-id",
    rev: "current",
    data: { localOnly: false, abstract: "secret abstract" },
  } as Article;
  const session = { project: "sample-project", token: "session-only" };
  const send = vi.fn((text: string) =>
    googleTranslation(text, "简体中文", article, session, 1),
  );
  let respond!: (v: ReturnType<typeof value>) => void;
  invoke.mockReturnValue(new Promise((r) => (respond = r)));
  const { rerender } = render(
    <SelectionTranslation text={source} google={send} />,
  );
  expect(await screen.findByText("功函数")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();
  const button = screen.getByRole("button", { name: "发送至 Google" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls).toEqual([
    [
      "library",
      {
        action: {
          op: "translateGoogle",
          request: {
            text: source,
            ...session,
            target: "zh-Hans",
            consent: true,
            paper: article.doc,
            revision: article.rev,
          },
        },
      },
    ],
  ]);
  rerender(<SelectionTranslation text={source} />);
  await act(async () =>
    respond({ ...value("对照译文"), model: "Google 翻译" }),
  );
  expect(screen.getByText("功函数")).toBeTruthy();
  expect(screen.getByText("对照译文")).toBeTruthy();
  rerender(<SelectionTranslation text="vacancy" />);
  expect(screen.queryByText("对照译文")).toBeNull();
  expect(await screen.findByText("空位")).toBeTruthy();
});

it("Google configuration is per session and separate from the saved model profile", async () => {
  invoke.mockImplementation(async (_command, { action }) => {
    if (action.op === "modelAllowance") return action.remaining;
    throw Error("unexpected action");
  });
  function Form() {
    const engine = useResearch([], {} as Editor);
    const [open, toggle] = useState(true);
    return open ? (
      <ModelDialog engine={engine} close={() => toggle(false)} />
    ) : (
      <button onClick={() => toggle(true)}>打开 {engine.remaining}</button>
    );
  }
  const { unmount } = render(<Form />);
  const fill = (name: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fireEvent.click(screen.getByText(/Google 翻译 · 可选/));
  fill(/Google Cloud 项目/, "demo-project");
  fill(/OAuth 访问令牌/, "ephemeral-value");
  fill(/本次启动剩余的外部 API/, "2");
  fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
  fireEvent.click(await screen.findByText("打开 2"));
  expect(
    (screen.getByLabelText(/OAuth 访问令牌/) as HTMLInputElement).value,
  ).toBe("ephemeral-value");
  expect(JSON.stringify(localStorage)).not.toContain("ephemeral-value");
  expect(JSON.stringify(localStorage)).not.toContain("demo-project");
  expect(invoke.mock.calls).toEqual([
    ["library", { action: { op: "modelAllowance", remaining: 2 } }],
  ]);
  unmount();
  render(<Form />);
  expect(
    (screen.getByLabelText(/OAuth 访问令牌/) as HTMLInputElement).value,
  ).toBe("");
  expect(
    (screen.getByLabelText(/本次启动剩余的外部 API/) as HTMLInputElement).value,
  ).toBe("0");
});

it("uses native capabilities, never browser identity, and still looks up local terms on other systems", async () => {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
    "Macintosh; Intel Mac OS X",
  );
  const renderText = (text: string) => (
    <SelectionContext
      value={{
        ...defaultConfig,
        appleTranslation: false,
        personal: [literalTerm("step edge", "台阶边缘")],
      }}
    >
      <SelectionTranslation text={text} />
    </SelectionContext>
  );
  const { rerender, container } = render(renderText("step edge"));
  expect(screen.getByText("台阶边缘")).toBeTruthy();
  rerender(renderText("work function"));
  expect(screen.getByText("功函数")).toBeTruthy();
  rerender(renderText("something unknown"));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 230)));
  expect(container.textContent).toBe("");
  await expect(
    localTranslation("phrase", { ...defaultConfig, appleTranslation: false }),
  ).rejects.toThrow("词典");
  expect(invoke).not.toHaveBeenCalled();
});

it("one missing language pauses further automatic requests until a successful manual attempt", async () => {
  const auto = (text: string) => (
    <SelectionContext value={{ ...defaultConfig, appleTranslation: true }}>
      <SelectionTranslation text={text} />
    </SelectionContext>
  );
  invoke
    .mockRejectedValueOnce(Error("missing language"))
    .mockResolvedValue(value("已安装"));
  const { rerender, container } = render(auto("example"));
  await screen.findByText("missing language");
  rerender(auto("other"));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 230)));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(container.textContent).toBe("");
  rerender(auto("work function"));
  expect(screen.getByText("功函数")).toBeTruthy();
  await localTranslation("manual", {
    ...defaultConfig,
    appleTranslation: true,
  });
  rerender(auto("fresh"));
  expect(await screen.findByText("已安装")).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(3);
});

it("merges literal approved terms locally, keeps prompt settings separate and refuses stale changes", () => {
  const a = literalTerm("step edge", "台阶边缘");
  expect(storeTerms([], [a])).toEqual([a]);
  const b = literalTerm("Step   edge", "台阶棱");
  expect(storeTerms(readTerms(), mergeTerms([a], [b]))).toEqual([b]);
  expect(readTerms()).toEqual([b]);
  expect(localStorage.getItem(localKey("localModels"))).toBeNull();
  expect(() => storeTerms([a], [])).toThrow("更新");
  expect(() => mergeTerms([], [a, b])).toThrow("同一术语");
  localStorage.setItem(localKey("personalTerms"), "[null]");
  expect(() => storeTerms([], [])).toThrow();
  expect(localStorage.getItem(localKey("personalTerms"))).toEqual("[null]");
});
