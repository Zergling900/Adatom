import type { PreviewPosition } from "./previewCache";
import { localKey } from "./localKeys";
import type { Entry } from "./project";

// Only device-local navigation hints, never document contents or IPC IDs.
export const lastProject = () => {
  try {
    return localStorage.getItem(localKey("last-project")) || "";
  } catch {
    return "";
  }
};
export function rememberProject(key?: string) {
  const k = localKey("last-project");
  try {
    if (key) localStorage.setItem(k, key);
    else localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}
type Nav = { active: string; tabs: string[] };
type EditorPoint = { head: number; top: number; left: number };
export type Layout = {
  pane: "files" | "refs" | "outline" | "versions";
  left: number;
  right: number;
  side: boolean;
  chat: boolean;
  hiddenChinese: boolean;
};
const name = (scope: string) => localKey("writing-view/" + scope);
const okPath = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 900 && !/[\r\n\0]/.test(s);
function load<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? undefined;
  } catch {
    return undefined;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Optional navigation only. */
  }
}
export function lastTabs(scope: string) {
  const nav = load<Nav>(name(scope));
  if (!nav || !okPath(nav.active) || !Array.isArray(nav.tabs)) return;
  const tabs = [...new Set(nav.tabs.slice(0, 16).filter(okPath))];
  if (nav.active && !tabs.includes(nav.active)) return;
  return { active: nav.active, tabs };
}
export function validTabs(nav: Nav | undefined, entries: Entry[]) {
  if (!nav) return;
  const known = new Set(
    entries.filter((e) => e.kind !== "dir").map((e) => e.path),
  );
  const tabs = nav.tabs.filter((p) => known.has(p));
  if (nav.tabs.length && !tabs.length) return;
  return {
    tabs,
    active: tabs.includes(nav.active) ? nav.active : tabs[0] || "",
  };
}
export function saveTabs(scope: string, active: string, paths: string[]) {
  const tabs = paths.slice(-16);
  if (active && !tabs.includes(active)) tabs.unshift(active);
  save(name(scope), { active, tabs: tabs.slice(0, 16) });
}
export function writerLayout(): Layout {
  const v = load<Partial<Layout>>(localKey("writer-layout"));
  return {
    side: v?.side !== false,
    chat: v?.chat !== false,
    hiddenChinese: v?.hiddenChinese === true,
    pane:
      v?.pane === "refs" || v?.pane === "versions" || v?.pane === "outline"
        ? v.pane
        : "files",
    left: Number.isFinite(v?.left)
      ? Math.max(207, Math.min(v!.left!, 1000))
      : 252,
    right: Number.isFinite(v?.right)
      ? Math.max(266, Math.min(v!.right!, 1000))
      : 346,
  };
}
export function saveLayout(value: Layout) {
  save(localKey("writer-layout"), value);
}
function points(scope: string) {
  const data = load<[string, EditorPoint][]>(name(scope) + "/cursor");
  return Array.isArray(data)
    ? data
        .slice(0, 24)
        .filter(
          (x) =>
            Array.isArray(x) &&
            okPath(x[0]) &&
            x[1] &&
            [x[1].head, x[1].top, x[1].left].every(
              (n) => Number.isFinite(n) && n >= 0,
            ),
        )
    : [];
}
export function savedPoint(scope: string, path: string) {
  return points(scope).find(([p]) => p === path)?.[1];
}
export function savePoint(scope: string, path: string, v: EditorPoint) {
  const prev = points(scope).filter(([p]) => p !== path);
  save(name(scope) + "/cursor", [[path, v], ...prev.slice(0, 23)]);
}

type PdfPoint = NonNullable<PreviewPosition["pdf"]>;
function pdfList(scope: string) {
  const rows = load<[string, PdfPoint][]>(name(scope) + "/pdf");
  return Array.isArray(rows)
    ? rows.slice(0, 16).filter((row) => {
        if (!Array.isArray(row) || !okPath(row[0])) return false;
        const p = row[1];
        return (
          p &&
          Number.isInteger(p.page) &&
          p.page > 0 &&
          Number.isFinite(p.zoom) &&
          p.zoom > 0.3 &&
          p.zoom < 3 &&
          Number.isFinite(p.top) &&
          p.top >= 0 &&
          p.top <= 1 &&
          Number.isFinite(p.left) &&
          p.left >= 0
        );
      })
    : [];
}
export function pdfPoint(scope: string, path: string) {
  return pdfList(scope).find(([file]) => file === path)?.[1];
}
export function savePdfPoint(scope: string, path: string, point: PdfPoint) {
  if (!scope) return;
  save(name(scope) + "/pdf", [
    [path, point],
    ...pdfList(scope)
      .filter(([file]) => file !== path)
      .slice(0, 15),
  ]);
}
