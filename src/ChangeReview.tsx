import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X, FileDiff } from "lucide-react";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { sourceLanguage } from "./writingLanguage";
import { formulaHover } from "./formulaHover";
import { syntaxTheme } from "./syntaxTheme";
import { getChunks, unifiedMergeView } from "@codemirror/merge";
import { type FileEdit } from "./project";
import "./changeReview.css";

export type Preview = { key: string; files: FileEdit[]; index: number };

// This is a read-only CodeMirror instance. It never shares the manuscript's
// update listener, editor cache, history or autosave transaction.
export function ChangeReview({
  preview,
  select,
  close,
}: {
  preview: Preview;
  select: (index: number) => void;
  close: () => void;
}) {
  const { files, index } = preview;
  const edit = files[index];
  const holder = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [changes, setChanges] = useState<number[]>([]);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const pane = new EditorView({
      parent: holder.current!,
      state: EditorState.create({
        doc: edit.after,
        extensions: [
          syntaxTheme,
          /\.(?:tex|ltx)$/i.test(edit.path) ? formulaHover : [],
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({
            "aria-label": "修改对照 · " + edit.path,
            "aria-readonly": "true",
            tabindex: "0",
          }),
          EditorView.lineWrapping,
          lineNumbers(),
          sourceLanguage(edit.path),
          unifiedMergeView({
            original: edit.before ?? "",
            mergeControls: false,
            allowInlineDiffs: false,
            syntaxHighlightDeletions: false,
            diffConfig: { scanLimit: 800, timeout: 150 },
          }),
        ],
      }),
    });
    view.current = pane;
    const offsets = (getChunks(pane.state)?.chunks ?? []).map((c) =>
      Math.min(c.fromB, pane.state.doc.length),
    );
    setChanges(offsets);
    setAt(0);
    if (offsets[0])
      pane.dispatch({
        effects: EditorView.scrollIntoView(offsets[0], { y: "center" }),
      });
    return () => {
      view.current = null;
      pane.destroy();
    };
  }, [edit]);
  function move(by: number) {
    const pane = view.current;
    if (!pane || !changes.length) return;
    const next = (at + by + changes.length) % changes.length;
    setAt(next);
    pane.dispatch({
      effects: EditorView.scrollIntoView(changes[next], { y: "center" }),
    });
  }
  return (
    <div
      className="changeReview"
      aria-label="助手修改对照"
      data-file={edit.path}
    >
      <div className="reviewHead">
        <FileDiff />
        <select
          aria-label="查看修改的文件"
          title={edit.path}
          value={index}
          onChange={(e) => select(Number(e.target.value))}
        >
          {files.map((f, i) => (
            <option value={i} key={f.path}>
              {files.length > 1 ? i + 1 + " / " + files.length + "　" : ""}
              {f.path}
            </option>
          ))}
        </select>
        {changes.length > 1 && (
          <div className="reviewJumps">
            <small>
              {at + 1} / {changes.length}
            </small>
            <button
              title="上一处修改"
              aria-label="上一处修改"
              onClick={() => move(-1)}
            >
              <ChevronUp />
            </button>
            <button
              title="下一处修改"
              aria-label="下一处修改"
              onClick={() => move(1)}
            >
              <ChevronDown />
            </button>
          </div>
        )}
        <button
          title="返回原稿，保留建议"
          aria-label="返回原稿，保留建议"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <div className="editorPane diffEditor" ref={holder} />
      <div className="reviewLegend">
        <span>− 原文</span>
        <span>+ 新文</span>
        <small>
          {edit.before === null ? "新建文件" : "只读对照"} · 尚未应用
        </small>
      </div>
    </div>
  );
}
