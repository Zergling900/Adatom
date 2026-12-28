import { useBeforeQuit, useDesktopQuit } from "./desktopExit";
import { restoreReading, saveReading } from "./resume";
import { UpdateNotice, Updates } from "./Updates";
import { PluginGuide } from "./PluginGuide";
import { FontButton } from "./FontPicker";
import { restoreFonts } from "./typography";
import { ModelPacks, refreshPacks } from "./ModelPacks";
import { bindDevice } from "./localKeys";
import { PaperTools, PaperSettings } from "./PaperTools";
import { Appearance, Themes } from "./ThemeStudio";
import { SelectionContext } from "./SelectionTranslation";
import { Backups } from "./Backups";
import { Profiles } from "./Profiles";
import { LibraryHealth } from "./LibraryHealth";
import { Discovery } from "./Discovery";
import {
  useResearch,
  ResearchPanel,
  ModelDialog,
  SemanticDialog,
} from "./Research";
import { ScanSearch, PenLine } from "lucide-react";
import { SyncControl } from "./Sync";
import {
  useState,
  useRef,
  useEffect,
  useMemo,
  useCallback,
  lazy,
  Suspense,
} from "react";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  LibraryBig,
  Settings2,
  X,
  Upload,
  CheckCircle2,
  AlertCircle,
  FileSearch,
  RefreshCw,
} from "lucide-react";
import "pdfjs-dist/web/pdf_viewer.css";
import "./style.css";
import "./libraryDetails.css";
import mark from "./mark.svg";
import { Shelf, all, type Filter } from "./Shelf";
import { Inspector, type Panel, type Entry } from "./Inspector";
import type { OpenPDF } from "./readingContext";
import { Reader, type Jump } from "./Reader";
import {
  Modal,
  DetailForm,
  Metadata,
  ImportDialog,
  ExportDialog,
} from "./Forms";
import { importPDF, indexPDF, type Repair } from "./pdf";
import { RecognitionSettings } from "./Recognition";
import {
  api,
  blank,
  change,
  create,
  err,
  intent,
  selectRows,
  visibleRows,
  type Article,
  type Clip,
  type Edit,
  type Editor,
  type Mark,
  type Paper,
  type Progress,
  type Row,
  type Snapshot,
} from "./model";
const EvidenceTable = lazy(() => import("./EvidenceTable"));
const Writer = lazy(() => import("./Writer"));

type Tab = { doc: string; hash: string; jump?: Jump };
type Dialog =
  | { type: "add" }
  | { type: "evidence" }
  | { type: "semantic" }
  | { type: "model" }
  | { type: "settings" }
  | { type: "edit"; article?: Article; lookup?: boolean }
  | { type: "detail"; entry: Entry }
  | { type: "export"; papers: Paper[] };

