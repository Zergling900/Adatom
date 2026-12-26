import { api } from "./model";
import { localKey } from "./localKeys";
import type { Provider } from "./assistantPlan";
import type { Choice } from "./ModelPicker";
import type { Input } from "./assistantContext";

export type NativeProvider = Extract<Provider, "agy" | "codex">;
export const nativeNames = { codex: "Codex", agy: "Antigravity CLI" };
export type NativeRow = { id: string; title: string; updated: string | number };
export type Link = NativeRow & { provider: NativeProvider };
export type NativeLine = { role: "user" | "assistant"; text: string };
export type Page = {
  id: string;
  lines: NativeLine[];
  clipped?: boolean;
  cursor?: string;
};
export type NativeChat = Page & { provider: NativeProvider; title: string };
export type Listing = { entries: NativeRow[]; cursor?: string };
const key = () => localKey("nativeLinks");
const validId = (id: string) =>
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
export const matchesLink = (a: Link, b: Link) =>
  a.provider === b.provider && a.id === b.id;

export function recentLinks(): Link[] {
  const value = JSON.parse(localStorage.getItem(key()) || "[]");
  if (
    !Array.isArray(value) ||
    !value.every(
      (x) =>
        x &&
        (x.provider === "codex" || x.provider === "agy") &&
        typeof x.id === "string" &&
        validId(x.id) &&
        typeof x.title === "string" &&
        Number.isSafeInteger(x.updated),
    )
  )
    throw Error("本机关联记录不可用，请从原生列表打开");
  return value;
}
// Retain only a device-scoped shortcut, never turns, permissions or attachments.
export function rememberLink({ id, title, provider }: NativeChat) {
  if (!validId(id)) throw Error("原生会话编号无效");
  const row = { id, provider, title: title.slice(0, 200), updated: Date.now() };
  const next = [
    row,
    ...recentLinks().filter((x) => !matchesLink(x, row)),
  ].slice(0, 24);
  localStorage.setItem(key(), JSON.stringify(next));
  return next;
}
export function forgetLink(row: Link) {
  const next = recentLinks().filter((x) => !matchesLink(x, row));
  localStorage.setItem(key(), JSON.stringify(next));
  return next;
}
export function listNative(
  provider: NativeProvider,
  cursor?: string,
  query?: string,
) {
  if (import.meta.env.VITE_ADATOM_QA === "1")
    return import("./qaInteractions").then(
      (m) => m.nativeExamples().list as Listing,
    );
  return api<Listing>("nativeSession", {
    request: { kind: "list", provider, cursor, query },
  });
}
export async function readNative(
  provider: NativeProvider,
  id: string,
  cursor?: string,
) {
  if (import.meta.env.VITE_ADATOM_QA === "1")
    return (await import("./qaInteractions")).nativeExamples().page as Page;
  const page = await api<Page>("nativeSession", {
    request: { kind: "read", provider, id, cursor },
  });
  if (page.id !== id || !validId(id))
    throw Error("会话编号不一致，已保留当前对话");
  return page;
}
export function launchCodex(id: string) {
  return api("nativeSession", { request: { kind: "openCodex", id } });
}
export async function nativeTurn(
  chat: NativeChat,
  prompt: string,
  input: Input,
  choice: Choice,
) {
  const title =
    chat.title || [...prompt.trim().replace(/\s+/g, " ")].slice(0, 68).join("");
  const { id, answer } = await api<{ id: string; answer: string }>(
    "nativeSession",
    {
      request: {
        kind: "turn",
        provider: chat.provider,
        id: chat.id || null,
        title,
        choice,
        text: input.request,
        sources: input.sources,
        consent: true,
      },
    },
  );
  if (!validId(id) || (chat.id && chat.id !== id))
    throw Error("原生会话编号已变化，请刷新记录");
  return { chat: { ...chat, id, title }, answer };
}
