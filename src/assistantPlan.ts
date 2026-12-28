import {
  checkPath,
  parent,
  splitChapters,
  validateBatch,
  texFile,
  type Entry,
  type FileEdit,
} from "./project.ts";
import { literalTerm, mergeTerms, type Term } from "./personalTerms.ts";
import { draft } from "./writing.ts";
import {
  compact,
  create,
  change,
  type Article,
  type Manuscript,
  type Edit,
} from "./model.ts";
import type { Cursor } from "./TeXEditor.tsx";

export type Provider = "codex" | "agy" | "claude" | "custom";
export type Scope = "auto" | "file" | "tabs" | "project" | "none";
export const views = [
  "files",
  "refs",
  "outline",
  "versions",
  "evidence",
  "semantic",
  "library",
  "settings",
  "add",
  "compile",
  "export",
  "preview",
  "save",
  "new",
] as const;
export type Page = (typeof views)[number];
export type Operation =
  | import("./attachedFile.ts").FileRequest
  | { op: "read"; path: string }
  | { op: "readPage"; page: number }
  | { op: "searchPages"; query: string }
  | ({ op: "term" } & Term)
  | { op: "open"; path: string; line?: number }
  | { op: "create"; path: string; text: string }
  | { op: "replace"; path: string; old: string; text: string }
  | { op: "insert"; text: string }
  | { op: "revise"; index: number; old: string; text: string }
  | { op: "split" }
  | { op: "undo" }
  | { op: "cite"; key: string }
  | { op: "find"; query: string }
  | { op: "show"; view: Page }
  | { op: "paper"; key: string; page?: number }
  | { op: "note" | "intent" | "tag"; key: string; text: string }
  | { op: "status"; key: string; value: "unread" | "reading" | "done" };
