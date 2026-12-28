import { api } from "./model";
import type { ProjectRun } from "./projectAgent";
import { localKey } from "./localKeys";
import type { Provider } from "./assistantPlan";
import type { Choice } from "./ModelPicker";
import type { Input } from "./assistantContext";

export const nativeNames = {
  codex: "Codex",
  agyDesktop: "Antigravity 桌面版",
  agy: "Antigravity CLI",
};
export type NativeProvider = keyof typeof nativeNames;
export const nativeEngine = (
  origin: NativeProvider,
): Extract<Provider, "agy" | "codex"> =>
  origin === "agyDesktop" ? "agy" : origin;
export type NativeRow = { id: string; title: string; updated: string | number };
export type Link = NativeRow & { provider: NativeProvider };
export type NativeLine = { role: "user" | "assistant"; text: string };
export type Page = {
  id: string;
  lines: NativeLine[];
  revision?: string;
  clipped?: boolean;
  cursor?: string;
};
export type NativeChat = Page & { provider: NativeProvider; title: string };
export type Listing = { entries: NativeRow[]; cursor?: string };
// Keep the legacy index readable by older clients on rollback.
const key = (desktop: boolean) =>
  localKey(desktop ? "nativeDesktopLinks" : "nativeLinks");
function requireRevision(revision?: string) {
  if (!revision || !/^[a-f0-9]{64}$/.test(revision))
    throw Error("未能核对桌面原生记录，请刷新后再试");
  return revision;
}
const validId = (id: string) =>
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
export const matchesLink = (a: Link, b: Link) =>
  a.provider === b.provider && a.id === b.id;

function storedLinks(desktop: boolean): Link[] {
  const value = JSON.parse(localStorage.getItem(key(desktop)) || "[]");
  if (
    !Array.isArray(value) ||
    !value.every(
      (x) =>
        x &&
        (desktop
          ? x.provider === "agyDesktop"
          : x.provider === "codex" || x.provider === "agy") &&
        typeof x.id === "string" &&
        validId(x.id) &&
        typeof x.title === "string" &&
        Number.isSafeInteger(x.updated),
    )
  )
    throw Error("本机关联记录不可用，请从原生列表打开");
  return value;
}
export function recentLinks(): Link[] {
  return [...storedLinks(true), ...storedLinks(false)].sort(
    (a, b) => Number(b.updated) - Number(a.updated),
  );
}
// Retain only a device-scoped shortcut, never turns, permissions or attachments.
export function rememberLink({ id, title, provider }: NativeChat) {
  if (!validId(id)) throw Error("原生会话编号无效");
  const row = { id, provider, title: title.slice(0, 200), updated: Date.now() };
  const desktop = provider === "agyDesktop";
  const next = [
    row,
    ...storedLinks(desktop).filter((x) => !matchesLink(x, row)),
  ].slice(0, 24);
  localStorage.setItem(key(desktop), JSON.stringify(next));
  return recentLinks();
}
export function forgetLink(row: Link) {
  const desktop = row.provider === "agyDesktop";
  const next = storedLinks(desktop).filter((x) => !matchesLink(x, row));
  localStorage.setItem(key(desktop), JSON.stringify(next));
  return recentLinks();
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
  const page: Page =
    import.meta.env.VITE_ADATOM_QA === "1"
      ? {
          ...(await import("./qaInteractions")).nativeExamples().page,
          id,
          revision: "a".repeat(64),
        }
      : await api<Page>("nativeSession", {
          request: { kind: "read", provider, id, cursor },
        });
  if (page.id !== id || !validId(id))
    throw Error("会话编号不一致，已保留当前对话");
  return {
    id,
    lines: page.lines,
    clipped: page.clipped,
    cursor: page.cursor,
    revision:
      provider === "agyDesktop" ? requireRevision(page.revision) : undefined,
  };
}
export function launchCodex(id: string) {
  return api("nativeSession", { request: { kind: "openCodex", id } });
}
export async function nativeTurn(
  chat: NativeChat,
  prompt: string,
  input: Input,
  choice: Choice,
  project?: ProjectRun,
) {
  const title =
    chat.title || [...prompt.trim().replace(/\s+/g, " ")].slice(0, 68).join("");
  const desktop = chat.provider === "agyDesktop";
  const { id, answer, revision } = await api<{
    id: string;
    answer: string;
    revision?: string;
  }>("nativeSession", {
    request: {
      kind: "turn",
      provider: chat.provider,
      id: chat.id || null,
      ...(desktop && chat.id
        ? { revision: requireRevision(chat.revision) }
        : {}),
      title,
      choice,
      text: input.request,
      ...(project ? { project } : {}),
      sources: input.sources,
      consent: true,
    },
  });
  if (!validId(id) || (chat.id && chat.id !== id))
    throw Error("原生会话编号已变化，请刷新记录");
  return {
    chat: {
      ...chat,
      id,
      title,
      revision: desktop ? requireRevision(revision) : undefined,
    },
    answer,
  };
}
