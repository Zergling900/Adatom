import { ArticleActions } from "./PaperTools";
import { useState } from "react";
import { Modal } from "./Forms";
import {
  HardDrive,
  BookmarkPlus,
  Check,
  ChevronRight,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Highlighter,
  NotebookPen,
  Pencil,
  Pin,
  Plus,
  Quote,
  Star,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  api,
  change,
  copyText,
  create,
  err,
  hashOf,
  selectRows,
  states,
  type Article,
  type Editor,
  type Intent,
  type Mark,
  type Note,
  type Row,
  type Snapshot,
  type Status,
} from "./model";
import { NoteBody } from "./NoteBody";
import { ReadingProgress } from "./LiteratureTools";
import { ReadingSummary } from "./ReadingSummary";
import type { Jump } from "./Reader";

export type Panel = "info" | "notes" | "intents" | "ai" | "research";
export type Entry = Row<Note | Mark | Intent>;
export function Inspector({
  research,
  chat,
  article,
  openHashes,
  rows,
  snap,
  panel,
  tab,
  open,
  editor,
  edit,
  detail,
  cite,
  attach,
  repair,
  exportOne,
  archive,
  project,
}: {
  research: React.ReactNode;
  chat?: (el: HTMLDivElement | null) => void;
  article: Article;
  openHashes: string[];
  rows: Row[];
  snap: Snapshot;
  panel: Panel;
  tab: (t: Panel) => void;
  open: (hash: string, jump?: Jump) => void;
  editor: Editor;
  edit: () => void;
  detail: (entry: Entry) => void;
  cite: () => void;
  attach: () => void;
  repair: (source: string) => void;
  exportOne: () => void;
  archive: () => void;
  project: (s: string) => void;
}) {
  const p = article.data;
  const [release, confirm] = useState<string>();
  const [missing, chooseFile] = useState<{ source: string; name: string }>();
  const [working, setWorking] = useState(false);
  async function freeCopy() {
    if (!release || openHashes.includes(release) || working) return;
    setWorking(true);
    try {
      await api("releaseDownload", { hash: release });
      await editor.refresh();
      editor.notice("已释放按需副本，书目、索引和批注仍可用");
    } catch (e) {
      editor.notice(err(e), true);
    } finally {
      setWorking(false);
      confirm(undefined);
    }
  }
  const mine = rows.filter(
    (r) => "paper" in r.data && r.data.paper === article.doc,
  );
  const readings = selectRows(mine, "summary")
    .filter(
      (r) =>
        r.data.scope === "full" && p.files.some((f) => f.hash === r.data.hash),
    )
    .sort((a, b) => b.created - a.created);
  const notes = selectRows(mine, "note").sort((a, b) => b.created - a.created);
  const marks = selectRows(mine, "mark").sort(
    (a, b) => a.data.page - b.data.page,
  );
  const intents = selectRows(mine, "intent").sort(
    (a, b) =>
      Number(a.data.cited) - Number(b.data.cited) || b.created - a.created,
  );
  const save = (patch: Partial<typeof p>) =>
    editor.save([change(article, patch)]).catch(() => {});
  const copy = (s: string) =>
    copyText(s)
      .then(() => editor.notice("已复制"))
      .catch((e) => editor.notice(err(e), true));
  const jump = (hash: string, page: number, rects?: Jump["rects"]) => {
    if (!snap.available.includes(hash) && !snap.folder)
      return editor.notice("本机缺少对应的 PDF", true);
    open(hash, { hash, page, rects });
  };
  function remove(entry: Entry) {
    void editor
      .save([change(entry, { deleted: true })], "已移至回收区")
      .catch(() => {});
  }
  function addNote() {
    const data: Note = { kind: "note", paper: article.doc, text: "" };
    detail({ ...create(data), data, created: Date.now(), rev: "", device: "" });
  }
  const pin = async (hash: string, keep: boolean) => {
    try {
      await api("pin", { hash, keep });
      if (keep && !snap.available.includes(hash)) {
        try {
          await api("download", { hash });
        } catch (e) {
          await editor.refresh();
          editor.notice("已请求固定，下次同步会重试 · " + err(e), true);
          return;
        }
      }
      await editor.refresh();
      editor.notice(keep ? "已固定在本机" : "已取消固定，保留本地文件");
    } catch (e) {
      editor.notice(err(e), true);
    }
  };
  const relatedDeleted = mine.filter((e) => e.data.deleted);
  const tabs = (
    <div className="sideTabs">
      <button
        className={panel === "info" ? "on" : ""}
        onClick={() => tab("info")}
      >
        信息
      </button>
      <button
        className={panel === "notes" ? "on" : ""}
        onClick={() => tab("notes")}
      >
        笔记 <span>{notes.length + marks.length || ""}</span>
      </button>
      <button
        className={panel === "intents" ? "on" : ""}
        onClick={() => tab("intents")}
      >
        引用 <span>{intents.length || ""}</span>
      </button>
      <button
        className={panel === "ai" || panel === "research" ? "on" : ""}
        onClick={() => tab("ai")}
      >
        AI
      </button>
    </div>
  );
  if (panel === "ai")
    return (
      <aside className="inspector">
        {tabs}
        <div className="readerChat" aria-label="阅读助手" ref={chat} />
      </aside>
    );
  return (
    <aside className="inspector">
      {missing && (
        <Modal title="补齐 Zotero 缺件" close={() => chooseFile(undefined)}>
          <div className="formBody">
            <p>{p.title}</p>
            <p>
              缺少的原文件为 {missing.name}。请选择同一版本的
              PDF，原有批注按页码和坐标关联，内容不同可能导致位置偏移。
            </p>
            <p>新文件将复制到 Adatom。Zotero 目录保持原样。</p>
            <div className="line">
              <button onClick={() => chooseFile(undefined)}>取消</button>
              <button
                className="primary"
                onClick={() => {
                  repair(missing.source);
                  chooseFile(undefined);
                }}
              >
                选择对应的 PDF
              </button>
            </div>
          </div>
        </Modal>
      )}
      {release && (
        <Modal
          title="释放按需副本"
          close={() => {
            if (!working) confirm(undefined);
          }}
        >
          <div className="formBody">
            <p>
              仅移除此设备上的 PDF
              副本。书目、全文索引、进度和批注会保留。下次打开需要能访问交换目录。
            </p>
            <p>移除前将核对交换目录的全部分片。请另行确认网盘已上传该文件。</p>
            <div className="line">
              <button disabled={working} onClick={() => confirm(undefined)}>
                取消
              </button>
              <button
                className="primary"
                disabled={working || openHashes.includes(release)}
                onClick={freeCopy}
              >
                {working ? "正在核对…" : "核对并释放"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {tabs}
      <div className="detailScroll" key={article.doc + panel}>
        <div className="miniLine">
          <select
            className={"state " + p.status}
            aria-label="阅读状态"
            value={p.status}
            onChange={(e) => save({ status: e.target.value as Status })}
          >
            {Object.entries(states).map(([s, t]) => (
              <option key={s} value={s}>
                {t}
              </option>
            ))}
          </select>
          <span className="spacer" />
          <button
            className={p.starred ? "starred" : ""}
            title={p.starred ? "取消收藏" : "收藏"}
            onClick={() => save({ starred: !p.starred })}
          >
            <Star fill={p.starred ? "currentColor" : "none"} />
          </button>
          <button onClick={edit} title="编辑书目">
            <Pencil />
          </button>
          <button onClick={exportOne} title="引用导出">
            <Download />
          </button>
        </div>
        <h2 className="paperTitle">{p.title}</h2>
        {p.titleZh && p.titleZh !== p.title && (
          <p className="paperTitleZh">{p.titleZh}</p>
        )}
        {panel === "research" ? (
          <>
            <button className="plain full" onClick={() => tab("ai")}>
              返回聊天
            </button>
            {research}
          </>
        ) : panel === "info" ? (
          <>
            <p className="authors">{p.authors.join(" · ") || "作者未录入"}</p>
            <div className="line">
              <button className="primary" onClick={cite}>
                <BookmarkPlus />
                标记待引用
              </button>
              <button className="plain" onClick={exportOne}>
                <Quote />
                导出
              </button>
            </div>
            <ArticleActions article={article} editor={editor} />
            <ReadingProgress doc={article.doc} />
            {readings.map(({ doc, data: s }) => (
              <ReadingSummary
                key={doc}
                summary={s}
                title={p.titleZh || p.title}
                jump={jump}
                attachment={
                  p.files.length > 1
                    ? p.files.findIndex((f) => f.hash === s.hash) + 1
                    : undefined
                }
                copy={copy}
              />
            ))}
            {!readings.length &&
              !p.files.some((f) => f.hash && snap.indexed.includes(f.hash)) && (
                <small>暂无已索引正文，未生成全文阅读摘要。</small>
              )}
            <section>
              <div className="miniLine">
                <h3>附件</h3>
                <span className="spacer" />
                <button title="添加 PDF 附件" onClick={attach}>
                  <FilePlus2 />
                </button>
              </div>
              {p.files.some((f) => f.previousHash) && (
                <p className="hint">
                  来源 PDF 有新版本。旧批注和阅读进度仍与原文件对应。
                </p>
              )}
              {p.files.map((f, i) => {
                const ok = snap.available.includes(f.hash),
                  pinned = snap.pinned.includes(f.hash);
                const progress = snap.progress.find((s) => s.hash === f.hash);
                return (
                  <div className="attachment" key={i}>
                    <button
                      className="file"
                      title={f.localName || f.name}
                      onClick={() =>
                        ok || (f.hash && snap.folder)
                          ? open(f.hash)
                          : !f.hash && f.source
                            ? chooseFile({ source: f.source, name: f.name })
                            : attach()
                      }
                    >
                      <FileText />
                      <div>
                        <b>
                          {ok
                            ? f.relinked
                              ? "打开补齐的 PDF"
                              : f.previousHash
                                ? "打开新版本"
                                : p.files.some(
                                      (other) => other.previousHash === f.hash,
                                    )
                                  ? "打开原版本"
                                  : "打开 PDF"
                            : f.hash && snap.folder
                              ? "下载并打开"
                              : !f.hash && f.source
                                ? "补齐此附件"
                                : "添加本地 PDF"}
                        </b>
                        <small>
                          {ok
                            ? (f.size / 1048576).toFixed(1) +
                              " MB" +
                              (progress ? " · 第 " + progress.page + " 页" : "")
                            : f.hash
                              ? "本机暂无副本"
                              : "Zotero 原件缺失"}
                        </small>
                      </div>
                    </button>
                    {ok &&
                      !pinned &&
                      snap.folder &&
                      snap.downloaded?.includes(f.hash) && (
                        <button
                          title={
                            openHashes.includes(f.hash)
                              ? "请先关闭此 PDF 标签"
                              : "释放按需副本"
                          }
                          aria-label="释放按需副本"
                          disabled={openHashes.includes(f.hash)}
                          onClick={() => confirm(f.hash)}
                        >
                          <HardDrive />
                        </button>
                      )}
                    {(ok || (f.hash && snap.folder)) && (
                      <button
                        title={pinned ? "取消本机固定" : "始终保留在本机"}
                        className={pinned ? "on" : ""}
                        onClick={() => pin(f.hash, !pinned)}
                      >
                        <Pin />
                      </button>
                    )}
                  </div>
                );
              })}
              {!p.files.length && (
                <button className="attachEmpty" onClick={attach}>
                  <Plus />
                  添加 PDF 附件
                </button>
              )}
            </section>
            <section>
              <h3>出版信息</h3>
              <dl>
                {[
                  ["来源", p.journal || p.publisher],
                  ["年份", p.year],
                  [
                    "卷期",
                    [p.volume, p.issue && "(" + p.issue + ")"]
                      .filter(Boolean)
                      .join(" "),
                  ],
                  ["页码", p.pages],
                  ["DOI", p.doi],
                  ["引用键", p.citeKey],
                ].map(
                  ([k, v]) =>
                    v && (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>
                          {v}
                          {(k === "DOI" || k === "引用键") && (
                            <button
                              title={"复制" + k}
                              className="tiny"
                              onClick={() => copy(v)}
                            >
                              <Copy />
                            </button>
                          )}
                        </dd>
                      </div>
                    ),
                )}
              </dl>
            </section>
            <section>
              <div className="miniLine">
                <h3>集合与标签</h3>
                <span className="spacer" />
                <button onClick={edit} title="编辑分类">
                  <Plus />
                </button>
              </div>
              {p.collections.map((c) => (
                <p key={c} className="breadcrumb">
                  {c}
                </p>
              ))}
              <div className="tags">
                {p.tags.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
              {!p.collections.length && !p.tags.length && (
                <small>尚未分类</small>
              )}
            </section>
            {p.abstractZh && (
              <section>
                <h3>作者摘要简述</h3>
                <p className="prose">{p.abstractZh}</p>
                <small>依据作者摘要整理 · {p.zhModel || "中文书目"}</small>
              </section>
            )}
            {p.abstract && (
              <section>
                <h3>作者摘要</h3>
                <p className="prose">{p.abstract}</p>
              </section>
            )}
            <button className="subtle" onClick={archive}>
              {p.deleted ? <Undo2 /> : <Trash2 />}
              {p.deleted ? "恢复文献" : "移到回收站"}
            </button>
          </>
        ) : panel === "notes" ? (
          <>
            <button className="accent full" onClick={addNote}>
              <NotebookPen />
              新建 Markdown 笔记
            </button>
            <section>
              <h3>高亮与划线 · {marks.length}</h3>
              {!marks.length && (
                <p className="hint">
                  在 PDF 中选中文字，即可高亮、划线或添加引用。
                </p>
              )}
              {marks.map((r) => (
                <article
                  className="excerpt"
                  key={r.doc}
                  style={{ borderLeftColor: r.data.color }}
                >
                  <div className="miniLine">
                    <button
                      onClick={() =>
                        jump(hashOf(p, r.data), r.data.page, r.data.rects)
                      }
                    >
                      <Highlighter />第 {r.data.page} 页<ChevronRight />
                    </button>
                    <span className="spacer" />
                    <button title="编辑批注" onClick={() => detail(r)}>
                      <Pencil />
                    </button>
                    <button title="移除批注" onClick={() => remove(r)}>
                      <Trash2 />
                    </button>
                  </div>
                  <p className="prose">{r.data.text}</p>
                  <p>{r.data.comment}</p>
                </article>
              ))}
            </section>
            <section>
              <h3>笔记 · {notes.length}</h3>
              {notes.map((r) => (
                <article key={r.doc} className="note">
                  <div className="miniLine">
                    <small>
                      {r.data.source ? "Zotero · 只读副本" : "Markdown"}
                    </small>
                    <span className="spacer" />
                    <button title="复制" onClick={() => copy(r.data.text)}>
                      <Copy />
                    </button>
                    <button
                      title="导出 Markdown"
                      onClick={() =>
                        api("export", {
                          name: "note.md",
                          text: r.data.text,
                        }).catch((e) => editor.notice(err(e), true))
                      }
                    >
                      <Download />
                    </button>
                    {!r.data.source && (
                      <>
                        <button title="编辑笔记" onClick={() => detail(r)}>
                          <Pencil />
                        </button>
                        <button title="移除笔记" onClick={() => remove(r)}>
                          <Trash2 />
                        </button>
                      </>
                    )}
                  </div>
                  {r.data.text.length < 400 ? (
                    <NoteBody text={r.data.text} plain={!!r.data.source} />
                  ) : (
                    <details>
                      <summary>{r.data.text.slice(0, 55)}…</summary>
                      <NoteBody text={r.data.text} plain={!!r.data.source} />
                    </details>
                  )}
                </article>
              ))}
            </section>
          </>
        ) : (
          <>
            <button className="accent full" onClick={cite}>
              <BookmarkPlus />
              再加一条引用意图
            </button>
            {!intents.length && (
              <p className="hint">先标记，之后再补项目、稿件、章节和用途。</p>
            )}
            {intents.map((r) => {
              const x = r.data;
              return (
                <section key={r.doc} className="intent">
                  <div className="miniLine">
                    <button
                      className={"checkbox " + (x.cited ? "checked" : "")}
                      onClick={() =>
                        editor
                          .save([change(r, { cited: !x.cited })])
                          .catch(() => {})
                      }
                    >
                      <Check />
                      {x.cited ? "已引用" : "待引用"}
                    </button>
                    <span className="spacer" />
                    <button title="填写详情" onClick={() => detail(r)}>
                      <Pencil />
                    </button>
                    <button title="移除意图" onClick={() => remove(r)}>
                      <Trash2 />
                    </button>
                  </div>
                  {x.project && (
                    <button className="link" onClick={() => project(x.project)}>
                      {x.project}
                      <ChevronRight />
                    </button>
                  )}
                  <b>
                    {[x.manuscript, x.section, x.figure]
                      .filter(Boolean)
                      .join(" · ")}
                  </b>
                  <p>{x.purpose || "用途待补充"}</p>
                  {!!x.observations?.length && (
                    <p className="hint">
                      {x.observations.length} 条数据摘录 ·{" "}
                      {x.observations[0].quantity} {x.observations[0].value}{" "}
                      {x.observations[0].unit}
                    </p>
                  )}
                  {x.page && (
                    <button
                      className="link"
                      onClick={() =>
                        jump(x.hash || p.files[0]?.hash || "", x.page!, x.rects)
                      }
                    >
                      第 {x.page} 页<ChevronRight />
                    </button>
                  )}
                  {x.text && <blockquote>{x.text}</blockquote>}
                  {x.comment && <p>{x.comment}</p>}
                  <button className="plain full" onClick={() => detail(r)}>
                    编辑引用意图
                  </button>
                </section>
              );
            })}
          </>
        )}
        {relatedDeleted.length > 0 && (
          <details>
            <summary>已移除的记录 · {relatedDeleted.length}</summary>
            {relatedDeleted.map((r) => (
              <button
                key={r.doc}
                className="plain full"
                onClick={() =>
                  editor
                    .save([change(r, { deleted: false })], "已恢复")
                    .catch(() => {})
                }
              >
                <Undo2 />
                恢复 {r.data.kind} · {new Date(r.created).toLocaleDateString()}
              </button>
            ))}
          </details>
        )}
      </div>
    </aside>
  );
}
