// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  history,
  undo,
  redo,
  deleteCharBackward,
  deleteCharForward,
} from "@codemirror/commands";
import {
  setChineseHidden,
  texDecorations,
  texField,
} from "../src/texDecorations";
const source =
  "% 开头\n\\section{Body}\n  % 中文说明\n% 第二行\nText 5\\% \\cite{key,A} % 行尾\n% English\n% 尾注";
let editor: EditorView | undefined;
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});
function setup(doc = source) {
  const inspect = vi.fn(),
    reveal = vi.fn(),
    edit = vi.fn();
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [
        history(),
        texDecorations(inspect, reveal),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) edit();
        }),
      ],
    }),
  });
  editor = view;
  return { view, inspect, reveal, edit };
}
test("one click changes only presentation and keeps the source for save, history and build", () => {
  const { view: v, edit, inspect } = setup();
  setChineseHidden(v, true);
  expect(v.state.field(texField).hidden).toBe(true);
  expect(v.contentDOM.textContent).not.toMatch(/开头|说明|第二行|尾注|行尾/);
  expect(v.contentDOM.textContent).toContain("English");
  expect(v.contentDOM.textContent).toContain("5\\%");
  expect(v.state.doc.toString()).toBe(source);
  expect(v.contentDOM.querySelectorAll(".texCitation")).toHaveLength(2);
  (v.contentDOM.querySelector('[data-tex-cite="key"]') as HTMLElement).click();
  expect(inspect).toHaveBeenCalledWith("key");
  expect(edit).not.toHaveBeenCalled();
  v.dispatch({ changes: { from: source.indexOf("Text") + 1, insert: "!" } });
  expect(v.state.doc.toString()).toContain("T!ext");
  expect(v.state.field(texField).hidden).toBe(true);
  setChineseHidden(v, false);
  expect(v.contentDOM.textContent).toContain("中文说明");
  expect(edit).toHaveBeenCalledTimes(1);
  expect(undo(v)).toBe(true);
  expect(v.state.doc.toString()).toBe(source);
  expect(redo(v)).toBe(true);
  expect(v.state.doc.toString()).toContain("T!ext");
});
test("crossing a hidden range reveals it before destructive changes, search or a selection", () => {
  const { view: v, reveal, edit } = setup();
  setChineseHidden(v, true);
  v.dispatch({
    changes: {
      from: source.indexOf("中文"),
      to: source.indexOf("Text") + 1,
      insert: "lost",
    },
  });
  expect(edit).not.toHaveBeenCalled();
  expect(reveal).toHaveBeenCalledWith(true);
  expect(v.state.doc.toString()).toBe(source);
  expect(v.state.field(texField).hidden).toBe(false);
  setChineseHidden(v, true);
  v.dispatch({ selection: { anchor: 0, head: source.length } });
  expect(reveal).toHaveBeenCalledWith(false);
  expect(v.state.field(texField).hidden).toBe(false);
  expect(edit).not.toHaveBeenCalled();
});
test("Backspace and Delete at an atomic boundary do not remove hidden explanation", () => {
  const { view: v } = setup("A\n% 解释\nB");
  setChineseHidden(v, true);
  v.dispatch({ selection: { anchor: v.state.doc.length - 1 } });
  deleteCharBackward(v);
  expect(v.state.doc.toString()).toContain("% 解释");
  setChineseHidden(v, true);
  v.dispatch({ selection: { anchor: 2 } });
  deleteCharForward(v);
  expect(v.state.doc.toString()).toContain("% 解释");
});
test("last line and comment-only documents remain recoverable", () => {
  const { view: v } = setup("% 中文\n% 尾注");
  setChineseHidden(v, true);
  expect(v.contentDOM.textContent).not.toContain("中文");
  setChineseHidden(v, false);
  expect(v.state.doc.toString()).toBe("% 中文\n% 尾注");
});

test("does not let an inline comment absorb the next paragraph at a boundary", () => {
  const text = "A % 说明\nKeep me";
  const { view: v, edit, reveal } = setup(text);
  setChineseHidden(v, true);
  const end = text.indexOf("\n");
  v.dispatch({ changes: { from: end, to: end + 1 } });
  expect(v.state.doc.toString()).toBe(text);
  expect(reveal).toHaveBeenCalledWith(true);
  expect(edit).not.toHaveBeenCalled();
  setChineseHidden(v, true);
  v.dispatch({ changes: { from: text.indexOf("%"), insert: "ok" } });
  expect(v.state.doc.toString()).toBe("A ok% 说明\nKeep me");
  expect(v.state.field(texField).hidden).toBe(true);
});
test("newly typed comments stay visible during composition", () => {
  const { view: v, edit, reveal } = setup("A\nB");
  setChineseHidden(v, true);
  v.dispatch({ changes: { from: 1, insert: " % 新注释" } });
  expect(v.state.doc.toString()).toBe("A % 新注释\nB");
  expect(v.state.field(texField).hidden).toBe(false);
  expect(reveal).toHaveBeenCalledWith(false);
  expect(edit).toHaveBeenCalledTimes(1);
});
