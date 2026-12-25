import { useEffect, useRef, type RefObject } from "react";
import { basicSetup } from "codemirror";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { CompletionContext } from "@codemirror/autocomplete";
import { yearLabel, type Article } from "./model";

export type View = EditorView;
type Props = {
  view: RefObject<EditorView | null>;
  initial: string;
  papers: Article[];
  onChange: (s: string) => void;
  save: () => void;
  build: () => void;
  cursor: (n: number) => void;
};
const commands = [
  "section",
  "subsection",
  "textbf",
  "textit",
  "emph",
  "label",
  "cite",
  "ref",
  "eqref",
  "begin",
  "end",
  "includegraphics",
  "caption",
  "frac",
  "mathrm",
];
export function goTo(view: View | null, line: number) {
  if (
    !view ||
    !Number.isInteger(line) ||
    line < 1 ||
    line > view.state.doc.lines
  )
    return;
  const start = view.state.doc.line(line).from;
  view.dispatch({
    selection: { anchor: start },
    effects: EditorView.scrollIntoView(start, { y: "center" }),
  });
  view.focus();
}
export function insert(view: View | null, value: string) {
  if (!view) return;
  view.dispatch({
    ...view.state.replaceSelection(value),
    scrollIntoView: true,
  });
  view.focus();
}
export function TeXEditor(props: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  useEffect(() => {
    const complete = (context: CompletionContext) => {
      const cite = context.matchBefore(
        /\\(?:\w*?cite\w*)\*?(?:\[[^\]]*\]){0,2}\{(?:[^{}]*,)?\s*[\w.+:-]*$/,
      );
      if (cite) {
        const query = cite.text.match(/[\w.+:-]*$/)?.[0] || "";
        const hasClose =
          context.state.sliceDoc(context.pos, context.pos + 1) === "}";
        return {
          from: context.pos - query.length,
          options: live.current.papers.map(({ data: p }) => ({
            label: p.citeKey,
            type: "reference",
            detail: yearLabel(p),
            info: p.title,
            apply: p.citeKey + (hasClose ? "" : "}"),
          })),
          validFor: /^[\w.:+-]*$/,
        };
      }
      const cmd = context.matchBefore(/\\[a-zA-Z]*$/);
      return cmd
        ? {
            from: cmd.from + 1,
            options: commands.map((label) => ({ label, type: "keyword" })),
          }
        : null;
    };
    const language = StreamLanguage.define(stex);
    const view = new EditorView({
      parent: holder.current!,
      state: EditorState.create({
        doc: live.current.initial,
        extensions: [
          basicSetup,
          language,
          language.data.of({ autocomplete: complete }),
          EditorView.contentAttributes.of({
            "aria-label": "LaTeX 源码",
            spellcheck: "false",
          }),
          EditorView.lineWrapping,
          Prec.high(
            keymap.of([
              {
                key: "Mod-s",
                preventDefault: true,
                run: () => {
                  live.current.save();
                  return true;
                },
              },
              {
                key: "Mod-Enter",
                preventDefault: true,
                run: () => {
                  live.current.build();
                  return true;
                },
              },
            ]),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              live.current.onChange(update.state.doc.toString());
            if (update.docChanged || update.selectionSet)
              live.current.cursor(
                update.state.doc.lineAt(update.state.selection.main.head)
                  .number,
              );
          }),
        ],
      }),
    });
    live.current.view.current = view;
    const start = view.state.doc.toString().match(/\\section\{[^}]*\}\n[^\n]*/);
    if (start?.index !== undefined)
      view.dispatch({ selection: { anchor: start.index + start[0].length } });
    return () => {
      view.destroy();
      if (live.current.view.current === view) live.current.view.current = null;
    };
  }, []);
  return <div className="editorPane" ref={holder} />;
}
