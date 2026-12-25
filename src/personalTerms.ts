import { localKey } from "./localKeys.ts";

export type Term = { source: string; translation: string };
const capacity = 512;
export function normalize(s: string) {
  return s
    .trim()
    .replace(/\u00ad/g, "")
    .replace(/[‐‑‒–]/g, "-")
    .replace(/-\s*\r?\n\s*/g, "-")
    .replace(/\s+/g, " ");
}

// Chemistry is case-sensitive. In particular Co, CO and the English word
// "co" must not collide. Continue folding ordinary phrases and PDF line breaks.
export const symbolKey = (s: string) =>
  /^[A-Z][a-z]?$/.test(s) ||
  (/^[a-zA-Z0-9]{2,16}$/.test(s) &&
    /[A-Z]/.test(s) &&
    (/[A-Z].*[A-Z]/.test(s) || /[0-9]/.test(s)));
export function termKey(text: string) {
  const key = normalize(text).replace(/[.,;:!?。；，：！？]$/, "");
  return symbolKey(key) ? key : key.toLowerCase();
}

export function literalTerm(source: unknown, translation: unknown): Term {
  if (
    typeof source !== "string" ||
    typeof translation !== "string" ||
    source.length > 96 ||
    translation.length > 120 ||
    /[\p{C}\p{Zl}\p{Zp}=<>]/u.test(source + translation) ||
    !/[a-z]/i.test(source) ||
    /\p{Script=Han}/u.test(source) ||
    !/\p{Script=Han}/u.test(translation)
  )
    throw Error("请使用单行英文术语和简短的中文译法");
  return {
    source: normalize(source).replace(/[.,;:!?]$/, ""),
    translation: translation.trim(),
  };
}

// The stored dictionary is not appended to prompts or synced records.
export function readTerms(): Term[] {
  const raw = localStorage.getItem(localKey("personalTerms"));
  if (!raw) return [];
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries) || entries.length > capacity)
    throw Error("本机词典格式异常，未覆盖已有内容");
  return entries.map((item) => literalTerm(item?.source, item?.translation));
}

export function storeTerms(previous: Term[], next: Term[]) {
  if (next.length > capacity)
    throw Error("本机词典已满，请先移除不再使用的术语");
  if (JSON.stringify(readTerms()) !== JSON.stringify(previous))
    throw Error("本机词典已在别处更新，请重启后核对");
  const values = next.map((entry) =>
    literalTerm(entry.source, entry.translation),
  );
  localStorage.setItem(localKey("personalTerms"), JSON.stringify(values));
  return values;
}

export function mergeTerms(previous: Term[], changes: Term[]) {
  const names = new Set(changes.map((v) => termKey(v.source)));
  if (names.size !== changes.length) throw Error("同一术语请只提供一种译法");
  return [...changes, ...previous.filter((v) => !names.has(termKey(v.source)))];
}
