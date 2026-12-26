// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { SwipeRow } from "../src/SwipeRow";
import { ModelPicker, type Selection } from "../src/ModelPicker";
import {
  SelectionTranslation,
  SelectionContext,
} from "../src/SelectionTranslation";
import { PaperTools, PaperSettings } from "../src/PaperTools";
import type { Snapshot } from "../src/model";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  invoke.mockReset();
  vi.restoreAllMocks();
});
it("shows a model and effort menu with service-specific options and clears stale effort", () => {
  function Example() {
    const [v, change] = useState<Selection>({
      provider: "codex",
      choice: { model: "gpt-6.3-astra", effort: "low" },
    });
    return <ModelPicker label="写作助手" value={v} onChange={change} compact />;
  }
  render(<Example />);
  const model = screen.getByLabelText("写作助手") as HTMLSelectElement;
  const intensity = screen.getByLabelText(
    "写作助手思考强度",
  ) as HTMLSelectElement;
  expect(intensity.value).toBe("low");
  fireEvent.change(model, { target: { value: "agy:gemini-4-carbon" } });
  expect(intensity.value).toBe("");
  expect([...intensity.options].map((x) => x.value)).toEqual([
    "",
    "low",
    "medium",
    "high",
  ]);
  fireEvent.change(model, { target: { value: "claude:sonnet" } });
  fireEvent.change(intensity, { target: { value: "high" } });
  expect(model.value).toBe("claude:sonnet");
  expect(intensity.value).toBe("high");
  expect(invoke).not.toHaveBeenCalled();
});
it("uses two distinct gestures to reveal and trash, and leaves vertical scrolling untouched", () => {
  const remove = vi.fn(),
    choose = vi.fn();
  function Example() {
    const [shown, reveal] = useState(false);
    return (
      <SwipeRow title="Synthetic" open={shown} setOpen={reveal} remove={remove}>
        <button className="rowTitle" onClick={choose}>
          Study
        </button>
      </SwipeRow>
    );
  }
  render(<Example />);
  const title = screen.getByText("Study");
  function action() {
    return screen.queryByRole("button", { name: /移到回收站/ });
  }
  expect(action()).toBeNull();
  fireEvent.wheel(title, { deltaX: 20, deltaY: 90 });
  expect(action()).toBeNull();
  fireEvent.wheel(title, { deltaX: 20, deltaY: 0 });
  fireEvent.wheel(title, { deltaX: 25, deltaY: 0 });
  expect(action()).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(action()).toBeNull();
  const face = title.parentElement!;
  face.setPointerCapture = vi.fn();
  const pointer = (x: number) => ({
    pointerId: 1,
    isPrimary: true,
    button: 0,
    clientX: x,
    clientY: 14,
    pointerType: "mouse",
  });
  fireEvent.pointerDown(title, pointer(220));
  fireEvent.pointerMove(face, pointer(155));
  fireEvent.pointerUp(face, pointer(145));
  expect(action()).toBeTruthy();
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(title);
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(action()!);
  expect(remove).toHaveBeenCalledTimes(1);
});
it("honors manual translation and personal vocabulary even with automatic translation disabled", async () => {
  render(
    <SelectionContext
      value={{
        glossary: "",
        language: "简体中文",
        autoTranslate: false,
        appleTranslation: false,
        personal: [{ source: "test key", translation: "测试术语" }],
      }}
    >
      <SelectionTranslation text="test key" manual />
    </SelectionContext>,
  );
  expect(await screen.findByText("测试术语")).toBeDefined();
  expect(invoke).not.toHaveBeenCalled();
});
it("submits only the local settings, then triggers publication once when a batch completes", async () => {
  const settings = {
    auto: false,
    provider: "codex",
    choice: { model: "gpt-6.3-astra", effort: "low" },
  };
  let count = 1;
  const event = vi.fn();
  window.addEventListener("adatom:metadata-ready", event);
  invoke.mockImplementation(async (_, { action }) => {
    if (action.op === "paperAiStatus")
      return { settings, count, abstracts: count };
    if (action.op === "runPaperAi") {
      expect(action).toEqual({
        op: "runPaperAi",
        settings,
        consent: true,
        doc: null,
      });
      count = 0;
      return 1;
    }
  });
  const refresh = vi.fn(async () => {});
  const snap = {
    available: [],
    revisions: [
      {
        doc: "demo",
        rev: "1",
        data: { kind: "paper", title: "example", notes: "PRIVATE" },
      },
    ],
  } as unknown as Snapshot;
  render(
    <PaperTools
      snap={snap}
      editor={{ refresh, save: vi.fn(), notice: vi.fn() }}
    >
      <PaperSettings />
    </PaperTools>,
  );
  fireEvent.click(await screen.findByText(/补全中文书目/));
  expect(count).toBe(1);
  fireEvent.click(screen.getByText(/确认发送 1 条题名/));
  await waitFor(() => expect(event).toHaveBeenCalledTimes(1));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(invoke.mock.calls)).not.toContain("PRIVATE");
  window.removeEventListener("adatom:metadata-ready", event);
});

