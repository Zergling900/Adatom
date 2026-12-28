import { hoverTooltip, type Tooltip } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import { scanTeX } from "./texScan";
import "katex/dist/katex.min.css";

type MathRange = {
  from: number;
  to: number;
  start: number;
  end: number;
  display: boolean;
  env?: string;
};
const maxLength = 12000;
// Match the original UTF-16 indices. Escaped $, literal blocks and ordinary
// comments are never delimiters, including in passages with CJK text.
export function mathRanges(source: string) {
  const { clean } = scanTeX(source);
  const tokens =
    /\\\$|\\[()[\]]|\${1,2}|\\(begin|end)\s*\{(math|displaymath|equation\*?|align\*?|alignat\*?|gather\*?|multline\*?|flalign\*?)\}/g;
  const ranges: MathRange[] = [];
  let opening:
    | {
        from: number;
        start: number;
        close: string;
        env?: string;
        display: boolean;
      }
    | undefined;
  for (const match of clean.matchAll(tokens)) {
    const [delimiter, kind, env] = match,
      at = match.index;
    if (delimiter === "\\$") continue;
    if (
      opening &&
      (at - opening.start > maxLength ||
        (!opening.display && /\n\s*\n/.test(clean.slice(opening.start, at))))
    )
      opening = undefined;
    const close = kind === "end" ? "end:" + env : delimiter;
    if (opening && opening.close === close) {
      if (at > opening.start)
        ranges.push({ ...opening, end: at, to: at + delimiter.length });
      opening = undefined;
    } else if (
      kind === "begin" ||
      delimiter === "\\[" ||
      delimiter === "\\(" ||
      delimiter === "$" ||
      delimiter === "$$"
    ) {
      opening = {
        from: at,
        start: at + delimiter.length,
        close: kind
          ? "end:" + env
          : delimiter === "\\["
            ? "\\]"
            : delimiter === "\\("
              ? "\\)"
              : delimiter,
        env,
        display: env
          ? env !== "math"
          : delimiter === "$$" || delimiter === "\\[",
      };
    }
  }
  return ranges;
}
export function mathBody(text: string, env?: string) {
  const body = scanTeX(text, true)
    .clean.replace(/\\label\s*\{[^{}\n]*\}|\\(?:notag|nonumber)\b/g, "")
    .trim();
  if (!body) return "";
  if (env && /^(alignat)/.test(env))
    return "\\begin{alignedat}" + body + "\\end{alignedat}";
  if (env && /^(align|flalign)/.test(env))
    return "\\begin{aligned}" + body + "\\end{aligned}";
  if (env && /^(gather|multline)/.test(env))
    return "\\begin{gathered}" + body + "\\end{gathered}";
  return body;
}
const cache = new WeakMap<Text, MathRange[]>();
export async function formulaAt(
  doc: Text,
  pos: number,
  side: 1 | -1 = 1,
): Promise<Tooltip | null> {
  let ranges = cache.get(doc);
  if (!ranges) {
    ranges = mathRanges(doc.toString());
    cache.set(doc, ranges);
  }
  const at = pos - (side < 0 ? 1 : 0);
  let lo = 0,
    hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid].to <= at) lo = mid + 1;
    else hi = mid;
  }
  const range = ranges[lo]?.from <= at ? ranges[lo] : undefined;
  if (!range) return null;
  const tex = mathBody(doc.sliceString(range.start, range.end), range.env);
  if (!tex) return null;
  const katex = await import("katex");
  return {
    pos: range.from,
    end: range.to,
    above: true,
    create() {
      const dom = document.createElement("div");
      dom.className = "formulaPopover";
      dom.setAttribute("role", "tooltip");
      dom.setAttribute("aria-label", "公式预览");
      try {
        katex.default.render(tex, dom, {
          displayMode: range.display,
          throwOnError: true,
          trust: false,
          strict: "ignore",
          maxExpand: 500,
          maxSize: 20,
        });
      } catch {
        dom.textContent = "此公式含未识别的命令或语法，请查看排版结果。";
        dom.classList.add("unrendered");
      }
      return { dom };
    },
  };
}
export const formulaHover = hoverTooltip(
  (view, pos, side) => {
    if (!view.state.selection.main.empty || view.composing) return null;
    return formulaAt(view.state.doc, pos, side);
  },
  { hoverTime: 330, hideOnChange: true },
);
