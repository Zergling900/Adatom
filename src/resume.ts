import {
  bookmarks,
  setBookmark,
  forgetBookmarks,
  type Bookmark,
} from "./chatBookmarks";
import { localKey } from "./localKeys";
import type { Panel } from "./Inspector";
import { rememberChats, threads } from "./chatHistory";
import type { Provider } from "./assistantPlan";
import type { ChatSeed } from "./useAssistant";
import type { Article } from "./model";

type Reading = {
  selected: string;
  current: string;
  tabs: { doc: string; hash: string }[];
  panel: Panel;
  side: boolean;
};
const readingKey = () => localKey("reading-position");
export function saveReading(state: Reading) {
  try {
    const tabs = state.tabs.map(({ doc, hash }) => ({ doc, hash }));
    const active = tabs.find((t) => t.hash === state.current);
    const saved = tabs.slice(-12);
    if (active && !saved.includes(active)) saved[0] = active;
    localStorage.setItem(
      readingKey(),
      JSON.stringify({ ...state, tabs: saved }),
    );
  } catch {
    /* Current workspace remains usable without position restoration. */
  }
}
export function restoreReading(
  available: string[],
  articles: Article[],
): Reading | undefined {
  try {
    const r = JSON.parse(localStorage.getItem(readingKey()) || "null");
    if (!r || !Array.isArray(r.tabs)) return;
    const papers = new Map(
      articles.filter((a) => !a.data.deleted).map((a) => [a.doc, a]),
    );
    const tabs: Reading["tabs"] = [];
    for (const t of r.tabs.slice(0, 12)) {
      if (
        t &&
        typeof t.hash === "string" &&
        available.includes(t.hash) &&
        papers.get(t.doc)?.data.files.some((pdf) => pdf.hash === t.hash) &&
        !tabs.some((x) => x.hash === t.hash)
      ) {
        tabs.push({ doc: t.doc, hash: t.hash });
      }
    }
    return {
      selected: papers.has(r.selected) ? r.selected : "",
      current:
        r.current === "writing" || tabs.some((t) => t.hash === r.current)
          ? r.current
          : "",
      tabs,
      panel: ["info", "notes", "intents", "ai", "research"].includes(r.panel)
        ? r.panel
        : "info",
      side: r.side !== false,
    };
  } catch {
    return;
  }
}

// A bookmark points to an already-sanitized, completed transcript. Never
// persist native session handles, file grants, attachments, or edit plans.
export function saveConversation(
  scope: string,
  id: string,
  provider: Provider,
  draft: string,
  useHistory: boolean,
  enabled: boolean,
  options?: Pick<Bookmark, "reviewAll" | "writingNone" | "readingNone">,
) {
  if (!rememberChats()) return forgetBookmarks();
  if (!scope) return;
  if (!enabled) return setBookmark(scope);
  if (draft.length > 100_000) throw Error("问题草稿过长，请先另存");
  setBookmark(scope, {
    scope,
    id,
    provider,
    draft,
    useHistory,
    reviewAll: options?.reviewAll === true,
    writingNone: options?.writingNone === true,
    readingNone: options?.readingNone === true,
  });
}
export function restoreConversation(
  scope: string,
):
  | (ChatSeed & { draft: string; writingNone: boolean; readingNone: boolean })
  | undefined {
  try {
    if (!rememberChats()) return;
    const r = bookmarks().find((v) => v.scope === scope);
    if (!scope || !r) return;
    const thread = threads().find((t) => t.id === r.id);
    return {
      thread: thread?.id,
      provider: thread?.provider ?? r.provider,
      items: thread?.items ?? [],
      useHistory: r.useHistory === true,
      reviewAll: r.reviewAll === true,
      writingNone: r.writingNone === true,
      readingNone: r.readingNone === true,
      draft: r.draft,
    };
  } catch {
    return;
  }
}
