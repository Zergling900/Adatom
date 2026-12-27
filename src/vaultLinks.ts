import type { Evidence } from "./evidence.ts";
import type { Snapshot } from "./model.ts";
import { observations } from "./observations.ts";

export const maxVaultBytes = 2 * 1024 * 1024;
const maxQuestions = 10_000;
export type Question = { id: number; title: string; sources: number[] };
type Topic = { id: string; title: string; questions: Question[] };
export type QuestionList = {
  schema: "research-vault.ailab3.v1";
  workspace: string;
  topics: Topic[];
};
type Ref = { workspace: string; topic: string; question: number };
export type VaultLink = Ref & {
  intent: string;
  revision: string;
  paper: string;
  paperRevision: string;
  observation: string;
  topicTitle: string;
  title: string;
  sources: number[];
  review: boolean;
};
export type VaultState = {
  key: string;
  raw: string | null;
  links: VaultLink[];
  error: string;
};

function fields(x: unknown, names: string): x is Record<string, unknown> {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const keys = names.split(" ");
  return (
    Object.keys(x).length === keys.length &&
    keys.every((k) => Object.hasOwn(x, k))
  );
}
const text = (s: unknown): s is string =>
  typeof s === "string" &&
  !!s.trim() &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(s);
const workspaceId = (x: unknown) =>
  typeof x === "string" && /^[0-9a-f]{32}$/.test(x);
const topicId = (x: unknown) =>
  typeof x === "string" && /^[0-9a-f]{20}$/.test(x);
const positive = (x: unknown) =>
  typeof x === "number" && Number.isSafeInteger(x) && x > 0;
const sources = (x: unknown) => Array.isArray(x) && x.every(positive);
const unique = (items: { id: unknown }[]) =>
  new Set(items.map((x) => x.id)).size === items.length;

export function parseQuestions(bytes: ArrayBuffer): QuestionList {
  if (!bytes.byteLength || bytes.byteLength > maxVaultBytes)
    throw Error("请选择不超过 2 MiB 的问题清单");
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw Error("无法读取问题清单，请使用 UTF-8 JSON");
  }
  if (
    !fields(data, "schema workspace topics") ||
    data.schema !== "research-vault.ailab3.v1" ||
    !workspaceId(data.workspace) ||
    !Array.isArray(data.topics)
  )
    throw Error("请选择 Vault 导出的 AILab3 问题清单");
  let count = 0;
  for (const t of data.topics) {
    if (
      !fields(t, "id title questions") ||
      !topicId(t.id) ||
      !text(t.title) ||
      !Array.isArray(t.questions)
    )
      throw Error("课题编号、题名或字段不符合格式");
    count += t.questions.length;
    if (count > maxQuestions) throw Error("单份清单最多包含 10,000 个问题");
    for (const q of t.questions) {
      if (
        !fields(q, "id title sources") ||
        !positive(q.id) ||
        !text(q.title) ||
        !sources(q.sources)
      )
        throw Error("问题或来源编号不符合格式");
    }
    if (!unique(t.questions)) throw Error("同一课题内有重复问题编号");
  }
  if (!unique(data.topics)) throw Error("清单中有重复课题编号");
  // An explicitly listed topic may have lost its last question.
  if (!data.topics.length) throw Error("清单中没有课题");
  return data as QuestionList;
}

function validLink(x: unknown): x is VaultLink {
  return (
    fields(
      x,
      "workspace topic question intent revision paper paperRevision observation topicTitle title sources review",
    ) &&
    text(x.intent) &&
    text(x.revision) &&
    text(x.paper) &&
    text(x.paperRevision) &&
    (x.observation === "" || text(x.observation)) &&
    text(x.topicTitle) &&
    text(x.title) &&
    positive(x.question) &&
    workspaceId(x.workspace) &&
    topicId(x.topic) &&
    sources(x.sources) &&
    typeof x.review === "boolean"
  );
}

export function vaultKey({
  device,
  library,
}: Pick<Snapshot, "device" | "library">) {
  if (!text(device) || !text(library) || device === "unbound") return "";
  return (
    "adatom/v1/" +
    encodeURIComponent(device) +
    "/vault-links-v1/" +
    encodeURIComponent(library)
  );
}

export function readVault(key: string): VaultState {
  const state: VaultState = { key, raw: null, links: [], error: "" };
  try {
    if (!key) throw Error();
    state.raw = localStorage.getItem(key);
    if (state.raw !== null) {
      const links: unknown = JSON.parse(state.raw);
      if (
        !Array.isArray(links) ||
        !links.every(validLink) ||
        new Set(links.map((l) => JSON.stringify([l.intent, l.observation])))
          .size !== links.length
      )
        throw Error();
      state.links = links;
    }
  } catch {
    state.error = "无法读取当前库的本机关联，原记录未覆盖。";
  }
  return state;
}

