import { api, type Article } from "./model.ts";
import type { Config, Output } from "./semantic.ts";
import { normalize, symbolKey, termKey, type Term } from "./personalTerms.ts";
import { materialsTerms } from "./translationTerms.ts";

export type SelectionSettings = Pick<
  Config,
  "language" | "glossary" | "autoTranslate"
> & { personal?: Term[]; appleTranslation?: boolean };
type Dictionary = Pick<SelectionSettings, "glossary" | "personal">;
type Options = Dictionary &
  Pick<SelectionSettings, "language" | "appleTranslation">;
type Span = { text: string; replacement?: string };
export const targetCode = (language: string) =>
  language === "English" ? "en" : language === "日本語" ? "ja" : "zh-Hans";

function glossaryEntries({ glossary, personal }: Dictionary) {
  const terms = new Map<string, string>();
  for (const [key, value] of materialsTerms)
    terms.set(key.toLowerCase(), value);
  // Preserve older free-form prompt notes. Only a short, literal name = value
  // line can add or override a term. No user-supplied regular expressions.
  for (const line of glossary.slice(0, 1600).split("\n")) {
    const [source, translation, extra] = line.split("=");
    const key = normalize(source).toLowerCase();
    const value = translation?.trim();
    if (
      extra === undefined &&
      key &&
      key.length <= 96 &&
      value &&
      value.length <= 120
    )
      terms.set(key, value);
  }
  for (const term of personal || [])
    terms.set(termKey(term.source), term.translation);
  // Expand only known countable nouns, after local overrides. Never stem
  // arbitrary selections (notably "states" in "density of states").
  for (const [name] of materialsTerms) {
    const key = name.toLowerCase();
    if (
      !/(?:adatom|vacancy|pseudopotential|function|gap|state|energy|functional|zone|level|barrier|constant|mesh|interaction|difference|approximation)$/.test(
        key,
      )
    )
      continue;
    const plural = key.endsWith("y")
      ? key.slice(0, -1) + "ies"
      : key.endsWith("mesh")
        ? key + "es"
        : key + "s";
    if (!terms.has(plural)) terms.set(plural, terms.get(key)!);
  }
  return terms;
}

function lookup(terms: Map<string, string>, text: string) {
  const key = termKey(text);
  return terms.get(key) ?? terms.get(key.toLowerCase());
}
export function currentDefinition(text: string, dictionary: Dictionary) {
  return lookup(glossaryEntries(dictionary), text);
}

// Keep ambiguous single words (spin, relaxation) out of sentences. Two
// specialized nouns can be pinned as well as compound terms.
export function planSelection(input: string, settings: Options) {
  if (!input.trim() || input.length > 8000)
    throw Error("请选择 1 到 8000 字符的文本");
  const target = targetCode(settings.language);
  const plain = {
    target,
    spans: [{ text: input.trim() }] as Span[],
    exact: "",
  };
  if (target !== "zh-Hans") return plain;
  const terms = glossaryEntries(settings);
  const text = input.trim();
  const exact = lookup(terms, text);
  if (exact) return { ...plain, exact };
  const keys = [...terms.keys()]
    .filter(
      (key) =>
        /^[a-z0-9]+([ -][a-z0-9]+)+$/.test(key) ||
        /^(adatom|pseudopotential)s?$/.test(key) ||
        (key.length >= 2 && symbolKey(key)),
    )
    .sort((a, b) => b.length - a.length)
    .map((key) =>
      key.replaceAll(" ", "\\s+").replaceAll("-", "[-‐‑‒–](?:\\s*\\n\\s*)?"),
    );
  const phrases = new RegExp(
    "(^|[^\\p{L}\\p{N}_])(" + keys.join("|") + ")(?![\\p{L}\\p{N}_])",
    "giu",
  );
  const spans: Span[] = [];
  let offset = 0;
  for (const m of text.matchAll(phrases)) {
    const replacement = lookup(terms, m[2]);
    if (!replacement) continue;
    const start = m.index + m[1].length;
    if (start > offset) spans.push({ text: text.slice(offset, start) });
    spans.push({
      text: m[2],
      replacement,
    });
    offset = start + m[2].length;
    if (spans.length >= 510) return plain;
  }
  if (!offset) return plain;
  if (offset < text.length) spans.push({ text: text.slice(offset) });
  return { target, spans, exact: "" };
}

export async function localTranslation(
  input: string,
  settings: Options,
): Promise<Output> {
  const { exact, target, spans } = planSelection(input, settings);
  if (exact) return { text: exact, model: "本机术语", version: "1" };
  if (settings.appleTranslation === false)
    throw Error(
      "本机可查词典。系统整句翻译需要 macOS 26 或更高版本及已下载的语言。",
    );
  const result = await api<Output>("translateApple", {
    request: { target, spans },
  });
  resumeTranslation(settings.language);
  return result;
}

// A failed automatic request pauses this target until an explicit successful
// translation, a settings change or restart. Never queue a timer to retry.
const paused = new Set<string>();
export const pauseTranslation = (language: string) =>
  paused.add(targetCode(language));
export const resumeTranslation = (language: string) =>
  paused.delete(targetCode(language));
export const isPaused = (language: string) => paused.has(targetCode(language));

export type GoogleSession = { project: string; token: string };
export const validProject = (id: string) =>
  /^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{1,20})$/.test(id);

// Called by the reader button only. Never reuse a model token or pass the
// processed Apple spans, glossary, file name, document body or nearby text.
export async function googleTranslation(
  original: string,
  language: string,
  article: Article,
  session: GoogleSession,
  remaining: number,
): Promise<Output> {
  if (article.data.localOnly !== false || article.data.deleted || !article.rev)
    throw Error("当前文献未授权发送至 Google");
  if (!validProject(session.project) || !session.token || remaining < 1)
    throw Error("请在模型设置中检查 Google 翻译凭据和本次剩余次数");
  if (!original.trim() || original.length > 8000)
    throw Error("请选择 1 到 8000 字符的文本");
  return api<Output>("translateGoogle", {
    request: {
      project: session.project,
      token: session.token,
      paper: article.doc,
      revision: article.rev,
      consent: true,
      target: targetCode(language),
      text: original,
    },
  });
}
