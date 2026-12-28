import { cleanTeX, prepare, type Project } from "./writing.ts";
import type { Article, Manuscript } from "./model.ts";

export type EntryKind =
  "dir" | "text" | "data" | "image" | "sheet" | "pdf" | "other";
export type Entry = {
  path: string;
  kind: EntryKind;
  size: number;
  stamp?: string;
  lazy?: boolean;
};
export type Listing = {
  id: string;
  title: string;
  projectKey?: string;
  agentKey?: string | null;
  resumeUnavailable?: boolean;
  lazy?: boolean;
  entries: Entry[];
  skipped: number;
  limited: boolean;
};
export type Content = {
  text: string;
  size: number;
  truncated: boolean;
  etag?: string | null;
};
export type FileEdit = { path: string; before: string | null; after: string };
export const fileName = (s: string) => s.split("/").at(-1) || "";
export const parent = (s: string) => s.slice(0, s.lastIndexOf("/") + 1);
export const texFile = (s: string) => /\.(?:tex|ltx)$/i.test(s);
export const bytes = (s: string) => new TextEncoder().encode(s).length;
export const byName = (a: string, b: string) =>
  a.localeCompare(b, "zh", { numeric: true, sensitivity: "base" });

export function checkPath(name: string, writing = true) {
  const parts = name.split("/");
  if (
    bytes(name) > 900 ||
    parts.length > 24 ||
    parts.some(
      (s) =>
        !s ||
        bytes(s) > 240 ||
        /^[. ]|[ .]$|[\\:*?"<>|\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(
          s,
        ) ||
        /^(?:aux|prn|nul|con|conin\$|conout\$|(?:com|lpt)\d|credentials|passwords|secrets|token|private_key|id_rsa|id_ed25519|node_modules|target|__pycache__|sync-key-v1|zotero)\s*(?:\.|$)/i.test(
          s,
        ) ||
        /(?:^|\.)(?:db3?|sqlite3?|pem|key|p12|age|sealed|env|kdbx)(?:\.|$)/i.test(
          s,
        ),
    )
  )
    throw Error(
      "请使用项目内的普通相对路径，不能使用隐藏目录、链接或特殊文件名",
    );
  if (writing && !/\.(?:tex|ltx|bib|md|txt)$/i.test(name))
    throw Error("可新建或编辑 .tex、.ltx、.bib、.md 与 .txt 文件");
  return name;
}
export function defaultEntry(entries: Entry[]) {
  return (
    entries
      .filter((e) => e.kind === "text" && texFile(e.path))
      .map((e) => e.path)
      .sort(
        (a, b) =>
          Number(!/^main\.(?:tex|ltx)$/i.test(fileName(a))) -
            Number(!/^main\.(?:tex|ltx)$/i.test(fileName(b))) ||
          a.split("/").length - b.split("/").length ||
          byName(a, b),
      )[0] || ""
  );
}
export function validateBatch(
  edits: FileEdit[],
  entries: Entry[],
  get: (path: string) => string | undefined,
) {
  if (!edits.length || edits.length > 256)
    throw Error("每次修改 1 到 256 个文件");
  const normalize = (s: string) => s.normalize("NFC").toLowerCase();
  const existing = new Map(entries.map((e) => [normalize(e.path), e]));
  const seen = new Set<string>();
  let size = 0;
  for (const edit of edits) {
    const key = normalize(checkPath(edit.path)),
      e = existing.get(key);
    if (seen.has(key)) throw Error("同一次修改中有重名文件 · " + edit.path);
    seen.add(key);
    if (
      edit.before === null
        ? !!e
        : !e ||
          e.kind !== "text" ||
          e.path !== edit.path ||
          edit.before !== get(edit.path)
    )
      throw Error("文件已改变或重名，请重新生成修改 · " + edit.path);
    const n = bytes(edit.after);
    size += n;
    if (n > 2 * 1024 * 1024 || edit.after.includes("\0"))
      throw Error("每个文件最多 2 MiB 纯文本");
  }
  for (const key of seen) {
    const parts = key.split("/");
    while (parts.pop() && parts.length) {
      const p = parts.join("/");
      if (seen.has(p) || (existing.has(p) && existing.get(p)?.kind !== "dir"))
        throw Error("文件与目录同名 · " + p);
    }
  }
  if (size > 16 * 1024 * 1024) throw Error("每批修改不能超过 16 MiB");
}