it("checks synced papers automatically with the saved choice, pauses on error, and skips unchanged heads", async () => {
  vi.useFakeTimers();
  const settings = {
    auto: true,
    provider: "codex",
    choice: { model: "gpt-6.3-astra", effort: "low" },
  };
  const snapshots = (rev: string) =>
    ({
      available: [],
      revisions: [
        {
          doc: "test",
          rev,
          data: {
            kind: "paper",
            title: "DEMO",
            abstract: "EXAMPLE",
            notes: "PRIVATE",
          },
        },
      ],
    }) as unknown as Snapshot;
  let count = 0;
  const calls: unknown[] = [];
  invoke.mockImplementation(async (_, { action }) => {
    if (action.op === "paperAiStatus")
      return { settings, count, abstracts: count };
    if (action.op === "runPaperAi") {
      calls.push(action);
      if (calls.length > 1) throw Error("Offline");
      count = 0;
      return 1;
    }
  });
  const editor = {
    refresh: vi.fn(async () => {}),
    notice: vi.fn(),
    save: vi.fn(),
  };
  function app(rev: string) {
    return (
      <PaperTools editor={editor} snap={snapshots(rev)}>
        <PaperSettings />
      </PaperTools>
    );
  }
  const el = render(app("old"));
  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  try {
    await advance(9000);
    expect(calls).toHaveLength(0);
    count = 1;
    el.rerender(app("synced"));
    await advance(0);
    await advance(3000);
    expect(calls).toEqual([
      { op: "runPaperAi", doc: null, settings, consent: false },
    ]);
    expect(editor.refresh).toHaveBeenCalledTimes(1);
    el.rerender(app("synced"));
    await advance(9000);
    expect(calls).toHaveLength(1);
    count = 1;
    el.rerender(app("newer"));
    await advance(0);
    await advance(3000);
    expect(screen.getByRole("alert").textContent).toContain("Offline");
    await advance(9000);
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain("PRIVATE");
  } finally {
    el.unmount();
    vi.useRealTimers();
  }
});

it("never shows a previous service's count or late model refresh in the new service", async () => {
  const view = (provider: Selection["provider"]) => (
    <ModelPicker
      singleProvider
      refresh
      value={{ provider, choice: { model: "", effort: "" } }}
      onChange={vi.fn()}
    />
  );
  let finish: (options: unknown[]) => void = () => {};
  invoke
    .mockResolvedValueOnce([
      { id: "gemini-4-neon", name: "Neon", efforts: ["low"] },
    ])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const el = render(view("agy"));
  fireEvent.click(screen.getByText("刷新模型"));
  expect(await screen.findByText("Gemini · 1 个模型")).toBeTruthy();
  el.rerender(view("claude"));
  expect(screen.queryByText(/Gemini · 1 个模型/)).toBeNull();
  fireEvent.click(screen.getByText("刷新模型"));
  el.rerender(view("codex"));
  expect((screen.getByText("刷新模型") as HTMLButtonElement).disabled).toBe(
    false,
  );
  await act(async () => {
    finish([{ id: "sonnet", name: "Claude Sonnet", efforts: ["low"] }]);
  });
  expect(screen.queryByRole("status")).toBeNull();
  expect((screen.getByLabelText("模型") as HTMLSelectElement).value).toBe(
    "codex",
  );
});
