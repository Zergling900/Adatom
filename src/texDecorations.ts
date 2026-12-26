import {
  EditorState,
  StateField,
  StateEffect,
  Transaction,
} from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { scanTeX, citationSpans, type Span } from "./texScan";

export const hideChinese = StateEffect.define<boolean>();
const protectedChange = StateEffect.define<boolean>();
function decorations(source: string, hidden: boolean) {
  const { clean, comments } = scanTeX(source);
  const spans = hidden ? comments : [];
  const atomic = Decoration.set(
    spans.map(({ from, to }) =>
      Decoration.replace({ inclusive: false }).range(from, to),
    ),
  );
  const marks = citationSpans(clean)
    .filter((m) => m.key !== "*")
    .map(({ from, to, key }) =>
      Decoration.mark({
        class: "texCitation",
        attributes: { "data-tex-cite": key, title: "核查引用 · " + key },
      }).range(from, to),
    );
  return {
    spans,
    hidden,
    atomic,
    visual: atomic.update({ add: marks, sort: true }),
  };
}
function touches(spans: Span[], from: number, to: number) {
  return spans.some((s) => from < s.to && to > s.from);
}
export const texField = StateField.define<ReturnType<typeof decorations>>({
  create: (state) => decorations(state.doc.toString(), false),
  update(value, tr) {
    let hidden = value.hidden;
    for (const effect of tr.effects)
      if (effect.is(hideChinese)) hidden = effect.value;
    if (!tr.docChanged && value.hidden === hidden) return value;
    const after = decorations(tr.newDoc.toString(), hidden);
    if (hidden && tr.docChanged) {
      let insertedHidden = false;
      tr.changes.iterChangedRanges((_a, _b, from, to) => {
        if (to > from && touches(after.spans, from, to)) insertedHidden = true;
      });
      // Never swallow a new comment while the user is still composing it.
      if (insertedHidden) return decorations(tr.newDoc.toString(), false);
    }
    return after;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (v) => v.visual),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
  ],
});
export function texDecorations(
  cite: (key: string) => void,
  reveal: (blocked: boolean) => void,
) {
  return [
    texField,
    EditorState.transactionFilter.of((tr) => {
      const state = tr.startState.field(texField);
      if (!state.spans.length) return tr;
      let blocked = false;
      tr.changes.iterChangedRanges((a, b) => {
        // The newline just after an inline comment is not hidden. Removing it
        // would silently turn the following line of prose into a comment.
        const atEnd = state.spans.some(
          (s) => a === s.to && tr.startState.doc.sliceString(a - 1, a) !== "\n",
        );
        if (atEnd || touches(state.spans, a, b)) blocked = true;
      });
      if (blocked)
        return {
          effects: [hideChinese.of(false), protectedChange.of(true)],
          annotations: Transaction.addToHistory.of(false),
        };
      // A keyboard selection, search or jump should always expose the
      // original text before the next copy, cut, translation or chat action.
      if (
        !tr.docChanged &&
        tr.selection?.ranges.some((r) => touches(state.spans, r.from, r.to))
      )
        return [
          tr,
          { effects: [hideChinese.of(false), protectedChange.of(false)] },
        ];
      return tr;
    }),
    EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) {
        if (
          tr.docChanged &&
          tr.startState.field(texField).hidden &&
          !tr.state.field(texField).hidden
        )
          reveal(false);
        for (const effect of tr.effects)
          if (effect.is(protectedChange)) reveal(effect.value);
      }
    }),
    EditorView.domEventHandlers({
      click(e) {
        if (
          e.button !== 0 ||
          e.shiftKey ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.detail > 1 ||
          !(e.target instanceof Element)
        )
          return false;
        const key = e.target
          .closest("[data-tex-cite]")
          ?.getAttribute("data-tex-cite");
        if (!key || !window.getSelection()?.isCollapsed) return false;
        cite(key);
        return true;
      },
    }),
  ];
}
export function setChineseHidden(view: EditorView, hidden: boolean) {
  const before = view.state.field(texField, false);
  if (!before || before.hidden === hidden) return;
  const changes = view.state.update({
    effects: hideChinese.of(hidden),
    annotations: Transaction.addToHistory.of(false),
  });
  const after = changes.state.field(texField);
  const hit = after.spans.find((s) =>
    changes.state.selection.ranges.some(
      (range) => range.from < s.to && range.to > s.from,
    ),
  );
  view.dispatch(changes);
  if (hit) {
    const anchor =
      changes.state.doc.sliceString(hit.to - 1, hit.to) === "\n"
        ? hit.to
        : hit.from;
    view.dispatch({
      selection: { anchor },
      annotations: Transaction.addToHistory.of(false),
    });
  }
}
