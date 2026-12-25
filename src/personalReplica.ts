import { localKey } from "./localKeys.ts";

// Each retained value gets a version when edited. The clock records observed
// versions even after they disappear. This lets an offline peer distinguish a
// removal from "not yet received", without an ever-growing list of tombstones.
type Name = "conversations" | "personalTerms";
export type Mark = { by: string; n: number };
export type Replica<T> = {
  v: 1;
  seen: Record<string, number>;
  rows: (Mark & { value: T })[];
};
export type Local<T> = {
  v: 1;
  actor: string;
  seen: Record<string, number>;
  marks: (Mark | null)[];
  data: T[];
};

export const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
export const token = (d: Mark) => d.by + "/" + d.n;
function verify(seen: Record<string, number>, rows: (Mark | null)[]) {
  if (
    !seen ||
    Array.isArray(seen) ||
    typeof seen !== "object" ||
    Object.keys(seen).length > 64 ||
    Object.entries(seen).some(
      ([k, n]) => !uuid(k) || !Number.isSafeInteger(n) || n < 1,
    )
  )
    throw Error("设备版本记录异常");
  const versions = new Set<string>();
  for (const d of rows) {
    if (d === null) continue;
    if (
      !d ||
      !uuid(d.by) ||
      !Number.isSafeInteger(d.n) ||
      d.n < 1 ||
      !(seen[d.by] >= d.n) ||
      versions.has(token(d))
    )
      throw Error("个人记录版本不完整");
    versions.add(token(d));
  }
  return versions;
}
export function localBook<T>(name: Name): Local<T> | T[] {
  const raw = localStorage.getItem(localKey(name));
  if (raw === null) return [];
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (
    !data ||
    data.v !== 1 ||
    !uuid(data.actor) ||
    !Array.isArray(data.data) ||
    !Array.isArray(data.marks) ||
    data.data.length !== data.marks.length
  )
    throw Error("本机记录格式异常，已保留原件");
  verify(data.seen, data.marks);
  return data;
}
export function values<T>(name: Name): T[] {
  const book = localBook<T>(name);
  return Array.isArray(book) ? book : book.data;
}
export function writeList<T>(
  name: Name,
  data: T[],
  selected: (item: T) => boolean,
  activate = false,
) {
  const key = localKey(name);
  const old = localBook<T>(name);
  if (Array.isArray(old) && !activate) {
    if (!data.length) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(data));
    return;
  }
  const book: Local<T> = Array.isArray(old)
    ? { v: 1, actor: crypto.randomUUID(), seen: {}, marks: [], data: [] }
    : old;
  const prior = new Map(
    book.data.flatMap((x, i) =>
      book.marks[i] ? [[JSON.stringify(x), book.marks[i]!] as const] : [],
    ),
  );
  let counter = Math.max(0, ...Object.values(book.seen));
  const marks = data.map((x) => {
    if (!selected(x)) return null;
    const existing = prior.get(JSON.stringify(x));
    if (existing) return existing;
    book.seen[book.actor] = ++counter;
    return { by: book.actor, n: counter };
  });
  verify(book.seen, marks);
  localStorage.setItem(key, JSON.stringify({ ...book, marks, data }));
}
export function snapshot<T, V>(
  book: Local<T>,
  project: (item: T) => V,
): Replica<V> {
  return {
    v: 1,
    seen: book.seen,
    rows: book.data.flatMap((item, i) => {
      const d = book.marks[i];
      return d ? [{ by: d.by, n: d.n, value: project(item) }] : [];
    }),
  };
}

export const compareVersion = (a: Mark, b: Mark) =>
  b.n - a.n || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0);

export function join<T>(copies: Replica<T>[]): Replica<T> {
  const seen: Record<string, number> = {};
  const all = new Map<string, Replica<T>["rows"][number]>();
  const members = copies.map((c) => {
    if (!c || c.v !== 1 || !Array.isArray(c.rows))
      throw Error("无法识别个人同步数据");
    const keys = verify(c.seen, c.rows);
    for (const [id, n] of Object.entries(c.seen))
      seen[id] = Math.max(seen[id] || 0, n);
    for (const d of c.rows) {
      const key = token(d),
        prev = all.get(key);
      if (prev && JSON.stringify(prev.value) !== JSON.stringify(d.value))
        throw Error("同一版本出现不同内容，已保留本机记录");
      all.set(key, d);
    }
    return keys;
  });
  // If another replica has observed this dot and omits it, it superseded
  // or removed the value. Distinct concurrent edits remain distinct.
  const rows = [...all.values()]
    .filter((d) =>
      copies.every(
        (other, i) => (other.seen[d.by] || 0) < d.n || members[i].has(token(d)),
      ),
    )
    .sort(compareVersion);
  verify(seen, rows);
  return { v: 1, seen, rows };
}
