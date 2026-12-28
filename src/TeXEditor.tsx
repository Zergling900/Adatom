import { useEffect, useRef, type RefObject } from "react";
import { useBeforeQuit } from "./desktopExit";
import { savePoint, savedPoint } from "./writerPosition";
import { formulaHover } from "./formulaHover";
import { basicSetup } from "codemirror";
import { sourceLanguage } from "./writingLanguage";
import { syntaxTheme } from "./syntaxTheme";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { CompletionContext } from "@codemirror/autocomplete";
import { yearLabel, type Article } from "./model";
import { texDecorations, setChineseHidden } from "./texDecorations";

export type View = EditorView;
export type Cursor = {
  path: string;
  line: number;
  column: number;
  from: number;
  to: number;
  head: number;
};
export type EditorCache = Map<
  string,
  { state: EditorState; live: { current: Props }; top: number }
>;
type Props = {
  cache: EditorCache;
  scope?: string;
  path: string;
  jump?: { path: string; line: number };
  selection: (c: Cursor) => void;
  chat: () => void;
  view: RefObject<EditorView | null>;
  initial: string;
  papers: Article[];
  hiddenChinese?: boolean;
  reveal?: (blocked: boolean) => void;
  inspect?: (key: string) => void;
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
  const binding = useRef<{ current: Props } | null>(null);
  if (!binding.current) {
    const saved = props.cache.get(props.path);
    binding.current =
      saved && saved.state.doc.toString() === props.initial
        ? saved.live
        : { current: props };
  }
  const checkpoint = useRef<() => void>(() => {});
  useBeforeQuit(() => checkpoint.current());
  const live = binding.current;
  live.current = props;
  useEffect(() => {
    const { path, cache, scope } = live.current;
    const point = scope ? savedPoint(scope, path) : undefined;
    const saved = cache.get(path);
    const restore = saved?.live === live ? saved : undefined;
    let timer = 0;
    const schedule = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => checkpoint.current(), 240);
    };
    const position = (state: EditorState) => {
      const { head, from, to } = state.selection.main;
      const line = state.doc.lineAt(head);
      live.current.cursor(line.number);
      live.current.selection({
        path,
        line: line.number,
        column: head - line.from + 1,
        from,
        to,
        head,
      });
    };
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
    const view = new EditorView({
      parent: holder.current!,
      state:
        restore?.state ??
        EditorState.create({
          doc: live.current.initial,
          extensions: [
            syntaxTheme,
            basicSetup,
            /\.(?:tex|ltx)$/i.test(path)
              ? [
                  formulaHover,
                  texDecorations(
                    (key) => live.current.inspect?.(key),
                    (blocked) => live.current.reveal?.(blocked),
                  ),
                ]
              : [],
            sourceLanguage(path, complete),
            EditorView.contentAttributes.of({
              "aria-label": /\.(?:tex|ltx)$/i.test(path)
                ? "LaTeX 源码"
                : "文件编辑器",
              spellcheck: "false",
            }),
            EditorView.lineWrapping,
            Prec.high(
              keymap.of([
                {
                  key: "Mod-i",
                  preventDefault: true,
                  run: () => {
                    live.current.chat();
                    return true;
                  },
                },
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
              if (update.docChanged || update.selectionSet) {
                position(update.state);
                schedule();
              }
            }),
          ],
        }),
    });
    live.current.view.current = view;
    const start = view.state.doc.toString().match(/\\section\{[^}]*\}\n[^\n]*/);
    let top = restore?.top ?? point?.top ?? 0,
      left = point?.left ?? 0;
    if (!restore && point && !props.jump) {
      view.dispatch({
        selection: {
          anchor: Math.max(
            0,
            Math.min(view.state.doc.length, Math.floor(point.head)),
          ),
        },
      });
    }
    if ((restore || point) && !props.jump) {
      view.scrollDOM.scrollTop = top;
      view.scrollDOM.scrollLeft = left;
      // After line wrapping CodeMirror may measure the actual document height later.
      view.requestMeasure({
        read: () => top,
        write: (y) => {
          if (live.current.view.current === view) view.scrollDOM.scrollTop = y;
        },
      });
    } else if (!restore && start?.index !== undefined)
      view.dispatch({ selection: { anchor: start.index + start[0].length } });
    else {
      const body = view.state.doc.toString().search(/\\input\s*\{/);
      if (body >= 0) view.dispatch({ selection: { anchor: body } });
    }
    const scroll = () => {
      if (!view.scrollDOM.clientHeight) return;
      top = Math.max(0, view.scrollDOM.scrollTop);
      left = Math.max(0, view.scrollDOM.scrollLeft);
      schedule();
    };
    checkpoint.current = () => {
      clearTimeout(timer);
      if (scope)
        savePoint(scope, path, {
          head: view.state.selection.main.head,
          top,
          left,
        });
    };
    view.scrollDOM.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("pagehide", checkpoint.current);
    position(view.state);
    return () => {
      view.scrollDOM.removeEventListener("scroll", scroll);
      window.removeEventListener("pagehide", checkpoint.current);
      checkpoint.current();
      checkpoint.current = () => {};
      cache.delete(path);
      if (cache.size >= 24) cache.delete(cache.keys().next().value!);
      cache.set(path, {
        state: view.state,
        live,
        top,
      });
      view.destroy();
      if (live.current.view.current === view) live.current.view.current = null;
    };
  }, []);
  useEffect(() => {
    const view = props.view.current;
    if (view) setChineseHidden(view, !!props.hiddenChinese);
  }, [props.hiddenChinese]);
  useEffect(() => {
    if (props.jump && props.path === props.jump.path)
      goTo(props.view.current, props.jump.line);
  }, [props.jump]);
  return <div className="editorPane" ref={holder} />;
}
