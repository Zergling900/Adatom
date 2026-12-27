import { api } from "./model.ts";
import { localKey } from "./localKeys.ts";
import {
  threads,
  historyEvent,
  rememberChats,
  source,
  type Thread,
} from "./chatHistory.ts";
import { readTerms, literalTerm, termKey, type Term } from "./personalTerms.ts";
import {
  join,
  compareVersion,
  localBook,
  writeList,
  token,
  snapshot,
  uuid,
  type Mark,
  type Replica,
  type Local,
} from "./personalReplica.ts";

export type Flags = { chats: boolean; terms: boolean };
export type Channel = keyof Flags;
export const termsEvent = "adatom-terms-refresh";
export type Usage = { bytes: number; count: number; written: boolean };
type Copies<T> = {
  library: string;
  bytes: number;
  expected: string | null;
  copies: Replica<T>[];
};
type Result = { previous: number; bytes: number; written: boolean };

function story(t: Thread) {
  if (!uuid(t.shared)) throw Error("未选中的对话不能同步");
  return {
    line: t.shared,
    title: t.title,
    updated: t.updated,
    provider: t.provider,
    items: t.items.map((m) => ({
      question: m.question,
      answer: m.answer!,
      provider: m.provider,
      history: !!m.history,
      applied: !!m.applied,
      cancelled: m.status === "cancelled",
      sources: (m.sources || []).map(source),
    })),
  };
}
type Story = ReturnType<typeof story>;
function restore(s: Story, id: string): Thread {
  if (
    !uuid(s.line) ||
    !s.title?.trim() ||
    !Number.isSafeInteger(s.updated) ||
    !["codex", "agy", "claude", "custom"].includes(s.provider) ||
    !s.items.length ||
    s.items.length > 24
  )
    throw Error("对话格式错误");
  return {
    id,
    title: s.title,
    shared: s.line,
    updated: s.updated,
    provider: s.provider,
    items: s.items.map((m, i) => {
      if (!m.question.trim() || !m.answer.trim() || !Array.isArray(m.sources))
        throw Error("对话内容不完整");
      const model =
        s.provider === "codex"
          ? "Codex"
          : s.provider === "claude"
            ? "Claude"
            : "Gemini";
      return {
        id: i + 1,
        question: m.question,
        answer: m.answer,
        provider: m.provider,
        labels: [],
        status: m.cancelled ? "cancelled" : "done",
        history:
          s.provider !== "custom" &&
          m.history === true &&
          (m.provider === model || m.provider === model + " · 模拟"),
        applied: m.applied === true,
        sources: m.sources.map(source),
      };
    }),
  };
}
function prepared<T>(
  name: "conversations" | "personalTerms",
  data: T[],
): Local<T> {
  let book = localBook<T>(name);
  if (Array.isArray(book)) {
    // Legacy arrays get stable local dots before any asynchronous publish.
    writeList(name, data, () => name === "personalTerms", true);
    book = localBook<T>(name);
  }
  if (Array.isArray(book) || book.data.length !== data.length)
    throw Error("请重新同步");
  return { ...book, data };
}
function clean<T>(r: Replica<T>, project: (t: T) => T): Replica<T> {
  return {
    v: r.v,
    seen: r.seen,
    rows: r.rows.map(({ by, n, value }) => ({ by, n, value: project(value) })),
  };
}
// The retained window can roll over after 24 turns. For two branches with
// the same line, match the suffix of the old transcript to the start of the
// incoming one. Ambiguous matches stay local rather than dropping a branch.
function continuesBranch(thread: Thread, incoming: Story) {
  return thread.items.some((_, start) =>
    thread.items.slice(start).every((old, i) => {
      const next = incoming.items[i];
      return (
        next &&
        next.provider === old.provider &&
        next.question === old.question &&
        next.answer === old.answer &&
        JSON.stringify(next.sources) === JSON.stringify(old.sources)
      );
    }),
  );
}
function chatPlan(copies: Replica<Story>[]) {
  const book = prepared("conversations", threads());
  const local = snapshot(book, story);
  const peers = copies.map((r) => clean(r, (s) => story(restore(s, s.line))));
  const state = join([...peers, local]);
  const present = new Set(state.rows.map(token));
  // A pre-existing offline sibling is not a replacement for a withdrawn
  // branch. Keep the withdrawn transcript locally even if its sibling remains.
  const previous = new Set(book.marks.flatMap((d) => (d ? [token(d)] : [])));
  const replaced = new Set<string>();
  for (const row of state.rows) {
    if (previous.has(token(row))) continue;
    const branches = book.data.filter((t) => t.shared === row.value.line);
    const candidates =
      branches.length > 1
        ? branches.filter((t) => continuesBranch(t, row.value))
        : branches;
    if (candidates.length === 1) replaced.add(candidates[0].id);
  }
  const old = new Map<string, Thread>();
  const next: { thread: Thread; mark: Mark | null }[] = [];
  const detached: string[] = [];
  book.data.forEach((thread, i) => {
    const mark = book.marks[i];
    if (!mark) {
      next.push({ thread, mark: null });
      return;
    }
    old.set(token(mark), thread);
    if (present.has(token(mark))) return;
    detached.push(thread.id);
    // Stopping sync never silently deletes another computer's local history.
    if (!replaced.has(thread.id)) {
      const local = { ...thread };
      delete local.shared;
      next.push({ thread: local, mark: null });
    }
  });
  for (const c of state.rows) {
    // Versions written independently on two offline devices are separate
    // rows. Never splice one answer into an unrelated line of reasoning.
    const thread = old.get(token(c)) ?? restore(c.value, crypto.randomUUID());
    next.push({ thread, mark: { by: c.by, n: c.n } });
  }
  next.sort((a, b) => b.thread.updated - a.thread.updated);
  const data = next.map((x) => x.thread);
  if (data.length > 32 || JSON.stringify(data).length > 750_000)
    throw Error(
      "合并后超出本机历史容量，请先移除不再需要的本机对话。原记录已保留",
    );
  return {
    state,
    peers,
    book: { ...book, data, seen: state.seen, marks: next.map((x) => x.mark) },
    notify() {
      window.dispatchEvent(
        new CustomEvent(historyEvent, { detail: { detached } }),
      );
    },
  };
}