export type Reply = { message: string; actions: Operation[] };
export type Frame = {
  reading?: boolean;
  key: string;
  active: string;
  entry: string;
  entries: Entry[];
  cursor?: Cursor;
  // Full source stays in this in-memory snapshot for stale edit detection.
  // Only bounded, visible excerpts become part of the model request.
  snapshots: Map<string, string>;
  sent: Map<string, string>;
  permitted: Set<string>;
  project: string;
  undo?: object;
  folder: boolean;
  papers: Article[];
};
export type Plan = {
  message: string;
  edits: FileEdit[];
  actions: Operation[];
  draft?: Manuscript;
  library: Edit[];
  terms?: Term[];
  labels: string[];
  manual: boolean;
};
function object(v: unknown): asserts v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("无法识别操作格式");
}
function fields(x: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(x).some((k) => !allowed.includes(k)))
    throw Error("操作含未授权字段");
}
function string(v: unknown, limit = 24000, empty = false) {
  if (
    typeof v !== "string" ||
    v.length > limit ||
    (!empty && !v.trim()) ||
    v.includes("\0")
  )
    throw Error("操作参数缺失、过长或格式错误");
  return v;
}
function line(v: unknown) {
  if (v === undefined) return;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1 || v > 2000000)
    throw Error("无效行号或页码");
  return v;
}
function parseOp(v: unknown): Operation {
  object(v);
  const op = string(v.op, 30);
  const only = (...keys: string[]) => fields(v, ["op", ...keys]);
  const key = () => string(v.key, 240);
  const path = (write = false) => checkPath(string(v.path, 900), write);
  switch (op) {
    case "open":
      only("path", "line");
      return { op, path: path(), line: line(v.line) };
    case "read":
      only("path");
      return { op, path: path() };
    case "readAttachment": {
      only("path", "part");
      const ref = string(v.path, 48);
      if (!/^attachment:\/\/[0-9a-f]{16}$/.test(ref))
        throw Error("不是当前附件的临时地址。");
      return { op, path: ref, part: line(v.part) ?? 1 };
    }
    case "searchPages": {
      only("query");
      const query = string(v.query, 120).trim();
      if (query.split(/\s+/u).length > 6 || !/[\p{L}\p{N}]/u.test(query))
        throw Error("请用 1 到 6 个文内关键词查找页面");
      return { op, query };
    }
    case "readPage": {
      only("page");
      const page = line(v.page);
      if (!page) throw Error("请指定 PDF 页码");
      return { op, page };
    }
    case "term":
      only("source", "translation");
      return { op, ...literalTerm(v.source, v.translation) };
    case "create":
      only("path", "text");
      return { op, path: path(true), text: string(v.text, 24000, true) };
    case "revise": {
      only("index", "old", "text");
      const index = line(v.index);
      if (!index || index > 24) throw Error("待审建议编号无效");
      return {
        op,
        index,
        old: string(v.old),
        text: string(v.text, 24000, true),
      };
    }
    case "replace":
      only("path", "old", "text");
      return {
        op,
        path: path(true),
        old: string(v.old),
        text: string(v.text, 24000, true),
      };
    case "insert":
      only("text");
      return { op, text: string(v.text) };
    case "split":
      only();
      return { op };
    case "undo":
      only();
      return { op };
    case "cite":
      only("key");
      return { op, key: key() };
    case "show":
      only("view");
      if (views.some((k) => k === v.view)) return { op, view: v.view as Page };
      break;
    case "find":
      only("query");
      return { op, query: string(v.query, 500) };
    case "paper":
      only("key", "page");
      return { op, key: key(), page: line(v.page) };
    case "status":
      only("key", "value");
      if (v.value === "reading" || v.value === "done" || v.value === "unread")
        return { op, key: key(), value: v.value };
      break;
    case "intent":
    case "note":
    case "tag":
      only("key", "text");
      return {
        op,
        key: key(),
        text: string(v.text, op === "tag" ? 60 : 12000),
      };
  }
  throw Error("没有批准这项应用操作 · " + op);
}
// Only a complete structured response can propose a plan. Never interpret
// prose, code samples, Markdown links or text inside a file as an action.
export function decodeAnswer(text: string): Reply {
  const raw = text.trim();
  if (!raw) throw Error("助手没有返回内容");
  if (raw.length > 120000) throw Error("助手回复太长，请缩小任务");
  const json =
    raw.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i)?.[1]?.trim() ?? raw;
  if (!json.startsWith("{")) return { message: raw, actions: [] };
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    throw Error("操作列表不完整，未执行。请缩小任务后重试");
  }
  object(v);
  fields(v, ["message", "actions"]);
  if (!Array.isArray(v.actions) || v.actions.length > 24)
    throw Error("操作列表缺失或过长");
  const actions = v.actions.map(parseOp);
  if (
    actions.some((a) => a.op === "read") &&
    (!actions.every((a) => a.op === "read") || actions.length > 3)
  )
    throw Error("一次只可请求读取 1 到 3 个文件");
  if (
    actions.some((a) => a.op === "readAttachment") &&
    (!actions.every((a) => a.op === "readAttachment") || actions.length > 3)
  )
    throw Error("请单独请求 1 到 3 个附件片段");
  if (actions.some((a) => a.op === "searchPages") && actions.length !== 1)
    throw Error("文内检索请单独请求");
  if (
    actions.some((a) => a.op === "readPage") &&
    (!actions.every((a) => a.op === "readPage") || actions.length > 3)
  )
    throw Error("补读 PDF 请单独请求 1 到 3 页");
  if (
    actions.some((a) => a.op === "term") &&
    (!actions.every((a) => a.op === "term") || actions.length > 8)
  )
    throw Error("术语请单独提交，每次最多 8 条");
  return { message: string(v.message ?? "", 12000, true), actions };
}
export type SuggestedText = { index: number; path: string; text: string };
// Revision targets only the proposed snippets the user has seen. Never send
// or match unshown portions of a local document as part of a suggestion.
export function suggestions(
  actions: Operation[],
  active: string,
): SuggestedText[] {
  return actions.flatMap((a, i) =>
    a.op === "replace" || a.op === "insert" || a.op === "create"
      ? [
          {
            index: i + 1,
            path: a.op === "insert" ? active : a.path,
            text: a.text,
          },
        ]
      : [],
  );
}

