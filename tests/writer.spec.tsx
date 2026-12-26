// @vitest-environment jsdom
import { test, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useState } from "react";
import { draft } from "../src/writing";
import { useManuscript } from "../src/useManuscript";
import { type Edit, type Row, type Manuscript } from "../src/model";

const start = (doc: string): Row<Manuscript> => ({
  doc,
  rev: "v1",
  parents: [],
  created: 1,
  device: "demo",
  data: draft("article", doc, "example"),
});
function setup() {
  const edits: Edit[] = [];
  let gate: Promise<void> = Promise.resolve();
  const records = [start("A"), start("B")];
  return {
    edits,
    records,
    delay: () => {
      let release: () => void = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    ...renderHook(() => {
      const [rows, setRows] = useState(records);
      const editor = {
        notice: vi.fn(),
        refresh: vi.fn(),
        save: async ([e]: Edit[]) => {
          edits.push(e);
          await gate;
          const next = {
            ...e,
            rev: "v" + (edits.length + 1),
            created: Date.now(),
            device: "demo",
          } as Row<Manuscript>;
          setRows((old) => old.filter((r) => r.doc !== e.doc).concat(next));
          return [next];
        },
      };
      return {
        ...useManuscript(rows, editor),
        remote: () => {
          const a = start("A");
          a.rev = "other";
          a.data.tex = "remote";
          setRows([a, records[1]]);
        },
      };
    }),
  };
}
beforeEach(() => localStorage.clear());
test("saves while typing are serialized, never replace a later draft", async () => {
  const { result, edits, delay } = setup();
  act(() => result.current.edit({ tex: "one" }));
  const release = delay();
  let pending: Promise<void>;
  act(() => {
    pending = result.current.flush();
  });
  act(() => result.current.edit({ tex: "two" }));
  await act(async () => {
    release();
    await pending;
  });
  expect(edits).toHaveLength(2);
  expect(edits[0].parents).toEqual(["v1"]);
  expect(edits[1].parents).toEqual(["v2"]);
  expect(result.current.current?.data.tex).toEqual("two");
  expect(result.current.dirty).toBe(false);
  expect(localStorage.length).toBe(0);
});
test("switch commits the previous document first", async () => {
  const { result, records, edits } = setup();
  act(() => result.current.edit({ tex: "before switching" }));
  await act(async () => result.current.select(records[1]));
  expect(edits[0].doc).toEqual("A");
  expect(result.current.current?.row.doc).toBe("B");
});
test("a remote head never silently overwrites an unsaved local edit", async () => {
  const { result, edits } = setup();
  act(() => result.current.edit({ tex: "valuable draft" }));
  act(() => result.current.remote());
  expect(result.current.changed).toBe(true);
  expect(result.current.current?.data.tex).toBe("valuable draft");
  await act(async () => result.current.add(result.current.current!.data, true));
  expect(edits[0].doc).not.toBe("A");
  expect(edits[0].parents).toEqual([]);
  expect(result.current.current?.data.tex).toBe("valuable draft");
});
test("remote update refreshes an unmodified editor", async () => {
  const { result } = setup();
  act(() => result.current.remote());
  await waitFor(() => expect(result.current.current?.data.tex).toBe("remote"));
  expect(result.current.dirty).toBe(false);
});
test("unsaved local draft reopens after interruption", () => {
  const { result, unmount } = setup();
  act(() => result.current.edit({ tex: "after interruption" }));
  unmount();
  const next = setup();
  expect(next.result.current.current?.data.tex).toBe("after interruption");
  expect(next.result.current.dirty).toBe(true);
});

test("manual mode keeps a recoverable draft without idle versions until save", async () => {
  vi.useFakeTimers();
  try {
    const first = setup();
    act(() => {
      first.result.current.setAutosave(false);
      first.result.current.edit({ tex: "manual draft" });
    });
    await act(async () => vi.advanceTimersByTimeAsync(15000).then(() => {}));
    expect(first.edits).toHaveLength(0);
    first.unmount();
    const reopened = setup();
    expect(reopened.result.current.autosave).toBe(false);
    expect(reopened.result.current.current?.data.tex).toBe("manual draft");
    await act(async () => reopened.result.current.flush());
    expect(reopened.edits).toHaveLength(1);
    act(() => {
      reopened.result.current.setAutosave(true);
      reopened.result.current.edit({ tex: "next version" });
    });
    await act(async () => vi.advanceTimersByTimeAsync(1850).then(() => {}));
    expect(reopened.edits).toHaveLength(2);
    expect(reopened.result.current.dirty).toBe(false);
    reopened.unmount();
  } finally {
    vi.useRealTimers();
  }
});
