import { localKey } from "./localKeys.ts";
import { localBook, uuid, writeList } from "./personalReplica.ts";
import type { Provider } from "./assistantPlan.ts";
import type { Message } from "./useAssistant.ts";
import type { CitationSource } from "./ProjectData.tsx";

export type Thread = {
  id: string;
  updated: number;
  title: string;
  shared?: string;
  provider: Provider;
  items: Message[];
};
export const historyEvent = "adatom-history-refresh";
const preference = () => localKey("rememberChats");
const providerName = {
  codex: "Codex",
  agy: "Gemini",
  claude: "Claude",
  custom: "自定义",
};
const validString = (v: unknown): v is string =>
  typeof v === "string" && !!v.trim();

export function source(v: CitationSource): CitationSource {
  if (
    !v ||
    !validString(v.doc) ||
    !validString(v.rev) ||
    (v.intent !== undefined &&
      (!Array.isArray(v.intent) ||
        v.intent.length !== 2 ||
        !v.intent.every(validString)))
  )
    throw Error("对话的文献来源不完整，请新建对话");
  return { doc: v.doc, rev: v.rev, ...(v.intent ? { intent: v.intent } : {}) };
}

// Only completed text and the references needed to recheck a future send.
// A transcript is never an executable plan, an attachment cache or a grant.
function transcript(
  items: Message[],
  provider: Provider,
  stored = false,
): Message[] {
  return items
    .filter(
      (m) =>
        m &&
        !m.error &&
        !m.ephemeral &&
        (m.status === "done" ||
          m.status === "review" ||
          (stored && m.status === "cancelled") ||
          m.history === true) &&
        validString(m.question) &&
        validString(m.answer) &&
        validString(m.provider),
    )
    .slice(-24)
    .map((m, i) => ({
      id: i + 1,
      question: m.question,
      answer: m.answer,
      provider: m.provider,
      labels: [],
      status: m.status === "done" ? "done" : "cancelled",
      history:
        provider !== "custom" &&
        m.history === true &&
        (m.provider === providerName[provider] ||
          m.provider === providerName[provider] + " · 模拟"),
      applied: m.applied === true,
      sources: m.sources === undefined ? [] : m.sources.map(source),
    }));
}

export function threads(): Thread[] {
  const book = localBook<Thread>("conversations");
  const entries = Array.isArray(book) ? book : book.data;
  return entries.map((t, i) => {
    if (
      !t ||
      !validString(t.id) ||
      !validString(t.title) ||
      (t.shared !== undefined && !uuid(t.shared)) ||
      !!t.shared !== (!Array.isArray(book) && !!book.marks[i]) ||
      !Number.isSafeInteger(t.updated) ||
      (t.provider !== "codex" &&
        t.provider !== "agy" &&
        t.provider !== "claude" &&
        t.provider !== "custom") ||
      !Array.isArray(t.items)
    )
      throw Error("本机对话记录损坏，已保留原记录");
    return {
      id: t.id,
      title: t.title,
      ...(t.shared ? { shared: t.shared } : {}),
      updated: t.updated,
      provider: t.provider,
      items: transcript(t.items, t.provider, true),
    };
  });
}
export function rememberChats() {
  try {
    return localStorage.getItem(preference()) !== "off";
  } catch {
    return false;
  }
}
export function setRememberChats(on: boolean) {
  localStorage.setItem(preference(), on ? "on" : "off");
  if (!on) localStorage.removeItem(localKey("resume-chat"));
  window.dispatchEvent(new Event("adatom-chat-preference"));
}
function storeHistory(next: Thread[]) {
  writeList(
    "conversations",
    next.map(({ id, title, shared, updated, provider, items }) => ({
      id,
      title,
      ...(shared ? { shared } : {}),
      updated,
      provider,
      items,
    })),
    (t) => !!t.shared,
    next.some((t) => !!t.shared),
  );
}
export function selectThread(id: string, on: boolean, updated: number) {
  const list = threads();
  const target = list.find((t) => t.id === id);
  if (!target || target.updated !== updated)
    throw Error("对话已变化，请重新选择");
  if (on && !rememberChats()) throw Error("请先在聊天设置中开启本机保存");
  if (on && !target.shared) target.shared = crypto.randomUUID();
  if (!on) delete target.shared;
  storeHistory(list);
  window.dispatchEvent(new Event(historyEvent));
  return list;
}
export function removeThread(id: string) {
  const next = threads().filter((t) => t.id !== id);
  storeHistory(next);
  const key = localKey("resume-chat");
  try {
    if (JSON.parse(localStorage.getItem(key) || "null")?.id === id)
      localStorage.removeItem(key);
  } catch {
    /* ignore invalid bookmark */
  }
  return next;
}

export function saveThread(
  id: string,
  provider: Provider,
  messages: Message[],
) {
  const items = transcript(messages, provider);
  if (!items.length) return;
  const list = threads();
  const prior = list.find((t) => t.id === id);
  const title =
    prior?.title ||
    [...items[0].question.trim().replace(/\s+/g, " ")].slice(0, 68).join("");
  if (
    prior &&
    prior.provider === provider &&
    JSON.stringify(items) === JSON.stringify(prior.items)
  )
    return;
  const next = [
    {
      id,
      title,
      ...(prior?.shared ? { shared: prior.shared } : {}),
      updated: Date.now(),
      provider,
      items,
    },
    ...list.filter((t) => t.id !== id),
  ];
  // Never silently unselect shared conversations to make room for local history.
  while (next.length > 32 || JSON.stringify(next).length > 750_000) {
    const oldest = next.findLastIndex((t, i) => i > 0 && !t.shared);
    if (oldest >= 1) next.splice(oldest, 1);
    else if (next.length <= 32 && items.length > 1) items.shift();
    else throw Error("已选对话占满容量，本次仅保留在窗口。可取消部分同步选择");
  }
  storeHistory(next);
}