export function reviseProposal(
  proposed: Operation[],
  sent: SuggestedText[],
  reply: Reply,
): Reply {
  const actions = proposed.slice();
  for (const op of reply.actions) {
    if (op.op !== "revise") throw Error("请分别修改待审建议与原稿");
    const part = sent.find((s) => s.index === op.index);
    const item = actions[op.index - 1];
    if (
      !part ||
      !part.text.includes(op.old) ||
      !item ||
      !["replace", "create", "insert"].includes(item.op) ||
      !("text" in item)
    )
      throw Error("只能调整本轮附上的待审建议");
    const start = item.text.indexOf(op.old);
    if (start < 0 || item.text.lastIndexOf(op.old) !== start)
      throw Error("待调整的文字有歧义，请指定具体句子");
    actions[op.index - 1] = {
      ...item,
      text:
        item.text.slice(0, start) +
        op.text +
        item.text.slice(start + op.old.length),
    };
  }
  return decodeAnswer(JSON.stringify({ message: reply.message, actions }));
}
function byKey(papers: Article[], key: string) {
  const list = papers.filter((p) => p.data.citeKey === key);
  if (list.length !== 1)
    throw Error(list.length ? "引用键不唯一 · " + key : "未找到文献 · " + key);
  return list[0];
}
export function searchLibrary(papers: Article[], query: string) {
  const q = compact(query).trim();
  return papers
    .filter((a) =>
      compact(
        [
          a.data.title,
          ...a.data.authors,
          ...a.data.tags,
          a.data.doi,
          a.data.citeKey,
          a.data.year,
        ].join(" "),
      ).includes(q),
    )
    .slice(0, 12);
}
// Review potentially consequential changes before applying them. These
// lexical checks catch common accidental number, unit and citation changes;
// they cannot establish semantic or scientific correctness.
export function reviewReasons(before: string, after: string) {
  const checks: [string, RegExp][] = [
    ["数值或正负号", /[+\-−]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+\-]?\d+)?/g],
    [
      "计量单位",
      /(?:^|[^A-Za-z])((?:[fpnumkMGTμµ]?)(?:eV|J|N|Pa|K|Å|nm|pm|m|Hz|s|W|A|mol|V|T|g|rad|deg|°C|bar|atm|%))(?![a-zA-Z])/g,
    ],
    [
      "引用与标签",
      /\\(?:\w*?cite\w*|label|ref|eqref)\*?(?:\[[^\]]*\]){0,2}\{[^}]+\}/gi,
    ],
    [
      "外部文件引用或命令",
      /\\(?:input|include|includegraphics|openin|openout|write|read|usepackage|documentclass|newcommand|catcode)\b[^}\n]*\}?/gi,
    ],
  ];
  const reasons: string[] = [];
  for (const [label, pattern] of checks) {
    const extract = (s: string) =>
      JSON.stringify(Array.from(s.matchAll(pattern), (m) => m[1] || m[0]));
    if (extract(before) !== extract(after)) reasons.push(label);
  }
  if (before.length >= 80 && after.length < before.length * 0.45)
    reasons.push("大段删减");
  return reasons;
}

export function reviewFiles(plan: Plan): FileEdit[] {
  if (!plan.draft) return plan.edits;
  return Object.entries({
    "main.tex": plan.draft.tex,
    ...plan.draft.sources,
  }).map(([path, after]) => ({ path, before: null, after }));
}

// Only a short, single-line edit may bypass the review strip. Compare the
// affected text rather than the size of the surrounding document.
function substantial({ before, after }: FileEdit) {
  if (before === null) return true;
  let start = 0,
    end = 0;
  const n = Math.min(before.length, after.length);
  while (start < n && before[start] === after[start]) start++;
  while (
    end < n - start &&
    before[before.length - end - 1] === after[after.length - end - 1]
  )
    end++;
  const a = before.slice(start, before.length - end),
    b = after.slice(start, after.length - end);
  return (
    Math.max(a.length, b.length) >= 80 ||
    /[\r\n]/.test(a + b) ||
    (a.length >= 28 && a.length >= before.length / 2)
  );
}

