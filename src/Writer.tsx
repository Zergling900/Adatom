import { useBeforeQuit } from "./desktopExit";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  MessageSquareText,
  MessageSquareOff,
  ListChecks,
  Braces,
  Check,
  ChevronRight,
  Clock3,
  Download,
  FilePlus2,
  FileText,
  History,
  ListTree,
  Languages,
  PanelLeft,
  Play,
  RotateCcw,
  Save,
  Files,
  FolderOpen,
  PanelRightOpen,
  MessagesSquare,
  ChevronLeft,
  Plus,
  Undo2,
  TriangleAlert,
  X,
} from "lucide-react";
import { SelectionTranslation } from "./SelectionTranslation";
import { localKey } from "./localKeys";
import {
  lastProject,
  saveLayout,
  writerLayout,
  rememberProject,
} from "./writerPosition";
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
  bibKeys,
  type Build,
  type Template,
} from "./writing";
import {
  TeXEditor,
  insert,
  type View,
  type Cursor,
  type EditorCache,
} from "./TeXEditor";
import { TeXPreview } from "./TeXPreview";
import { useManuscript } from "./useManuscript";
import { WritingAssistant } from "./WritingAssistant";
import { ChangeReview, type Preview } from "./ChangeReview";
import type { AssistantProps, ChatSeed } from "./useAssistant";
import { useProject } from "./useProject";
import {
  splitDraft,
  parent,
  texFile,
  checkPath,
  fileName,
  type Content,
} from "./project";
import { Explorer, FileTabs, ResizeHandle } from "./Explorer";
import { useFileActions } from "./FileActions";
import { ProjectData, type Attachment } from "./ProjectData";
import "./writer.css";
import "./workspace.css";
import { CitationCheck } from "./CitationCheck";
import "./citationCheck.css";

type Props = {
  rows: Row[];
  editor: Editor;
  library: (a: Article, page?: number, hash?: string) => void;
  navigate: (
    page: "library" | "add" | "settings" | "evidence" | "semantic",
    query?: string,
  ) => void;
  active: boolean;
  reading?: AssistantProps["reading"];
  activity?: AssistantProps["activity"];
  dictionary?: AssistantProps["dictionary"];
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
  claude?: boolean;
  agyScoped?: boolean;
};
type Pane = "files" | "refs" | "outline" | "versions";
const panes = {
  files: "文件",
  refs: "引用",
  outline: "大纲",
  versions: "历史",
};

