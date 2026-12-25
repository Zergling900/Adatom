import type { Manuscript, Article } from "./model.ts";
import { formatPapers } from "./citations.ts";

export const templates = {
  article: "英文论文",
  ctex: "中文论文 · XeLaTeX",
  aps: "物理期刊 · REVTeX 4.2",
  ieee: "IEEE 双栏",
  biblatex: "BibLaTeX · numeric",
};
export type Template = keyof typeof templates;

// Minimal working examples. No publisher artwork or paid template files.
export function draft(
  template: Template,
  title: string,
  project: string,
): Manuscript {
  const zh = template === "ctex",
    bib = template === "biblatex",
    aps = template === "aps";
  const cls = {
    article: "{article}",
    ctex: "[UTF8,fontset=fandol]{ctexart}",
    ieee: "[journal]{IEEEtran}",
    aps: "[aps,prb,reprint]{revtex4-2}",
    biblatex: "{article}",
  }[template];
  const opening = zh ? "研究题目" : "Manuscript title";
  const tex = [
    "\\documentclass" + cls,
    ...(bib
      ? [
          "\\usepackage[backend=bibtex,style=numeric]{biblatex}",
          "\\addbibresource{references.bib}",
        ]
      : []),
    "\\usepackage{amsmath,graphicx}",
    ...(aps ? ["\\begin{document}"] : []),
    "\\title{" + opening + "}",
    "\\author{" + (zh ? "作者" : "Author") + "}",
    ...(aps
      ? ["\\affiliation{Research institute}"]
      : ["\\begin{document}", "\\maketitle"]),
    "\\begin{abstract}",
    zh
      ? "在这里写下研究问题、方法和主要发现。"
      : "State the question, method and principal finding.",
    "\\end{abstract}",
    ...(aps ? ["\\maketitle"] : []),
    "",
    "\\section{" + (zh ? "引言" : "Introduction") + "}",
    zh ? "在此开始写作。" : "Start your manuscript here.",
    "",
    "\\section{" + (zh ? "方法" : "Methods") + "}",
    "",
    "\\section{" + (zh ? "结果与讨论" : "Results and discussion") + "}",
    "",
    "\\section{" + (zh ? "结论" : "Conclusions") + "}",
    "",
    ...(bib
      ? ["\\printbibliography"]
      : [
          ...(aps
            ? []
            : [
                "\\bibliographystyle{" +
                  (template === "ieee" ? "IEEEtran" : "plain") +
                  "}",
              ]),
          "\\bibliography{references}",
        ]),
    "\\end{document}",
    "",
  ].join("\n");
  return {
    kind: "manuscript",
    title: title.trim() || "未命名稿件",
    project: project.trim(),
    template,
    engine: zh ? "xelatex" : "pdflatex",
    tex,
    private: true,
  };
}

export function cleanTeX(tex: string) {
  // Preserve line offsets for the outline and skip escaped percent signs.
  return tex
    .replace(
      /\\begin\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?\\end\{\1\}/g,
      (v) => v.replace(/[^\n]/g, " "),
    )
    .replace(/\\verb\*?([^\w\s]).*?\1/g, (v) => " ".repeat(v.length))
    .replace(/(\\.)|%[^\n]*/g, (v, escaped) =>
      escaped ? v : " ".repeat(v.length),
    );
}
export function outline(tex: string) {
  const clean = cleanTeX(tex);
  return Array.from(
    clean.matchAll(
      /\\(chapter|section|subsection|subsubsection)\*?(?:\[[^\]]*\])?\s*\{([^{}\n]*)\}/g,
    ),
    (m) => ({
      title: m[2],
      level: m[1],
      line: clean.slice(0, m.index).split("\n").length,
    }),
  );
}
export function citeKeys(tex: string) {
  const citations = new Set<string>();
  const text = cleanTeX(tex);
  for (const match of text.matchAll(
    /\\(?:[aA]uto|[tT]ext|[pP]aren|[sS]mart|super|no|[fF]ull|[fF]oot|[fF]ootfull)?[cC]ite(?:p|t|author|year|yearpar|alp|alt|num)?\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]+)\}/g,
  ))
    for (const key of match[1].split(","))
      if (key.trim()) citations.add(key.trim());
  return [...citations];
}
export function bibliography(tex: string, papers: Article[]) {
  const keys = citeKeys(tex);
  const byKey = new Map<string, Article[]>();
  for (const a of papers) {
    const k = a.data.citeKey;
    byKey.set(k, [...(byKey.get(k) || []), a]);
  }
  const missing = keys.filter((k) => !byKey.has(k)),
    ambiguous = keys.filter((k) => (byKey.get(k)?.length || 0) > 1);
  const refs = keys.flatMap((k) =>
    byKey.get(k)?.length === 1 ? byKey.get(k)! : [],
  );
  const incomplete = refs.filter(
    ({ data: p }) =>
      !p.title.trim() ||
      !p.authors.length ||
      !p.year ||
      (!p.journal && p.type === "article-journal"),
  );
  return { keys, refs, missing, ambiguous, incomplete };
}

export type Project = {
  tex: string;
  bib: string;
  engine: Manuscript["engine"];
  files: Record<string, string>;
  linked: Record<string, { id: string; path: string }>;
};
export function bibKeys(text: string) {
  return new Set(
    Array.from(
      text.matchAll(/^\s*@[a-z]+\s*[{(]\s*([^,\s]+)\s*,/gim),
      (m) => m[1],
    ),
  );
}
export function prepare(
  m: Manuscript,
  papers: Article[],
  biblio: string[] = [],
  linked: Project["linked"] = {},
): Project {
  const files = { ...m.sources };
  const all = [
    m.tex,
    ...Object.entries(files)
      .filter(([name]) => /\.(?:tex|ltx)$/i.test(name))
      .map(([, v]) => v),
  ].join("\n");
  const already = new Set(
    biblio.flatMap((name) => [...bibKeys(files[name] || "")]),
  );
  const { refs, missing, ambiguous } = bibliography(all, papers);
  if (missing.includes("*") && !already.size)
    throw Error("仅导出明确引用的条目，请将通配符替换为引用键");
  const absent = missing.filter((k) => k !== "*" && !already.has(k));
  if (absent.length) throw Error("找不到引用键 " + absent.join("、"));
  const multiple = ambiguous.filter((k) => !already.has(k));
  if (multiple.length) throw Error("引用键重复 " + multiple.join("、"));
  const latex = /\\usepackage(?:\[[^\]]*\])?\{biblatex\}/.test(cleanTeX(m.tex));
  const generated = formatPapers(
    refs
      .filter((a) => !already.has(a.data.citeKey))
      .map((a) => ({ ...a.data, abstract: "" })),
    latex ? "biblatex" : "bibtex",
  );
  const target = biblio.includes("references.bib")
    ? "references.bib"
    : biblio[0] || "references.bib";
  if (generated)
    files[target] = [files[target], generated].filter(Boolean).join("\n\n");
  const bib = files["references.bib"] || "";
  delete files["references.bib"];
  return { tex: m.tex, bib, engine: m.engine, files, linked };
}
export type Build = {
  id: string;
  warnings: string[];
  project: Project;
  map: Record<string, string>;
  originals: Record<string, string>;
  stamps: Record<string, string>;
};
export function unchanged(prev: Project, next: Project) {
  return (
    prev.tex === next.tex &&
    prev.bib === next.bib &&
    prev.engine === next.engine &&
    JSON.stringify(prev.files) === JSON.stringify(next.files) &&
    JSON.stringify(prev.linked) === JSON.stringify(next.linked)
  );
}