function App() {
  const [snap, update] = useState<Snapshot>();
  const [fatal, fail] = useState("");
  const [filter, setFilter] = useState<Filter>(all);
  const [query, setQuery] = useState("");
  const [selected, select] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, activate] = useState("");
  const [written, loadWriting] = useState(false);
  const writing = current === "writing";
  const [panel, tab] = useState<Panel>("info");
  const [side, showSide] = useState(true);
  const [dialog, show] = useState<Dialog>();
  const [msg, tell] = useState<{ text: string; error: boolean }>();
  const [busy, work] = useState("");
  const [drag, drop] = useState(false);
  const [clip, setSelection] = useState<Clip>();
  const [pdf, setPdf] = useState<OpenPDF>();
  const [focusReading, requestFocus] = useState(0);
  const followChat = useRef(false);
  useEffect(() => {
    if (!writing && followChat.current) {
      tab("ai");
      showSide(true);
      followChat.current = false;
    }
  }, [writing]);
  const [chatTarget, setChatTarget] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (chatTarget) loadWriting(true);
  }, [chatTarget]);
  const picker = useRef<HTMLInputElement>(null);
  const target = useRef<{ id?: string; repair?: Repair }>({});
  const timer = useRef(0);
  const notice = useCallback((text: string, error = false) => {
    window.clearTimeout(timer.current);
    tell({ text, error });
    timer.current = window.setTimeout(
      () => tell(undefined),
      error ? 9000 : 3500,
    );
  }, []);
  const refresh = useCallback(async () => {
    const data = await api<Snapshot>("snapshot");
    bindDevice(data.device);
    update(data);
    fail("");
  }, []);
  useEffect(() => {
    refresh().catch((e) => fail(err(e)));
  }, [refresh]);
  const save = useCallback(
    async (edits: Edit[], message?: string) => {
      try {
        const saved = await api<Row[]>("save", { edits });
        const changed = new Set(saved.map((r) => r.doc));
        update(
          (s) =>
            s && {
              ...s,
              revisions: [
                ...s.revisions.filter((r) => !changed.has(r.doc)),
                ...saved,
              ],
              pending: s.pending + saved.length,
            },
        );
        if (message) notice(message);
        return saved;
      } catch (e) {
        notice(err(e), true);
        throw e;
      }
    },
    [notice],
  );
  const editor: Editor = useMemo(
    () => ({ save, refresh, notice }),
    [save, refresh, notice],
  );
  const rows = useMemo(
    () => visibleRows(snap?.revisions || []),
    [snap?.revisions],
  );
  const engine = useResearch(
    rows,
    editor,
    snap?.device,
    snap?.appleTranslation,
  );
  const papers = rows.filter((r) => r.data.kind === "paper") as Article[];
  const projects = [
    ...new Set(
      selectRows(rows, "intent")
        .map((r) => r.data.project)
        .filter(Boolean),
    ),
  ];
  const activeTab = tabs.find((t) => t.hash === current);
  const active = papers.find((p) => p.doc === (activeTab?.doc || selected));
  const collection = filter.key === "collection" ? filter.value : undefined;
  useEffect(() => {
    if (writing || !active) return;
    function focusAssistant(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        (!e.metaKey && !e.ctrlKey) ||
        e.key.toLowerCase() !== "i" ||
        document.querySelector("dialog[open]")
      )
        return;
      e.preventDefault();
      tab("ai");
      showSide(true);
      requestFocus((n) => n + 1);
    }
    window.addEventListener("keydown", focusAssistant);
    return () => window.removeEventListener("keydown", focusAssistant);
  }, [writing, active?.doc]);
  useDesktopQuit((message) => notice(message, true));
  useBeforeQuit(() => {
    if (busy) throw Error("请先等当前文件操作完成。");
    if (document.querySelector("dialog[open]") || dialog)
      return "对话框中的改动可能尚未保存。";
  });
  // Resolve only existing, local records. Restoring never downloads a missing PDF.
  const restored = useRef("");
  useEffect(() => {
    if (!snap) return;
    if (restored.current !== snap.device) {
      restored.current = snap.device;
      const r = restoreReading(snap.available, papers);
      if (r) {
        select(r.selected);
        setTabs(r.tabs);
        activate(r.current);
        if (r.current === "writing") loadWriting(true);
        tab(r.panel);
        showSide(r.side);
      }
      return;
    }
    saveReading({ selected, current, tabs, panel, side });
  }, [snap?.device, selected, current, tabs, panel, side]);
  const pendingIndexes = useRef(new Set<string>());
  const choose = (article: Article | undefined, t?: Panel) => {
    select(article?.doc || "");
    if (t) tab(t);
  };
  async function open(a: Article, hash: string, jump?: Jump) {
    if (!snap?.available.includes(hash)) {
      if (!hash || !snap?.folder) return notice("本机缺少对应 PDF", true);
      work("正在从交换目录取回 PDF…");
      try {
        await api("download", { hash });
        await refresh();
      } catch (e) {
        notice(err(e), true);
        return;
      } finally {
        work("");
      }
    }
    if (!snap?.indexed.includes(hash) && !pendingIndexes.current.has(hash)) {
      pendingIndexes.current.add(hash);
      void indexPDF(hash)
        .then(refresh)
        .catch((e) => notice("已打开 PDF，建立全文索引失败 · " + err(e), true))
        .finally(() => pendingIndexes.current.delete(hash));
    }
    const next = { doc: a.doc, hash, jump };
    setTabs((old) =>
      old.some((t) => t.hash === hash)
        ? old.map((t) => (t.hash === hash ? next : t))
        : [...old, next],
    );
    activate(hash);
    select(a.doc);
    if (a.data.status === "unread" && !a.data.deleted)
      void save([change(a, { status: "reading" })]).catch(() => {});
  }
  function switchTo(hash: string) {
    activate(hash);
    setTabs((ts) =>
      ts.map((t) => (t.hash === hash ? { ...t, jump: undefined } : t)),
    );
  }
  function closeTab(hash: string) {
    const index = tabs.findIndex((t) => t.hash === hash);
    const left = tabs.filter((t) => t.hash !== hash);
    setTabs(left);
    if (hash === current)
      switchTo(left[index - 1]?.hash || left[index]?.hash || "");
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((!e.metaKey && !e.ctrlKey) || document.querySelector("dialog[open]"))
        return;
      if (!e.defaultPrevented && e.key === "o") {
        e.preventDefault();
        show({ type: "add" });
      }
      if (e.key === "1") {
        e.preventDefault();
        activate("");
      }
      if (e.key === ",") {
        e.preventDefault();
        show({ type: "settings" });
      }
    };
    const showWriting = () => {
      loadWriting(true);
      activate("writing");
      notice(
        "项目仍有未保存的文件或正在读写，请先保存或关闭文件夹，然后再退出。",
        true,
      );
    };
    window.addEventListener("adatom-close-blocked", showWriting);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("adatom-close-blocked", showWriting);
    };
  }, []);
  function remember(value: Progress) {
    update(
      (s) =>
        s && {
          ...s,
          progress: [value, ...s.progress.filter((p) => p.hash !== value.hash)],
        },
    );
  }
  function pick(id?: string, repair?: Repair) {
    target.current = { id, repair };
    if (picker.current) picker.current.multiple = !repair;
    show(undefined);
    picker.current?.click();
  }
  function fromLibrary(id: string) {
    setFilter(all);
    setQuery("");
    activate("");
    select(id);
    tab("info");
    showSide(true);
  }
  async function upload(files: File[], id?: string, repair?: Repair) {
    if (busy || !files.length) return;
    let added = 0,
      dup = 0,
      last = "",
      errors: string[] = [];
    try {
      for (const [i, f] of files.entries()) {
        work("正在导入与建立索引 · " + (i + 1) + " / " + files.length);
        try {
          const r = await importPDF(f, id, collection, repair);
          if (r.duplicate) dup++;
          else added++;
          if (!r.indexed) errors.push(f.name + "（已导入，未建索引）");
          last = r.doc;
        } catch (e) {
          errors.push(f.name + " · " + err(e));
        }
      }
      await refresh();
      if (last && !id) {
        fromLibrary(last);
        if (collection && !dup) setFilter(filter);
      }
      notice(
        repair && !errors.length
          ? "已关联本地副本，请核对原批注和页码"
          : "新增 " +
              added +
              " 份，重复 " +
              dup +
              " 份" +
              (errors.length
                ? "，异常 " +
                  errors.length +
                  " 份 · " +
                  errors.slice(0, 2).join(" · ")
                : ""),
        errors.length > 0,
      );
    } catch (e) {
      notice(err(e), true);
    } finally {
      work("");
    }
  }
  async function cite(clip?: Partial<Clip>) {
    if (!active) return;
    try {
      await save(
        [create(intent(active.doc, clip))],
        "已加入待引用，可在右侧补充项目",
      );
      tab("intents");
      showSide(true);
    } catch {
      /* save reports errors */
    }
  }
  function saveMark(data: Mark) {
    void save([create(data)], "批注已保存")
      .then(() => {
        tab("notes");
        showSide(true);
      })
      .catch(() => {});
  }
  function archive(article = active) {
    if (!article) return;
    void save(
      [change(article, { deleted: !article.data.deleted })],
      article.data.deleted ? "已恢复文献" : "已移至回收站，可在回收站恢复",
    )
      .then(() => {
        setTabs((ts) => ts.filter((t) => t.doc !== article.doc));
        if (activeTab?.doc === article.doc) activate("");
        select((id) => (id === article.doc ? "" : id));
      })
      .catch(() => {});
  }
  const close = () => show(undefined);
  if (!snap)
    return (
      <div className="boot">
        <img width={62} src={mark} />
        <h2>Adatom</h2>
        <p>{fatal || "正在打开本地文献库…"}</p>
        {fatal && (
          <button
            className="primary"
            onClick={() => refresh().catch((e) => fail(err(e)))}
          >
            重试
          </button>
        )}
      </div>
    );
  const view = (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes("Files") && !busy)
          drop(
            !(
              e.target instanceof Element && e.target.closest(".assistantPanel")
            ),
          );
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drop(false);
      }}
      onDropCapture={() => drop(false)}
      onDrop={(e) => {
        e.preventDefault();
        drop(false);
        if (!dialog) void upload(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept=".pdf,application/pdf"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          const { id, repair } = target.current;
          target.current = {};
          void upload(files, id, repair);
        }}
      />
      <header className="appHeader">
        <button className="brand" onClick={() => activate("")}>
          <img src={mark} width="30" alt="" />
          <b>Adatom</b>
        </button>
        <div className="tabs">
          <button
            className={!current ? "active" : ""}
            onClick={() => activate("")}
          >
            <LibraryBig />
            文献库
          </button>
          <button
            className={writing ? "active" : ""}
            onClick={() => {
              loadWriting(true);
              activate("writing");
            }}
          >
            <PenLine />
            写作
          </button>
          {tabs.map((t) => {
            const paper = papers.find((p) => p.doc === t.doc);
            return (
              <div
                className={"docTab " + (t.hash === current ? "active" : "")}
                key={t.hash}
              >
                <button
                  title={paper?.data.title}
                  onClick={() => switchTo(t.hash)}
                >
                  <BookOpen />
                  <span>{paper?.data.title || "PDF"}</span>
                </button>
                <button title="关闭标签页" onClick={() => closeTab(t.hash)}>
                  <X />
                </button>
              </div>
            );
          })}
        </div>
        <div className="topRight">
          <button title="语义检索" onClick={() => show({ type: "semantic" })}>
            <ScanSearch />
            语义检索
          </button>
          <Discovery editor={editor} rows={rows} visit={fromLibrary} />
          <SyncControl snap={snap} editor={editor} />
          <button
            title="文献库设置与备份"
            aria-label="设置"
            onClick={() => show({ type: "settings" })}
          >
            <Settings2 />
          </button>
        </div>
      </header>
      <div className="workspace">
        {written && (
          <Suspense
            fallback={
              writing ? <div className="boot">正在打开编辑器…</div> : null
            }
          >
            <Writer
              rows={rows}
              editor={editor}
              active={writing}
              activity={(engaged) => {
                followChat.current = engaged;
              }}
              dictionary={{
                glossary: engine.config.glossary,
                personal: engine.personal,
                saveTerms: engine.saveTerms,
              }}
              reading={
                writing
                  ? undefined
                  : {
                      target: chatTarget,
                      focus: focusReading,
                      paper: active,
                      hash: activeTab?.hash,
                      pdf:
                        activeTab && pdf?.hash === activeTab.hash
                          ? pdf
                          : undefined,
                      clip:
                        activeTab && clip?.hash === activeTab.hash
                          ? clip
                          : undefined,
                      close: () => tab("info"),
                      research: () => tab("research"),
                      edit: () => show({ type: "edit", article: active }),
                    }
              }
              navigate={(page, query) => {
                if (page === "library") {
                  fromLibrary("");
                  setQuery(query || "");
                  return;
                }
                show({ type: page });
              }}
              library={(article, page, hash) => {
                if (hash && page) void open(article, hash, { page, hash });
                else fromLibrary(article.doc);
                if (panel === "ai") {
                  tab("ai");
                  showSide(true);
                }
              }}
            />
          </Suspense>
        )}
        {writing ? null : activeTab && active ? (
          <Reader
            key={activeTab.hash}
            article={active}
            hash={activeTab.hash}
            progress={snap.progress.find((p) => p.hash === activeTab.hash)}
            jump={activeTab.jump}
            marks={selectRows(rows, "mark").filter(
              (m) => m.data.paper === active.doc,
            )}
            panel={side}
            togglePanel={() => showSide(!side)}
            editor={editor}
            remember={remember}
            cite={cite}
            mark={saveMark}
            ai={() => {
              tab("ai");
              showSide(true);
            }}
            google={
              engine.google.token &&
              engine.remaining > 0 &&
              active.data.localOnly === false &&
              !active.data.deleted
                ? (text) => engine.translateWithGoogle(active, text)
                : undefined
            }
            onPage={setPdf}
            onSelection={setSelection}
          />
        ) : (
          <Shelf
            archive={archive}
            rows={rows}
            snap={snap}
            active={active}
            choose={choose}
            open={open}
            editor={editor}
            add={() => show({ type: "add" })}
            evidence={() => show({ type: "evidence" })}
            exportRows={(list) =>
              show({ type: "export", papers: list.map((a) => a.data) })
            }
            filter={filter}
            setFilter={setFilter}
            query={query}
            setQuery={setQuery}
            panel={side}
            toggle={() => showSide(!side)}
          />
        )}
        {!writing && side && active && (
          <Inspector
            chat={setChatTarget}
            research={
              <ResearchPanel
                key={active.doc}
                a={active}
                hash={activeTab?.hash}
                engine={engine}
                rows={rows}
                editor={editor}
                settings={() => show({ type: "model" })}
                clip={activeTab ? clip : undefined}
                open={(hash, page) => open(active, hash, { hash, page })}
              />
            }
            article={active}
            openHashes={tabs.map((t) => t.hash)}
            rows={rows}
            snap={snap}
            panel={panel}
            tab={tab}
            open={(h, j) => open(active, h, j)}
            editor={editor}
            edit={() => show({ type: "edit", article: active })}
            detail={(entry) => show({ type: "detail", entry })}
            cite={() =>
              cite(
                activeTab
                  ? {
                      hash: activeTab.hash,
                      page:
                        snap.progress.find((p) => p.hash === activeTab.hash)
                          ?.page || 1,
                    }
                  : undefined,
              )
            }
            attach={() => pick(active.doc)}
            repair={(source) => pick(active.doc, { source, rev: active.rev })}
            exportOne={() => show({ type: "export", papers: [active.data] })}
            archive={() => archive()}
            project={(s) => {
              activate("");
              setFilter({ key: "project", value: s });
              setQuery("");
            }}
          />
        )}
      </div>
      {drag && (
        <div className="drop">
          <Upload />
          松开鼠标，复制 PDF 到本地文献库
        </div>
      )}
      {dialog?.type === "evidence" && (
        <Suspense fallback={<div className="toast">正在整理证据…</div>}>
          <EvidenceTable
            rows={rows}
            editor={editor}
            snap={snap}
            project={filter.key === "project" ? filter.value || "" : ""}
            close={close}
            open={open}
            locate={(paper) => fromLibrary(paper.doc)}
            edit={(entry) => show({ type: "detail", entry })}
          />
        </Suspense>
      )}
      {dialog?.type === "add" && (
        <ImportDialog
          all={papers}
          editor={editor}
          close={close}
          onPDF={() => pick()}
          onNew={(lookup) => show({ type: "edit", lookup })}
          collection={collection}
        />
      )}
      {dialog?.type === "edit" && (
        <Metadata
          editor={editor}
          close={close}
          all={papers}
          article={dialog.article}
          initial={
            !dialog.article && collection
              ? { ...blank(), collections: [collection] }
              : undefined
          }
          lookup={dialog.lookup}
          onSave={(id) => {
            if (!dialog.article) fromLibrary(id);
          }}
        />
      )}
      {dialog?.type === "detail" && (
        <DetailForm
          editor={editor}
          close={close}
          entry={dialog.entry}
          projects={projects}
        />
      )}
      {dialog?.type === "export" && (
        <ExportDialog editor={editor} close={close} papers={dialog.papers} />
      )}
      {dialog?.type === "model" && (
        <ModelDialog engine={engine} close={close} />
      )}
      {dialog?.type === "semantic" && (
        <SemanticDialog
          keyword={(q) => {
            fromLibrary("");
            setQuery(q);
            close();
          }}
          rows={rows}
          engine={engine}
          editor={editor}
          close={close}
          settings={() => show({ type: "model" })}
          open={(a) => {
            fromLibrary(a.doc);
            close();
          }}
        />
      )}
      {dialog?.type === "settings" && (
        <Settings
          locate={(id) => {
            fromLibrary(id);
            close();
          }}
          models={() => show({ type: "model" })}
          snap={snap}
          editor={editor}
          close={close}
        />
      )}
      {(busy || msg) && (
        <div
          className={"toast " + (msg?.error && !busy ? "failure" : "")}
          role="status"
        >
          {busy ? (
            <RefreshCw className="spin" />
          ) : msg?.error ? (
            <AlertCircle />
          ) : (
            <CheckCircle2 />
          )}
          <span>{busy || msg?.text}</span>
          {!busy && (
            <button onClick={() => tell(undefined)}>
              <X />
            </button>
          )}
        </div>
      )}
    </div>
  );
  return (
    <SelectionContext
      value={{
        language: engine.config.language,
        glossary: engine.config.glossary,
        personal: engine.personal,
        appleTranslation: engine.appleTranslation,
        autoTranslate: engine.config.autoTranslate,
      }}
    >
      <UpdateNotice />
      <Appearance key={snap.device}>
        <PaperTools snap={snap} editor={editor}>
          {view}
        </PaperTools>
      </Appearance>
    </SelectionContext>
  );
}

