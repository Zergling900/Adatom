import { localKey } from "./localKeys.ts";
import type { Provider } from "./assistantPlan.ts";
import type { Message } from "./useAssistant.ts";
import type { CitationSource } from "./ProjectData.tsx";

export type Thread = {
  id: string;
  updated: number;
  title: string;
  provider: Provider;
  items: Message[];
};
const historyKey = () => localKey("conversations");
const preference = () => localKey("rememberChats");
const providerName = { codex: "Codex", agy: "Gemini" };
const validString = (v: unknown): v is string =>
  typeof v === "string" && !!v.trim();

function source(v: CitationSource): CitationSource {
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
function transcript(items: Message[], provider: Provider): Message[] {
  return items
    .filter(
      (m) =>
        m &&
        !m.error &&
        !m.ephemeral &&
        (m.status === "done" || m.status === "review" || m.history === true) &&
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
        m.history === true &&
        (m.provider === providerName[provider] ||
          m.provider === providerName[provider] + " · 模拟"),
      applied: m.applied === true,
      sources: m.sources === undefined ? [] : m.sources.map(source),
    }));
}

export function threads(): Thread[] {
  const raw = localStorage.getItem(historyKey());
  if (!raw) return [];
  const entries: Thread[] = JSON.parse(raw);
  if (!Array.isArray(entries)) throw Error("本机对话列表不可用");
  return entries.map((t) => {
    if (
      !t ||
      !validString(t.id) ||
      !validString(t.title) ||
      !Number.isSafeInteger(t.updated) ||
      (t.provider !== "codex" && t.provider !== "agy") ||
      !Array.isArray(t.items)
    )
      throw Error("本机对话记录损坏，已保留原记录");
    return {
      id: t.id,
      title: t.title,
      updated: t.updated,
      provider: t.provider,
      items: transcript(t.items, t.provider),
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
}
export function removeThread(id: string) {
  const next = threads().filter((t) => t.id !== id);
  if (next.length) localStorage.setItem(historyKey(), JSON.stringify(next));
  else localStorage.removeItem(historyKey());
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
    { id, provider, title, updated: Date.now(), items },
    ...list.filter((t) => t.id !== id),
  ].slice(0, 32);
  // Leave WebView storage room for unsaved manuscript drafts. Drop the
  // oldest sessions first and never strip source provenance from a turn.
  while (JSON.stringify(next).length > 750_000) {
    if (next.length === 1) {
      if (items.length <= 1) throw Error("本次对话过长，仅保留在当前窗口");
      items.shift();
    } else next.pop();
  }
  localStorage.setItem(historyKey(), JSON.stringify(next));
}