export function makePlan(reply: Reply, frame: Frame): Plan {
  const base = frame.folder ? parent(frame.entry || frame.active) : "";
  if (base) {
    const mapped = new Map<string, string>();
    for (const a of reply.actions)
      if (a.op === "create" && !a.path.startsWith(base))
        mapped.set(a.path, checkPath(base + checkPath(a.path)));
    if (mapped.size)
      reply = {
        ...reply,
        actions: reply.actions.map((a) =>
          (a.op === "create" || a.op === "open") && mapped.has(a.path)
            ? { ...a, path: mapped.get(a.path)! }
            : a,
        ),
      };
  }
  const changed = new Map<string, FileEdit>();
  const labels: string[] = [],
    actions: Operation[] = [],
    library: Edit[] = [];
  const terms: Term[] = [];
  const original = (p: string) => {
    const text = frame.snapshots.get(p);
    if (text === undefined || !frame.sent.has(p))
      throw Error("请把需要修改的文件附到对话中 · " + p);
    if (!frame.entries.some((e) => e.path === p && e.kind === "text"))
      throw Error("数据文件只读");
    checkPath(p);
    return text;
  };
  let manual = false,
    proposed: Manuscript | undefined;
  const requireSingle = () => {
    if (reply.actions.length !== 1) throw Error("请单独执行这项操作");
  };
  for (const a of reply.actions) {
    if (
      frame.reading &&
      !(
        ["term", "find", "paper", "note", "intent", "tag", "status"].includes(
          a.op,
        ) ||
        (a.op === "show" &&
          ["evidence", "semantic", "library", "settings", "add"].includes(
            a.view,
          ))
      )
    )
      throw Error("阅读时无法操作后台稿件，请回到写作页继续");
    switch (a.op) {
      case "term":
        terms.push(literalTerm(a.source, a.translation));
        manual = true;
        break;
      case "searchPages":
      case "readPage":
        throw Error("请在阅读器中打开需要补读的 PDF");
      case "revise":
        throw Error("找不到待审的上一版建议");
      case "readAttachment":
      case "read":
        throw Error("读取请求尚未完成");
      case "create": {
        const path = checkPath(a.path);
        if (
          changed.has(path) ||
          frame.entries.some((e) => e.path.toLowerCase() === path.toLowerCase())
        )
          throw Error("不能覆盖同名文件 · " + path);
        changed.set(path, { path, before: null, after: a.text });
        break;
      }
      case "replace": {
        const before = original(a.path),
          text = changed.get(a.path)?.after ?? before;
        const at = text.indexOf(a.old);
        if (
          at === -1 ||
          at !== text.lastIndexOf(a.old) ||
          !frame.sent.get(a.path)!.includes(a.old)
        )
          throw Error(
            "原文必须在已发送内容中出现，且在文件里只有一处 · " + a.path,
          );
        changed.set(a.path, {
          path: a.path,
          before,
          after: text.slice(0, at) + a.text + text.slice(at + a.old.length),
        });
        break;
      }
      case "cite":
      case "insert": {
        const path = frame.active,
          selection = frame.cursor;
        const text = original(path);
        if (
          !selection ||
          selection.path !== path ||
          selection.to > text.length ||
          changed.has(path)
        )
          throw Error("请在可编辑文件中定位光标后重试");
        if (
          a.op === "cite" &&
          (!texFile(path) || !/^[a-zA-Z0-9_.:+/-]+$/.test(a.key))
        )
          throw Error("请使用有效的 TeX 引用键");
        const insert =
          a.op === "cite"
            ? "\\cite{" + byKey(frame.papers, a.key).data.citeKey + "}"
            : a.text;
        if (
          a.op === "insert" &&
          selection.from !== selection.to &&
          !frame.sent
            .get(path)!
            .includes(text.slice(selection.from, selection.to))
        )
          throw Error("选区未完整发送，不能自动覆盖。请缩小选区");
        const start = a.op === "cite" ? selection.to : selection.from;
        changed.set(path, {
          path,
          before: text,
          after: text.slice(0, start) + insert + text.slice(selection.to),
        });
        break;
      }
      case "split": {
        requireSingle();
        for (const e of splitChapters(
          frame.entry,
          original(frame.entry),
          frame.entries.map((e) => e.path),
        ))
          changed.set(e.path, e);
        break;
      }
      case "undo":
        requireSingle();
        if (!frame.undo) throw Error("没有可撤销的批量修改");
        actions.push(a);
        labels.push("撤销上一次批量修改");
        break;
      case "intent":
      case "note":
      case "tag":
      case "status": {
        const paper = byKey(frame.papers, a.key);
        manual = true;
        if (a.op === "note")
          library.push(
            create({ kind: "note", paper: paper.doc, text: a.text }),
          );
        if (a.op === "intent")
          library.push(
            create({
              kind: "intent",
              paper: paper.doc,
              project: frame.project,
              manuscript: frame.entry,
              section: "",
              purpose: a.text,
              figure: "",
              comment: "",
              cited: false,
            }),
          );
        if (a.op === "tag" || a.op === "status") {
          const at = library.findIndex((e) => e.doc === paper.doc);
          const old = at >= 0 ? library[at].data : paper.data;
          if (old.kind !== "paper") throw Error("文献版本异常");
          const edit = change(
            paper,
            a.op === "status"
              ? { ...old, status: a.value }
              : { ...old, tags: [...new Set([...old.tags, a.text])] },
          );
          if (at >= 0) library[at] = edit;
          else library.push(edit);
        }
        const verb = {
          note: "添加笔记",
          intent: "添加待引用",
          tag: "添加标签",
          status: "设置阅读状态",
        }[a.op];
        labels.push(
          verb + " · " + a.key + " · " + (a.op === "status" ? a.value : a.text),
        );
        break;
      }
      case "open": {
        if (
          !frame.entries.some((e) => e.path === a.path && e.kind !== "dir") &&
          !changed.has(a.path)
        )
          throw Error("没有这个项目文件 · " + a.path);
        if (!frame.permitted.has(a.path) && !changed.has(a.path)) manual = true;
        labels.push(
          "打开 " + a.path + (a.line ? " · 第 " + a.line + " 行" : ""),
        );
        actions.push(a);
        break;
      }
      case "find":
        labels.push("检索文献库 · " + a.query);
        actions.push(a);
        break;
      case "paper": {
        const p = byKey(frame.papers, a.key);
        if (a.page && !p.data.files.length) throw Error("此文献没有附件");
        labels.push("打开文献 " + a.key + (a.page ? " · p. " + a.page : ""));
        actions.push(a);
        break;
      }
      case "show": {
        const names: Record<Page, string> = {
          files: "项目文件",
          refs: "引用面板",
          outline: "大纲",
          versions: "历史版本",
          evidence: "证据表",
          semantic: "语义检索",
          library: "文献库",
          settings: "设置",
          add: "添加文献",
          compile: "编译确认",
          export: "导出面板",
          save: "保存确认",
          new: "新建稿件",
          preview: "排版预览",
        };
        labels.push("显示" + names[a.view]);
        actions.push(a);
        break;
      }
    }
  }
  if (
    terms.length &&
    (terms.length !== reply.actions.length || terms.length > 8)
  )
    throw Error("术语请单独提交，每次最多 8 条");
  if (library.length && (changed.size || actions.length))
    throw Error("请将文献库修改和文件操作分开发送");
  const extra = new Set<string>();
  for (const a of reply.actions) {
    if (a.op === "cite") extra.add("引用与标签");
    if (a.op === "replace")
      for (const label of reviewReasons(a.old, a.text)) extra.add(label);
    if (a.op === "insert" && frame.cursor) {
      const c = frame.cursor,
        old = frame.snapshots.get(c.path)?.slice(c.from, c.to) || "";
      for (const label of reviewReasons(old, a.text)) extra.add(label);
    }
    if (a.op === "create")
      for (const label of reviewReasons("", a.text)) extra.add(label);
  }
  if (extra.size) {
    manual = true;
    labels.unshift("请核对变化 · " + [...extra].join("、"));
  }
  let edits = [...changed.values()].filter((v) => v.before !== v.after);
  // A blank library workspace has no buffers. Use the same create operations
  // as a folder, then commit all proposed files as one private manuscript.
  if (!frame.folder && !frame.entries.length && edits.length) {
    const main = changed.get("main.tex")?.after;
    if (!main?.trim() || actions.length || edits.some((e) => e.before !== null))
      throw Error("新稿需要 main.tex 和要创建的文件，请将其他操作留到创建后。");
    validateBatch(edits, [], () => undefined);
    const title =
      main.match(/\\title\s*\{([^{}\n]{1,180})\}/)?.[1] || "未命名稿件";
    const cjk =
      /\\(?:documentclass|usepackage)(?:\[[^\]]*\])?\{(?:ctex\w*|xeCJK|fontspec)\}/.test(
        main,
      );
    const sources = Object.fromEntries(
      edits.filter((v) => v.path !== "main.tex").map((v) => [v.path, v.after]),
    );
    proposed = {
      ...draft(cjk ? "ctex" : "article", title, frame.project),
      tex: main,
      sources,
    };
    labels.push("新建稿件「" + title + "」 · " + edits.length + " 个文件");
    edits = [];
    manual = true;
  }
  if (
    (edits.length > 0 && reply.actions.length > 1) ||
    edits.some(substantial) ||
    edits.some(
      (e) => !texFile(e.path) || (e.before !== null && !e.after.trim()),
    )
  )
    manual = true;
  return {
    message: reply.message,
    actions,
    edits,
    library,
    ...(terms.length ? { terms: mergeTerms([], terms) } : {}),
    draft: proposed,
    labels,
    manual,
  };
}
