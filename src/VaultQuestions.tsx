import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Link2, Upload } from "lucide-react";
import { Modal } from "./Forms";
import { api, err } from "./model";
import { observationLabel } from "./observations";
import type { Evidence } from "./evidence";
import {
  bindQuestion,
  checkVault,
  indexTopics,
  linkedRecords,
  maxVaultBytes,
  parseQuestions,
  reconcile,
  saveVault,
  stale,
  type QuestionList,
  type VaultState,
} from "./vaultLinks";
import "./vaultQuestions.css";

type Props = {
  all: Evidence[];
  selected: Evidence[];
  conflicts: Set<string>;
  state: VaultState;
  list?: QuestionList;
  onList: (list: QuestionList) => void;
  update: (next: VaultState) => void;
  close: () => void;
};

export function VaultQuestions({
  all,
  selected,
  conflicts,
  state,
  list,
  onList,
  update,
  close,
}: Props) {
  const [topicId, setTopic] = useState("");
  const [question, choose] = useState("");
  const [filter, search] = useState("");
  const [obs, selectObs] = useState("");
  const [message, tell] = useState("");
  const [error, fail] = useState("");
  const [clear, askClear] = useState(false);
  const [busy, wait] = useState(false);
  const alive = useRef(true);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const currentTopics = useMemo(() => list && indexTopics(list), [list]);
  const topic = list?.topics.find((t) => t.id === topicId);
  const terms = filter.toLocaleLowerCase().trim().split(/\s+/);
  const questions =
    topic?.questions.filter((q) =>
      terms.every((term) =>
        (q.id + " " + q.title).toLocaleLowerCase().includes(term),
      ),
    ) || [];
  const chosen = questions.find((q) => String(q.id) === question);
  const first = selected[0]?.row.data;
  const values =
    selected.length === 1 && first?.kind === "intent"
      ? (first.observations ?? [])
      : [];
  const records = linkedRecords(selected, state.links, obs, conflicts);
  const entries = new Map(all.map((e) => [e.row.doc, e]));
  const ids = new Set(selected.map((e) => e.row.doc));
  const shown = state.links.filter((l) => !ids.size || ids.has(l.intent));
  const replacing = shown.filter((l) => !obs || l.observation === obs).length;
  const [limit, more] = useState(20);
  const validRange = !obs || values.some((o) => o.id === obs);
  const conflictsFound = selected.some(
    (e) => conflicts.has(e.row.doc) || conflicts.has(e.paper.doc),
  );
  const blocked = !selected.length || !validRange || busy || !!state.error;
  function reset() {
    tell("");
    fail("");
    askClear(false);
  }
  async function upload(file?: File) {
    if (!file || busy) return;
    reset();
    wait(true);
    try {
      if (
        !file.name.toLowerCase().endsWith(".json") ||
        !file.size ||
        file.size > maxVaultBytes
      )
        throw Error("请选择不超过 2 MiB 的 JSON 问题清单");
      const bytes = await file.arrayBuffer();
      if (!alive.current) return;
      const next = parseQuestions(bytes);
      const revised = reconcile(state.links, next);
      const changed = revised.filter((l, i) => l !== state.links[i]).length;
      if (changed) update(saveVault(state, revised));
      onList(next);
      setTopic("");
      choose("");
      search("");
      tell(
        "已载入 " +
          next.topics.length +
          " 个课题" +
          (changed ? "，" + changed + " 项关联需核对" : "") +
          (next.topics.some((t) => t.questions.length)
            ? "。请选课题和问题。"
            : "。清单内没有可选问题。"),
      );
    } catch (e) {
      if (alive.current) fail(err(e));
    } finally {
      if (alive.current) wait(false);
    }
  }
  function persist(next: () => VaultState["links"], note: string) {
    reset();
    try {
      update(saveVault(state, next()));
      tell(note);
    } catch (e) {
      fail(err(e));
    }
  }
  async function output() {
    if (blocked || !records.length) return;
    reset();
    wait(true);
    try {
      checkVault(state);
      const dest = await api<string | null>("export", {
        text:
          JSON.stringify(
            { schema: "adatom.observations.v1", records },
            null,
            2,
          ) + "\n",
        name: "Adatom-vault-observations.json",
      });
      tell(dest ? "已导出 " + records.length + " 条关联摘录" : "已取消");
    } catch (e) {
      fail(err(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="关联 AILab3 问题" large close={close}>
      <div className="formBody vaultQuestions">
        {state.error && <p className="notice">{state.error}</p>}
        <div className="vaultBar">
          <button
            className="plain"
            disabled={busy || !!state.error}
            onClick={() => picker.current?.click()}
          >
            <Upload />
            选择问题清单
          </button>
          <span hidden>
            <input
              ref={picker}
              aria-label="选择 AILab3 问题 JSON"
              type="file"
              accept=".json,application/json"
              disabled={busy || !!state.error}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                void upload(file);
              }}
            />
          </span>
          <small>
            {list
              ? "工作区 " +
                list.workspace.slice(0, 8) +
                " · " +
                list.topics.length +
                " 个课题"
              : "从 Research Vault 导出后，在这里选择 JSON。"}
          </small>
        </div>
        {list && (
          <section className="vaultChoice">
            <label>
              课题
              <select
                value={topicId}
                onChange={(e) => {
                  reset();
                  setTopic(e.target.value);
                  choose("");
                  search("");
                }}
              >
                <option value="">选择课题</option>
                {list.topics.map((t) => (
                  <option
                    key={t.id}
                    disabled={!t.questions.length}
                    value={t.id}
                  >
                    {t.title} · {t.id.slice(0, 7)}
                  </option>
                ))}
              </select>
            </label>
            {topic && (
              <>
                <label>
                  筛选问题
                  <input
                    type="search"
                    placeholder="关键词或问题编号"
                    value={filter}
                    onChange={(e) => {
                      reset();
                      search(e.target.value);
                      choose("");
                    }}
                  />
                </label>
                <label className="vaultWide">
                  研究问题
                  <select
                    value={question}
                    onChange={(e) => {
                      reset();
                      choose(e.target.value);
                    }}
                  >
                    <option value="">
                      {questions.length ? "请选择问题" : "没有匹配的问题"}
                    </option>
                    {questions.map((q) => (
                      <option key={q.id} value={q.id}>
                        问题 {q.id} · {q.title.slice(0, 145)}
                      </option>
                    ))}
                  </select>
                </label>
                {chosen && (
                  <div className="vaultWide vaultPreview">
                    <p>{chosen.title}</p>
                    {chosen.sources.length > 0 && (
                      <small>来源记录 {chosen.sources.join("、")}</small>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}
        {selected.length ? (
          <>
            <p>
              <strong>已选 {selected.length} 条引用</strong> ·{" "}
              {selected
                .slice(0, 3)
                .map((e) => e.paper.data.citeKey || e.paper.data.title)
                .join("、")}
              {selected.length > 3 ? "…" : ""}
            </p>
            {!!values.length && (
              <label>
                关联与导出范围
                <select
                  value={obs}
                  onChange={(e) => {
                    reset();
                    selectObs(e.target.value);
                  }}
                >
                  <option value="">
                    整条引用 · 共 {values.length} 条数据摘录
                  </option>
                  {values.map((o, i) => (
                    <option key={o.id} value={o.id}>
                      摘录 {i + 1} · {observationLabel(o)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {conflictsFound && (
              <p className="notice">
                有未解决的修订冲突，请先核对。冲突记录不参与关联导出。
              </p>
            )}
            {!validRange && (
              <p className="notice">所选摘录已变化，请重新选择。</p>
            )}
            <div className="vaultBar">
              <button
                className="primary"
                disabled={blocked || conflictsFound || !chosen}
                onClick={() => {
                  if (list && chosen)
                    persist(
                      () =>
                        bindQuestion(
                          state.links,
                          selected,
                          obs,
                          list,
                          topicId,
                          chosen.id,
                          conflicts,
                        ),
                      "关联已保存在本机",
                    );
                }}
              >
                <Link2 />
                {replacing ? "替换所选关联" : "关联所选问题"}
              </button>
              {replacing > 0 && <small>将替换 {replacing} 项本机关联</small>}
              {obs && !replacing && shown.some((l) => !l.observation) && (
                <small>此摘录优先使用单独关联</small>
              )}
            </div>
          </>
        ) : (
          <p className="notice">
            请返回证据表勾选引用，或点击某条引用旁的「关联问题」。笔记、批注和摘要不参与。
          </p>
        )}
        {!!shown.length && (
          <div className="vaultSaved">
            <h3>
              {selected.length ? "所选引用的关联" : "本库全部关联"} ·{" "}
              {shown.length}
            </h3>
            {shown.slice(0, limit).map((l) => {
              const e = entries.get(l.intent);
              const missing =
                list?.workspace === l.workspace &&
                currentTopics?.get(l.topic)?.questions.has(l.question) ===
                  false;
              const d = e?.row.data;
              const value =
                d?.kind === "intent"
                  ? d.observations?.find((o) => o.id === l.observation)
                  : undefined;
              return (
                <div
                  className="vaultBinding"
                  key={JSON.stringify([l.intent, l.observation])}
                >
                  <div>
                    <small>
                      {e?.paper.data.citeKey ||
                        e?.paper.data.title ||
                        "原引用不可用"}{" "}
                      ·{" "}
                      {l.observation
                        ? value
                          ? observationLabel(value)
                          : "原摘录不可用"
                        : "整条引用"}{" "}
                      · 工作区 {l.workspace.slice(0, 8)}
                    </small>
                    <p>
                      {l.topicTitle} · 问题 {l.question} · {l.title}
                    </p>
                    {stale(l, e, conflicts) && (
                      <small className="dangerText">
                        {missing
                          ? "关联待核对。当前清单列出了该课题，但未列出此问题。核对并重新关联后才能导出。"
                          : "版本待核对，重新关联后才能导出"}
                      </small>
                    )}
                  </div>
                  <button
                    className="plain"
                    disabled={busy}
                    onClick={() =>
                      persist(
                        () => state.links.filter((item) => item !== l),
                        "已解除本机关联",
                      )
                    }
                  >
                    解除
                  </button>
                </div>
              );
            })}
            {shown.length > limit && (
              <button className="plain" onClick={() => more((n) => n + 20)}>
                显示更多
              </button>
            )}
          </div>
        )}
        <p className="muted">
          清单只在本次证据表中打开。已关联的问题标题和编号以明文保存在本机，不进入文献库、同步或备份。同一工作区的清单列出了课题却未列出原问题时，相关关联将暂停导出，需重新核对。
        </p>
        {state.raw !== null && !selected.length && (
          <div className="vaultBar">
            <button
              className="plain"
              disabled={busy}
              onClick={() =>
                clear
                  ? persist(() => [], "已移除本库全部本机关联")
                  : askClear(true)
              }
            >
              {clear ? "确认清除全部本机关联" : "清除本库的本机关联"}
            </button>
            {clear && (
              <button className="plain" onClick={() => askClear(false)}>
                取消
              </button>
            )}
          </div>
        )}
        {selected.length > 0 && (
          <p className="muted">
            关联 JSON
            仅含所选、有效关联的摘录。保留原摘录与文献字段，另附工作区、课题和问题编号，不附问题文字。请核对保存位置。
          </p>
        )}
        {error && (
          <p role="alert" className="dangerText">
            {error}
          </p>
        )}
      </div>
      <footer className="vaultFooter">
        <span role="status">{message}</span>
        <button className="plain" onClick={close}>
          返回证据表
        </button>
        {!!selected.length && (
          <button
            disabled={blocked || !records.length}
            className="accent"
            onClick={output}
          >
            <Download />
            导出关联 JSON · {records.length} 条
          </button>
        )}
      </footer>
    </Modal>
  );
}
