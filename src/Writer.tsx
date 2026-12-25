import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  Braces,
  Check,
  ChevronRight,
  Clock3,
  Download,
  FilePlus2,
  FileText,
  History,
  ListTree,
  PanelLeft,
  PanelRight,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import { Modal } from "./Forms";
import {
  api,
  err,
  selectRows,
  change,
  compact,
  yearLabel,
  type Article,
  type Editor,
  type Manuscript,
  type Row,
} from "./model";
import {
  draft,
  templates,
  bibliography,
  outline,
  prepare,
  unchanged,
  type Build,
  type Template,
} from "./writing";
import { TeXEditor, goTo, insert, type View } from "./TeXEditor";
import { TeXPreview } from "./TeXPreview";
import { useManuscript } from "./useManuscript";
import { WritingAssistant } from "./WritingAssistant";
import type { Config } from "./semantic";
import "./writer.css";

type Props = {
  rows: Row[];
  editor: Editor;
  config: Config;
  library: (a: Article, page?: number, hash?: string) => void;
  settings: () => void;
  active: boolean;
};
type Tools = {
  pdflatex: boolean;
  xelatex: boolean;
  synctex: boolean;
  git: boolean;
  bibtex: boolean;
  latexmk: boolean;
  codex: boolean;
  agy: boolean;
};
type Pane = "refs" | "outline" | "versions" | "assistant";
const panes = {
  refs: "引用",
  outline: "大纲",
  versions: "历史",
  assistant: "助手",
};

