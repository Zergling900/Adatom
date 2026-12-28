// @vitest-environment jsdom
import { it, expect } from "vitest";
import { Text } from "@codemirror/state";
import { formulaAt, mathRanges, mathBody } from "../src/formulaHover";

it("distinguishes inline and display math, with UTF-16 offsets and escaped dollars", async () => {
  const src =
    "👩‍🔬 中文 \\$10，$a+b$ 和 \\(x^2\\) 以及 $$\\frac{a}{b}$$ 和 \\[z\\]";
  const rows = mathRanges(src);
  expect(rows.map((r) => src.slice(r.start, r.end))).toEqual([
    "a+b",
    "x^2",
    "\\frac{a}{b}",
    "z",
  ]);
  expect(rows.map((r) => r.display)).toEqual([false, false, true, true]);
  const doc = Text.of([src]);
  expect(await formulaAt(doc, 1)).toBeNull();
  const range = rows[1];
  const tip = await formulaAt(doc, range.to, -1);
  expect(tip?.pos).toBe(range.from);
  const dom = tip!.create(null as never).dom;
  expect(dom.querySelector(".katex")).toBeTruthy();
  expect(dom.querySelector(".katex-error")).toBeNull();
  expect(await formulaAt(doc, range.to, 1)).toBeNull();
});
it("multiline align stays aligned, while comments, labels and literal examples stay out", async () => {
  const src =
    "% $comment$\n\\verb|$inline$| \\begin{verbatim}$ignored$\\end{verbatim}\n\\begin{align*}\nf&=a\\\\\n% 中文注释\n g&=b\\label{eq:b}\\nonumber\n\\end{align*}";
  const rows = mathRanges(src);
  expect(rows).toHaveLength(1);
  const r = rows[0];
  const tex = mathBody(src.slice(r.start, r.end), r.env);
  expect(tex).toContain("a\\\\");
  expect(tex).toContain("\\begin{aligned}");
  expect(tex).not.toMatch(/中文|eq:b|nonumber/);
  const tip = await formulaAt(Text.of(src.split("\n")), r.start + 2);
  expect(
    tip!.create(null as never).dom.querySelector(".katex-display .mtable"),
  ).toBeTruthy();
});
it("leaves unfinished expressions alone and never injects HTML or follows links", async () => {
  expect(mathRanges("$unfinished")).toHaveLength(0);
  const x = await formulaAt(Text.of(["$\\unknownFormula{<img>}$"]), 2);
  expect(x!.create(null as never).dom.classList.contains("unrendered")).toBe(
    true,
  );
  const href = await formulaAt(
    Text.of(["$\\href{https://example.invalid}{x}$"]),
    3,
  );
  expect(
    href!.create(null as never).dom.querySelector("a,img,script"),
  ).toBeNull();
});
