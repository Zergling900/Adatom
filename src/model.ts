import { invoke } from "@tauri-apps/api/core";

export type Status = "unread" | "reading" | "done";
export const states = { unread: "未读", reading: "在读", done: "已读" };
export interface FileInfo {
  name: string;
  hash: string;
  size: number;
  source?: string;
  previousHash?: string;
  localName?: string;
  relinked?: boolean;
}
type Base = { deleted?: boolean; source?: string };
export interface Paper extends Base {
  kind: "paper";
  title: string;
  authors: string[];
  journal: string;
  year: string;
  doi: string;
  abstract: string;
  titleZh?: string;
  abstractZh?: string;
  zhSource?: string;
  zhModel?: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
  url: string;
  type: string;
  citeKey: string;
  tags: string[];
  collections: string[];
  files: FileInfo[];
  added: string;
  status: Status;
  starred?: boolean;
  localOnly?: boolean;
}
export type Rect = [number, number, number, number];
export interface Clip {
  page: number;
  hash: string;
  text: string;
  rects: Rect[];
}
export type Mark = Base &
  Clip & {
    kind: "mark";
    paper: string;
    style: "highlight" | "underline";
    color: string;
    comment: string;
    attachment?: string;
  };
export type Note = Base & { kind: "note"; paper: string; text: string };
export type Observation = {
  id: string;
  quantity: string;
  value: string;
  unit: string;
  uncertainty: string;
  origin: "reported" | "estimated" | "calculated";
  method: string;
  conditions: string;
  runId: string;
};
export type Intent = Base &
  Partial<Clip> & {
    kind: "intent";
    paper: string;
    project: string;
    manuscript: string;
    section: string;
    purpose: string;
    figure: string;
    comment: string;
    cited: boolean;
    observations?: Observation[];
  };
export type Summary = Base & {
  kind: "summary";
  paper: string;
  hash: string;
  scope: "full" | "abstract";
  sourceVersion: string;
  model: string;
  version: string;
  inputHash: string;
  templateHash: string;
  evidence?: { page: number; excerpt: string }[];
  unverifiedPages?: number[];
  pageCount?: number;
  emptyPages?: number[];
  parts?: number;
  text: string;
};
export type Vector = Base & {
  kind: "vector";
  paper: string;
  source: string;
  sourceVersion: string;
  summaryHash: string;
  language: string;
  model: string;
  version: string;
  dimension: number;
  dtype: "float32";
  metric: "cosine";
  normalization: "l2";
  values: number[];
};
export type Subscription = Base & {
  kind: "subscription";
  provider: string;
  query: string;
  author: string;
  journal: string;
  feed: string;
  days: number;
  project: string;
};
export type Candidate = Base & {
  kind: "candidate";
  localOnly?: boolean;
  provider: string;
  entry: Pick<
    Paper,
    | "title"
    | "authors"
    | "doi"
    | "journal"
    | "year"
    | "abstract"
    | "url"
    | "type"
  > &
    Partial<
      Pick<Paper, "publisher" | "volume" | "pages" | "issue" | "localOnly">
    >;
  project: string;
  state: "new" | "ignored" | "saved";
  score: number;
  reason: string;
  explanation?: string;
  explanationModel?: string;
  valueReview?: {
    priority: boolean;
    why: string;
    check: string;
    basis: "title" | "abstract";
    model: string;
  };
  reminder?: "keep" | "dismissed";
  remindAfter?: number;
  discovered: number;
};
export type Manuscript = Base & {
  kind: "manuscript";
  title: string;
  project: string;
  template: string;
  engine: "pdflatex" | "xelatex";
  tex: string;
  sources?: Record<string, string>;
  private?: boolean;
};
export type Item =
  | Manuscript
  | Subscription
  | Candidate
  | Paper
  | Note
  | Intent
  | Mark
  | Summary
  | Vector;
export interface Row<T extends Item = Item> {
  doc: string;
  rev: string;
  device: string;
  created: number;
  parents: string[];
  data: T;
}
export type Article = Row<Paper>;
export type Edit = { doc: string; parents: string[]; data: Item };
export interface Progress {
  hash: string;
  page: number;
  zoom: number;
  position: number;
  lastRead: number;
}
export interface Snapshot {
  personalSync?: import("./personalSync").Flags;
  appleTranslation?: boolean;
  folder?: string;
  idleMinutes: number;
  lastSync?: import("./Sync").Report;
  revisions: Row[];
  library: string;
  device: string;
  available: string[];
  indexed: string[];
  pinned: string[];
  downloaded?: string[];
  pending: number;
  progress: Progress[];
}
export type Hit = { hash: string; page: number; text: string; ocr?: boolean };
export type Notice = (text: string, error?: boolean) => void;
export type Editor = {
  save: (edits: Edit[], message?: string) => Promise<Row[]>;
  notice: Notice;
  refresh: () => Promise<void>;
};
export const api = <T = unknown>(op: string, params: object = {}) =>
  invoke<T>("library", { action: { op, ...params } });