// Mask nested macro arguments. Match whole commands, never text inside
// comments, verbatim examples, \newcommand definitions or nested environments.
function topLevel(tex: string) {
  const masked = cleanTeX(tex),
    chars = masked.split("");
  let depth = 0,
    nested = 0;
  const env = /\\(begin|end)\s*\{([^{}]+)\}|\\.|[{}]/g;
  let previous = 0;
  for (const m of masked.matchAll(env)) {
    const pos = m.index!;
    if (depth || nested) chars.fill(" ", previous, pos);
    if (m[1] && m[2] !== "document" && !depth)
      nested = Math.max(0, nested + (m[1] === "begin" ? 1 : -1));
    if (m[0] === "{") depth++;
    if (m[0] === "}") depth = Math.max(0, depth - 1);
    if ((nested || depth) && m[0].startsWith("\\"))
      chars.fill(" ", pos, pos + m[0].length);
    previous = pos + m[0].length;
  }
  if (depth || nested) throw Error("存在未闭合的花括号或环境，请先检查正文");
  return chars.join("");
}
function chapterSlug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 46)
    .replace(/-$/, "");
}
export function splitChapters(
  entry: string,
  tex: string,
  existing: string[],
): FileEdit[] {
  checkPath(entry);
  if (!texFile(entry)) throw Error("请选择主 TeX 文件");
  const clean = topLevel(tex);
  const body = clean.match(/\\begin\s*\{[^{}]*\}/);
  const documentStart = cleanTeX(tex).match(/\\begin\s*\{document\}/);
  const from =
    documentStart?.index !== undefined
      ? documentStart.index + documentStart[0].length
      : (body?.index ?? 0);
  const end = cleanTeX(tex).indexOf("\\end{document}", from);
  const area = clean.slice(from, end < 0 ? undefined : end);
  const level = /\\chapter\*?\s*(?:\[[^\]]*\]\s*)?\{/.test(area)
    ? "chapter"
    : "section";
  const heads = Array.from(
    area.matchAll(/\\(chapter|section)\*?\s*(?:\[[^\]]*\]\s*)?\{/g),
  ).filter((m) => m[1] === level);
  if (!heads.length)
    throw Error(
      "未找到可拆分的 chapter 或 section。已有分章时可直接打开对应文件",
    );
  if (heads.length > 128) throw Error("一次最多拆分 128 章");
  const edits: FileEdit[] = [],
    names = new Set(existing.map((p) => p.normalize("NFC").toLowerCase()));
  let next = "",
    cursor = 0;
  for (const [i, match] of heads.entries()) {
    const start = from + match.index!;
    const bound = from + (heads[i + 1]?.index ?? area.length);
    const stop = clean
      .slice(start, bound)
      .search(
        /\\(?:bibliographystyle|bibliography|printbibliography|appendix|backmatter|part|end\s*\{document\})(?![a-zA-Z])/,
      );
    const until = stop < 0 ? bound : start + stop;
    const snippet = tex.slice(start, until);
    const title = snippet.slice(match[0].length).split(/[}\n]/)[0];
    const slug = chapterSlug(title);
    const stem =
      "chapters/" + String(i + 1).padStart(2, "0") + (slug ? "-" + slug : "");
    let relative = stem + ".tex",
      suffix = 2;
    while (names.has((parent(entry) + relative).normalize("NFC").toLowerCase()))
      relative = stem + "-" + suffix++ + ".tex";
    const path = parent(entry) + relative;
    names.add(path.toLowerCase());
    edits.push({ path, before: null, after: snippet });
    next += tex.slice(cursor, start) + "\\input{" + relative + "}\n";
    cursor = until;
  }
  return [
    ...edits,
    { path: entry, before: tex, after: next + tex.slice(cursor) },
  ];
}
export function splitDraft(m: Manuscript): Manuscript {
  const edits = splitChapters("main.tex", m.tex, Object.keys(m.sources || {}));
  return {
    ...m,
    tex: edits.at(-1)!.after,
    sources: {
      ...m.sources,
      ...Object.fromEntries(edits.slice(0, -1).map((e) => [e.path, e.after])),
    },
  };
}

