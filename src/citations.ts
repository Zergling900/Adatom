import { Cite, plugins, type CSL, type CSLType } from "@citation-js/core";
import "@citation-js/plugin-bibtex";
import "@citation-js/plugin-csl";
import "@citation-js/plugin-ris";
import { blank, doi, validCiteKey, type Paper } from "./model.ts";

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
    if (!given.length) return { literal: a };
    const suffix = given.length > 1 ? given.shift()?.trim() : undefined;
    return {
      family: family.trim(),
      given: given.join(",").trim(),
      ...(suffix ? { suffix } : {}),
    };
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
// Citation.js' ASCII conversion strips CJK names and its label formatter
// normalizes punctuation. Preserve UTF-8 and exact, validated cite keys.
function texText(s: string) {
  return (
    s
      .replace(
        /[\\{}#$%&_~^]/g,
        (ch) =>
          (
            ({
              "\\": "\\textbackslash{}",
              "{": "\\textbraceleft{}",
              "}": "\\textbraceright{}",
              "~": "\\textasciitilde{}",
              "^": "\\textasciicircum{}",
            }) as Record<string, string>
          )[ch] || "\\" + ch,
      )
      .replace(/[\u0000-\u001f]/g, " ")
      // In a plain metadata field TeX otherwise turns these into quotes or dashes.
      .replace(/-{2,}|\x60{2,}|'{2,}/g, (seq) => [...seq].join("{}"))
  );
}
function bibRecord(p: Paper, format: "bibtex" | "biblatex") {
  if (!validCiteKey(p.citeKey)) throw Error("请检查引用键 " + p.citeKey);
  const q = { ...p, authors: p.authors.map(texText) };
  for (const k of [
    "title",
    "journal",
    "abstract",
    "pages",
    "volume",
    "issue",
    "publisher",
    "year",
  ] as const)
    q[k] =
      k === "pages"
        ? texText(p[k] || "").replaceAll("-{}-", "--")
        : texText(p[k] || "");
  for (const k of ["url", "doi"] as const)
    q[k] = (p[k] || "").replace(/[\\{}\s]/g, encodeURIComponent);
  const raw = String(new Cite([toCSL(q)]).format(format)).replace(
    /^(@[\w-]+\{)[^,]*,/,
    (_, start: string) => start + p.citeKey + ",",
  );
  const extra: string[] = [];
  if (q.abstract && !/^\s*abstract\s*=/im.test(raw))
    extra.push("abstract = {" + q.abstract + "}");
  // Both preprints and published journal articles otherwise map to @article.
  // entrysubtype is ignored by classic styles and is read back as CSL genre.
  if (p.type === "article") extra.push("entrysubtype = {preprint}");
  if (p.type === "webpage" && format === "bibtex") {
    extra.push("entrysubtype = {webpage}");
    if (q.journal && !/^\s*journal\s*=/im.test(raw))
      extra.push("journal = {" + q.journal + "}");
  }
  return extra.length
    ? raw.replace(/,\s*\}\s*$/, () => ",\n\t" + extra.join(",\n\t") + ",\n}\n")
    : raw;
}

// Use full IDs and a single physical line per RIS field. Raw metadata must
// never introduce ER or TY tags, even when abstracts contain line breaks.
function risRecord(p: Paper) {
  const type: Record<string, string> = {
    "article-journal": "JOUR",
    "paper-conference": "CPAPER",
    chapter: "CHAP",
    book: "BOOK",
    article: "UNPB",
    webpage: "ELEC",
    report: "RPRT",
    thesis: "THES",
  };
  const lines: string[] = [];
  function add(k: string, v: string) {
    const value = (v || "").replace(/[\u0000-\u001f\s]+/g, " ").trim();
    if (value) lines.push(k + "  - " + value);
  }
  add("TY", type[p.type] || "GEN");
  add("ID", p.citeKey);
  add("TI", p.title);
  for (const name of p.authors) add("AU", name);
  add("PY", p.year);
  add("T2", p.journal);
  add("VL", p.volume);
  add("IS", p.issue);
  const range = /^(\w+)\s*[-–—]\s*(\w+)$/.exec(p.pages);
  add("SP", range ? range[1] : p.pages);
  if (range) add("EP", range[2]);
  add("PB", p.publisher);
  add("DO", p.doi);
  add("UR", p.url);
  add("AB", p.abstract);
  lines.push("ER  - ");
  return lines.join("\r\n");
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
  if (format === "bibtex" || format === "biblatex")
    return papers.map((p) => bibRecord(p, format)).join("\n");
  if (format === "ris") return papers.map(risRecord).join("\r\n\r\n") + "\r\n";
  const cite = new Cite(data);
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
  if (c.type === "article-journal" && c.genre === "preprint")
    p.type = "article";
  if (c.type === "document" && c.genre === "webpage") p.type = "webpage";
  p.title = String(c.title || "").trim();
  if (!p.title) throw Error("文献缺少题名");
  p.authors = (c.author || [])
    .map((a) => {
      if (a.literal) return a.literal;
      const family = [a["non-dropping-particle"], a.family]
        .filter(Boolean)
        .join(" ");
      const given = [a.given, a["dropping-particle"]].filter(Boolean).join(" ");
      return [family, a.suffix, given].filter(Boolean).join(", ");
    })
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
  if (validCiteKey(key)) p.citeKey = key;
  return p;
}
export function importCitations(text: string) {
  const trimmed = text.trim();
  if (!/^(?:@|TY\s+-|\[|\{)/.test(trimmed))
    throw Error("请选择 BibTeX、RIS 或 CSL JSON");
  const parsed = /^[\[{]/.test(trimmed) ? JSON.parse(trimmed) : trimmed;
  // The automatic BibLaTeX detector accepts at most 100 label characters.
  // The actual parser can read longer, already existing keys unmodified.
  const cite = trimmed.startsWith("@")
    ? new Cite(parsed, {
        forceType: "@biblatex/text",
        generateGraph: false,
        maxChainLength: 10,
        strict: true,
        target: "@csl/list+object",
      })
    : new Cite(parsed);
  const papers = (cite.data as CSL[]).map(fromCSL);
  if (/^TY\s+-/.test(trimmed)) {
    // RIS types differ in whether Citation.js maps T2/PB/AB to CSL.
    // Keep original text for fields explicitly present in the source.
    const entries = trimmed.split(/(?=^TY\s+-)/m);
    if (entries.length !== papers.length)
      throw Error("RIS 条目数量不一致，请检查文件");
    entries.forEach((entry, i) => {
      const fields = new Map<string, string>();
      let prev = "";
      for (const line of entry.split(/\r?\n/)) {
        const field = /^([A-Z][A-Z0-9])\s{2}-\s?(.*)$/.exec(line);
        if (field) {
          prev = field[1];
          fields.set(prev, field[2].trim());
        } else if (prev && line.trim()) {
          fields.set(prev, fields.get(prev) + " " + line.trim());
        }
      }
      const p = papers[i];
      p.publisher = fields.get("PB") || p.publisher;
      p.journal =
        fields.get("JF") || fields.get("JO") || fields.get("T2") || p.journal;
      p.abstract = fields.get("AB") || fields.get("N2") || p.abstract;
      p.url = fields.get("UR") || p.url;
      const key = fields.get("ID");
      if (key && validCiteKey(key)) p.citeKey = key;
      if (fields.get("TY") === "UNPB") p.type = "article";
    });
  }
  return papers;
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