export const create = (data: Item): Edit => ({
  doc: crypto.randomUUID(),
  parents: [],
  data,
});
export const change = <T extends Item>(
  row: Row<T>,
  patch: Partial<T>,
): Edit => ({
  doc: row.doc,
  parents: [row.rev],
  data: { ...row.data, ...patch },
});
export const blank = (): Paper => ({
  kind: "paper",
  title: "",
  authors: [],
  year: "",
  journal: "",
  doi: "",
  abstract: "",
  volume: "",
  issue: "",
  pages: "",
  publisher: "",
  url: "",
  type: "article-journal",
  citeKey: "adatom" + crypto.randomUUID().slice(0, 8),
  files: [],
  collections: [],
  tags: [],
  status: "unread",
  added: new Date().toISOString(),
});
export const intent = (paper: string, clip?: Partial<Clip>): Intent => ({
  kind: "intent",
  paper,
  project: "",
  manuscript: "",
  section: "",
  purpose: "",
  figure: "",
  comment: "",
  cited: false,
  ...clip,
});
export const split = (s: string) =>
  Array.from(
    new Set(
      s
        .split(/[;；\n]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  );
export const doi = (s: string) =>
  s
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .trim()
    .toLowerCase();
export const compact = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
export function visibleRows(revisions: Row[]) {
  const map = new Map<string, Row>();
  for (const r of revisions) {
    const old = map.get(r.doc);
    if (!old || old.rev < r.rev) map.set(r.doc, r);
  }
  return Array.from(map.values());
}
export function selectRows<K extends Item["kind"]>(
  rows: Row[],
  kind: K,
): Row<Extract<Item, { kind: K }>>[] {
  return rows.filter((r) => r.data.kind === kind && !r.data.deleted) as Row<
    Extract<Item, { kind: K }>
  >[];
}
export const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const yearLabel = (p: Pick<Paper, "authors" | "year">) =>
  (p.authors[0]?.split(",")[0] || "未署名") +
  (p.authors.length > 1 ? " 等" : "") +
  (p.year ? " · " + p.year : "");
export const fileFor = (p: Paper, available: string[]) =>
  p.files.find((f) => available.includes(f.hash));
export const hashOf = (p: Paper, m: Mark) =>
  m.hash ||
  p.files.findLast((f) => m.attachment && f.source === m.attachment)?.hash ||
  "";
export function collectionPaths(p: Paper) {
  const result = new Set<string>();
  for (const path of p.collections) {
    const parts = path.split(" / ");
    parts.forEach((_, i) => result.add(parts.slice(0, i + 1).join(" / ")));
  }
  return [...result];
}
export function attachedText(d: Item) {
  switch (d.kind) {
    case "note":
    case "summary":
      return d.text;
    case "mark":
      return [d.text, d.comment].join(" ");
    case "intent":
      return [
        d.project,
        d.manuscript,
        d.section,
        d.purpose,
        d.figure,
        d.text,
        d.comment,
      ].join(" ");
    default:
      return "";
  }
}
export function searchText(paper: Paper, aux: string[]) {
  const p = paper;
  return compact(
    [
      p.title,
      p.titleZh,
      p.abstractZh,
      p.authors.join(" "),
      p.year,
      p.journal,
      p.publisher,
      p.doi,
      p.abstract,
      p.citeKey,
      ...p.tags,
      ...p.collections,
      ...aux,
    ].join("\n"),
  );
}
export function normalizeQuery(query: string) {
  return compact(query).trim().split(" ").filter(Boolean);
}
// A single policy for the editor, CSL import and the two TeX serializers.
export function validCiteKey(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.:+-]{0,1023}$/.test(value);
}
export function compareDuplicateKeys(rows: Article[]) {
  const seen = new Map<string, string>(),
    dups = new Set<string>();
  for (const { doc, data: p } of rows) {
    const keys = [p.doi && doi(p.doi), ...p.files.map((f) => f.hash)].filter(
      Boolean,
    );
    for (const key of keys) {
      const found = seen.get(key);
      if (found && found !== doc) {
        dups.add(doc);
        dups.add(found);
      } else seen.set(key, doc);
    }
  }
  return dups;
}
export async function copyText(s: string) {
  try {
    await navigator.clipboard.writeText(s);
  } catch {
    const t = document.createElement("textarea");
    t.value = s;
    document.body.append(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    if (!ok) throw Error("复制失败，请手动选择文字");
  }
}