export default function Writer({
  rows,
  editor,
  config,
  settings,
  library,
  active,
}: Props) {
  const papers = useMemo(() => selectRows(rows, "paper"), [rows]);
  const records = useMemo(
    () => selectRows(rows, "manuscript").sort((a, b) => b.created - a.created),
    [rows],
  );
  const intents = useMemo(() => selectRows(rows, "intent"), [rows]);
  const projects = [
    ...new Set(
      [...intents, ...records].map((x) => x.data.project).filter(Boolean),
    ),
  ];
  const session = useManuscript(records, editor);
  const current = session.current;
  const doc = current?.row.doc;
  const data = current?.data;
  const view = useRef<View | null>(null);
  const [line, point] = useState(1),
    [pane, tab] = useState<Pane>("refs");
  const [side, toggle] = useState(true),
    [preview, show] = useState(true);
  const [tools, setTools] = useState<Tools>();
  const [filter, filterBy] = useState("pending"),
    [q, search] = useState("");
  const [modal, dialog] = useState<
    "create" | "export" | "compile" | "restore"
  >();
  const [title, name] = useState(""),
    [project, group] = useState("");
  const [template, choose] = useState<Template>("article");
  const [problem, fail] = useState(""),
    [running, busy] = useState("");
  const [history, list] = useState<Row<Manuscript>[]>([]);
  const [restore, select] = useState<Manuscript>();
  const [git, version] = useState(false),
    [build, output] = useState<Build>();
  const [trust, allow] = useState("");
  const report = useMemo(
    () => bibliography(data?.tex || "", papers),
    [data?.tex, papers],
  );
  const stale = useMemo(() => {
    if (
      !build ||
      !data ||
      data.tex !== build.project.tex ||
      data.engine !== build.project.engine
    )
      return true;
    try {
      return !unchanged(build.project, prepare(data, papers));
    } catch {
      return true;
    }
  }, [build, data, papers]);
  useEffect(() => {
    api<Tools>("writeTools")
      .then(setTools)
      .catch((e) => fail(err(e)));
  }, []);
  useEffect(() => {
    output(undefined);
    point(1);
    search("");
    fail("");
    list([]);
    allow("");
  }, [doc]);
  useEffect(() => {
    if (active) view.current?.requestMeasure();
  }, [active, side, preview]);
  useEffect(() => {
    if (!doc || pane !== "versions") return;
    let live = true;
    api<Row<Manuscript>[]>("history", { doc })
      .then((r) => {
        if (live) list(r);
      })
      .catch((e) => {
        if (live) fail(err(e));
      });
    return () => {
      live = false;
    };
  }, [doc, current?.row.rev, pane]);
  async function run(what: string, job: () => Promise<void>) {
    if (running) return;
    busy(what);
    fail("");
    try {
      await job();
    } catch (e) {
      fail(err(e));
    } finally {
      busy("");
    }
  }
  function save() {
    void run("保存中", async () => {
      await session.flush();
      editor.notice("稿件已保存");
    });
  }
  function compile(approved = false) {
    if (!current || running) return;
    if (!approved && trust !== String(session.version)) {
      dialog("compile");
      return;
    }
    void run("排版中…", async () => {
      const project = prepare(current.data, papers);
      await session.flush();
      const next = await api<Omit<Build, "project">>("typeset", { project });
      output({ ...next, project });
      show(true);
      if (window.innerWidth < 1110) toggle(false);
    });
  }
  const close = () => dialog(undefined);
  const versions = () => {
    tab("versions");
    toggle(true);
  };
  const button = (
    <button
      className="primary"
      disabled={!!running}
      onClick={() => {
        name("");
        group(data?.project || "");
        dialog("create");
      }}
    >
      <FilePlus2 />
      新建稿件
    </button>
  );
  const matches = (a: Article, more = "") =>
    compact(
      [a.data.title, a.data.citeKey, a.data.doi, ...a.data.authors, more].join(
        " ",
      ),
    ).includes(compact(q).trim());
  const visible = intents.filter(
    (i) =>
      (filter === "all" || !i.data.cited) &&
      (!data?.project || !i.data.project || i.data.project === data.project),
  );
  const actions = (a: Article) => (
    <button
      title={"插入 " + a.data.citeKey}
      className="accent"
      onClick={() => insert(view.current, "\\cite{" + a.data.citeKey + "}")}
    >
      <Braces />
      插入引用
    </button>
  );
  const info = (a: Article) => (
    <>
      <strong>{a.data.title}</strong>
      <small>
        {yearLabel(a.data)} · {a.data.citeKey}
      </small>
    </>
  );
  const projectOptions = (
    <datalist id="writeProjects">
      {projects.map((p) => (
        <option key={p} value={p} />
      ))}
    </datalist>
  );
  const prev = build && preview && data;
  const pending = visible.flatMap((i) => {
    const a = papers.find((p) => p.doc === i.data.paper);
    if (
      !a ||
      !matches(
        a,
        [
          i.data.comment,
          i.data.section,
          i.data.text,
          i.data.purpose,
          i.data.manuscript,
        ].join(" "),
      )
    )
      return [];
    return [
      <article key={i.doc}>
        {info(a)}
        <small>
          {[
            i.data.project,
            i.data.manuscript,
            i.data.section,
            i.data.purpose,
            i.data.figure,
            i.data.page ? "p. " + i.data.page : "",
          ]
            .filter(Boolean)
            .join(" · ") || "未分配项目"}
        </small>
        {i.data.text && <blockquote>{i.data.text}</blockquote>}
        {i.data.comment && <p>{i.data.comment}</p>}
        <div className="line">
          {actions(a)}
          <button
            title="去文献库查看原文"
            onClick={() => library(a, i.data.page, i.data.hash)}
          >
            <BookMarked />
          </button>
          <button
            title={i.data.cited ? "撤销已引用" : "仅标记这条意图已引用"}
            onClick={() =>
              void editor
                .save([change(i, { cited: !i.data.cited })])
                .catch(() => {})
            }
          >
            {i.data.cited ? <RotateCcw /> : <Check />}
            {i.data.cited ? "撤回" : "完成"}
          </button>
        </div>
      </article>,
    ];
  });
  return (
    <div className="writer" hidden={!active}>
      {projectOptions}
      {!data || !current ? (
        <div className="writerEmpty">
          <FileText />
          <h2>从一条待引用开始写作</h2>
          <p>
            选择项目，将原文选段、笔记和引用键带到稿件旁。
            <br />
            在本机编辑 LaTeX，随时回到论文核对证据。
          </p>
          {button}
          <small>
            已有 {intents.filter((i) => !i.data.cited).length} 条待引用 ·{" "}
            {papers.length} 篇文献
          </small>
          {problem && <p className="dangerText">{problem}</p>}
        </div>
      ) : (
        <>
          <div className="wbar tools">
            <button title="切换侧栏" onClick={() => toggle(!side)}>
              <PanelLeft />
            </button>
            <select
              aria-label="切换稿件"
              disabled={!!running || session.changed}
              value={doc}
              onChange={(e) => {
                const r = records.find((r) => r.doc === e.target.value);
                if (r) void run("打开中", () => session.select(r));
              }}
            >
              {records.map((r) => (
                <option key={r.doc} value={r.doc}>
                  {r.data.title || "未命名稿件"}
                </option>
              ))}
            </select>
            {button}
            <button
              title="保存当前版本 · ⌘ / Ctrl S"
              disabled={!!running || session.saving || session.changed}
              onClick={save}
            >
              <Save />
            </button>
            <button title="历史版本" onClick={versions}>
              <History />
            </button>
            <small className="persist">
              {running ||
                (session.changed
                  ? "版本已变化"
                  : session.saving
                    ? "保存中"
                    : session.dirty
                      ? "本机草稿"
                      : "已保存")}
            </small>
            <select
              aria-label="排版引擎"
              value={data.engine}
              onChange={(e) =>
                session.edit({ engine: e.target.value as Manuscript["engine"] })
              }
            >
              <option value="pdflatex">pdfLaTeX</option>
              <option value="xelatex">XeLaTeX</option>
            </select>
            <button
              title="编译当前稿件 · ⌘ / Ctrl Enter"
              disabled={!!running}
              className="primary"
              onClick={() => compile()}
            >
              <Play />
              编译
            </button>
            <button
              title="导出 LaTeX 工程"
              className="plain"
              disabled={!!running}
              onClick={() => dialog("export")}
            >
              <Download />
              导出
            </button>
            <button
              title="切换 PDF 预览"
              disabled={!build}
              onClick={() => show(!preview)}
            >
              <PanelRight />
            </button>
          </div>
          {(session.status || session.changed) && (
            <div className="texWarn">
              {session.changed
                ? "同步后发现另一个版本。当前草稿仍在此处，请另存为副本。"
                : session.status}
              <button
                className="plain"
                disabled={!!running}
                onClick={() =>
                  void run("另存中", () =>
                    session.add(
                      { ...data, title: data.title + " · 副本" },
                      true,
                    ),
                  )
                }
              >
                另存副本
              </button>
            </div>
          )}
          {problem && (
            <section className="compileError">
              <button aria-label="收起错误" onClick={() => fail("")}>
                <X />
              </button>
              <pre>{problem}</pre>
              {/\bmain\.tex:(\d+)/.test(problem) && (
                <button
                  className="plain"
                  onClick={() =>
                    goTo(
                      view.current,
                      Number(problem.match(/main\.tex:(\d+)/)?.[1]),
                    )
                  }
                >
                  定位到出错行
                </button>
              )}
            </section>
          )}
          <div className="writingBody">
            {side && (
              <div className="wSide">
                <div className="wbar">
                  {(Object.keys(panes) as Pane[]).map((p) => (
                    <button
                      key={p}
                      className={pane === p ? "wActive" : ""}
                      onClick={() => tab(p)}
                    >
                      {p === "refs" ? (
                        <BookMarked />
                      ) : p === "assistant" ? (
                        <Sparkles />
                      ) : p === "outline" ? (
                        <ListTree />
                      ) : (
                        <Clock3 />
                      )}
                      {panes[p]}
                    </button>
                  ))}
                </div>
                <div className="wScroll">
                  {pane === "refs" && (
                    <>
                      <div className="wInputs">
                        <input
                          aria-label="检索可引用文献"
                          value={q}
                          placeholder="题名、作者、引用键或用途"
                          onChange={(e) => search(e.target.value)}
                        />
                        <select
                          aria-label="引用来源"
                          value={filter}
                          onChange={(e) => filterBy(e.target.value)}
                        >
                          <option value="pending">
                            待引用 · {data.project || "所有项目"}
                            {data.project ? " 和未分配" : ""}
                          </option>
                          <option value="all">项目引用意图 · 含已完成</option>
                          <option value="papers">整个文献库</option>
                          <option value="used">
                            已插入的文献 · {report.keys.length}
                          </option>
                        </select>
                      </div>
                      {report.missing.length > 0 && (
                        <p className="texWarn">
                          缺少引用键 {report.missing.join("、")}
                        </p>
                      )}
                      {report.ambiguous.length > 0 && (
                        <p className="texWarn">
                          重复键 {report.ambiguous.join("、")}
                        </p>
                      )}
                      {report.incomplete.length > 0 && (
                        <details>
                          <summary>
                            书目信息待核对 · {report.incomplete.length}
                          </summary>
                          {report.incomplete.map((a) => (
                            <button key={a.doc} onClick={() => library(a)}>
                              {a.data.citeKey}
                              <ChevronRight />
                            </button>
                          ))}
                        </details>
                      )}
                      {filter === "papers" || filter === "used" ? (
                        (filter === "papers" ? papers : report.refs)
                          .filter((p) => matches(p))
                          .map((a) => (
                            <article key={a.doc}>
                              {info(a)}
                              <div className="line">
                                {actions(a)}
                                <button
                                  title="查看文献"
                                  onClick={() => library(a)}
                                >
                                  <BookMarked />
                                </button>
                              </div>
                            </article>
                          ))
                      ) : pending.length ? (
                        pending
                      ) : (
                        <div className="wBlank">
                          <p>没有匹配的引用意图</p>
                          <button
                            className="accent"
                            onClick={() => filterBy("papers")}
                          >
                            从文献库插入
                          </button>
                        </div>
                      )}
                    </>
                  )}
                  {pane === "outline" && (
                    <>
                      <h4>章节</h4>
                      {outline(data.tex).map((v, i) => (
                        <button
                          key={i}
                          className={"sectionLink " + v.level}
                          onClick={() => goTo(view.current, v.line)}
                        >
                          <small>{v.line}</small>
                          {v.title}
                        </button>
                      ))}
                      <h4>环境</h4>
                      {tools &&
                        (
                          [
                            "pdflatex",
                            "xelatex",
                            "bibtex",
                            "synctex",
                            "latexmk",
                            "git",
                          ] as const
                        ).map((k) => (
                          <p className="toolState" key={k}>
                            {k}
                            <span>{tools[k] ? "可用" : "未找到"}</span>
                          </p>
                        ))}
                    </>
                  )}
                  {pane === "versions" && (
                    <>
                      <p className="wExplain">
                        恢复为新版本，保留已有的修改记录。
                      </p>
                      {history.map((v, i) => (
                        <details key={v.rev}>
                          <summary>
                            {i === 0 ? "最新 · " : ""}
                            {new Date(v.created).toLocaleString()}
                          </summary>
                          <strong>{v.data.title}</strong>
                          <pre>{v.data.tex}</pre>
                          <button
                            className="plain"
                            onClick={() => {
                              select(v.data);
                              dialog("restore");
                            }}
                          >
                            恢复到此版
                          </button>
                        </details>
                      ))}
                    </>
                  )}
                  {pane === "assistant" && (
                    <WritingAssistant
                      view={view}
                      key={doc}
                      config={config}
                      tools={tools}
                      settings={settings}
                      data={data}
                      edit={session.edit}
                    />
                  )}
                </div>
              </div>
            )}
            <section className="texCenter">
              <div className="wbar wInfo">
                <input
                  aria-label="稿件名称"
                  placeholder="稿件名称"
                  value={data.title}
                  onChange={(e) => session.edit({ title: e.target.value })}
                />
                <input
                  aria-label="稿件所属项目"
                  list="writeProjects"
                  placeholder="选择项目"
                  value={data.project}
                  onChange={(e) => session.edit({ project: e.target.value })}
                />
              </div>
              <TeXEditor
                key={session.version}
                initial={data.tex}
                papers={papers}
                view={view}
                cursor={point}
                save={save}
                build={() => compile()}
                onChange={(tex) => session.edit({ tex })}
              />
              <div className="wbar wStatus">
                <small>main.tex · 第 {line} 行</small>
                <small>{data.tex.length} 字符</small>
                <button
                  onClick={() => {
                    toggle(true);
                    tab("refs");
                    filterBy("used");
                    search("");
                  }}
                >
                  引用 {report.refs.length} 篇
                </button>
              </div>
            </section>
            {prev && build && (
              <TeXPreview
                key={build.id}
                build={build}
                jump={(n) => goTo(view.current, n)}
                line={line}
                close={() => show(false)}
                stale={stale}
              />
            )}
          </div>
        </>
      )}
      {modal === "create" && (
        <Modal title="新建 LaTeX 稿件" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run("创建中", async () => {
                await session.add(draft(template, title, project));
                close();
                tab("refs");
                toggle(true);
                filterBy("pending");
              });
            }}
          >
            <div className="formBody">
              <label>
                稿件名称
                <input
                  autoFocus
                  required
                  maxLength={240}
                  value={title}
                  onChange={(e) => name(e.target.value)}
                  placeholder="本机稿件名，排版题名可另写"
                />
              </label>
              <label>
                研究项目
                <input
                  list="writeProjects"
                  value={project}
                  onChange={(e) => group(e.target.value)}
                  placeholder="选择已有项目或输入新项目"
                />
              </label>
              <label>
                起始模板
                <select
                  value={template}
                  onChange={(e) => choose(e.target.value as Template)}
                >
                  {(Object.keys(templates) as Template[]).map((k) => (
                    <option key={k} value={k}>
                      {templates[k]}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                模板提供基本结构，请按期刊最新要求核对。默认仅使用本机模型。
              </small>
            </div>
            <footer>
              <span>{problem}</span>
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={!!running}>
                开始写作
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {modal === "restore" && restore && (
        <Modal title="恢复稿件" close={close}>
          <div className="formBody">
            <p>先保存当前稿件，再把选中版本的标题、项目与源码恢复为新版本。</p>
          </div>
          <footer>
            <span>{problem}</span>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              disabled={!!running}
              onClick={() =>
                void run("恢复中", async () => {
                  await session.flush();
                  session.recover(restore);
                  await session.flush();
                  close();
                })
              }
            >
              恢复
            </button>
          </footer>
        </Modal>
      )}
      {modal === "compile" && data && (
        <Modal title="在本机编译稿件" close={close}>
          <div className="formBody">
            <p>
              只编译您信任的源码。程序将用 {data.engine} 在独立临时目录构建
              main.tex 与 references.bib，关闭 Shell 命令。源码、文献和生成的
              PDF 均不上传。
            </p>
            <small>
              在此稿件的本次编辑期间，每次点击编译或按 ⌘ / Ctrl Enter
              即运行。不会自动执行从其他设备同步的稿件。
            </small>
            {tools && !tools[data.engine] && (
              <p className="dangerText">
                本机没有找到 {data.engine}，可先导出工程。
              </p>
            )}
          </div>
          <footer>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              onClick={() => {
                close();
                allow(String(session.version));
                compile(true);
              }}
            >
              编译可信源码
            </button>
          </footer>
        </Modal>
      )}
      {modal === "export" && data && (
        <Modal title="导出独立工程" close={close}>
          <div className="formBody">
            <p>
              在所选目录内新建 Adatom 文件夹，写入 main.tex、references.bib
              和编译说明。仅包含明确引用的 {report.refs.length}{" "}
              篇书目，不含文献原文、摘要或笔记。
            </p>
            <p>
              {build && !stale
                ? "附本次编译的 main.pdf。"
                : "没有与当前稿件一致的编译结果，将仅导出源文件。"}
            </p>
            <label className="check">
              <input
                type="checkbox"
                disabled={!tools?.git}
                checked={git}
                onChange={(e) => version(e.target.checked)}
              />
              初始化本地 Git，提交当前源码快照和书目
            </label>
            <small>使用本地署名 Adatom，不连接远端，不包含历史稿件。</small>
          </div>
          <footer>
            <span>{problem}</span>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              disabled={!!running}
              onClick={() =>
                void run("导出中", async () => {
                  const project = prepare(data, papers);
                  const path = await api<string | null>("exportProject", {
                    project,
                    git,
                    preview: !stale ? build?.id : null,
                  });
                  if (path) {
                    editor.notice("已导出至 " + path);
                    close();
                  }
                })
              }
            >
              选择导出位置
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