export function resolveFile(root: string, relative: string) {
  if (!relative || /^(?:\/|\\|~|[A-Za-z]:)/.test(relative))
    throw Error("文件必须位于项目文件夹内 · " + relative);
  const parts = parent(root).split("/").filter(Boolean);
  for (const part of relative.split("/")) {
    if (part === ".") continue;
    if (part === "..") {
      if (!parts.pop()) throw Error("引用超出项目文件夹 · " + relative);
    } else parts.push(part);
  }
  return checkPath(parts.join("/"), false);
}
export type Sources = {
  loadParent?: (dir: string) => Promise<Entry[]>;
  entry: string;
  engine: Manuscript["engine"];
  entries: Entry[];
  id?: string;
  read: (name: string) => Promise<Content>;
};
export type Bundle = {
  project: Project;
  map: Record<string, string>;
  originals: Record<string, string>;
  stamps: Record<string, string>;
};
type Dep = {
  start: number;
  end: number;
  name: string;
  kind: "tex" | "bib" | "image" | "package" | "table";
  extension: string;
};
export function dependencies(text: string, clean = cleanTeX(text)) {
  const result: Dep[] = [];
  for (const m of clean.matchAll(
    /\\(input|include|bibliography|addbibresource|includegraphics\*?|documentclass|usepackage|RequirePackage|bibliographystyle|pgfplotstableread|csvreader|addplot\+?\s*(?:\[[^\]]*\])?\s*table)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g,
  )) {
    const cmd = m[1],
      args = m[2];
    const kind: Dep["kind"] = /^(input|include)$/.test(cmd)
      ? "tex"
      : /^(bibliography|addbibresource)$/.test(cmd)
        ? "bib"
        : /^includegraphics/.test(cmd)
          ? "image"
          : /^(pgfplotstableread|csvreader|addplot)/.test(cmd)
            ? "table"
            : "package";
    const extension =
      kind === "bib"
        ? ".bib"
        : kind === "tex"
          ? ".tex"
          : kind !== "package"
            ? ""
            : cmd === "documentclass"
              ? ".cls"
              : cmd === "bibliographystyle"
                ? ".bst"
                : ".sty";
    let offset = m.index! + m[0].lastIndexOf("{") + 1;
    for (const arg of kind === "bib" || kind === "package"
      ? args.split(",")
      : [args]) {
      const name = arg.trim(),
        start = offset + arg.indexOf(name);
      offset += arg.length + 1;
      if (!name || name.includes("\\") || name.includes("#")) continue;
      result.push({ start, end: start + name.length, name, kind, extension });
    }
  }
  return result;
}

