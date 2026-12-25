import { Cite, plugins, type CSL, type CSLType } from "@citation-js/core";
import "@citation-js/plugin-bibtex";
import "@citation-js/plugin-csl";
import "@citation-js/plugin-ris";
import { blank, doi, type Paper } from "./model.ts";

plugins.config.get("@bibtex").format.useIdAsLabel = true;
plugins.config.get("@bibtex").format.asciiOnly = false;
export const formats = {
  bibtex: "BibTeX",
  biblatex: "BibLaTeX",
  ris: "RIS",
  json: "CSL JSON",
  apa: "APA",
  vancouver: "Vancouver",
  harvard1: "Harvard",
};
export type Format = keyof typeof formats;
export function toCSL(p: Paper): CSL {
  const type = p.type as CSLType;
  const author = p.authors.map((a) => {
    const [family, ...given] = a.split(",");
    return given.length
      ? { family: family.trim(), given: given.join(",").trim() }
      : { literal: a };
  });
  return {
    id: p.citeKey,
    "citation-key": p.citeKey,
    type,
    title: p.title,
    author,
    issued: p.year ? { "date-parts": [[p.year]] } : undefined,
    "container-title": p.journal || undefined,
    page: p.pages || undefined,
    volume: p.volume || undefined,
    issue: p.issue || undefined,
    DOI: p.doi || undefined,
    URL: p.url || undefined,
    publisher: p.publisher || undefined,
    abstract: p.abstract || undefined,
  };
}
export function formatPapers(papers: Paper[], format: Format) {
  const used = new Set<string>();
  const data = papers.map((p) => {
    const c = toCSL(p);
    if (!p.citeKey || used.has(p.citeKey))
      throw Error("请先修正重复或空白的引用键 " + p.citeKey);
    used.add(p.citeKey);
    return c;
  });
  if (format === "json") return JSON.stringify(data, null, 2);
  const cite = new Cite(data);
  if (format === "bibtex" || format === "biblatex" || format === "ris")
    return String(cite.format(format));
  return String(
    cite.format("bibliography", {
      style: format,
      format: "text",
      lang: "en-US",
    }),
  );
}
export function fromCSL(c: CSL): Paper {
  const p = blank();
  p.type = c.type || p.type;
  p.title = String(c.title || "").trim();
  if (!p.title) throw Error("文献缺少题名");
  p.authors = (c.author || [])
    .map((a) => a.literal || [a.family, a.given].filter(Boolean).join(", "))
    .filter(Boolean);
  p.year = String(c.issued?.["date-parts"]?.[0]?.[0] || "");
  p.doi = doi(c.DOI || "");
  p.journal = String(c["container-title"] || "");
  p.volume = String(c.volume || "");
  p.issue = String(c.issue || "");
  p.pages = String(c.page || "");
  p.abstract = String(c.abstract || "");
  p.publisher = String(c.publisher || "");
  p.url = String(c.URL || "");
  const key = String(c["citation-key"] || c.id || "");
  if (/^[a-zA-Z0-9][a-zA-Z0-9_.:+-]{0,99}$/.test(key)) p.citeKey = key;
  return p;
}
export function importCitations(text: string) {
  const trimmed = text.trim();
  if (!/^(?:@|TY\s+-|\[|\{)/.test(trimmed))
    throw Error("请选择 BibTeX、RIS 或 CSL JSON");
  const parsed = /^[\[{]/.test(trimmed) ? JSON.parse(trimmed) : trimmed;
  return (new Cite(parsed).data as CSL[]).map(fromCSL);
}
export function fromCrossref(input: Record<string, unknown>) {
  const first = (key: string) =>
    Array.isArray(input[key]) ? String(input[key][0] || "") : "";
  const clean = (s: string) =>
    s
      .replace(/<[^>]*>/g, "")
      .replace(/&amp;/g, "&")
      .trim();
  const p = fromCSL({
    ...(input as CSL),
    title: clean(first("title")),
    "container-title": first("container-title"),
    abstract: clean(String(input.abstract || "")),
  });
  p.type =
    (
      {
        "journal-article": "article-journal",
        "proceedings-article": "paper-conference",
        "book-chapter": "chapter",
        "posted-content": "article",
      } as Record<string, string>
    )[String(input.type)] || "article-journal";
  return p;
}
