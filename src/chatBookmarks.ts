import { localKey } from "./localKeys";
import type { Provider } from "./assistantPlan";

// Keep small, independent resume points. A completed transcript is stored
// only once by chatHistory. No native IDs, proposed actions or attachments.
export type Bookmark = {
  scope: string;
  id: string;
  provider: Provider;
  draft: string;
  useHistory: boolean;
  reviewAll?: boolean;
  writingNone?: boolean;
  readingNone?: boolean;
};
const key = () => localKey("resume-chat");
const scrollKey = () => localKey("chat-offsets");
export function bookmarks(): Bookmark[] {
  try {
    const value = JSON.parse(localStorage.getItem(key()) || "null");
    // 0.9.5 and earlier stored one record.
    return (Array.isArray(value) ? value : [value])
      .slice(0, 10)
      .filter(
        (b) =>
          b &&
          typeof b.scope === "string" &&
          typeof b.id === "string" &&
          typeof b.draft === "string" &&
          b.draft.length <= 100_000 &&
          ["codex", "claude", "agy", "custom"].includes(b.provider),
      );
  } catch {
    return [];
  }
}
function store(list: Bookmark[]) {
  if (list.length)
    localStorage.setItem(key(), JSON.stringify(list.slice(0, 10)));
  else localStorage.removeItem(key());
}
export function setBookmark(scope: string, entry?: Bookmark) {
  const previous = bookmarks().filter((b) => b.scope !== scope);
  if (entry) previous.unshift(entry);
  store(previous);
}
export function forgetBookmarks(id?: string) {
  if (id === undefined) {
    localStorage.removeItem(key());
    localStorage.removeItem(scrollKey());
  } else {
    store(bookmarks().filter((b) => b.id !== id));
    saveOffset(id, null);
  }
}
function offsets(): [string, number][] {
  try {
    const rows = JSON.parse(localStorage.getItem(scrollKey()) || "[]");
    return Array.isArray(rows)
      ? rows
          .slice(0, 32)
          .filter(
            (r) =>
              Array.isArray(r) &&
              typeof r[0] === "string" &&
              Number.isFinite(r[1]) &&
              r[1] >= 0,
          )
      : [];
  } catch {
    return [];
  }
}
export function savedOffset(id: string) {
  return offsets().find((r) => r[0] === id)?.[1];
}
export function saveOffset(id: string, top: number | null) {
  try {
    const rows = offsets().filter((r) => r[0] !== id);
    if (top !== null) rows.unshift([id, top]);
    if (rows.length)
      localStorage.setItem(scrollKey(), JSON.stringify(rows.slice(0, 32)));
    else localStorage.removeItem(scrollKey());
  } catch {
    /* Optional scroll hint. */
  }
}
const sendKey = () => localKey("confirm-ordinary-chat");
export function confirmOrdinary() {
  try {
    return localStorage.getItem(sendKey()) === "on";
  } catch {
    return true;
  }
}
export function setConfirmOrdinary(value: boolean) {
  localStorage.setItem(sendKey(), value ? "on" : "off");
}
