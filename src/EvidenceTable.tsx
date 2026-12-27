import { useMemo, useState } from "react";
import {
  BookmarkPlus,
  Copy,
  Download,
  FileText,
  Link2,
  Search,
  X,
} from "lucide-react";
import {
  api,
  change,
  copyText,
  create,
  err,
  yearLabel,
  type Row,
  type Editor,
  type Article,
  type Snapshot,
} from "./model";
import { Modal } from "./Forms";
import { NoteBody } from "./NoteBody";
import {
  citationCommand,
  evidenceFor,
  evidenceMarkdown,
  filterEvidence,
  markIntent,
  type KindFilter,
  type Evidence,
} from "./evidence";
import { observationCSV, observationJSON, observations } from "./observations";
import type { Jump } from "./Reader";
import type { Entry } from "./Inspector";
import { VaultQuestions } from "./VaultQuestions";
import {
  readVault,
  vaultKey,
  stale,
  type QuestionList,
  type VaultLink,
} from "./vaultLinks";

type Props = {
  rows: Row[];
  snap: Snapshot;
  editor: Editor;
  project: string;
  close: () => void;
  edit: (entry: Entry) => void;
  open: (paper: Article, hash: string, jump?: Jump) => void;
  locate: (paper: Article) => void;
};
export default function EvidenceTable({
  rows,
  snap,
  editor,
  project,
  open,
  close,
  edit,
  locate,
}: Props) {
  const all = useMemo(() => evidenceFor(rows), [rows]);
  const projects = [
    ...new Set(all.map((i) => i.project).filter(Boolean)),
  ].sort();
  const [format, chooseFormat] = useState<"md" | "csv" | "json" | "sqlite">(
    "md",
  );
  const [kind, pick] = useState<KindFilter>("all");
  const [scope, choose] = useState(project);
  const [query, set] = useState("");
  const [feedback, tell] = useState("");
  const [limit, expand] = useState(60);
  const [marked, mark] = useState<string[]>([]);
  const [busy, wait] = useState(false);
  const [vault, setVault] = useState(() => readVault(vaultKey(snap)));
  const [list, onList] = useState<QuestionList>();
  const [targets, inspect] = useState<string[]>();
  const conflicts = useMemo(() => {
    const seen = new Set<string>(),
      dup = new Set<string>();
    for (const r of snap.revisions) {
      if (seen.has(r.doc)) dup.add(r.doc);
      seen.add(r.doc);
    }
    return dup;
  }, [snap.revisions]);
  const byIntent = useMemo(() => {
    const m = new Map<string, VaultLink[]>();
    for (const link of vault.links) {
      if (!m.has(link.intent)) m.set(link.intent, []);
      m.get(link.intent)!.push(link);
    }
    return m;
  }, [vault.links]);
  const shown = filterEvidence(all, kind, scope, query);
  const output = shown.filter(
    (e) => !marked.length || marked.includes(e.row.doc),
  );
  const dataCount = observations(output).length;
  const exporting = format === "md" || !dataCount ? "md" : format;
  function reset() {
    mark([]);
    expand(60);
    tell("");
  }
  async function action(fn: () => Promise<string>) {
    if (busy) return;
    wait(true);
    try {
      tell(await fn());
    } catch (e) {
      tell(err(e));
    } finally {
      wait(false);
    }
  }
  function jump(e: Evidence, page: number) {
    if (!e.hash || !e.paper.data.files.some((f) => f.hash === e.hash))
      return tell("当前书目缺少对应版本，请先核对附件");
    if (!snap.available.includes(e.hash) && !snap.folder)
      return tell("本机没有此文件，请先补齐或连接交换目录");
    close();
    open(e.paper, e.hash, { page, hash: e.hash, rects: e.rects });
  }
  if (targets) {
    const ids = new Set(targets);
    return (
      <VaultQuestions
        all={all}
        selected={all.filter(
          (e) => ids.has(e.row.doc) && e.row.data.kind === "intent",
        )}
        conflicts={conflicts}
        list={list}
        onList={onList}
        state={vault}
        update={setVault}
        close={() => inspect(undefined)}
      />
    );
  }
  return (
    <Modal title="证据表" close={close} large>
      <div className="evidenceLayout">
        <div className="evidenceFilters">
          <div className="search">
            <Search />
            <input
              type="search"
              placeholder="查找选段、章节、用途或引用键"
              value={query}
              onChange={(e) => {
                set(e.target.value);
                reset();
              }}
            />
            {!!query && (
              <button
                aria-label="清空查询"
                onClick={() => {
                  set("");
                  reset();
                }}
              >
                <X />
              </button>
            )}
          </div>
          <select
            aria-label="证据类型"
            value={kind}
            onChange={(e) => {
              const k = e.target.value as KindFilter;
              pick(k);
              if (["note", "mark", "summary"].includes(k)) choose("");
              reset();
            }}
          >
            <option value="all">引用、批注与笔记</option>
            <option value="pending">待引用</option>
            <option value="cited">已引用</option>
            <option value="data">数据摘录</option>
            <option value="mark">高亮与划线</option>
            <option value="note">个人笔记</option>
            <option value="summary">AI 摘要 · 待核对</option>
          </select>
          {["pending", "cited", "all", "data"].includes(kind) && (
            <select
              aria-label="引用项目"
              value={scope}
              onChange={(e) => {
                choose(e.target.value);
                reset();
              }}
            >
              <option value="">全部项目</option>
              {projects.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
          <button
            className="plain"
            disabled={busy}
            onClick={() => inspect(marked)}
          >
            <Link2 />
            AILab3 问题
          </button>
        </div>
        <div className="evidenceNotice">
          {kind === "data"
            ? "仅导出所选引用中的数据摘录。JSON 保留数值的原始写法，CSV 供表格软件查看。"
            : kind === "summary"
              ? "模型输出仅供核对。页码对应论文页面，不能证明结论。"
              : scope
                ? "仅展示明确归入此项目的引用记录。"
                : "每条引用用途单独列出。点击文献题名查看书目，点击页码核对原文。"}
        </div>
        <div
          className="evidenceScroll"
          key={JSON.stringify([kind, scope, query])}
        >
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="选择全部筛选结果"
                    checked={shown.length > 0 && marked.length === shown.length}
                    onChange={(e) =>
                      mark(e.target.checked ? shown.map((i) => i.row.doc) : [])
                    }
                  />
                </th>
                <th>文献与引用键</th>
                <th>内容与用途</th>
                <th>项目与出处</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map((e) => {
                const d = e.row.data;
                const links = byIntent.get(e.row.doc);
                return (
                  <tr key={e.row.doc}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label="选择本条"
                        checked={marked.includes(e.row.doc)}
                        onChange={(v) =>
                          mark(
                            v.target.checked
                              ? [...marked, e.row.doc]
                              : marked.filter((x) => x !== e.row.doc),
                          )
                        }
                      />
                    </td>
                    <td>
                      <button
                        className="evidenceTitle"
                        onClick={() => {
                          close();
                          locate(e.paper);
                        }}
                      >
                        {e.paper.data.title}
                      </button>
                      <small>{yearLabel(e.paper.data)}</small>
                      <code>{e.paper.data.citeKey}</code>
                    </td>
                    <td>
                      <span
                        className={
                          "state " +
                          (d.kind === "intent" && d.cited ? "done" : "reading")
                        }
                      >
                        {e.label}
                      </span>
                      {e.text.length > 300 ? (
                        <details>
                          <summary>{e.text.slice(0, 154)}…</summary>
                          {d.kind === "note" ? (
                            <NoteBody text={e.text} />
                          ) : (
                            <p>{e.text}</p>
                          )}
                        </details>
                      ) : (
                        e.text &&
                        (d.kind === "note" ? (
                          <NoteBody text={e.text} />
                        ) : (
                          <p>{e.text}</p>
                        ))
                      )}
                      {e.detail && <p className="evidenceDetail">{e.detail}</p>}
                      {!e.text && !e.detail && (
                        <p className="muted">尚未填写用途或选段</p>
                      )}
                      <div className="line">
                        {d.kind !== "summary" && (
                          <button onClick={() => edit(e.row as Entry)}>
                            编辑
                          </button>
                        )}
                        {d.kind === "mark" && (
                          <button
                            onClick={() => {
                              const data = markIntent(e);
                              edit({
                                ...create(data),
                                data,
                                created: Date.now(),
                                rev: "",
                                device: "",
                              });
                            }}
                          >
                            <BookmarkPlus />
                            标记待引用
                          </button>
                        )}
                        {d.kind === "intent" && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              action(async () => {
                                await editor.save([
                                  change(e.row, { cited: !d.cited }),
                                ]);
                                mark((ids) =>
                                  ids.filter((id) => id !== e.row.doc),
                                );
                                return d.cited
                                  ? "已恢复待引用"
                                  : "已标记为已引用";
                              })
                            }
                          >
                            {d.cited ? "恢复待引用" : "标记已引用"}
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      <b>{e.project}</b>
                      <small>
                        {[e.manuscript, e.section].filter(Boolean).join(" / ")}
                      </small>
                      {e.page && (
                        <button
                          className="accent"
                          onClick={() => jump(e, e.page!)}
                        >
                          <FileText />第 {e.page} 页
                        </button>
                      )}
                      {e.references.map((ref) => (
                        <button
                          className="accent"
                          key={ref.page}
                          title={ref.excerpt}
                          onClick={() => jump(e, ref.page)}
                        >
                          第 {ref.page} 页
                        </button>
                      ))}
                      {d.kind === "intent" && (
                        <button
                          className="accent"
                          disabled={busy}
                          onClick={() => inspect([e.row.doc])}
                        >
                          {links
                            ? links.some((l) => stale(l, e, conflicts))
                              ? "关联待核对"
                              : "查看关联 · " + links.length
                            : "关联问题"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && (
            <p className="hint">
              没有符合条件的记录。阅读中可以选中原文并标记待引用。
            </p>
          )}
          {shown.length > limit && (
            <button className="plain" onClick={() => expand((n) => n + 60)}>
              显示更多
            </button>
          )}
        </div>
      </div>
      <footer className="evidenceActions">
        <span role="status">
          {feedback ||
            (marked.length
              ? "已选 " + output.length + " 条"
              : "共 " + output.length + " 条 · 默认导出筛选结果")}
        </span>
        <button
          className="plain"
          disabled={!output.length || busy}
          onClick={() =>
            action(async () => {
              await copyText(citationCommand(output));
              return "已复制去重的 LaTeX 引用命令";
            })
          }
        >
          <Copy />
          复制引用
        </button>
        {dataCount > 0 && (
          <select
            aria-label="证据导出格式"
            value={exporting}
            disabled={busy}
            onChange={(e) => chooseFormat(e.target.value as typeof format)}
          >
            <option value="md">证据表 Markdown</option>
            <option value="csv">数据 CSV · {dataCount} 条</option>
            <option value="json">数据 JSON · {dataCount} 条</option>
            <option value="sqlite">数据 SQLite · {dataCount} 条</option>
          </select>
        )}
        <button
          className="primary"
          disabled={!output.length || busy}
          onClick={() =>
            action(async () => {
              const dest =
                exporting === "sqlite"
                  ? await api<string | null>("exportData", {
                      selections: output
                        .filter(
                          (i) =>
                            i.row.data.kind === "intent" &&
                            i.row.data.observations?.length,
                        )
                        .map((i) => ({
                          intentRevision: i.row.rev,
                          paperRevision: i.paper.rev,
                        })),
                    })
                  : await api<string | null>("export", {
                      text:
                        exporting === "md"
                          ? evidenceMarkdown(output)
                          : exporting === "csv"
                            ? observationCSV(output)
                            : observationJSON(output),
                      name:
                        exporting === "md"
                          ? "Adatom-evidence.md"
                          : "Adatom-observations." + exporting,
                    });
              return dest
                ? "已导出 " +
                    (exporting === "md" ? output.length : dataCount) +
                    " 条"
                : "已取消";
            })
          }
        >
          <Download />
          {exporting === "md"
            ? "导出 Markdown"
            : exporting === "sqlite"
              ? "导出 SQLite"
              : "导出 " + exporting.toUpperCase()}
        </button>
      </footer>
    </Modal>
  );
}