export function checkVault(state: VaultState) {
  if (!state.key || localStorage.getItem(state.key) !== state.raw)
    throw Error("本机关联已变化，请关闭后重开证据表");
}

export function saveVault(state: VaultState, links: VaultLink[]): VaultState {
  checkVault(state);
  if (links.length && (state.error || !links.every(validLink)))
    throw Error("关联内容异常，未保存");
  const raw = links.length ? JSON.stringify(links) : null;
  if (raw && new TextEncoder().encode(raw).byteLength > maxVaultBytes)
    throw Error("本机关联超过 2 MiB，请先减少选择或解除旧关联");
  try {
    if (raw) localStorage.setItem(state.key, raw);
    else localStorage.removeItem(state.key);
  } catch {
    throw Error("无法写入本机存储，关联没有改变");
  }
  return { key: state.key, links, raw, error: "" };
}

export function indexTopics(list: QuestionList) {
  return new Map(
    list.topics.map((t) => [
      t.id,
      {
        title: t.title,
        questions: new Map(t.questions.map((q) => [q.id, q])),
      },
    ]),
  );
}

export function reconcile(links: VaultLink[], list: QuestionList) {
  const index = indexTopics(list);
  return links.map((l) => {
    if (l.workspace !== list.workspace || l.review) return l;
    const topic = index.get(l.topic);
    // Absent topics are out of scope. Within a listed topic, require explicit
    // review if a previously linked question was omitted or removed.
    if (!topic) return l;
    const question = topic.questions.get(l.question);
    return !question ||
      topic.title !== l.topicTitle ||
      question.title !== l.title ||
      JSON.stringify(question.sources) !== JSON.stringify(l.sources)
      ? { ...l, review: true }
      : l;
  });
}

export function stale(
  link: VaultLink,
  e?: Evidence,
  conflicts = new Set<string>(),
) {
  return (
    link.review ||
    !e ||
    e.row.data.kind !== "intent" ||
    conflicts.has(e.row.doc) ||
    conflicts.has(e.paper.doc) ||
    link.intent !== e.row.doc ||
    link.revision !== e.row.rev ||
    link.paper !== e.paper.doc ||
    link.paperRevision !== e.paper.rev ||
    (!!link.observation &&
      !e.row.data.observations?.some((o) => o.id === link.observation))
  );
}

export function bindQuestion(
  links: VaultLink[],
  targets: Evidence[],
  observation: string,
  list: QuestionList,
  topicId: string,
  questionId: number,
  conflicts = new Set<string>(),
) {
  const topic = list.topics.find((t) => t.id === topicId);
  const q = topic?.questions.find((q) => q.id === questionId);
  if (!topic || !q || !targets.length || (observation && targets.length !== 1))
    throw Error("请先选择引用记录和问题");
  const rows = new Set(targets.map((e) => e.row.doc));
  const next = links.filter(
    (l) =>
      !rows.has(l.intent) || (observation && l.observation !== observation),
  );
  for (const e of targets) {
    const l: VaultLink = {
      workspace: list.workspace,
      topic: topic.id,
      question: q.id,
      intent: e.row.doc,
      revision: e.row.rev,
      paper: e.paper.doc,
      paperRevision: e.paper.rev,
      observation,
      topicTitle: topic.title,
      title: q.title,
      sources: q.sources,
      review: false,
    };
    if (!validLink(l) || stale(l, e, conflicts))
      throw Error("记录有冲突或已变化，请核对后再关联");
    next.push(l);
  }
  return next;
}

export function linkedRecords(
  selected: Evidence[],
  links: VaultLink[],
  observation: string,
  conflicts = new Set<string>(),
) {
  const entries = new Map(selected.map((e) => [e.row.doc, e]));
  const byTarget = new Map(
    links.map((l) => [JSON.stringify([l.intent, l.observation]), l]),
  );
  return observations(selected).flatMap((row) => {
    if (observation && row.id !== observation) return [];
    // A specific link always takes priority. A stale override must never silently fall back.
    const l =
      byTarget.get(JSON.stringify([row.intentId, row.id])) ??
      byTarget.get(JSON.stringify([row.intentId, ""]));
    if (!l || stale(l, entries.get(row.intentId), conflicts)) return [];
    const ailab3: Ref = {
      workspace: l.workspace,
      topic: l.topic,
      question: l.question,
    };
    return [{ ...row, ailab3 }];
  });
}
