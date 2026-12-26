import { Observations } from "./ObservationFields";
import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  X,
  Save,
  Copy,
  Download,
  Search,
  FileText,
  Upload,
  BookOpen,
  Check,
} from "lucide-react";
import {
  api,
  blank,
  change,
  copyText,
  create,
  doi,
  err,
  split,
  validCiteKey,
  type Editor,
  type Article,
  type Intent,
  type Mark,
  type Note,
  type Paper,
  type Row,
} from "./model";
import { NoteBody } from "./NoteBody";
import type { Format } from "./citations";

export function Modal({
  title,
  close,
  children,
  large = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  large?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={large ? "wide" : ""}
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="dialogTop">
        <h2>{title}</h2>
        <button aria-label="关闭对话框" title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function Actions({
  busy,
  feedback,
  close,
  label,
}: {
  busy: boolean;
  feedback: string;
  close: () => void;
  label: string;
}) {
  return (
    <footer>
      <span className="dangerText" role="alert">
        {feedback}
      </span>
      <button type="button" className="plain" onClick={close}>
        取消
      </button>
      <button className="primary" disabled={busy}>
        <Save />
        {busy ? "请稍候…" : label}
      </button>
    </footer>
  );
}
type Shared = { editor: Editor; close: () => void };
export function Metadata({
  article,
  editor,
  close,
  all,
  onSave,
  lookup = false,
  initial,
}: {
  article?: Article;
  all: Article[];
  onSave: (id: string) => void;
  lookup?: boolean;
  initial?: Paper;
} & Shared) {
  const [p, set] = useState<Paper>(() => article?.data || initial || blank());
  const [busy, wait] = useState(false);
  const [feedback, tell] = useState("");
  const [preview, show] = useState<Paper>();
  const [lists, list] = useState({
    authors: p.authors.join("; "),
    tags: p.tags.join("; "),
    collections: p.collections.join("; "),
  });
  const dup = all.find(
    (a) =>
      a.doc !== article?.doc && p.doi.trim() && doi(a.data.doi) === doi(p.doi),
  );
  async function find() {
    wait(true);
    tell("");
    show(undefined);
    try {
      const { fromCrossref } = await import("./citations");
      const result = await api<Record<string, unknown>>("lookup", {
        doi: doi(p.doi),
      });
      show(fromCrossref(result));
    } catch (e) {
      tell(err(e));
    } finally {
      wait(false);
    }
  }
  const field = (
    key:
      | "title"
      | "titleZh"
      | "doi"
      | "publisher"
      | "journal"
      | "volume"
      | "year"
      | "pages"
      | "url"
      | "issue"
      | "citeKey",
    label: string,
    hint = "",
  ) => (
    <label>
      {label}
      <input
        required={key === "title" || key === "citeKey"}
        value={p[key] ?? ""}
        placeholder={hint}
        onChange={(e) => set({ ...p, [key]: e.target.value })}
      />
    </label>
  );
  const bag = (key: keyof typeof lists, label: string) => (
    <label>
      {label}
      <input
        placeholder="多项用分号分隔"
        value={lists[key]}
        onChange={(e) => list({ ...lists, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <Modal
      large
      title={article ? "编辑书目" : lookup ? "通过 DOI 添加" : "新建书目"}
      close={close}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!p.title.trim()) return tell("题名不能为空");
          if (!validCiteKey(p.citeKey))
            return tell(
              "引用键需以字母或数字开头，可包含 _ . : + -，最多 1024 个字符",
            );
          if (
            all.some(
              (a) => a.doc !== article?.doc && a.data.citeKey === p.citeKey,
            )
          )
            return tell("引用键已存在");
          const data = {
            ...p,
            title: p.title.trim(),
            authors: split(lists.authors),
            doi: doi(p.doi),
            tags: split(lists.tags),
            collections: split(lists.collections),
          };
          wait(true);
          try {
            const [saved] = await editor.save(
              [article ? change(article, data) : create(data)],
              "书目已保存",
            );
            onSave(saved.doc);
            close();
          } catch (e) {
            tell(err(e));
          } finally {
            wait(false);
          }
        }}
      >
        <div className="formBody">
          <div className="line alignEnd">
            {field("doi", "DOI", "10.…")}
            <button
              type="button"
              className="plain"
              disabled={!p.doi || busy}
              onClick={find}
            >
              <Search />
              查询 Crossref
            </button>
          </div>
          <small>
            仅在点击查询时向 Crossref 发送 DOI。请核对结果后再保存。
          </small>
          {preview && (
            <div className="preview">
              <b>{preview.title}</b>
              <p>
                {preview.authors.join("; ")} · {preview.journal} ·{" "}
                {preview.year}
              </p>
              <button
                className="accent"
                type="button"
                onClick={() => {
                  const next = { ...p };
                  for (const key of [
                    "title",
                    "journal",
                    "year",
                    "volume",
                    "issue",
                    "pages",
                    "publisher",
                    "abstract",
                    "doi",
                    "url",
                    "type",
                  ] as const)
                    if (preview[key]) next[key] = preview[key];
                  set(next);
                  if (preview.authors.length)
                    list({ ...lists, authors: preview.authors.join("; ") });
                  show(undefined);
                }}
              >
                <Check />
                填入非空字段
              </button>
            </div>
          )}
          {dup && (
            <div className="notice">相同 DOI 已存在 · {dup.data.title}</div>
          )}
          {field("title", "题名")}
          {field("titleZh", "中文题名", "原始题名将保留用于引用")}
          {bag("authors", "作者（姓, 名）")}
          <div className="line">
            {field("journal", "期刊 / 会议")}
            {field("year", "年份")}
          </div>
          <div className="line">
            {field("volume", "卷")}
            {field("issue", "期")}
            {field("pages", "页码")}
          </div>
          <div className="line">
            <label>
              类型
              <select
                value={p.type}
                onChange={(e) => set({ ...p, type: e.target.value })}
              >
                {Object.entries({
                  "article-journal": "期刊论文",
                  "paper-conference": "会议论文",
                  article: "预印本",
                  book: "书籍",
                  chapter: "章节",
                  report: "报告",
                  webpage: "网页",
                })
                  .filter((o) => o[1])
                  .map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                {![
                  "article-journal",
                  "paper-conference",
                  "article",
                  "book",
                  "chapter",
                  "report",
                  "webpage",
                ].includes(p.type) && <option value={p.type}>{p.type}</option>}
              </select>
            </label>
            {field("citeKey", "引用键")}
          </div>
          <div className="line">
            {field("publisher", "出版社")}
            {field("url", "网址")}
          </div>
          {bag("collections", "集合（层级之间用 空格 / 空格 分隔）")}
          {bag("tags", "标签")}
          <label>
            此条文献的外部 AI 权限
            <select
              aria-label="此条文献的外部 AI 权限"
              value={
                p.localOnly === true
                  ? "private"
                  : p.localOnly === false
                    ? "manual"
                    : "auto"
              }
              onChange={(e) =>
                set({
                  ...p,
                  localOnly:
                    e.target.value === "private"
                      ? true
                      : e.target.value === "manual"
                        ? false
                        : undefined,
                })
              }
            >
              <option value="private">仅本机 · 禁止手动和自动外发</option>
              <option value="auto">仅允许本机单独授权的自动任务</option>
              <option value="manual">允许手动请求和已授权的自动任务</option>
            </select>
            <small>
              自动任务包括中文书目和全文阅读，需在设置中分别开启。此处不改变文献库的加密同步。
            </small>
          </label>
          <label>
            作者摘要
            <textarea
              rows={5}
              value={p.abstract}
              onChange={(e) => set({ ...p, abstract: e.target.value })}
            />
          </label>
        </div>
        <Actions
          close={close}
          busy={busy}
          feedback={feedback}
          label="保存书目"
        />
      </form>
    </Modal>
  );
}

export function DetailForm({
  entry,
  editor,
  close,
  projects,
}: { entry: Row<Note | Intent | Mark>; projects: string[] } & Shared) {
  const [v, set] = useState(entry.data);
  const [feedback, tell] = useState("");
  const [busy, wait] = useState(false);
  const isNote = v.kind === "note";
  const [preview, showPreview] = useState(false);
  return (
    <Modal
      title={
        isNote ? "Markdown 笔记" : v.kind === "intent" ? "引用意图" : "批注"
      }
      close={close}
      large={isNote}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (v.kind === "note" && !v.text.trim()) return tell("请输入笔记");
          if (
            v.kind === "intent" &&
            v.observations?.some((x) => !x.quantity.trim() || !x.value.trim())
          )
            return tell("请补全指标名称和数值");
          wait(true);
          try {
            await editor.save(
              [entry.rev ? change(entry, v) : create(v)],
              "已保存",
            );
            close();
          } catch (e) {
            tell(err(e));
          } finally {
            wait(false);
          }
        }}
      >
        <div className="formBody">
          {v.kind === "note" ? (
            <>
              <div className="line">
                <button
                  type="button"
                  className={preview ? "" : "accent"}
                  onClick={() => showPreview(false)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className={preview ? "accent" : ""}
                  onClick={() => showPreview(true)}
                >
                  预览
                </button>
                <span className="spacer" />
                <small>Markdown · 表格 · $LaTeX$</small>
              </div>
              {preview ? (
                <div className="notePreview">
                  <NoteBody text={v.text || "还没有内容"} />
                </div>
              ) : (
                <label>
                  正文
                  <textarea
                    autoFocus
                    className="mono"
                    rows={17}
                    value={v.text}
                    onChange={(e) => set({ ...v, text: e.target.value })}
                  />
                </label>
              )}
            </>
          ) : (
            <>
              {v.text && <blockquote>{v.text}</blockquote>}
              {v.kind === "intent" && (
                <>
                  <div className="line">
                    <label>
                      研究项目
                      <input
                        autoFocus
                        list="projectNames"
                        placeholder="选择或输入新项目"
                        value={v.project}
                        onChange={(e) => set({ ...v, project: e.target.value })}
                      />
                      <datalist id="projectNames">
                        {projects.map((p) => (
                          <option key={p} value={p} />
                        ))}
                      </datalist>
                    </label>
                    <label>
                      稿件
                      <input
                        value={v.manuscript}
                        onChange={(e) =>
                          set({ ...v, manuscript: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <div className="line">
                    <label>
                      章节
                      <input
                        value={v.section}
                        placeholder="Discussion"
                        onChange={(e) => set({ ...v, section: e.target.value })}
                      />
                    </label>
                    <label>
                      页码
                      <input
                        type="number"
                        min={1}
                        value={v.page || ""}
                        onChange={(e) =>
                          set({
                            ...v,
                            page: Number(e.target.value) || undefined,
                          })
                        }
                      />
                    </label>
                    <label>
                      图表
                      <input
                        value={v.figure}
                        placeholder="Fig. 4"
                        onChange={(e) => set({ ...v, figure: e.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    引用目的
                    <input
                      value={v.purpose}
                      placeholder="准备在文中说明什么？"
                      onChange={(e) => set({ ...v, purpose: e.target.value })}
                    />
                  </label>
                  <Observations
                    rows={v.observations}
                    change={(observations) => set({ ...v, observations })}
                  />
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={v.cited}
                      onChange={(e) => set({ ...v, cited: e.target.checked })}
                    />
                    已引用
                  </label>
                </>
              )}
              <label>
                备注
                <textarea
                  rows={4}
                  value={v.comment}
                  onChange={(e) => set({ ...v, comment: e.target.value })}
                />
              </label>
            </>
          )}
        </div>
        <Actions busy={busy} feedback={feedback} close={close} label="保存" />
      </form>
    </Modal>
  );
}

export function ExportDialog({
  papers,
  editor,
  close,
}: { papers: Paper[] } & Shared) {
  const [formats, setFormats] = useState<Record<string, string>>({});
  const [fmt, set] = useState<Format>("bibtex");
  const [text, content] = useState("");
  const [feedback, tell] = useState("");
  useEffect(() => {
    let active = true;
    content("");
    tell("");
    import("./citations")
      .then((c) => {
        if (active) {
          setFormats(c.formats);
          content(c.formatPapers(papers, fmt));
        }
      })
      .catch((e) => {
        if (active) tell(err(e));
      });
    return () => {
      active = false;
    };
  }, [fmt, papers]);
  const ext = fmt.startsWith("bib")
    ? "bib"
    : fmt === "ris" || fmt === "json"
      ? fmt
      : "txt";
  return (
    <Modal title={"引用导出 · " + papers.length + " 篇"} close={close} large>
      <div className="formBody">
        <label>
          格式
          <select value={fmt} onChange={(e) => set(e.target.value as Format)}>
            {Object.entries(formats).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <textarea
          className="mono"
          rows={14}
          readOnly
          value={text}
          aria-label="引用预览"
        />
      </div>
      <footer>
        <span className="dangerText">{feedback}</span>
        <button
          disabled={!text}
          className="plain"
          onClick={() =>
            copyText(text)
              .then(() => editor.notice("引用已复制"))
              .catch((e) => tell(err(e)))
          }
        >
          <Copy />
          复制
        </button>
        <button
          className="primary"
          disabled={!text}
          onClick={async () => {
            try {
              const path = await api<string | null>("export", {
                text,
                name: "adatom." + ext,
              });
              if (path) {
                editor.notice("已导出到 " + path);
                close();
              }
            } catch (e) {
              tell(err(e));
            }
          }}
        >
          <Download />
          保存文件
        </button>
      </footer>
    </Modal>
  );
}

export function ImportDialog({
  all,
  editor,
  close,
  onPDF,
  onNew,
  collection,
}: {
  all: Article[];
  onPDF: () => void;
  onNew: (doi: boolean) => void;
  collection?: string;
} & Shared) {
  const [items, set] = useState<Paper[]>([]),
    [feedback, tell] = useState(""),
    [busy, wait] = useState(false);
  const [skip, skipCount] = useState(0);
  const [report, reportText] = useState("");
  async function importZotero(choose: boolean) {
    wait(true);
    tell("");
    reportText(
      choose
        ? "请选择包含 zotero.sqlite 的数据目录"
        : "正在读取本机 Zotero 副本…",
    );
    set([]);
    try {
      const r = await api<Record<string, number> | null>(
        choose ? "zoteroFrom" : "zotero",
      );
      if (!r) {
        reportText("");
        return;
      }
      await editor.refresh();
      const parts = [
        "新增 " + r.papers + " 篇",
        "笔记 " + r.notes + " 条",
        "批注 " + r.marks + " 条",
        "找到 PDF " + r.attachments + " 份",
        "补齐 " + r.repaired + " 份",
        "来源缺件 " + r.missing + " 份",
        "无效 " + r.invalid + " 份",
        "不支持 " + r.unsupported + " 项",
      ];
      if (r.changedFiles)
        parts.push("保留原版并另存新版 " + r.changedFiles + " 份");
      if (r.duplicateDoi)
        parts.push("保留疑似重复 DOI " + r.duplicateDoi + " 篇");
      reportText(parts.join(" · ") + "。可在文献库设置补建全文索引。");
    } catch (e) {
      tell(err(e));
      reportText("");
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="添加文献" close={close}>
      <div className="formBody addMenu">
        <button onClick={onPDF} disabled={busy}>
          <FileText />
          <div>
            <b>导入 PDF</b>
            <small>可多选，也可以直接拖入窗口</small>
          </div>
        </button>
        <button onClick={() => onNew(true)} disabled={busy}>
          <Search />
          <div>
            <b>按 DOI 查找</b>
            <small>查询 Crossref 后预览书目</small>
          </div>
        </button>
        <button onClick={() => onNew(false)} disabled={busy}>
          <BookOpen />
          <div>
            <b>手动新建书目</b>
            <small>可以稍后添加 PDF</small>
          </div>
        </button>
        <label className="filePick">
          <Upload />
          <div>
            <b>从引用文件导入</b>
            <small>BibTeX、BibLaTeX、RIS 或 CSL JSON</small>
          </div>
          <input
            disabled={busy}
            type="file"
            accept=".bib,.ris,.json,.biblatex"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              wait(true);
              tell("");
              set([]);
              reportText("");
              try {
                if (f.size > 16 * 1024 * 1024)
                  throw Error("请将引用文件分为 16 MiB 以下的小文件");
                const { importCitations } = await import("./citations");
                const parsed = importCitations(await f.text());
                const dois = new Set(all.map((p) => doi(p.data.doi))),
                  keys = new Set(all.map((p) => p.data.citeKey));
                const clean = parsed.filter((p) => {
                  if (p.doi && dois.has(p.doi)) return false;
                  if (keys.has(p.citeKey)) p.citeKey = blank().citeKey;
                  if (collection) p.collections = [collection];
                  keys.add(p.citeKey);
                  dois.add(p.doi);
                  return true;
                });
                set(clean);
                skipCount(parsed.length - clean.length);
                if (!clean.length) tell("没有可新增的书目，已跳过重复 DOI");
              } catch (e) {
                tell(err(e));
              } finally {
                wait(false);
              }
            }}
          />
        </label>
        <button disabled={busy} onClick={() => importZotero(false)}>
          <BookOpen />
          <div>
            <b>从本机 Zotero 只读导入</b>
            <small>
              请先退出 Zotero。复制 ~/Zotero 的书目、笔记及 PDF，保留已有修改。
            </small>
          </div>
        </button>
        <button
          className="plain"
          disabled={busy}
          onClick={() => importZotero(true)}
        >
          选择其他 Zotero 数据目录…
        </button>
        {items.length > 0 && (
          <div className="preview">
            预览 · 新增 {items.length} 篇，跳过 {skip} 条重复 DOI
            {items.slice(0, 3).map((p) => (
              <p key={p.citeKey}>{p.title}</p>
            ))}
          </div>
        )}
        {report && <p role="status">{report}</p>}
      </div>
      <footer>
        <span className="dangerText">{feedback}</span>
        <button className="plain" onClick={close}>
          关闭
        </button>
        {items.length > 0 && (
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              wait(true);
              try {
                await editor.save(
                  items.map(create),
                  "已导入 " + items.length + " 篇书目",
                );
                close();
              } catch (e) {
                tell(err(e));
              } finally {
                wait(false);
              }
            }}
          >
            确认导入
          </button>
        )}
      </footer>
    </Modal>
  );
}
