// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree } from "@codemirror/language";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { sourceLanguage } from "../src/writingLanguage";
import { syntaxTheme } from "../src/syntaxTheme";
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
function setup(doc = source, path = "main.tex") {
  const inspect = vi.fn(),
    reveal = vi.fn(),
    edit = vi.fn();
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [
        history(),
        syntaxTheme,
        sourceLanguage(path),
        /\.tex$/i.test(path) ? texDecorations(inspect, reveal) : [],
        EditorView.updateListener.of((u) => {
          if (u.docChanged) edit();
        }),
      ],
    }),
  });
  editor = view;
  return { view, inspect, reveal, edit };
}
function tokens(view: EditorView, role: string) {
  return [...view.contentDOM.querySelectorAll(".src" + role)]
    .map((el) => el.textContent)
    .join("");
}
test("TeX distinguishes real comments, control symbols and literal examples while typing", () => {
  const doc = [
    "%!TeX root = main.tex",
    "5% 中文 \\cite{not-active}",
    "5\\% literal, \\\\% row",
    "\\verb|% $a$| \\lstinline[language=R]!% b!",
    "\\begin{minted}{python}",
    "x = 2 % 1",
    "\\end{minted} % back",
    "Cost \\$3, then $p$.",
  ].join("\n");
  const { view } = setup(doc);
  expect(tokens(view, "Comment")).toBe(
    "%!TeX root = main.tex% 中文 \\cite{not-active}% row% back",
  );
  expect(tokens(view, "Number")).toBe("553");
  expect(tokens(view, "Math")).toBe("$p$");
  expect(view.contentDOM.querySelector(".texCitation")).toBeNull();
  const at = doc.indexOf("% 中文");
  view.dispatch({ changes: { from: at, insert: "\\" } });
  expect(tokens(view, "Comment")).not.toContain("中文");
  expect(tokens(view, "Reference")).toContain("not-active");
  expect(view.contentDOM.querySelector(".texCitation")?.textContent).toBe(
    "not-active",
  );
  undo(view);
  expect(view.state.doc.toString()).toBe(doc);
  expect(tokens(view, "Comment")).toContain("中文");
});
test("TeX keeps commands, reference keys and numbers distinct inside multi-line math", () => {
  const doc = [
    "\\section*{Title} \\input{fig.tex}",
    "\\citep[see][p. 4]{Author:2026} \\eqref{eq:test}",
    "\\(p\\) and \\[q\\] and $$r$$",
    "\\begin{align*}",
    "E &= \\frac{1}{2} kx^2 % note",
    "\\label{eq:test} \\alpha",
    "\\end{align*} normal",
    "$unfinished",
    "",
    "new paragraph",
  ].join("\n");
  const { view } = setup(doc);
  expect(tokens(view, "Heading")).toBe("\\section*");
  expect(tokens(view, "Command")).toContain("\\frac");
  expect(tokens(view, "Argument")).toContain("{fig.tex}");
  expect(tokens(view, "Argument")).toContain("{align*}");
  expect(tokens(view, "Math")).toBe("\\(p\\)\\[q\\]$$r$$E&=kx^$unfinished");
  expect(tokens(view, "Reference")).toBe("{Author:2026}{eq:test}{eq:test}");
  expect(tokens(view, "Number")).toBe("122");
  expect(tokens(view, "Comment")).toBe("% note");
  expect(view.state.doc.toString()).toBe(doc);
});
test("BibTeX highlights entry type, key and fields without treating a URL as a comment", () => {
  const { view } = setup(
    '% header\n@article{W2024,\n title = {A (test)},\n url = "https://example.org/one%20two",\n year = 2024\n}',
    "refs.BIB",
  );
  expect(tokens(view, "Comment")).toBe("% header");
  expect(tokens(view, "Reference")).toBe("W2024");
  expect(tokens(view, "Command")).toBe("@article");
  expect(tokens(view, "Argument")).toBe("titleurlyear");
  expect(tokens(view, "Number")).toContain("2024");
});
test("BibTeX keeps unbalanced parentheses and email addresses inside a field", () => {
  const { view } = setup(
    '@misc(K1,\n title = {Choose (a},\n note = "a@b.test (",\n year = 2024\n)\n@book{K2,title={Text}}',
    "refs.bib",
  );
  expect(tokens(view, "Command")).toBe("@misc@book");
  expect(tokens(view, "Reference")).toBe("K1K2");
  expect(tokens(view, "Argument")).toBe("titlenoteyeartitle");
});
test.each(["notes.txt", "notes.md"])(
  "does not interpret non-TeX text as TeX in %s",
  (path) => {
    const { view } = setup("5% literal \\cite{key} $x$.", path);
    expect(tokens(view, "Comment")).toBe("");
    expect(tokens(view, "Reference")).toBe("");
    expect(tokens(view, "Math")).toBe("");
  },
);
test("editing a delimiter in a long chapter recolors the same ranges as a fresh parse", () => {
  const chapter =
    "% 说明\nA 5\\% change. % note\n\\begin{align}\nx &= y^2\n\\end{align}\n\\cite{sample}\n";
  const doc = chapter.repeat(120);
  const extensions = [sourceLanguage("chapter.ltx")];
  const highlighter = tagHighlighter([
    { tag: tags.comment, class: "note" },
    { tag: tags.special(tags.variableName), class: "math" },
    { tag: tags.link, class: "reference" },
  ]);
  function ranges(state: EditorState) {
    const tree = ensureSyntaxTree(state, state.doc.length, 5000);
    if (!tree) throw Error("chapter did not parse");
    const result: [number, number, string][] = [];
    highlightTree(tree, highlighter, (a, b, c) => result.push([a, b, c]));
    return result;
  }
  const state = EditorState.create({ doc, extensions });
  const before = ranges(state);
  const from = chapter.length * 70 + chapter.indexOf("% note");
  const edited = state.update({ changes: { from, insert: "\\" } }).state;
  const after = ranges(edited);
  expect(after.length).toBe(before.length - 1);
  expect(after).toEqual(
    ranges(EditorState.create({ doc: edited.doc.toString(), extensions })),
  );
});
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
