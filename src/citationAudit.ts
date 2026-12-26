import { scanTeX, citationSpans } from "./texScan.ts";
import { importCitations } from "./citations.ts";
import { doi, type Article, type Paper } from "./model.ts";
import {
  dependencies,
  parent,
  resolveFile,
  texFile,
  type Content,
} from "./project.ts";

export type Occurrence = { path: string; line: number };
export type Reference = { key: string; path: string; paper?: Paper };
export type Sources = {
  seen: Map<string, string>;
  uses: Map<string, Occurrence[]>;
  bib: Map<string, Reference[]>;
  warnings: string[];
  generated?: string;
};
export type MatchReason =
  | "key"
  | "doi"
  | "title"
  | "ambiguous"
  | "missing"
  | "external"
  | "unreadable"
  | "wildcard";
export type Match = {
  reason: MatchReason;
  articles: Article[];
  entries: Reference[];
};
export const labels: Record<MatchReason, string> = {
  key: "库内引用键",
  doi: "DOI 一致",
  title: "题名和年份一致",
  ambiguous: "匹配有歧义",
  missing: "未找到书目",
  external: "仅项目书目",
  unreadable: "书目待检查",
  wildcard: "全部书目",
};
function append<T>(m: Map<string, T[]>, key: string, v: T) {
  const list = m.get(key);
  if (list) list.push(v);
  else m.set(key, [v]);
}
function identity(p: Paper) {
  const normalized = p.title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[{}\s]/g, "");
  return p.year.trim() && normalized.length >= 8
    ? normalized + "\0" + p.year.trim()
    : "";
}
// The source cite key is authoritative even if a formatter normalizes it.
// Parse records independently: a missing title cannot hide other entries.
export function readBib(path: string, source: string, used: Set<string>) {
  const headers = [
    ...source.matchAll(/^[ \t]*@([a-z][\w-]*)\s*[{(]\s*([^,\s]+)\s*,/gim),
  ];
  const entries: Reference[] = [];
  for (const [i, m] of headers.entries()) {
    if (!used.has(m[2]) || /^(?:comment|preamble|string)$/i.test(m[1]))
      continue;
    const ref: Reference = { key: m[2], path };
    try {
      const item = source.slice(m.index, headers[i + 1]?.index).trim();
      const list = importCitations(item);
      if (list.length === 1) ref.paper = list[0];
    } catch {
      /* Preserve the key but never guess an attachment. */
    }
    entries.push(ref);
  }
  return entries;
}
export function matcher(papers: Article[], bib: Sources["bib"]) {
  const byKey = new Map<string, Article[]>(),
    byDoi = new Map<string, Article[]>(),
    byTitle = new Map<string, Article[]>();
  for (const a of papers) {
    if (a.data.deleted) continue;
    const d = doi(a.data.doi),
      title = identity(a.data);
    if (a.data.citeKey) append(byKey, a.data.citeKey, a);
    if (d) append(byDoi, d, a);
    if (title) append(byTitle, title, a);
  }
  return (key: string): Match => {
    const entries = bib.get(key) || [],
      direct = byKey.get(key) || [];
    const pick = (reason: MatchReason, articles: Article[] = []): Match => ({
      reason,
      articles,
      entries,
    });
    if (key === "*") return pick("wildcard");
    if (entries.length > 1 || direct.length > 1)
      return pick("ambiguous", direct);
    if (!entries.length)
      return direct.length ? pick("key", direct) : pick("missing");
    const p = entries[0].paper;
    if (!p) return pick("unreadable");
    const d = doi(p.doi),
      sameDoi = d ? byDoi.get(d) || [] : [],
      titles = byTitle.get(identity(p)) || [];
    const candidates = sameDoi.length
      ? sameDoi
      : titles.filter((a) => !d || !doi(a.data.doi) || doi(a.data.doi) === d);
    if (
      candidates.length > 1 ||
      (direct.length &&
        (!candidates.length || candidates[0].doc !== direct[0].doc))
    )
      return pick("ambiguous", Array.from(new Set([...direct, ...candidates])));
    if (!candidates.length) return pick("external");
    return pick(sameDoi.length ? "doi" : "title", candidates);
  };
}

// Follow only plain TeX inputs and declared bibliographies. No TeX engine,
// shell, network requests, or recursive scan of an unrelated research tree.
export async function auditSources(
  entry: string,
  active: string,
  read: (path: string) => Promise<Content | undefined>,
) {
  const result: Sources = {
    seen: new Map(),
    uses: new Map(),
    bib: new Map(),
    warnings: [],
  };
  const todo = new Set([entry, active].filter((p) => p && texFile(p)));
  const root = entry || active;
  let size = 0,
    attempts = 0;
  for (const path of todo) {
    if (++attempts > 256) {
      result.warnings.push("文件过多，仅核查前 256 份");
      break;
    }
    try {
      const file = await read(path);
      if (!file) {
        // The build populates references.bib in the temporary directory
        // when it is missing. A present but unreadable file is still an error.
        if (path === parent(root) + "references.bib") {
          result.generated = path;
          continue;
        }
        throw Error("文件不存在");
      }
      size += file.size;
      if (size > 32 * 1024 * 1024) {
        result.warnings.push("核查总量超过 32 MiB，结果不完整");
        break;
      }
      if (file.truncated) throw Error("文件只读入了一部分");
      result.seen.set(path, file.text);
      if (!texFile(path)) continue;
      const clean = scanTeX(file.text).clean;
      let line = 1,
        offset = 0;
      for (const span of citationSpans(clean)) {
        while (offset < span.from) if (clean[offset++] === "\n") line++;
        append(result.uses, span.key, { path, line });
      }
      for (const dep of dependencies(file.text, clean)) {
        if (dep.kind !== "tex" && dep.kind !== "bib") continue;
        const name =
          dep.name + (/\.(tex|ltx|bib)$/i.test(dep.name) ? "" : dep.extension);
        try {
          const target = resolveFile(root, name);
          if (dep.kind === "tex" ? texFile(target) : /\.bib$/i.test(target))
            todo.add(target);
        } catch {
          result.warnings.push("已跳过项目范围外的文件引用");
        }
      }
    } catch {
      result.warnings.push(path + " 读取失败或磁盘有变化");
    }
  }
  const used = new Set(result.uses.keys());
  for (const [path, text] of result.seen) {
    if (!/\.bib$/i.test(path)) continue;
    for (const e of readBib(path, text, used)) append(result.bib, e.key, e);
  }
  return result;
}
