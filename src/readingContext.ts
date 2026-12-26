import type { Article, Clip } from "./model.ts";
import type { Attachment } from "./ProjectData.tsx";
import type { Frame } from "./assistantPlan.ts";

export type OpenPDF = {
  hash: string;
  page: number;
  total: number;
  read: (page: number) => Promise<{ text: string; ocr: boolean }>;
  search: (query: string, skip: number[]) => Promise<number[]>;
};
export type Reading = {
  paper?: Article;
  hash?: string;
  pdf?: OpenPDF;
  clip?: Clip;
};
export type ReadingHost = Reading & {
  target: HTMLElement | null;
  focus?: number;
  close: () => void;
  research: () => void;
  edit: () => void;
};
export function readingFrame(key: string, papers: Article[]): Frame {
  // Never snapshot a background manuscript, its folder, cursor or undo buffer.
  return {
    reading: true,
    key,
    papers,
    folder: false,
    active: "",
    entry: "",
    project: "",
    entries: [],
    permitted: new Set(),
    snapshots: new Map(),
    sent: new Map(),
  };
}

export function mayRead(
  a?: Article,
): a is Article & { data: { localOnly: false } } {
  return !!a?.rev && a.data.localOnly === false && !a.data.deleted;
}
export function currentSelection({ clip, hash, pdf }: Reading) {
  if (
    hash &&
    pdf?.hash === hash &&
    clip?.hash === hash &&
    clip.page === pdf.page &&
    clip.text.trim()
  )
    return clip;
}
export function readingName(r: Reading) {
  if (!r.hash) return "书目与摘要";
  if (!r.pdf || r.pdf.hash !== r.hash) return "等待 PDF";
  return (
    (currentSelection(r) ? "选段" : "当前页") + " · 第 " + r.pdf.page + " 页"
  );
}

function attachment(a: Article, label: string, text: string): Attachment {
  if (!mayRead(a)) throw Error("当前文献未授权外发");
  return {
    name: a.data.citeKey + " · " + label,
    text,
    source: { doc: a.doc, rev: a.rev },
  };
}

export function paperClip(a: Article): Attachment {
  return {
    name: a.data.citeKey + " · " + a.data.title,
    source: { doc: a.doc, rev: a.rev },
    localOnly: !mayRead(a),
    text: [
      a.data.citeKey,
      a.data.title,
      a.data.authors.join(", "),
      a.data.year,
      a.data.doi,
      a.data.abstract,
    ].join("\n"),
  };
}

function openPages({ paper, hash, pdf }: Reading) {
  if (
    !mayRead(paper) ||
    !hash ||
    !paper.data.files.some((f) => f.hash === hash)
  )
    throw Error("当前 PDF 不属于已授权文献");
  if (pdf?.hash !== hash)
    throw Error("请等待当前 PDF 加载完成，或选择不附原文");
  return { paper, pdf };
}
export async function matchingPages(r: Reading, query: string, seen: number[]) {
  const { pdf } = openPages(r);
  const found = await pdf.search(query, seen);
  if (!found.length)
    throw Error(
      "在本篇其余已索引页面中没有找到「" +
        query +
        "」。可换用原文关键词或指定页码。",
    );
  return found;
}
export async function readPages(
  r: Reading,
  requested: number[],
  seen: number[],
  query?: string,
) {
  const { paper, pdf } = openPages(r);
  if (
    !requested.length ||
    requested.length > 3 ||
    new Set(requested).size !== requested.length ||
    requested.some(
      (n) =>
        !Number.isSafeInteger(n) || n < 1 || n > pdf.total || seen.includes(n),
    )
  )
    throw Error("一次只能补读当前 PDF 中 1 到 3 个未读页码");
  const clips: Attachment[] = [];
  for (const page of requested) {
    const { text, ocr } = await pdf.read(page);
    if (!text.trim())
      throw Error("第 " + page + " 页没有可提取的文字。可先在本机识别扫描页。");
    const label =
      "第 " +
      page +
      " 页" +
      (ocr ? " · OCR" : "") +
      (query ? " · 命中「" + query + "」" : "");
    const clip = attachment(paper, label, text);
    if (query) {
      const lower = text.toLowerCase();
      const at = query
        .toLowerCase()
        .split(/\s+/u)
        .map((word) => lower.indexOf(word))
        .find((i) => i >= 0);
      if (at !== undefined) clip.focus = at;
    }
    clips.push(clip);
  }
  return clips;
}

export async function readCurrent(r: Reading) {
  if (!mayRead(r.paper)) return {};
  if (!r.hash) return { clip: paperClip(r.paper) };
  const { pdf, paper } = openPages(r);
  const selection = currentSelection(r);
  const clip = selection
    ? attachment(paper, readingName(r), selection.text)
    : (await readPages(r, [pdf.page], []))[0];
  return {
    clip,
    pages: {
      current: pdf.page,
      total: pdf.total,
      seen: selection ? [] : [pdf.page],
    },
  };
}
