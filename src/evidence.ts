import {
  compact,
  hashOf,
  intent,
  selectRows,
  validCiteKey,
  yearLabel,
  type Article,
  type Row,
  type Intent,
  type Mark,
  type Note,
  type Summary,
  type Rect,
} from "./model.ts";

import { observationLabel } from "./observations.ts";
type Entry = Intent | Mark | Note | Summary;
export interface Evidence {
  row: Row<Entry>;
  paper: Article;
  label: string;
  text: string;
  detail: string;
  project: string;
  section: string;
  manuscript: string;
  hash?: string;
  page?: number;
  rects?: Rect[];
  references: { page: number; excerpt: string }[];
  search: string;
}
export type KindFilter =
  "all" | "pending" | "cited" | "mark" | "note" | "summary" | "data";

export function evidenceFor(rows: Row[]) {
  const papers = new Map(selectRows(rows, "paper").map((p) => [p.doc, p]));
  const out: Evidence[] = [];
  for (const r of rows) {
    const d = r.data;
    if (
      d.deleted ||
      !(
        d.kind === "intent" ||
        d.kind === "mark" ||
        d.kind === "note" ||
        d.kind === "summary"
      )
    )
      continue;
    const paper = papers.get(d.paper);
    if (!paper) continue;
    const label =
      d.kind === "intent"
        ? d.cited
          ? "已引用"
          : "待引用"
        : d.kind === "note"
          ? "个人笔记"
          : d.kind === "mark"
            ? d.style === "underline"
              ? "划线"
              : "高亮"
            : "AI 摘要 · 待核对";
    const text = d.text || "";
    const project = d.kind === "intent" ? d.project : "";
    const manuscript = d.kind === "intent" ? d.manuscript : "";
    const section = d.kind === "intent" ? d.section : "";
    const detail =
      d.kind === "intent"
        ? [
            d.purpose,
            d.figure,
            d.comment,
            ...(d.observations || []).map(observationLabel),
          ]
            .filter(Boolean)
            .join(" · ")
        : d.kind === "mark"
          ? d.comment
          : d.kind === "summary"
            ? [d.model, d.version].join(" ")
            : "";
    const hash =
      d.kind === "mark"
        ? hashOf(paper.data, d)
        : d.kind === "note"
          ? undefined
          : d.hash;
    const page = "page" in d ? d.page : undefined;
    const rects = "rects" in d ? d.rects : undefined;
    const references = d.kind === "summary" ? d.evidence || [] : [];
    const search = compact(
      [
        label,
        text,
        project,
        section,
        manuscript,
        detail,
        paper.data.title,
        paper.data.citeKey,
        paper.data.authors.join(" "),
        paper.data.year,
        paper.data.doi,
      ].join(" "),
    );
    out.push({
      row: r as Row<Entry>,
      paper,
      label,
      text,
      project,
      section,
      manuscript,
      detail,
      hash,
      page,
      rects,
      references,
      search,
    });
  }
  return out.sort(
    (a, b) =>
      b.row.created - a.row.created || a.row.doc.localeCompare(b.row.doc),
  );
}

export function filterEvidence(
  items: Evidence[],
  kind: KindFilter,
  project: string,
  query: string,
) {
  const terms = compact(query).trim().split(" ");
  return items.filter((item) => {
    const d = item.row.data;
    if (project && item.project !== project) return false;
    if (kind === "all") {
      if (d.kind === "summary") return false;
    } else if (kind === "data") {
      if (d.kind !== "intent" || !d.observations?.length) return false;
    } else if (kind === "pending" || kind === "cited") {
      if (d.kind !== "intent" || d.cited !== (kind === "cited")) return false;
    } else if (d.kind !== kind) return false;
    return terms.every((t) => item.search.includes(t));
  });
}

export function markIntent(e: Evidence) {
  if (e.row.data.kind !== "mark") throw Error("请选择一条批注");
  return {
    ...intent(e.paper.doc, {
      page: e.page,
      hash: e.hash,
      text: e.text,
      rects: e.rects,
    }),
    comment: e.row.data.comment,
  };
}

export function citationCommand(items: Evidence[]) {
  const keys = new Map<string, string>();
  for (const { paper } of items) {
    const k = paper.data.citeKey;
    if (!validCiteKey(k)) throw Error("请先在文献库中修正引用键");
    if (keys.has(k) && keys.get(k) !== paper.doc)
      throw Error("多篇文献使用同一引用键，请先修改书目");
    keys.set(k, paper.doc);
  }
  if (!keys.size) throw Error("没有可引用的文献");
  return "\\cite{" + [...keys.keys()].join(",") + "}";
}

// Escape external and user text as table cells, never as executable Markdown.
const cell = (v: string) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\|\x60*_[\]~!$])/g, "\\$1")
    .replace(/[\r\n]+/g, "<br>");
export function evidenceMarkdown(items: Evidence[]) {
  const row = (values: string[]) => "| " + values.map(cell).join(" | ") + " |";
  const lines = [
    "# 证据表",
    "",
    row([
      "文献",
      "引用键",
      "来源",
      "项目与章节",
      "原文或笔记",
      "用途与备注",
      "页码",
      "附件指纹",
    ]),
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const e of items) {
    const p = e.paper.data;
    const title = [p.title, yearLabel(p), p.doi].filter(Boolean).join("\n");
    const page = e.page
      ? String(e.page)
      : e.references.map((q) => q.page).join("、");
    lines.push(
      row([
        title,
        p.citeKey,
        e.label,
        [e.project, e.manuscript, e.section].filter(Boolean).join(" / "),
        e.text,
        e.detail,
        page,
        e.hash || "",
      ]),
    );
  }
  if (items.some((e) => e.row.data.kind === "summary"))
    lines.push("", "AI 摘要须与原文逐项核对。页码仅指向相应页面。");
  return lines.join("\n") + "\n";
}