// All source paths are workspace-relative. TeX resolves input from the
// entry's directory. Map parent-directory resources to a private build alias
// instead of relaxing openin_any or exposing the original folder to TeX.
export async function assemble(
  source: Sources,
  papers: Article[],
): Promise<Bundle> {
  const { entry, entries, engine, id, read } = source;
  if (!entry || !texFile(entry)) throw Error("请先选择主 TeX 文件");
  const index = new Map(entries.map((e) => [e.path, e]));
  const loadedDirs = new Set([parent(entry).slice(0, -1)]);
  const files: Record<string, string> = Object.create(null);
  const linked: Project["linked"] = Object.create(null);
  const map: Record<string, string> = { "main.tex": entry },
    originals: Record<string, string> = Object.create(null),
    stamps: Record<string, string> = {};
  const aliases = new Map([[entry, "main.tex"]]),
    processing = new Set<string>();
  const biblio: string[] = [];
  let total = 0;
  const alias = (name: string) => {
    const previous = aliases.get(name);
    if (previous) return previous;
    const local = name.startsWith(parent(entry))
      ? name.slice(parent(entry).length)
      : "adatom-shared/" + name;
    if (Object.hasOwn(map, local) || ["main.pdf", "README.md"].includes(local))
      throw Error("排版文件名冲突 · " + name);
    aliases.set(name, local);
    map[local] = name;
    return local;
  };
  async function visit(path: string): Promise<void> {
    if (processing.has(path))
      throw Error("循环引用 · " + [...processing, path].join(" → "));
    const key = alias(path);
    if (Object.hasOwn(files, key) || Object.hasOwn(linked, key)) return;
    if (aliases.size > 257 || processing.size > 32)
      throw Error("排版文件数量或嵌套层数超过限制");
    const e = index.get(path);
    if (!e) throw Error("没有找到文件 · " + path);
    stamps[path] = e.stamp || "";
    if (e.kind === "image" || e.kind === "pdf") {
      if (!id || !/\.(png|jpe?g|pdf)$/i.test(path))
        throw Error("排版仅支持 PNG、JPEG 和 PDF 插图");
      linked[key] = { path, id };
      return;
    }
    const content = await read(path);
    if (content.truncated)
      throw Error("排版需要完整文件，当前仅有预览 · " + path);
    total += bytes(content.text);
    if (total > 32 * 1024 * 1024) throw Error("排版输入总量超过 32 MiB");
    let text = content.text;
    originals[path] = text;
    processing.add(path);
    if (/\.(?:tex|ltx|sty|cls|tikz|pgf|def)$/i.test(path)) {
      const replacements: { start: number; end: number; value: string }[] = [];
      for (const dep of dependencies(text)) {
        const { kind, name, extension } = dep;
        let target = resolveFile(entry, name);
        const suffixes =
          kind === "image"
            ? ["", ".pdf", ".png", ".jpg", ".jpeg"]
            : ["", extension];
        const dir = parent(target).slice(0, -1);
        if (
          dir &&
          source.loadParent &&
          !suffixes.some((ext) => index.has(target + ext)) &&
          !loadedDirs.has(dir)
        ) {
          loadedDirs.add(dir);
          for (const file of await source.loadParent(dir))
            index.set(file.path, file);
        }
        const wanted = suffixes
          .map((ext) => target + ext)
          .find((p) => index.has(p) && index.get(p)?.kind !== "dir");
        if (!wanted) {
          if (kind === "package") continue;
          if (
            kind === "bib" &&
            [
              parent(entry) + "references",
              parent(entry) + "references.bib",
            ].includes(target)
          ) {
            biblio.push("references.bib");
            continue;
          }
          throw Error("没有找到引用的文件 · " + name + "（来自 " + path + "）");
        }
        target = wanted;
        const local = alias(target);
        if (kind === "bib") biblio.push(local);
        if (
          kind === "tex" &&
          !texFile(target) &&
          !/\.(?:tikz|pgf|txt|def)$/i.test(target)
        )
          throw Error("不支持的输入文件 · " + target);
        if (kind === "table" && !/\.(?:dat|csv|tsv|txt|table)$/i.test(target))
          throw Error("不支持的数据引用 · " + target);
        await visit(target);
        let value = local;
        if (extension && local.endsWith(extension) && !name.endsWith(extension))
          value = local.slice(0, -extension.length);
        if (value !== name) replacements.push({ ...dep, value });
      }
      for (const { start, end, value } of replacements.reverse())
        text = text.slice(0, start) + value + text.slice(end);
    }
    processing.delete(path);
    files[key] = text;
  }
  await visit(entry);
  const tex = files["main.tex"];
  delete files["main.tex"];
  const project = prepare(
    {
      kind: "manuscript",
      title: "",
      template: "article",
      project: "",
      tex,
      engine,
      sources: files,
    },
    papers,
    biblio,
    linked,
  );
  return { project, map, originals, stamps };
}
