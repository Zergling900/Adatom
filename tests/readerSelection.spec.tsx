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
import { Reader } from "../src/Reader";

const mock = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("../src/pdf", () => ({
  readPDF: async () => new Uint8Array(),
  openPDF: mock.open,
}));
vi.mock("../src/Recognition", () => {
  const rows: never[] = [];
  return { useRecognition: () => rows };
});
vi.mock("../src/model", () => ({ api: async () => undefined }));
vi.mock("../src/SelectionTranslation", () => ({
  useSelectionPosition: () => undefined,
  SelectionTranslation: () => null,
}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  TextLayer: class {
    constructor(private options: { container: HTMLElement }) {}
    render() {
      const text = document.createElement("span");
      text.textContent = "work function";
      this.options.container.appendChild(text);
      return Promise.resolve();
    }
    cancel() {}
  },
}));
afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  vi.unstubAllGlobals();
});

async function rendering() {
  // pdf.js publishes selectable spans independently from the canvas render.
  const canvas = Promise.withResolvers<void>();
  const select = vi.fn();
  mock.open.mockReturnValue({
    destroy: vi.fn(),
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        rotate: 0,
        userUnit: 1,
        getViewport: () => ({
          width: 400,
          height: 500,
          convertToPdfPoint: (x: number, y: number) => [x, y],
        }),
        render: () => ({ promise: canvas.promise, cancel: vi.fn() }),
        streamTextContent: () => undefined,
      }),
    }),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: (x: unknown) => void) {}
      observe() {
        this.cb([{ contentRect: { width: 400 } }]);
      }
      disconnect() {}
    },
  );
  const { container } = render(
    <Reader
      hash="file-1"
      article={{ rev: "r1", doc: "d1", data: {} } as never}
      editor={{ notice: vi.fn() } as never}
      marks={[]}
      panel={false}
      remember={() => {}}
      togglePanel={() => {}}
      mark={() => {}}
      cite={() => {}}
      ai={() => {}}
      onSelection={select}
    />,
  );
  const span = await screen.findByText("work function");
  const range = document.createRange();
  range.selectNodeContents(span);
  Object.defineProperty(range, "getClientRects", {
    value: () => [new DOMRect(5, 8, 32, 11)],
  });
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event("selectionchange"));
  // Let the browser's selectionchange and the reader debounce complete
  // while the bitmap still has not rendered. No new event follows the paint.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 140));
  });
  return { canvas, select, container };
}

it("retains an early PDF selection once the matching viewport is ready", async () => {
  const { canvas, select, container } = await rendering();
  expect(select.mock.calls.some(([clip]) => clip)).toBe(false);
  await act(async () => canvas.resolve());
  await waitFor(() =>
    expect(select).toHaveBeenCalledWith({
      text: "work function",
      page: 1,
      hash: "file-1",
      rects: [[5, 8, 37, 19]],
    }),
  );
  expect(container.querySelector(".clipBar")).toBeTruthy();
  fireEvent.click(screen.getByTitle("下一页"));
  await waitFor(() => expect(select).toHaveBeenLastCalledWith(undefined));
  expect(container.querySelector(".clipBar")).toBeNull();
});
it("does not restore an excerpt that the reader cleared during rendering", async () => {
  const { canvas, select, container } = await rendering();
  window.getSelection()!.removeAllRanges();
  await act(async () => canvas.resolve());
  await waitFor(() =>
    expect(container.querySelector(".paper")?.getAttribute("aria-busy")).toBe(
      "false",
    ),
  );
  expect(select.mock.calls.some(([clip]) => clip)).toBe(false);
  expect(container.querySelector(".clipBar")).toBeNull();
});