export type TermConflict = {
  key: string;
  source: string;
  options: { id: string; translation: string }[];
};
export class TermChoices extends Error {
  choices: TermConflict[];
  constructor(choices: TermConflict[]) {
    super("同一术语有不同译法，请选择保留的版本");
    this.choices = choices;
  }
}
function termPlan(copies: Replica<Term>[], decisions: Record<string, string>) {
  const book = prepared("personalTerms", readTerms());
  const local = snapshot(book, (t) => t);
  const peers = copies.map((r) =>
    clean(r, (t) => literalTerm(t.source, t.translation)),
  );
  const state = join([...peers, local]);
  const groups = new Map<string, typeof state.rows>();
  for (const row of state.rows) {
    const k = termKey(row.value.source);
    const list = groups.get(k) || [];
    list.push(row);
    groups.set(k, list);
  }
  if (groups.size > 512)
    throw Error("合并后会超出 512 条，请先整理词典。原词条已保留");
  const choices: TermConflict[] = [];
  state.rows = [...groups.values()].map((list) => {
    if (list.every((d) => d.value.translation === list[0].value.translation))
      return list[0];
    const key = list.map(token).join(",");
    const picked = list.find((d) => token(d) === decisions[key]);
    // A resolution is a new edit. If two offline peers resolve the same
    // conflict differently, neither choice should erase the other by omission.
    if (picked) {
      const n = Math.max(...Object.values(state.seen)) + 1;
      state.seen[book.actor] = n;
      return { by: book.actor, n, value: picked.value };
    }
    choices.push({
      key,
      source: list[0].value.source,
      options: list.map((d) => ({
        id: token(d),
        translation: d.value.translation,
      })),
    });
    return list[0];
  });
  if (choices.length) throw new TermChoices(choices);
  // Retain the same canonical ordering used in join after creating a new dot.
  state.rows.sort(compareVersion);
  return {
    state,
    peers,
    book: {
      ...book,
      seen: state.seen,
      data: state.rows.map((r) => r.value),
      marks: state.rows.map(({ by, n }) => ({ by, n })),
    },
    notify() {
      window.dispatchEvent(new Event(termsEvent));
    },
  };
}
function canonical(r: Replica<unknown>) {
  return JSON.stringify({
    v: r.v,
    seen: Object.entries(r.seen).sort(),
    rows: r.rows,
  });
}
export async function exchange(
  kind: Channel,
  library: string,
  active: () => boolean,
  decisions: Record<string, string> = {},
): Promise<Usage> {
  const key = localKey(kind === "terms" ? "personalTerms" : "conversations");
  function check() {
    if (
      !active() ||
      key !== localKey(kind === "terms" ? "personalTerms" : "conversations")
    )
      throw Error("设置或文献库已变化，请重新同步");
    if (kind === "chats" && !rememberChats())
      throw Error("已关闭本机对话保存，暂停对话同步");
  }
  check();
  const batch = await api<Copies<Story> | Copies<Term>>("personalCopies", {
    kind,
  });
  check();
  if (library !== batch.library) throw Error("文献库已变更，已停止交换");
  const plan =
    kind === "terms"
      ? termPlan(batch.copies as Replica<Term>[], decisions)
      : chatPlan(batch.copies as Replica<Story>[]);
  const previous = localStorage.getItem(key);
  let bytes = batch.bytes,
    written = false;
  const encoded = canonical(plan.state);
  // A fresh reader can use another device's complete snapshot. Do not create
  // a second copy until it has local changes or needs to retire older data.
  if (
    Object.keys(plan.state.seen).length &&
    (batch.expected !== null ||
      !plan.peers.some((r) => canonical(r) === encoded))
  ) {
    const r = await api<Result>("writePersonal", {
      kind,
      library,
      expected: batch.expected,
      state: plan.state,
    });
    check();
    bytes += r.bytes - r.previous;
    written = r.written;
  }
  if (previous !== localStorage.getItem(key))
    throw Error("同步期间本机内容已修改，新内容保留到下次合并");
  const next = JSON.stringify(plan.book);
  if (previous !== next) {
    localStorage.setItem(key, next);
    plan.notify();
  }
  return { count: plan.state.rows.length, bytes, written };
}

export function sizeLabel(bytes: number) {
  return bytes < 1024
    ? bytes + " B"
    : bytes < 1024 * 1024
      ? (bytes / 1024).toFixed(1) + " KiB"
      : (bytes / (1024 * 1024)).toFixed(2) + " MiB";
}