function Settings({
  locate,
  models,
  snap,
  editor,
  close,
}: {
  locate: (id: string) => void;
  models: () => void;
  snap: Snapshot;
  editor: Editor;
  close: () => void;
}) {
  const [busy, work] = useState(false),
    [result, report] = useState("");
  const remaining = snap.available.filter((h) => !snap.indexed.includes(h));
  async function index() {
    work(true);
    let failed = 0;
    try {
      for (const [i, hash] of remaining.entries()) {
        report("正在建立全文索引 " + (i + 1) + " / " + remaining.length);
        try {
          await indexPDF(hash);
        } catch {
          failed++;
        }
      }
      await editor.refresh();
      report(
        "已完成 " + (remaining.length - failed) + " 份，失败 " + failed + " 份",
      );
    } catch (e) {
      report(err(e));
    } finally {
      work(false);
    }
  }
  return (
    <Modal
      title="文献库设置"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="formBody">
        <Themes />
        {/* Desktop preferences stay outside the synchronized library. */}
        <FontButton />
        <Updates />
        <ModelPacks />
        <PluginGuide />
        <Profiles busy={busy} work={work} />
        <h3>本机存储</h3>
        <p>
          已保存 {snap.available.length} 份 PDF · 已索引 {snap.indexed.length}{" "}
          份。书目、笔记与附件副本独立于 Zotero。
        </p>
        <button
          className="plain"
          disabled={busy || !remaining.length}
          onClick={index}
        >
          <FileSearch />
          补建全文索引（{remaining.length}）
        </button>
        <PaperSettings />
        <RecognitionSettings
          version={snap.indexed.length + "/" + snap.available.length}
          busy={busy}
          work={work}
        />
        <LibraryHealth snap={snap} busy={busy} work={work} locate={locate} />
        <button className="plain" disabled={busy} onClick={models}>
          AI 模型、术语表与自动摘要
        </button>
        {result && <p role="status">{result}</p>}
        <Backups busy={busy} work={work} />
      </div>
      <footer>
        <button className="primary" disabled={busy} onClick={close}>
          完成
        </button>
      </footer>
    </Modal>
  );
}
void refreshPacks().catch(() => {});
restoreFonts();
createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.VITE_ADATOM_QA === "1")
  void import("./diagnostic").then((m) => m.diagnose());