export default function Writer({
  rows,
  editor,
  navigate,
  library,
  active,
  activity,
  reading,
  dictionary,
}: Props) {
  const papers = useMemo(() => selectRows(rows, "paper"), [rows]);
  const paperById = useMemo(
    () => new Map(papers.map((p) => [p.doc, p])),
    [papers],
  );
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
  // Opening only the reading assistant must not autosave a restored draft.
  const visited = useRef(active);
  if (active) visited.current = true;
  const [reopen] = useState(lastProject);
  const [layout] = useState(writerLayout);
  const [external, setExternal] = useState(!!reopen);
  const session = useManuscript(records, editor, visited.current && !external);
  const current = session.current;
  const doc = current?.row.doc;
  useEffect(() => {
    if (active && doc && !external) {
      try {
        localStorage.setItem(localKey("last-manuscript"), doc);
      } catch {
        /* The manuscript itself remains in the library. */
      }
    }
  }, [active, doc, external]);

  const [problem, fail] = useState(""),
    [running, busy] = useState("");
  const ws = useProject(session, fail, reopen);
  const { folder, data } = ws;
  useEffect(
    () => setExternal(!!folder || ws.restoring),
    [!!folder, ws.restoring],
  );
  useBeforeQuit(async () => {
    if (running || ws.busy || ws.restoring)
      throw Error("请等待正在进行的项目操作完成。");
    if (folder && ws.dirty.length)
      throw Error("请先保存项目文件，或在编辑器中明确放弃改动。");
    if (!visited.current || folder || !session.dirty) return;
    if (session.changed || session.status)
      throw Error("请先处理草稿的保存提示或版本冲突。");
    if (!session.autosave)
      return "手稿为手动保存，未提交修改只会保留在本机草稿中。";
    await session.flush();
  });
  const view = useRef<View | null>(null);
  const cache = useMemo<EditorCache>(() => new Map(), [ws.key]);
  useEffect(() => {
    // An editor can finish unmounting after a delete or rename. Never reuse
    // its undo history if a different file later takes the same path.
    if (!cache.size) return;
    const names = new Set(ws.entries.map((e) => e.path));
    for (const path of cache.keys()) if (!names.has(path)) cache.delete(path);
  }, [cache, ws.entries]);
  const [cursor, position] = useState<Cursor>();
  const [translated, translate] = useState("");
  const [hiddenChinese, hideComments] = useState(layout.hiddenChinese);
  const [checking, inspect] = useState<string>();
  useEffect(() => {
    inspect(undefined);
  }, [ws.key, ws.entry, active]);
  function translateSelection() {
    const v = view.current;
    if (!ws.editable || !v) return;
    const { from, to } = v.state.selection.main;
    const text = v.state.sliceDoc(from, to).trim();
    if (!text || !/\p{L}/u.test(text))
      return editor.notice("请先在编辑器里选中要翻译的文字");
    if (text.length > 8000)
      return editor.notice("一次可翻译 8,000 个字符，请缩小选段", true);
    translate(text);
  }
  useEffect(
    () => translate(""),
    [ws.key, ws.active, cursor?.from, cursor?.to, active, ws.generation],
  );
  const [share, splitPreview] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(localKey("preview-share")));
      if (saved > 0 && saved < 1) return saved;
    } catch {
      /* use equal split */
    }
    return 0.5;
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(localKey("preview-share"), String(share));
      } catch {
        /* layout is transient */
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [share]);
  const [line, point] = useState(1),
    [pane, tab] = useState<Pane>(layout.pane);
  const [side, toggle] = useState(layout.side),
    [preview, show] = useState(true),
    [chat, chatOpen] = useState(layout.chat);
  const [screen, width] = useState(window.innerWidth);
  const [left, resizeLeft] = useState(layout.left),
    [right, resizeRight] = useState(layout.right);
  useEffect(() => {
    if (active && !ws.restoring)
      saveLayout({ left, right, chat, pane, side, hiddenChinese });
  }, [active, ws.restoring, left, right, chat, pane, side, hiddenChinese]);
  const [chatFocus, focus] = useState(0);
  const [comparisonView, compareEdits] = useState<Preview>();
  const proposal = comparisonView?.key === ws.key ? comparisonView : undefined;
  const changeReview = proposal && (
    <ChangeReview
      preview={proposal}
      select={(index) => compareEdits({ ...proposal, index })}
      close={() => compareEdits(undefined)}
    />
  );
  const [attachment, attach] = useState<Attachment>();
  const [assistantLocked, lockFiles] = useState(false);
  const nextChat = useRef<{ doc: string; seed: ChatSeed } | undefined>(
    undefined,
  );
  const [tools, setTools] = useState<Tools>();
  const [filter, filterBy] = useState("pending"),
    [q, search] = useState("");
  const [modal, dialog] = useState<
    | "create"
    | "export"
    | "compile"
    | "restore"
    | "newFile"
    | "folder"
    | "compare"
    | "changes"
  >();
  const [title, name] = useState(""),
    [project, group] = useState("");
  const [template, choose] = useState<Template>("article");
  const [separate, split] = useState(true);
  const [newPath, newName] = useState("");
  const [comparison, compare] = useState<{
    path: string;
    mine: string;
    latest: Content | null;
    writable: boolean;
  }>();
  const [history, list] = useState<Row<Manuscript>[]>([]);
  const [restore, select] = useState<Manuscript>();
  const [git, version] = useState(false),
    [build, output] = useState<Build>();
  const [trust, allow] = useState("");
  const [sources, sourceMap] = useState<Record<string, string>>({});
  const [paperVersions, compiled] = useState("");
  const recordsKey = useMemo(
    () => papers.map((a) => a.rev).join("|"),
    [papers],
  );
  const texts = useMemo(
    () =>
      ws.entries
        .filter(
          (e) =>
            texFile(e.path) &&
            e.kind === "text" &&
            ws.get(e.path) !== undefined,
        )
        .map((e) => ({ path: e.path, tex: ws.get(e.path) || "" }))
        .sort(
          (a, b) => Number(b.path === ws.entry) - Number(a.path === ws.entry),
        ),
    [ws.entries, folder?.buffers, data?.tex, data?.sources, ws.entry],
  );
  const report = useMemo(() => {
    const r = bibliography(texts.map((x) => x.tex).join("\n"), papers);
    const keys = new Set(
      ws.entries
        .filter((e) => /\.bib$/i.test(e.path))
        .flatMap((e) => [...bibKeys(ws.get(e.path) || "")]),
    );
    return { ...r, missing: r.missing.filter((k) => !keys.has(k)) };
  }, [texts, papers]);
  const stale = !build || recordsKey !== paperVersions || ws.stale(build);
  const prev = !!(build && preview && data && !proposal);
  const compactView = screen < 1090;
  const leftWidth = Math.max(207, Math.min(left, screen * 0.29));
  const rightWidth = Math.max(266, Math.min(right, screen * 0.315));
  const showChat = chat;
  const readingChat = useRef(false);
  useEffect(() => {
    if (active && readingChat.current) {
      chatOpen(true);
    }
    readingChat.current = !!reading?.target;
  }, [active, reading?.target]);
  const useLeft =
    side && (!prev || screen - leftWidth - (showChat ? rightWidth : 0) >= 690);
  const centerWidth = Math.max(
    1,
    screen - (useLeft ? leftWidth : 0) - (showChat ? rightWidth : 0),
  );
  const minPreview = Math.min(290, Math.floor(centerWidth * 0.42));
  const maxPreview = Math.max(
    minPreview,
    centerWidth - Math.min(280, Math.floor(centerWidth * 0.39)),
  );
  const previewWidth = Math.max(
    minPreview,
    Math.min(maxPreview, Math.round(centerWidth * share)),
  );
  const trustKey = ws.key + ":" + ws.entry + ":" + ws.generation;

  const lookup = Object.entries(sources)
    .map(([path, name]) => {
      const match = problem.match(
        new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":(\\d+)"),
      );
      return match ? { name, line: Number(match[1]) } : undefined;
    })
    .find(Boolean);
  useEffect(() => {
    api<Tools>("writeTools")
      .then(setTools)
      .catch((e) => fail(err(e)));
    const measure = () => width(window.innerWidth);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  useEffect(() => {
    output(undefined);
    point(1);
    search("");
    fail("");
    list([]);
    allow("");
    sourceMap({});
    attach(undefined);
    if (folder && pane === "versions") tab("files");
    position(undefined);
    nextChat.current = undefined;
    compareEdits(undefined);
  }, [ws.key]);
  useEffect(() => {
    if (active) view.current?.requestMeasure();
  }, [active, side, preview, chat, previewWidth]);
  useEffect(() => {
    if (ws.restoring || !doc || folder || pane !== "versions") return;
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
  }, [doc, current?.row.rev, pane, folder?.id, ws.restoring]);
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
      await ws.save();
      editor.notice(folder ? "项目修改已保存到文件夹" : "稿件已保存");
    });
  }
  function compile(approved = false) {
    if (!data || !ws.entry || running) return;
    if (!approved && (trust !== trustKey || !!folder)) {
      dialog("compile");
      return;
    }
    void run("排版中…", async () => {
      const pack = await ws.bundle(papers);
      sourceMap(pack.map);
      if (!folder) await session.flush();
      const next = await api<{ id: string; warnings: string[] }>("typeset", {
        project: pack.project,
      });
      ws.guard(ws.key);
      output({ ...next, ...pack });
      compiled(recordsKey);
      show(true);
    });
  }
  function openFile(path: string, n?: number) {
    compareEdits(undefined);
    if (folder && !ws.entry && /(^|\/)main\.(tex|ltx)$/i.test(path)) {
      void run("打开主文件", () => ws.selectEntry(path));
      return;
    }
    void ws.open(path, n).catch((e) => fail(err(e)));
  }
  function openFolder() {
    if (folder) return closeFolder();
    void run("读取文件夹…", async () => {
      if (await ws.openFolder()) {
        tab("files");
        toggle(true);
      }
    });
  }
  function closeFolder() {
    if (ws.dirty.length) {
      dialog("folder");
      return;
    }
    void run("关闭中", () => ws.closeFolder());
  }
  function addFile() {
    fail("");
    newName(parent(ws.active || ws.entry) + "");
    dialog("newFile");
  }
  function undo() {
    try {
      ws.undoLast();
      fail("");
    } catch (e) {
      fail(err(e));
    }
  }
  function diskVersion(path: string) {
    void run("读取磁盘版本…", async () => {
      const latest = await ws.compare(path);
      ws.guard(ws.key);
      const buf = folder?.buffers[path];
      compare({
        path,
        mine: ws.get(path) || "",
        latest,
        writable: !!buf && !buf.truncated && (buf.base === null || !!buf.etag),
      });
      dialog("compare");
    });
  }
  function ask() {
    chatOpen(true);
    focus((v) => v + 1);
  }
  function include(x: Attachment) {
    attach(x);
    ask();
  }
  function panel(p: Pane) {
    tab(p);
    toggle(true);
    if (screen - leftWidth - (showChat ? rightWidth : 0) < 690) show(false);
  }
  function newDraft() {
    name("");
    group(data?.project || "");
    newName(
      folder && ws.entry ? parent(ws.entry) + "新稿/main.tex" : "main.tex",
    );
    fail("");
    dialog("create");
  }
  async function createManuscript(m: Manuscript, diskPath = "main.tex") {
    if (!folder) await session.add(m);
    else {
      checkPath(diskPath);
      if (!texFile(diskPath)) throw Error("请输入 .tex 文件名");
      ws.stage(
        [
          ...Object.entries(m.sources || {}).map(([key, after]) => ({
            path: parent(diskPath) + key,
            before: null,
            after,
          })),
          { path: diskPath, before: null, after: m.tex },
        ],
        "新稿件",
        diskPath,
        diskPath,
      );
      ws.changeMeta({ engine: m.engine, project: m.project });
    }
    panel("files");
    filterBy("pending");
  }
  useEffect(() => {
    if (!active || ws.restoring) return;
    const key = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "o" && e.shiftKey) {
        e.preventDefault();
        if (!folder) openFolder();
        return;
      }
      if (k === "i") {
        e.preventDefault();
        ask();
        return;
      }
      if (!data) return;
      if (k === "p") {
        e.preventDefault();
        panel("files");
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>(".fileSearch input")
            ?.focus(),
        );
      }
      if (k === "b") {
        e.preventDefault();
        if (side) toggle(false);
        else panel(pane);
      }
      if (k === "s" && !view.current?.hasFocus) {
        e.preventDefault();
        save();
      }
      if (k === "w" && ws.active) {
        e.preventDefault();
        ws.closeTab(ws.active);
      }
      if (k === "n" && !e.shiftKey) {
        e.preventDefault();
        addFile();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const close = () => {
    dialog(undefined);
    fail("");
  };
  const fileActions = useFileActions(
    ws,
    active,
    running || ws.busy || session.saving
      ? "请等待当前任务完成。"
      : proposal || assistantLocked
        ? "请先完成助手请求或处理待审修改。"
        : "",
    editor.notice,
    (path, nextPath) => {
      cache.delete(path);
      if (nextPath) cache.delete(nextPath);
      output(undefined);
      allow("");
      inspect(undefined);
      sourceMap({});
      fail("");
    },
  );
  const button = (
    <button
      className="primary createDraft"
      disabled={!!running}
      title="新建稿件"
      onClick={newDraft}
    >
      <FilePlus2 />
      <span>新建稿件</span>
    </button>
  );
  const folderButton = (
    <button
      className="plain folderButton"
      title={folder ? "关闭文件夹" : "打开项目 · ⇧ ⌘ O"}
      disabled={!!running}
      onClick={openFolder}
    >
      {folder ? <ChevronLeft /> : <FolderOpen />}
      <span>{folder ? "回到稿件" : "打开项目"}</span>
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
      disabled={!ws.editable || !texFile(ws.active)}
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
  const pending = (pane === "refs" ? visible : []).flatMap((i) => {
    const a = paperById.get(i.data.paper);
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

  const assistant = (
    <aside
      className="writerChat"
      aria-label="AI 助手"
      hidden={!showChat}
      style={{ width: rightWidth }}
    >
      <ResizeHandle
        name="聊天栏宽度"
        width={rightWidth}
        min={266}
        max={Math.floor(screen * 0.315)}
        onSize={resizeRight}
      />
      <WritingAssistant
        key={ws.key}
        resumeKey={ws.scope || undefined}
        workspace={ws}
        visible={reading ? !!reading.target : active && showChat}
        reading={reading}
        activity={(engaged) => activity?.(engaged && showChat)}
        fileLock={lockFiles}
        dictionary={dictionary}
        view={view}
        cursor={cursor?.path === ws.active ? cursor : undefined}
        editor={editor}
        rows={rows}
        papers={papers}
        tools={tools}
        library={library}
        navigate={navigate}
        panel={panel}
        focus={chatFocus}
        attachment={attachment}
        clearAttachment={() => attach(undefined)}
        close={
          reading?.close ??
          (() => {
            chatOpen(false);
            compareEdits(undefined);
          })
        }
        reviewing={proposal?.files[proposal.index]?.path}
        preview={(files, index = 0) => {
          if (files?.length) chatOpen(true);
          compareEdits(
            files?.length ? { key: ws.key, files, index } : undefined,
          );
        }}
        seed={
          !folder && nextChat.current?.doc === doc && nextChat.current
            ? nextChat.current.seed
            : undefined
        }
        createDraft={(m, seed) =>
          session.add(m, false, (id) => {
            // Only the newly created document receives this conversation.
            nextChat.current = { doc: id, seed };
          })
        }
        openDialog={(action) => {
          switch (action) {
            case "compile":
              dialog("compile");
              break;
            case "export":
              dialog("export");
              break;
            case "save":
              dialog("changes");
              break;
            case "preview":
              if (build) show(true);
              else dialog("compile");
              break;
            case "new":
              newDraft();
              break;
          }
        }}
      />
    </aside>
  );
  const status =
    running ||
    (folder
      ? ws.dirty.length
        ? ws.dirty.length + " 个未保存"
        : "项目文件 · 手动保存"
      : session.changed
        ? "版本已变化"
        : session.saving
          ? "保存中"
          : session.dirty
            ? "本机草稿"
            : "已保存");
  if (ws.restoring)
    return active ? (
      <div role="status" className="boot">
        正在恢复上次的写作项目…
      </div>
    ) : null;
  return (
    <div
      className={"writer" + (compactView ? " compactWriter" : "")}
      hidden={!active}
    >
      {projectOptions}
      {fileActions.controls}
      {!data ? (
        <div className="writingBody">
          {changeReview || (
            <div className="writerEmpty">
              <FileText />
              <h2>从一个研究项目开始</h2>
              <p>
                打开包含稿件和数据的文件夹，或从模板新建论文。
                <br />
                Google Drive 项目可选择已同步到本机的目录。
              </p>
              <div className="line">
                {button}
                {folderButton}
              </div>
              <small>
                {intents.filter((i) => !i.data.cited).length} 条待引用 ·{" "}
                {papers.length} 篇文献
              </small>
              {!chat && (
                <button className="accent" onClick={ask}>
                  <MessagesSquare />
                  打开助手
                </button>
              )}
              {problem && <p className="dangerText">{problem}</p>}
            </div>
          )}
          {assistant}
        </div>
      ) : (
        <>
          <div className="wbar tools">
            <button
              title="切换侧栏 · ⌘ B"
              aria-pressed={useLeft}
              onClick={() => (useLeft ? toggle(false) : panel(pane))}
            >
              <PanelLeft />
            </button>
            {folder ? (
              <strong className="folderName" title={folder.title}>
                <FolderOpen />
                <span>{folder.title}</span>
              </strong>
            ) : (
              <select
                aria-label="切换稿件"
                disabled={!!running || session.changed}
                value={doc}
                onChange={(e) => {
                  const r = records.find((r) => r.doc === e.target.value);
                  if (r)
                    void run("打开中", async () => {
                      await session.select(r);
                      rememberProject();
                    });
                }}
              >
                {records.map((r) => (
                  <option key={r.doc} value={r.doc}>
                    {r.data.title || "未命名稿件"}
                  </option>
                ))}
              </select>
            )}
            {folderButton}
            {button}
            <i className="toolDivider" />
            <button
              title="核查项目引用与原文证据"
              aria-label="引用核查"
              aria-pressed={checking !== undefined}
              className="auditButton"
              disabled={!ws.entry && !texFile(ws.active)}
              onClick={() => inspect(checking === undefined ? "" : undefined)}
            >
              <ListChecks />
              {!compactView && <span>核查</span>}
            </button>
            <button
              title="保存所有修改 · ⌘ / Ctrl S"
              disabled={
                !!running ||
                ws.busy ||
                (!folder && (session.saving || session.changed))
              }
              onClick={save}
            >
              <Save />
            </button>
            <button
              title={folder ? "查看未保存修改" : "历史版本"}
              onClick={() => (folder ? dialog("changes") : panel("versions"))}
            >
              <History />
            </button>
            {ws.undo && (
              <button title={"撤销" + ws.undo.label} onClick={undo}>
                <Undo2 />
              </button>
            )}
            {!folder && (
              <button
                className="saveMode"
                aria-label="库内稿件停笔自动保存"
                aria-pressed={session.autosave}
                title={
                  session.autosave
                    ? "停笔 1.8 秒保存版本 · 点击切换为手动"
                    : "⌘S 手动保存 · 切换、编译或关闭时仍保护草稿"
                }
                onClick={() => session.setAutosave(!session.autosave)}
              >
                {session.autosave ? "自动" : "手动"}
              </button>
            )}
            <small className="persist" title={status}>
              {status}
            </small>
            <select
              aria-label="排版引擎"
              className="enginePicker"
              value={data.engine}
              onChange={(e) =>
                ws.changeMeta({
                  engine: e.target.value as Manuscript["engine"],
                })
              }
            >
              <option value="pdflatex">pdfLaTeX</option>
              <option value="xelatex">XeLaTeX</option>
            </select>
            <button
              title="编译主文件 · ⌘ / Ctrl Enter"
              disabled={!!running || !ws.entry}
              className="primary"
              onClick={() => compile()}
            >
              <Play />
              编译
            </button>
            <button
              title="导出 LaTeX 工程"
              disabled={!!running || !ws.entry}
              className="exportButton"
              onClick={() => dialog("export")}
            >
              <Download />
              <span>导出</span>
            </button>
            <button
              title="切换 PDF 预览"
              disabled={!build}
              aria-pressed={!!prev}
              onClick={() => show(!preview)}
            >
              <PanelRightOpen />
            </button>
            <button
              title="AI 聊天 · ⌘ I"
              aria-label="切换聊天栏"
              aria-pressed={showChat}
              onClick={() => (showChat ? chatOpen(false) : ask())}
              className="chatToggle"
            >
              <MessagesSquare />
              助手
            </button>
          </div>
          {!folder && (session.status || session.changed) && (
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

          {folder && folder.changed.length > 0 && (
            <div className="texWarn fileAlert">
              <TriangleAlert />
              发现外部修改 · {folder.changed[0]}
              {folder.changed.length > 1
                ? " 等 " + folder.changed.length + " 个文件"
                : ""}
              <button
                className="plain"
                onClick={() => diskVersion(folder.changed[0])}
              >
                比较版本
              </button>
            </div>
          )}
          {problem && !modal && (
            <section className="compileError">
              <button aria-label="收起错误" onClick={() => fail("")}>
                <X />
              </button>
              <pre>{problem}</pre>
              {lookup && (
                <button
                  className="plain"
                  onClick={() => openFile(lookup.name, lookup.line)}
                >
                  定位到出错行
                </button>
              )}
            </section>
          )}
          <div className="writingBody">
            {useLeft && (
              <div className="wSide" style={{ width: leftWidth }}>
                <ResizeHandle
                  name="项目栏宽度"
                  width={leftWidth}
                  min={207}
                  max={Math.floor(screen * 0.29)}
                  onSize={resizeLeft}
                  left
                />
                <div className="wbar paneTabs">
                  {(Object.keys(panes) as Pane[])
                    .filter((p) => !folder || p !== "versions")
                    .map((p) => (
                      <button
                        title={panes[p]}
                        aria-pressed={pane === p}
                        key={p}
                        className={pane === p ? "wActive" : ""}
                        onClick={() => tab(p)}
                      >
                        {p === "refs" ? (
                          <BookMarked />
                        ) : p === "files" ? (
                          <Files />
                        ) : p === "outline" ? (
                          <ListTree />
                        ) : (
                          <Clock3 />
                        )}
                        {panes[p]}
                      </button>
                    ))}
                </div>
                {pane === "files" ? (
                  <Explorer
                    key={ws.key}
                    project={ws}
                    actions={fileActions}
                    open={(path) => openFile(path)}
                    add={addFile}
                    close={closeFolder}
                    undo={undo}
                    compare={diskVersion}
                    refresh={() => void run("刷新中", () => ws.refresh())}
                    main={(path) =>
                      void run("切换主文件", async () => {
                        await ws.selectEntry(path);
                        output(undefined);
                        allow("");
                      })
                    }
                  />
                ) : (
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
                        {texts.map(({ path, tex }) => (
                          <div key={path}>
                            <h4>
                              <button
                                onClick={() => openFile(path)}
                                title={path}
                              >
                                {fileName(path)}
                              </button>
                            </h4>
                            {outline(tex).map((v, i) => (
                              <button
                                key={i}
                                className={"sectionLink " + v.level}
                                onClick={() => openFile(path, v.line)}
                              >
                                <small>{v.line}</small>
                                {v.title}
                              </button>
                            ))}
                          </div>
                        ))}
                        {folder && (
                          <small className="wExplain">
                            只列出已载入的文件。编译时会载入引用的章节。
                          </small>
                        )}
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
                            {Object.entries(v.data.sources || {}).map(
                              ([path, text]) => (
                                <details key={path}>
                                  <summary>{path}</summary>
                                  <pre>{text}</pre>
                                </details>
                              ),
                            )}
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
                  </div>
                )}
              </div>
            )}
            <section
              className="texCenter"
              onKeyDownCapture={(e) => {
                if (
                  e.defaultPrevented ||
                  e.nativeEvent.isComposing ||
                  !view.current?.contentDOM.contains(e.target as Node)
                )
                  return;
                if (
                  !e.altKey &&
                  e.metaKey !== e.ctrlKey &&
                  !view.current.state.selection.main.empty &&
                  ((!e.shiftKey && e.key.toLowerCase() === "t") ||
                    (e.shiftKey && e.key.toLowerCase() === "l"))
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  translateSelection();
                } else if (e.key === "Escape" && translated) {
                  e.preventDefault();
                  e.stopPropagation();
                  translate("");
                }
              }}
            >
              <FileTabs
                project={ws}
                open={(path) => openFile(path)}
                actions={fileActions}
              />
              {changeReview ||
                (ws.active ? (
                  <>
                    <div className="wbar wInfo">
                      {folder ? (
                        <div className="crumbs" title={ws.active}>
                          {ws.active.split("/").map((s, i) => (
                            <span key={i}>
                              {i > 0 && <ChevronRight />}
                              {s}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <input
                          aria-label="稿件名称"
                          placeholder="稿件名称"
                          value={data.title}
                          onChange={(e) =>
                            ws.changeMeta({ title: e.target.value })
                          }
                        />
                      )}
                      <input
                        aria-label="稿件所属项目"
                        list="writeProjects"
                        placeholder="关联文献项目"
                        value={data.project}
                        onChange={(e) =>
                          ws.changeMeta({ project: e.target.value })
                        }
                      />
                      {ws.editable && texFile(ws.active) && (
                        <button
                          type="button"
                          className="commentsToggle"
                          aria-label={
                            hiddenChinese ? "显示中文注释" : "隐藏中文注释"
                          }
                          aria-pressed={hiddenChinese}
                          title={
                            (hiddenChinese ? "显示" : "隐藏") +
                            "中文注释 · 仅改变显示，保留源文件与编译内容"
                          }
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => hideComments((v) => !v)}
                        >
                          {hiddenChinese ? (
                            <MessageSquareOff />
                          ) : (
                            <MessageSquareText />
                          )}
                          <span>{hiddenChinese ? "显示中文" : "隐藏中文"}</span>
                        </button>
                      )}
                    </div>
                    {ws.editable ? (
                      <TeXEditor
                        key={ws.key + ":" + ws.active + ":" + ws.generation}
                        scope={ws.scope}
                        initial={ws.text}
                        path={ws.active}
                        cache={cache}
                        jump={ws.jump}
                        papers={papers}
                        view={view}
                        cursor={point}
                        selection={position}
                        hiddenChinese={hiddenChinese}
                        reveal={(blocked) => {
                          hideComments(false);
                          if (blocked)
                            editor.notice(
                              "修改会涉及隐藏的注释，已展开。请核对后再编辑。",
                            );
                        }}
                        inspect={inspect}
                        chat={ask}
                        save={save}
                        build={() => compile()}
                        onChange={(tex) => ws.edit(ws.active, tex)}
                      />
                    ) : (
                      <ProjectData
                        project={ws}
                        key={ws.key + ws.active + ws.generation}
                        attach={include}
                      />
                    )}
                    {translated && ws.editable && (
                      <div
                        className="editorTranslation"
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <SelectionTranslation
                          text={translated}
                          manual
                          close={() => translate("")}
                        />
                      </div>
                    )}
                    <div className="wbar wStatus">
                      {ws.editable && (
                        <button
                          type="button"
                          className="translateSelection"
                          title="翻译所选文字 · ⌘T / Ctrl+T"
                          aria-keyshortcuts="Meta+T Control+T Meta+Shift+L Control+Shift+L"
                          aria-label="翻译所选文字"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={translateSelection}
                        >
                          <Languages />
                          翻译
                          <kbd aria-hidden="true">
                            {/Mac/i.test(navigator.platform) ? "⌘T" : "Ctrl+T"}
                          </kbd>
                        </button>
                      )}
                      <small title={ws.active}>
                        {ws.editable
                          ? "行 " + line + "，列 " + (cursor?.column || 1)
                          : "只读预览"}
                      </small>
                      {ws.editable && (
                        <small>
                          {cursor &&
                          cursor.path === ws.active &&
                          cursor.from !== cursor.to
                            ? "选中 " + (cursor.to - cursor.from)
                            : ws.text.length + " 字符"}
                        </small>
                      )}
                      {folder &&
                        texFile(ws.active) &&
                        ws.entry !== ws.active && (
                          <button
                            title="设为编译主文件"
                            onClick={() =>
                              void run("切换主文件", () =>
                                ws.selectEntry(ws.active),
                              )
                            }
                          >
                            设为主文件
                          </button>
                        )}
                      <button
                        title="主文件"
                        disabled={!ws.entry}
                        onClick={() => openFile(ws.entry)}
                      >
                        {fileName(ws.entry) || "无主文件"}
                      </button>
                      <button
                        onClick={() => {
                          panel("refs");
                          filterBy("used");
                          search("");
                        }}
                      >
                        引用 {report.keys.length} 篇
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="fileEmpty">
                    <Files />
                    <b>
                      {ws.entries.length
                        ? "选择项目文件"
                        : "这个项目还没有文件"}
                    </b>
                    <p>
                      从左侧打开章节、表格或插图。也可以新建主文件和分章草稿。
                    </p>
                    <div className="line">
                      {ws.entry ? (
                        <button
                          className="accent"
                          onClick={() => openFile(ws.entry)}
                        >
                          <FileText />
                          打开主文件
                        </button>
                      ) : (
                        button
                      )}
                      <button className="plain" onClick={addFile}>
                        <Plus />
                        新建文件
                      </button>
                    </div>
                  </div>
                ))}
            </section>
            {prev && build && (
              <TeXPreview
                key={build.id}
                sizing={{
                  width: previewWidth,
                  min: minPreview,
                  max: maxPreview,
                  onSize: (w) => splitPreview(w / centerWidth),
                  reset: () => splitPreview(0.5),
                }}
                build={build}
                discuss={(text, page) =>
                  include({
                    name: "排版选段 · 第 " + page + " 页",
                    text,
                    selectionOnly: true,
                  })
                }
                source={
                  ws.editable && texFile(ws.active)
                    ? Object.entries(build.map).find(
                        ([, path]) => path === ws.active,
                      )?.[0]
                    : undefined
                }
                jump={(n, path) => openFile(path, n)}
                line={line}
                close={() => show(false)}
                stale={stale}
              />
            )}
            {checking !== undefined && active && (
              <CitationCheck
                workspace={ws}
                requested={checking}
                rows={rows}
                papers={papers}
                library={library}
                open={openFile}
                close={() => {
                  inspect(undefined);
                  view.current?.focus();
                }}
                offset={showChat ? rightWidth : 0}
              />
            )}
            {assistant}
          </div>
        </>
      )}

      {modal === "newFile" && (
        <Modal title="新建项目文件" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run("新建文件", async () => {
                const path = checkPath(newPath.trim());
                ws.stage([{ path, before: null, after: "" }], "新建文件", path);
                panel("files");
                close();
              });
            }}
          >
            <div className="formBody">
              <label>
                相对项目根目录的文件名
                <input
                  required
                  autoFocus
                  value={newPath}
                  onChange={(e) => newName(e.target.value)}
                  placeholder="chapters/methods.tex"
                />
              </label>
              <small>
                可以输入多层路径。支持 .tex、.ltx、.bib、.md、.txt。
                {folder ? "保存时自动创建目录。" : ""}
              </small>
            </div>
            <footer>
              <span>{problem}</span>
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary">新建并打开</button>
            </footer>
          </form>
        </Modal>
      )}
      {(modal === "changes" || modal === "folder") && (
        <Modal
          title={modal === "folder" ? "关闭项目文件夹" : "保存修改"}
          close={close}
        >
          <div className="formBody">
            <p>
              {folder
                ? ws.dirty.length
                  ? "以下文件仍未保存。若位置是网盘同步目录，保存后客户端可能将文件上传。"
                  : "项目没有未保存的文件。"
                : "将当前库内稿件保存为新版本。"}
            </p>
            {folder &&
              ws.dirty.map((path) => (
                <details key={path}>
                  <summary>
                    {folder.buffers[path]?.base === null ? "新建" : "修改"}　
                    {path}
                  </summary>
                  <pre>{folder.buffers[path]?.text || "（空文件）"}</pre>
                </details>
              ))}
            {folder && (
              <small>
                外部项目文件不进入文献库和库内历史。磁盘版本如有变化，保存时会停止并提示比较。
              </small>
            )}
          </div>
          <footer>
            <span>{problem}</span>
            {modal === "folder" && (
              <button
                className="dangerText"
                disabled={!!running}
                onClick={() =>
                  void run("关闭中", async () => {
                    await ws.closeFolder(true);
                    close();
                  })
                }
              >
                放弃修改并关闭
              </button>
            )}
            <button onClick={close}>返回</button>
            <button
              className="primary"
              disabled={!!running || !ws.dirty.length}
              onClick={() =>
                void run("保存中", async () => {
                  await ws.save();
                  if (modal === "folder") await ws.closeFolder();
                  close();
                })
              }
            >
              {modal === "folder" ? "保存并关闭" : "保存修改"}
            </button>
          </footer>
        </Modal>
      )}
      {modal === "compare" && comparison && (
        <Modal title="比较磁盘版本" close={close} large>
          <div className="formBody">
            <p>{comparison.path}</p>
            <div className="versionCompare">
              <section>
                <b>本机编辑器</b>
                <pre>{comparison.mine || "（空文件）"}</pre>
              </section>
              <section>
                <b>磁盘最新版本</b>
                <pre>
                  {comparison.latest
                    ? comparison.latest.text || "（空文件）"
                    : "文件已移走或删除"}
                </pre>
              </section>
            </div>
            <small>
              {!comparison.latest
                ? "关闭本机副本会丢弃此文件的缓存和未保存的修改。恢复时需手动保存，绝不覆盖重新出现的同名文件。"
                : comparison.writable
                  ? "采用磁盘版本将替换编辑器中的文字。保留两份会将本机版本另存为带 -local 的新文件，原路径保留磁盘版本。仍需手动保存。"
                  : "只读文件已更新，采用磁盘版本可刷新当前预览。"}
            </small>
          </div>
          <footer>
            <span>{problem}</span>
            <button onClick={close}>取消</button>
            {([true, false, "both"] as const)
              .filter(
                (action) =>
                  action === true ||
                  (comparison.writable &&
                    (action === "both"
                      ? !!comparison.latest
                      : !comparison.latest || !!comparison.latest.etag)),
              )
              .map((useDisk) => (
                <button
                  key={String(useDisk)}
                  className="plain"
                  onClick={() =>
                    void run("确认版本", async () => {
                      ws.resolve(
                        comparison.path,
                        comparison.latest,
                        useDisk,
                        comparison.mine,
                      );
                      close();
                    })
                  }
                >
                  {useDisk === "both"
                    ? "保留两份"
                    : comparison.latest
                      ? useDisk
                        ? "采用磁盘版本"
                        : "保留本机版本"
                      : useDisk
                        ? "关闭本机副本"
                        : "恢复为新文件"}
                </button>
              ))}
          </footer>
        </Modal>
      )}
      {modal === "create" && (
        <Modal title="新建 LaTeX 稿件" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run("创建中", async () => {
                const m = draft(template, title, project);
                await createManuscript(
                  separate ? splitDraft(m) : m,
                  newPath.trim(),
                );
                close();
                tab("files");
                toggle(true);
                filterBy("pending");
              });
            }}
          >
            <div className="formBody">
              {folder ? (
                <label>
                  主文件相对路径
                  <input
                    autoFocus
                    required
                    value={newPath}
                    onChange={(e) => newName(e.target.value)}
                    placeholder="writing/main.tex"
                  />
                </label>
              ) : (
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
              )}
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
              <label className="check">
                <input
                  type="checkbox"
                  checked={separate}
                  onChange={(e) => split(e.target.checked)}
                />
                每个大章节单独保存为 .tex 文件
              </label>
              <small>
                {separate
                  ? "会在主文件旁生成 chapters 目录，并用 \\input 连接章节。"
                  : ""}
                {folder
                  ? "项目文件先在编辑器中暂存，保存时才写入文件夹。"
                  : "库内稿件自动保留历史版本。"}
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
              主文件、引用章节与所需图表，关闭 Shell 命令。源码、文献和生成的
              PDF 均不上传。
            </p>
            <small>
              {folder
                ? "本次将从项目中载入所引用的章节、样式、书目、图片与数据，不改写原文件。"
                : "只有在点击编译或按 ⌘ / Ctrl Enter 时才运行。"}{" "}
              主文件为 {ws.entry}。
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
                allow(trustKey);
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
              和编译说明。将复制明确引用的章节、样式、插图、数据文件和已有书目，另补充引用的库内条目。请核对文件内容后再分享。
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
            <small>
              使用本地署名 Adatom，仅提交 TeX 源码、references.bib
              和工程说明。不会推送远端。
            </small>
          </div>
          <footer>
            <span>{problem}</span>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              disabled={!!running}
              onClick={() =>
                void run("导出中", async () => {
                  const { project } = await ws.bundle(papers);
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
