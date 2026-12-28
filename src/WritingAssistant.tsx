import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { saveOffset, savedOffset } from "./chatBookmarks";
import { rememberChats } from "./chatHistory";
import { ModelPacks } from "./ModelPacks";
import { ModelPicker, modelLabel } from "./ModelPicker";
import { createPortal } from "react-dom";
import { NativeBar, NativeLog } from "./NativeChats";
import { nativeNames } from "./nativeSessions";
import { ChatHistory, PersonalTerms, TermProposal } from "./ChatTools";
import { paperClip, readingName, mayRead } from "./readingContext";
import {
  ArrowUp,
  Check,
  Copy,
  Files,
  BookOpen,
  MessagesSquare,
  Minus,
  History,
  Languages,
  Paperclip,
  Plus,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Undo2,
  X,
  Search,
} from "lucide-react";
import { copyText, err, selectRows } from "./model";
import { fileName } from "./project";
import {
  reviewFiles,
  searchLibrary,
  type Provider,
  type Scope,
} from "./assistantPlan";
import {
  useAssistant,
  providers,
  scopes,
  type AssistantProps,
} from "./useAssistant";
import { FileIcon } from "./Explorer";
import MarkdownView from "./MarkdownView";
import { Modal } from "./Forms";
import "./assistant.css";
import { attachFile } from "./attachedFile";
import { localKey } from "./localKeys";
import { sizeLabel } from "./ProjectData";

type UI = ReturnType<typeof useAssistant>;
function ReviewStrip({ ui, host }: { ui: UI; host: AssistantProps }) {
  const m = ui.review;
  if (!m?.plan || !m.frame) return null;
  const { plan, frame } = m;
  const files = reviewFiles(plan);
  const disabled = ui.busy || !!ui.pending || host.workspace.busy;
  const initial = Math.max(
    0,
    files.findIndex((e) => e.path === frame.active),
  );
  const changed =
    files.length &&
    !plan.draft &&
    files.some(
      (f) =>
        host.workspace.folder?.changed.includes(f.path) ||
        (f.before === null
          ? host.workspace.entries.some((e) => e.path === f.path)
          : host.workspace.get(f.path) !== f.before),
    );
  return (
    <section className="reviewStrip" aria-label="待确认的修改">
      {files.length > 0 ? (
        <button
          className="reviewFiles"
          title="在编辑器里查看修改"
          onClick={() => host.preview?.(files, initial)}
        >
          <Files />
          <b>
            {files.length === 1
              ? fileName(files[0].path)
              : files.length + " 个文件"}
          </b>
          <span>查看对照</span>
        </button>
      ) : (
        <b>{plan.library.length ? "写入文献库" : "确认操作"}</b>
      )}
      {plan.labels.length > 0 && (
        <div className="reviewLabels">
          {plan.labels.map((v, i) => (
            <div key={i}>{v}</div>
          ))}
        </div>
      )}
      {plan.draft && <small>接受后会在文献库创建稿件。</small>}
      {plan.library.length > 0 && (
        <small>接受后遵循文献库当前的同步设置。</small>
      )}
      {!!changed && (
        <small role="alert">原稿已变动。请让助手按最新内容重新修改。</small>
      )}
      <div className="planActions">
        <button disabled={disabled} onClick={() => ui.discard(m.id)}>
          {files.length ? "全部拒绝" : "取消"}
        </button>
        <button
          className="primary"
          disabled={disabled || !!changed}
          onClick={() => void ui.execute(m.id, plan, frame)}
        >
          <Check />
          {files.length ? "全部接受" : "确认"}
        </button>
      </div>
    </section>
  );
}

function AttachMenu({
  addLocalFile,
  host,
  ui,
  done,
  seed,
}: {
  host: AssistantProps;
  addLocalFile: () => void;
  ui: UI;
  done: () => void;
  seed: string;
}) {
  const [q, search] = useState(seed),
    [kind, select] = useState<"files" | "papers" | "evidence">(
      host.reading ? "papers" : "files",
    );
  const files = (host.reading ? [] : host.workspace.entries)
    .filter(
      (e) =>
        ["text", "data"].includes(e.kind) &&
        e.path.toLowerCase().includes(q.toLowerCase()),
    )
    .slice(0, 50);
  const papers = searchLibrary(host.papers, q);
  const evidence = selectRows(host.rows, "intent")
    .flatMap((v) => {
      const a = host.papers.find((a) => a.doc === v.data.paper);
      const text = [
        v.data.section,
        v.data.purpose,
        v.data.text,
        v.data.comment,
        v.data.page ? "p. " + v.data.page : "",
        ...(v.data.observations || []).map((o) => JSON.stringify(o)),
      ]
        .filter(Boolean)
        .join("\n");
      if (
        !a ||
        !text ||
        ![text, a.data.title, a.data.citeKey]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase())
      )
        return [];
      return [
        {
          ...paperClip(a),
          source: {
            doc: a.doc,
            rev: a.rev,
            intent: [v.doc, v.rev] as [string, string],
          },
          name:
            a.data.citeKey +
            " · " +
            (v.data.purpose || v.data.section || "待引用"),
          text: a.data.citeKey + "\n" + text,
        },
      ];
    })
    .slice(0, 30);
  return (
    <div className="assistMenu">
      <div className="miniTools">
        {!host.reading && (
          <button
            aria-pressed={kind === "files"}
            onClick={() => select("files")}
          >
            <Files />
            文件
          </button>
        )}
        <button
          aria-pressed={kind === "papers"}
          onClick={() => select("papers")}
        >
          <BookOpen />
          文献
        </button>
        <button
          aria-pressed={kind === "evidence"}
          onClick={() => select("evidence")}
        >
          待引用
        </button>
        <button title="关闭" onClick={done}>
          <X />
        </button>
      </div>
      <button
        className="addLocalFile"
        onClick={addLocalFile}
        disabled={ui.busy || !!ui.pending}
      >
        <Paperclip /> 从电脑附加文件…
      </button>
      <label>
        <Search />
        <input
          autoFocus
          type="search"
          placeholder={
            kind === "files" ? "文件名或相对路径" : "题名、作者或引用键"
          }
          value={q}
          onKeyDown={(e) => {
            if (e.key === "Escape") done();
          }}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div>
        {kind === "files"
          ? files.map((e) => (
              <button
                key={e.path}
                title={e.path}
                onClick={() => {
                  ui.pin((old) =>
                    old.includes(e.path)
                      ? old.filter((v) => v !== e.path)
                      : [...old, e.path].slice(-8),
                  );
                  done();
                }}
              >
                <FileIcon path={e.path} kind={e.kind} />
                <span>{e.path}</span>
                {ui.pins.includes(e.path) && <Check />}
              </button>
            ))
          : (kind === "papers" ? papers.map(paperClip) : evidence).map(
              (clip, i) => (
                <button
                  key={i}
                  title={clip.name}
                  onClick={() => {
                    ui.attach(clip);
                    done();
                  }}
                >
                  <BookOpen />
                  <span>{clip.name}</span>
                  {clip.localOnly && <ShieldCheck />}
                </button>
              ),
            )}
        {!(kind === "files" ? files : kind === "papers" ? papers : evidence)
          .length && <small>没有匹配项</small>}
      </div>
    </div>
  );
}
function Greeting({ reading }: { reading: boolean }) {
  return (
    <div className="chatIntro">
      <Sparkles />
      <h3>聊聊你的研究</h3>
      <p>
        {reading
          ? "选中一句或直接问当前页。也可以说「把这个术语加入词典」。"
          : "直接提问，或告诉我想怎么改。可以选中一段文字，也可以用 @ 附上资料。"}
      </p>
    </div>
  );
}
export function WritingAssistant(host: AssistantProps) {
  const ui = useAssistant(host),
    p = host.workspace;
  const reading = host.reading;
  const picker = useRef<HTMLInputElement>(null);
  const [pulling, pull] = useState(false);
  const [deferFiles, setDeferFiles] = useState(() => {
    try {
      return localStorage.getItem(localKey("defer-files")) === "on";
    } catch {
      return false;
    }
  });
  const [dragFile, drag] = useState(false);
  const batch = useRef(0);
  const latest = useRef(ui);
  latest.current = ui;
  useLayoutEffect(() => {
    pull(false);
    drag(false);
    return () => {
      batch.current++;
    };
  }, [
    ui.thread,
    p.key,
    !!reading,
    reading?.paper?.doc,
    reading?.hash,
    host.visible,
  ]);
  async function addLocalFiles(picked: FileList | File[]) {
    const files = Array.from(picked);
    if (!files.length) return;
    if (pulling || ui.busy || ui.pending)
      return ui.fail("请等待当前请求处理完成，再附加文件。");
    if (files.length + ui.clips.length > 6)
      return ui.fail("每次最多附加 6 份材料，请移除部分附件。");
    const token = ++batch.current;
    pull(true);
    ui.fail("");
    show(undefined);
    try {
      const added: Awaited<ReturnType<typeof attachFile>>[] = [];
      for (const file of files) {
        const item = await attachFile(file, deferFiles);
        if (batch.current !== token) return;
        if (added.some((x) => x.name === item.name))
          throw Error("有同名的文件，请分别附加。");
        added.push(item);
      }
      const now = latest.current;
      if (now.busy || now.pending || now.clips.length + added.length > 6)
        throw Error("对话状态已变化，请重新选择文件。");
      if (now.clips.some((x) => added.some((a) => a.name === x.name)))
        throw Error("已附加同名文档，请先移除再添加。");
      for (const item of added) now.attach(item);
      focus();
    } catch (e) {
      if (batch.current === token)
        ui.fail(
          e instanceof Error
            ? e.message
            : "未能读取附件，请确认格式和下载状态。",
        );
    } finally {
      if (batch.current === token) pull(false);
    }
  }
  const lockFiles = ui.busy || !!ui.pending || ui.hasReview || pulling;
  useEffect(() => {
    host.fileLock?.(lockFiles);
    return () => host.fileLock?.(false);
  }, [host.fileLock, lockFiles]);
  const engaged =
    !!ui.native ||
    !!ui.question ||
    ui.items.some((m) => m.status !== "cancelled" && !m.error);
  useEffect(() => {
    if (!reading) host.activity?.(engaged);
  }, [reading, host.activity, engaged]);
  const box = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null);
  const [menu, show] = useState<
    "attach" | "settings" | "context" | "clear" | "history"
  >();
  const [copied, mark] = useState(0);
  const lastFocus = useRef(0);
  const [remember, setRemember] = useState(false);
  useEffect(() => setRemember(false), [ui.pending?.id, ui.pending?.step]);
  const selection =
    host.cursor && host.cursor.from !== host.cursor.to && p.editable;
  const implicit = ui.scope === "auto" && selection;
  const active =
    !reading &&
    !ui.reviewOnly &&
    p.active &&
    (p.get(p.active) !== undefined ||
      p.selected?.kind === "sheet" ||
      p.selected?.kind === "pdf") &&
    ui.scope !== "none" &&
    !ui.clips.some((a) => a.path === p.active);
  const current = active
    ? fileName(p.active) +
      (implicit
        ? " · 选中 " + (host.cursor!.to - host.cursor!.from) + " 字符"
        : "")
    : "";
  const focus = () => requestAnimationFrame(() => box.current?.focus());
  useEffect(() => {
    if (host.focus && !reading) focus();
  }, [host.focus]);
  useEffect(() => {
    if (
      reading?.target &&
      reading.focus &&
      reading.focus !== lastFocus.current
    ) {
      lastFocus.current = reading.focus;
      focus();
    }
  }, [reading?.target, reading?.focus]);
  useEffect(() => {
    show(undefined);
    setRemember(false);
  }, [!!reading, reading?.target, ui.thread]);
  useEffect(() => {
    if (host.attachment) focus();
  }, [host.attachment]);
  useEffect(() => {
    const v = box.current;
    if (!v) return;
    v.style.height = "auto";
    v.style.height = Math.min(154, Math.max(58, v.scrollHeight)) + "px";
  }, [ui.question, reading?.target]);
  // Keep a reader who scrolled into an older answer there, including when
  // a response finishes or the panel moves between reading and writing.
  const stick = useRef(true);
  const canRemember =
    host.resumeKey && ui.remember && !ui.temporary && !ui.native;
  useLayoutEffect(() => {
    const node = log.current;
    if (!node || host.visible === false) return;
    let top = canRemember ? savedOffset(ui.thread) : undefined;
    stick.current = top === undefined;
    const locate = () => {
      if (node.clientHeight)
        node.scrollTop = stick.current ? node.scrollHeight : (top ?? 0);
    };
    locate();
    let pending: number | undefined;
    const save = () => {
      window.clearTimeout(pending);
      if (canRemember && rememberChats()) saveOffset(ui.thread, top ?? null);
    };
    const scrolled = () => {
      if (!node.clientHeight) return;
      stick.current =
        node.scrollHeight - node.scrollTop - node.clientHeight < 30;
      top = stick.current ? undefined : Math.max(0, node.scrollTop);
      window.clearTimeout(pending);
      pending = window.setTimeout(save, 180);
    };
    const observer = new ResizeObserver(locate);
    observer.observe(node);
    node.addEventListener("scroll", scrolled);
    window.addEventListener("pagehide", save);
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", scrolled);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [ui.thread, host.visible, reading?.target, canRemember]);
  useLayoutEffect(() => {
    const node = log.current;
    if (node && stick.current) node.scrollTop = node.scrollHeight;
  }, [ui.items, ui.phase, ui.problem, ui.native?.lines]);
  const close = () => {
    show(undefined);
    focus();
  };
  const input = (x: string) => {
    if (x.endsWith("@") && (x.length === 1 || /\s/.test(x[x.length - 2]))) {
      ui.write(x.slice(0, -1));
      show("attach");
      return;
    }
    ui.write(x);
  };
  const submit = () => {
    if (pulling) return;
    show(undefined);
    void ui.submit();
  };
  const surface = (
    <div
      className="assistantPanel"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        drag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false);
      }}
      onDrop={(event) => {
        drag(false);
        if (
          !event.dataTransfer.files.length &&
          !event.dataTransfer.types.includes("Files")
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        void addLocalFiles(event.dataTransfer.files);
      }}
      onPaste={(event) => {
        const files = event.clipboardData.files;
        if (!files.length) return;
        event.preventDefault();
        void addLocalFiles(files);
      }}
    >
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="选择本机附件"
        multiple
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void addLocalFiles(files);
        }}
      />
      <div className="chatHeader">
        <MessagesSquare />
        {ui.shared && (
          <small
            className="sharingBadge"
            title="这段对话已选中，配对设备需另行开启对话同步"
          >
            已选同步
          </small>
        )}
        <b
          className="threadTitle"
          title={ui.native?.title || ui.items[0]?.question || "聊天"}
        >
          {ui.temporary
            ? "临时对话"
            : ui.native?.title ||
              ui.items[0]?.question ||
              (ui.native ? "新原生会话" : "聊天")}
        </b>
        <span className="spacer" />
        {reading && (
          <button title="翻译与摘要" onClick={reading.research}>
            <Languages />
          </button>
        )}
        <button
          title="历史对话"
          aria-label="历史对话"
          disabled={ui.busy || !!ui.pending}
          onClick={() => show("history")}
        >
          <History />
        </button>
        <button
          title="新建对话"
          disabled={
            ui.committing || ui.refreshing || (ui.busy && ui.projectAgent)
          }
          onClick={() => show("clear")}
        >
          <Plus />
        </button>
        <button title="聊天设置与权限" onClick={() => show("settings")}>
          <Settings2 />
        </button>
        <button title="隐藏聊天栏" onClick={host.close}>
          <Minus />
        </button>
      </div>
      {ui.native && <NativeBar ui={ui} key={ui.thread} chat={ui.native} />}
      <div className="chatLog" role="log" aria-live="polite" ref={log}>
        {ui.native && <NativeLog chat={ui.native} key={ui.thread} />}
        {!ui.items.length && !ui.native?.lines.length && (
          <Greeting reading={!!reading} />
        )}
        {ui.items.map((m) => (
          <section key={m.id} className="messagePair">
            <div className="userMessage">{m.question}</div>
            <div className="answer">
              <div className="messageBy">
                <Sparkles />
                <b>{m.provider}</b>
                {m.status === "planning" && (
                  <span className="chatWorking">{ui.phase}</span>
                )}
                {m.status === "cancelled" && <small>已取消</small>}
                {m.applied && (
                  <small className="appliedLabel">
                    <Check />
                    已应用
                  </small>
                )}
              </div>
              {m.labels.length > 0 && (
                <div className="sentContext">
                  {m.labels.map((s, i) => (
                    <small key={i}>{s}</small>
                  ))}
                </div>
              )}
              {m.answer && <MarkdownView text={m.answer} />}
              {m.status === "planning" && !!ui.progress?.events.length && (
                <details className="agentEvents">
                  <summary>工具活动</summary>
                  <ol>
                    {ui.progress.events.map((event, i) => (
                      <li key={i}>{event}</li>
                    ))}
                  </ol>
                </details>
              )}
              {m.projectReport && (
                <p className="agentResult">{m.projectReport}</p>
              )}
              {m.agentUndo &&
                p.undo === m.agentUndo &&
                !reading &&
                !ui.busy && (
                  <button
                    className="plain"
                    onClick={() => {
                      try {
                        p.undoLast();
                        ui.fail(
                          "已在编辑器恢复原文。请检查后保存，未撤销其他文件或终端操作。",
                        );
                      } catch (e) {
                        ui.fail(err(e));
                      }
                    }}
                  >
                    <Undo2 /> 撤销已打开文件的修改
                  </button>
                )}
              {m.terms && host.dictionary && (
                <TermProposal m={m} dict={host.dictionary} ui={ui} />
              )}
              {m.papers?.map((a) => (
                <div className="chatPaper" key={a.doc}>
                  <b>{a.data.title}</b>
                  <small>
                    {a.data.citeKey} · {a.data.year}
                  </small>
                  <div className="line">
                    <button onClick={() => host.library(a)}>查看</button>
                    <button
                      title="附上书目与摘要"
                      onClick={() => ui.attach(paperClip(a))}
                    >
                      <Paperclip />
                      附上
                    </button>
                  </div>
                </div>
              ))}
              {m.applied && m.plan && m.plan.edits.length > 0 && (
                <small>{m.plan.edits.length} 个文件已更新</small>
              )}
              {m.error && (
                <p className="chatError" role="alert">
                  {m.error}
                </p>
              )}
              <div className="messageTools">
                {m.answer && (
                  <button
                    title="复制回复"
                    onClick={() =>
                      void copyText(m.answer)
                        .then(() => mark(m.id))
                        .catch((e) => ui.fail(err(e)))
                    }
                  >
                    {copied === m.id ? <Check /> : <Copy />}
                  </button>
                )}
                {(m.error || m.status === "cancelled") && (
                  <button
                    onClick={() => {
                      ui.write(m.question);
                      focus();
                    }}
                  >
                    重新编辑
                  </button>
                )}
                {m.applied &&
                  !reading &&
                  !!m.plan?.edits.length &&
                  m.plan.edits === p.undo?.edits && (
                    <button onClick={() => ui.undo(m)}>
                      <Undo2 />
                      撤销
                    </button>
                  )}
              </div>
            </div>
          </section>
        ))}
      </div>
      <div className="composer">
        <ReviewStrip ui={ui} host={host} />
        {ui.supportsAgent &&
          ui.access === "ask" &&
          ui.scope === "auto" &&
          !ui.hasReview &&
          !ui.busy &&
          !ui.pending &&
          !ui.missing && (
            <section className="projectInvite" aria-label="项目助手权限">
              <b>允许助手直接读写「{p.folder?.title}」？</b>
              <p>
                仅在熟悉的项目中启用。助手可查阅整个目录、改稿和运行命令，读到的内容可能发给所选模型。额外权限由您审批。
              </p>
              <div>
                <button
                  className="plain"
                  onClick={() => ui.chooseAccess("limited")}
                >
                  仅附文本
                </button>
                <button
                  className="primary"
                  onClick={() => ui.chooseAccess("agent")}
                >
                  启用项目助手
                </button>
              </div>
            </section>
          )}
        {ui.projectAgent && !ui.busy && !!p.dirty.length && (
          <div className="projectSave">
            <span>项目助手需要磁盘上的最新稿件。</span>
            <button
              className="plain"
              disabled={pulling || !!ui.pending || !ui.question.trim()}
              onClick={() => void ui.submit(undefined, true)}
            >
              保存并发送
            </button>
          </div>
        )}
        {ui.problem && (
          <div className="chatError" role="status">
            <button aria-label="关闭助手提示" onClick={() => ui.fail("")}>
              <X />
            </button>
            {ui.problem}
          </div>
        )}
        {ui.missing && host.tools && (
          <button className="permissionHint" onClick={() => show("settings")}>
            未检测到 {ui.provider} · 查看设置
          </button>
        )}
        {menu === "attach" && (
          <AttachMenu
            host={host}
            ui={ui}
            done={close}
            seed=""
            addLocalFile={() => picker.current?.click()}
          />
        )}
        {dragFile || pulling || ui.clips.some((v) => v.localFile) ? (
          <div className="fileNotice" role="status">
            {dragFile
              ? "松开以附加文件，仅本轮可读"
              : pulling
                ? "正在本机读取文件…"
                : ui.clips.some((v) => v.localFile?.initial?.binary)
                  ? "含二进制文件。仅预览有限字节，发送前请确认。"
                  : ui.clips.some((v) => v.localFile && !v.localFile.initial)
                    ? "本轮按需读取。模型可请求这些文件的片段。"
                    : "发送时附上可读文字。长文分段，助手仅可在本轮补读。"}
          </div>
        ) : null}
        <div className="composerFrame">
          <div className="contextChips">
            {ui.supportsAgent && (ui.access !== "ask" || ui.busy) && (
              <button
                className={ui.projectAgent ? "agentChip" : ""}
                title={
                  ui.projectAgent
                    ? "项目助手 · 直接读写「" +
                      p.folder?.title +
                      "」，使用客户端工具。点击切换权限。"
                    : "仅附文本 · 点击切换权限"
                }
                onClick={() => show("settings")}
              >
                <ShieldCheck />
                <span>{ui.projectAgent ? "项目助手 · 读写" : "仅附文本"}</span>
              </button>
            )}
            {reading?.paper &&
              (mayRead(reading.paper) ? (
                <button title="修改阅读范围" onClick={() => show("context")}>
                  <BookOpen />
                  <span>
                    {ui.scope === "none" ? "不附原文" : readingName(reading)}
                  </span>
                </button>
              ) : (
                <button
                  title="文献未授权外发，点击编辑书目权限"
                  onClick={reading.edit}
                >
                  <ShieldCheck />
                  <span>
                    {reading.paper.data.localOnly === true
                      ? "仅本机"
                      : "未授权手动发送"}{" "}
                    · 未附原文
                  </span>
                </button>
              ))}
            {ui.reviewOnly &&
              ui.useHistory &&
              ui.review?.history &&
              host.reviewing && (
                <button
                  title={host.reviewing + " · 待审建议"}
                  onClick={() => show("context")}
                >
                  <Files />
                  <span>{fileName(host.reviewing)} · 待审</span>
                </button>
              )}
            {current && (
              <button
                title={p.active + " · 修改读取范围"}
                onClick={() => show("context")}
              >
                <FileIcon path={p.active} kind={p.selected?.kind} />
                <span>{current}</span>
              </button>
            )}
            {ui.pins.map((path) => (
              <button
                title={path + " · 点击移除"}
                key={path}
                onClick={() => ui.pin((old) => old.filter((v) => v !== path))}
              >
                <FileIcon path={path} />
                <span>{fileName(path)}</span>
                <X />
              </button>
            ))}
            {ui.clips.map((v, i) => (
              <button
                title={
                  v.name +
                  (v.localFile
                    ? " · " +
                      sizeLabel(v.localFile.bytes) +
                      (v.localFile.initial
                        ? " · " +
                          (v.localFile.initial.label ?? "文字") +
                          " · " +
                          v.localFile.initial.count +
                          " " +
                          v.localFile.initial.unit
                        : " · 按需读取")
                    : "") +
                  " · 点击移除"
                }
                disabled={!!v.localFile && (ui.busy || !!ui.pending)}
                key={i}
                onClick={() => ui.add((old) => old.filter((x) => x !== v))}
              >
                <span>
                  {v.name}
                  {v.localFile?.initial &&
                  (v.localFile.initial.count > 1 || v.localFile.initial.limited)
                    ? " · 节选"
                    : ""}
                </span>
                <X />
              </button>
            ))}
          </div>
          <textarea
            aria-label="向助手提问"
            ref={box}
            rows={2}
            value={ui.question}
            placeholder="给助手发消息…"
            onChange={(e) => input(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
              if (e.key === "Escape") close();
            }}
          />
          <div className="composeTools">
            <button
              title={"附加文件、文献或待引用记录"}
              aria-label="添加上下文"
              onClick={() => show(menu === "attach" ? undefined : "attach")}
            >
              <Paperclip />
            </button>
            <ModelPicker
              label="写作助手"
              singleProvider={!!ui.native}
              value={ui}
              onChange={ui.selectModel}
              disabled={ui.busy || !!ui.pending}
              compact
            />
            <span className="spacer" />
            {ui.direct &&
              !ui.projectAgent &&
              !ui.clips.length &&
              !ui.pins.length &&
              !ui.missing && (
                <button
                  className="directHint"
                  title="普通写作消息直接发送。点此开启逐次确认。"
                  onClick={() => ui.chooseConfirmation(true)}
                >
                  直发中
                </button>
              )}
            {ui.refreshing ? (
              <small>正在读取…</small>
            ) : ui.busy ? (
              <button
                title={
                  ui.committing
                    ? "正在应用修改"
                    : ui.projectAgent
                      ? "停止项目助手，已写入的文件保留"
                      : "停止接收并放弃执行"
                }
                disabled={ui.committing}
                className="sendPrompt"
                onClick={ui.stop}
              >
                <Square />
              </button>
            ) : (
              <button
                title="发送 · Enter"
                aria-label="发送给助手"
                className="sendPrompt"
                disabled={pulling || !ui.question.trim() || !!ui.pending}
                onClick={submit}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
      </div>

      {host.visible && ui.progress?.approval && (
        <Modal
          key={ui.progress.approval.key}
          title="项目助手申请权限"
          close={() => void ui.decide(ui.progress!.approval!.key, false)}
        >
          <div className="formBody">
            <b>
              {providers[ui.provider]} · {p.folder?.title}
            </b>
            <p>
              这项操作可能超出项目或访问网络。请检查实际命令、路径和参数，不确定时请拒绝。
            </p>
            <pre dir="ltr" className="outgoingRequest agentApproval">
              {ui.progress.approval.detail}
            </pre>
          </div>
          <footer>
            <button
              onClick={() => void ui.decide(ui.progress!.approval!.key, false)}
            >
              拒绝
            </button>
            <button
              className="primary"
              onClick={() => void ui.decide(ui.progress!.approval!.key, true)}
            >
              允许这一次
            </button>
          </footer>
        </Modal>
      )}
      {menu === "history" && <ChatHistory ui={ui} close={close} />}
      {menu === "clear" && (
        <Modal title="新建对话" close={close}>
          <div className="formBody">
            <p>
              {ui.native
                ? "原生记录仍保留在相应的客户端。"
                : ui.remember && !ui.temporary
                  ? "已完成的问答会留在历史中。"
                  : "未保存的问答将从窗口移除。"}
              输入草稿、附件、待审建议和发送授权会清除。已应用的改动保留。
            </p>
            <p>
              临时对话只留在当前窗口，切换对话或退出后不进历史、不参加同步。发给助手的内容仍由所选模型服务处理。
            </p>
            <div className="nativeStart">
              <b>保留原生会话</b>
              <small>
                问答和随附资料会进入所选客户端的历史，使用原生上下文，不加入
                Adatom 手选同步。每次发送前确认。
              </small>
              <div>
                <button
                  disabled={ui.busy || !!ui.pending || ui.hasReview}
                  onClick={() => {
                    ui.newNative("codex");
                    close();
                  }}
                >
                  新建 Codex 会话
                </button>
                <button
                  disabled={ui.busy || !!ui.pending || ui.hasReview}
                  onClick={() => {
                    ui.newNative("agyDesktop");
                    close();
                  }}
                >
                  新建 Antigravity 桌面会话
                </button>
                <button
                  disabled={ui.busy || !!ui.pending || ui.hasReview}
                  onClick={() => {
                    ui.newNative("agy");
                    close();
                  }}
                >
                  新建 Antigravity CLI 会话
                </button>
              </div>
              <button
                disabled={ui.busy || !!ui.pending || ui.hasReview}
                className="plain"
                onClick={() => show("history")}
              >
                关联已有会话
              </button>
            </div>
          </div>
          <footer>
            <button onClick={close}>取消</button>
            <button
              onClick={() => {
                ui.clear(true);
                close();
              }}
            >
              临时对话
            </button>
            <button
              className="primary"
              onClick={() => {
                ui.clear();
                close();
              }}
            >
              新建对话
            </button>
          </footer>
        </Modal>
      )}
      {menu === "context" && (
        <Modal title="助手的读取范围" close={close}>
          <div className="formBody">
            <label>
              随问题附上
              <select
                disabled={ui.busy || !!ui.pending}
                aria-label="自动上下文"
                value={ui.scope}
                onChange={(e) => ui.setScope(e.target.value as Scope)}
              >
                {Object.entries(
                  reading
                    ? { auto: "选段或当前页", none: "不附原文" }
                    : ui.supportsAgent && ui.access === "agent"
                      ? { ...scopes, auto: "项目助手 · 直接读写" }
                      : scopes,
                ).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {reading
                ? ui.scope === "none"
                  ? "不自动附上文献原文，手动附加的内容仍保留。"
                  : "优先附选段，未选择时附上当前 PDF 页，书目页附题名与摘要。仅本机文献不会发送。补读其他页需要另行确认。"
                : ui.projectAgent
                  ? "提供当前文件位置、选区和手动附件。助手可自行读取项目内其他内容。选择其他范围会暂停项目工具。"
                  : ui.scope === "auto"
                    ? "默认附上 TeX 文件名，以及选区或当前文本。表格取选中行，未选时取统计和样例。PDF 取当前页文字。补读其他章节须另行确认。"
                    : ui.scope === "file"
                      ? "附上当前文件，包括尚未保存的修改。"
                      : ui.scope === "tabs"
                        ? "最多附上十个已打开的文本标签，包括预览中的数据。"
                        : ui.scope === "project"
                          ? "发送当前文本和部分项目文件名。助手最多补读两轮，每次最多三个文本文件，每轮单独确认。"
                          : "不自动附加文件。手动添加的附件仍会保留。"}{" "}
              对长文件只附上部分文字，优先包含光标附近。
            </p>
            <p>
              {ui.provider === "custom"
                ? "凭据在关闭应用后清除。"
                : ui.native
                  ? "原生会话可使用此前的记录。「不附文件」只限制本轮新增资料。若要隔离历史，请新建临时对话。"
                  : "可在聊天设置中关闭历史，或在历史对话中删除已保存的问答。文件和聊天不会在后台自动发送。"}
            </p>
            {active &&
              (!ui.projectAgent || implicit) &&
              p.get(p.active) !== undefined &&
              p.editable && (
                <details>
                  <summary>当前内容 · {current}</summary>
                  <pre>
                    {(implicit
                      ? p.text.slice(host.cursor!.from, host.cursor!.to)
                      : p.text
                    ).slice(0, 12000)}
                  </pre>
                </details>
              )}
            {ui.clips.map((c, i) => (
              <details key={i}>
                <summary>
                  {c.name}
                  {c.localOnly ? " · 仅本机" : ""}
                </summary>
                <pre>{c.text.slice(0, 12000)}</pre>
              </details>
            ))}
          </div>
          <footer>
            <button className="primary" onClick={close}>
              完成
            </button>
          </footer>
        </Modal>
      )}
      {menu === "settings" && (
        <Modal title="聊天设置与权限" close={close}>
          <div className="formBody">
            <label>
              服务商
              <select
                value={ui.provider}
                disabled={ui.busy || !!ui.native || !!ui.pending}
                aria-label="选择模型服务"
                onChange={(e) => ui.select(e.target.value as Provider)}
              >
                {Object.entries(providers).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <ModelPicker
              label="聊天模型"
              singleProvider
              value={ui}
              onChange={ui.selectModel}
              disabled={ui.busy || !!ui.pending}
              refresh
            />
            {ui.supportsAgent && (
              <section className="agentSettings">
                <label>
                  「{p.folder?.title}」的写作权限
                  <select
                    aria-label="项目助手权限"
                    value={ui.access === "agent" ? "agent" : "limited"}
                    disabled={ui.busy || !!ui.pending || ui.hasReview}
                    onChange={(e) =>
                      ui.chooseAccess(
                        e.target.value === "agent" ? "agent" : "limited",
                      )
                    }
                  >
                    <option value="limited">仅附文本 · 在编辑器审阅</option>
                    <option value="agent">项目助手 · 直接读写与终端</option>
                  </select>
                </label>
                <small>
                  只在本机记住此文件夹，对 Codex、Claude Code 和 Antigravity
                  生效。请只信任熟悉的项目。项目助手可自行读取折叠目录、查找
                  AGENTS.md、运行命令并直接保存修改。工具看到的内容可能发往当前模型。各客户端的沙箱与审批策略不同，工作目录不等于整机读取隔离。
                </small>
                {ui.access === "agent" && !ui.projectAgent && (
                  <div>
                    {ui.hasReview ||
                    ui.clips.some(
                      (clip) => clip.selectionOnly && !clip.localFile,
                    ) ? (
                      <p>
                        本次仅附文本。请先处理待审修改或移除限定选区的附件。
                      </p>
                    ) : (
                      <button
                        disabled={ui.busy || !!ui.pending}
                        onClick={() => ui.chooseAccess("agent")}
                      >
                        恢复项目助手并跟随编辑器
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}
            {ui.native ? (
              <small className="syncHint">
                正在使用 {nativeNames[ui.native.provider]}{" "}
                的原生上下文。换服务请另开对话，原有记录会保留。
              </small>
            ) : (
              !ui.temporary &&
              ui.remember &&
              ui.provider !== "custom" &&
              ui.provider !== "claude" && (
                <div className="nativeStart">
                  {ui.provider === "agy" && (
                    <button
                      className="plain"
                      disabled={ui.busy || !!ui.pending || ui.hasReview}
                      onClick={() => {
                        ui.newNative("agyDesktop", true);
                        close();
                      }}
                    >
                      从下一轮保留到 Antigravity 桌面版
                    </button>
                  )}
                  <button
                    className="plain"
                    disabled={ui.busy || !!ui.pending || ui.hasReview}
                    onClick={() => {
                      if (ui.provider !== "custom" && ui.provider !== "claude")
                        ui.newNative(ui.provider, true);
                      close();
                    }}
                  >
                    从下一轮保留到 {nativeNames[ui.provider]}
                  </button>
                  <small>
                    另开原生会话，先前的 Adatom
                    记录保留。首次发送按下方选项附带最近问答，之后使用原生历史。问答与随附资料进入客户端记录。
                  </small>
                </div>
              )
            )}
            <label className="check">
              <input
                type="checkbox"
                disabled={ui.busy || !!ui.pending}
                checked={ui.confirmEach}
                onChange={(e) => ui.chooseConfirmation(e.target.checked)}
              />
              普通写作对话和本机附件发送前也先确认
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={deferFiles}
                disabled={pulling || ui.busy || !!ui.pending}
                onChange={(event) => {
                  const value = event.target.checked;
                  setDeferFiles(value);
                  try {
                    localStorage.setItem(
                      localKey("defer-files"),
                      value ? "on" : "off",
                    );
                  } catch {
                    ui.fail("当前设置只在本次生效。");
                  }
                }}
              />
              新附件先发文件名和大小，等助手按需读取
            </label>
            {ui.direct && ui.confirmEach && (
              <button className="plain" disabled={ui.busy} onClick={ui.revoke}>
                恢复逐次确认发送
              </button>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={
                  !ui.projectAgent &&
                  (!!ui.native || ui.provider === "custom" || ui.reviewAll)
                }
                disabled={
                  ui.busy ||
                  !!ui.pending ||
                  !!ui.native ||
                  ui.provider === "custom" ||
                  ui.projectAgent
                }
                onChange={(e) => ui.setReviewAll(e.target.checked)}
              />
              {ui.projectAgent
                ? "切回「仅附文本」可启用修改对照"
                : "小改动也先看对照"}
            </label>
            {!ui.native && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={ui.useHistory}
                  disabled={ui.busy}
                  onChange={(e) => ui.includeHistory(e.target.checked)}
                />
                接续最近六轮对话，长消息会节选
              </label>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={ui.remember}
                onChange={(e) => ui.savePreference(e.target.checked)}
              />
              在本机保存对话和原生快捷入口。普通对话最多 32 个、每个 24 轮
            </label>
            <small>
              关闭保存会暂停本机对话同步和原生快捷入口的新增。原生客户端仍保留已选择的原生对话。
            </small>
            {host.dictionary && <PersonalTerms dict={host.dictionary} />}
            <p>
              {ui.provider === "custom"
                ? "按次核对发送目标，切换模型后不附带旧服务的记录。"
                : ui.provider === "agy"
                  ? "使用 Antigravity CLI 的 Google 登录。只会选择 Gemini，无法确认时停止。"
                  : ui.provider === "claude"
                    ? ui.projectAgent
                      ? "使用 Claude 订阅和受限项目工具，不保存 CLI 会话。"
                      : "使用 Claude Code 的 Claude 订阅。禁用工具与 MCP，不保存 CLI 会话。"
                    : "使用 Codex CLI 的 ChatGPT 账号登录。检测到 API 密钥登录时停止。"}
            </p>
            <p>
              {ui.projectAgent
                ? "命令行工具在所选项目目录运行。普通会话每轮独立调用，原生会话使用客户端历史。"
                : ui.native
                  ? "原生会话在独立目录续接，使用客户端已有上下文。历史文件路径可能已过期。"
                  : "每轮独立请求，重复附上的内容可能再次计入用量。命令行工具在临时目录运行。"}
              请核对外发内容和账号额度。
            </p>
            {ui.provider === "agy" && host.tools?.agyScoped && (
              <div>
                <p>
                  已找到 Adatom 独立的 Google 签名
                  CLI。如需登录，请在终端运行以下命令，完成 Google
                  账号授权后再回到聊天。
                </p>
                <pre>
                  {
                    '"$HOME/Library/Application Support/io.github.zergling900.adatom/assistants/agy" acp --login'
                  }
                </pre>
                <button
                  className="plain"
                  onClick={() =>
                    void copyText(
                      '"$HOME/Library/Application Support/io.github.zergling900.adatom/assistants/agy" acp --login',
                    )
                      .then(() => ui.fail("已复制登录命令。"))
                      .catch((e) => ui.fail(err(e)))
                  }
                >
                  复制登录命令
                </button>
              </div>
            )}
            {!ui.native && <ModelPacks />}
            {ui.provider === "custom" ? (
              <small>测试连接和密钥设置请展开「导入模型」。</small>
            ) : ui.missing ? (
              <p>
                没有检测到{" "}
                {ui.provider === "agy"
                  ? "agy 命令。Antigravity 需要单独的 CLI 和 ACP 登录。"
                  : ui.provider === "claude"
                    ? "Claude Code。请安装并用 Claude 订阅登录。"
                    : "codex 命令。请检查 Codex CLI。"}
              </p>
            ) : (
              <button
                className="plain"
                onClick={() => void ui.probe()}
                disabled={ui.busy}
              >
                测试握手，不发稿件
              </button>
            )}
            <button className="plain" onClick={() => show("context")}>
              读取范围 ·{" "}
              {reading
                ? ui.scope === "none"
                  ? "不附原文"
                  : "选段或当前页"
                : ui.projectAgent
                  ? "项目助手"
                  : scopes[ui.scope]}
            </button>
            <small>
              {ui.projectAgent
                ? "当前助手可直接落盘，停止不会回滚已写入的改动。请保留原始数据的独立备份。"
                : "助手可在应用内导航和修改稿件。多处修改、增建文件、数值或引用变化会先显示对照。普通写作对话默认按上方范围直接发送，可在聊天设置中改为逐次确认。手动加入的本机文件仅本轮可读。文献、项目补读、原生会话和自定义模型仍需核对。"}
            </small>
            {ui.problem && <p>{ui.problem}</p>}
          </div>
          <footer>
            <button className="primary" onClick={close}>
              完成
            </button>
          </footer>
        </Modal>
      )}
      {ui.pending && (
        <Modal
          title={"核对发送给 " + modelLabel(ui) + " 的请求"}
          close={ui.decline}
          large
        >
          <div className="formBody">
            <p>
              {ui.pending.step > 0
                ? reading
                  ? "助手希望补读 PDF，请核对下面的页码。"
                  : "助手希望补读文件，请核对下方范围。"
                : "仅在发送时调用所选服务，可能计入账号用量。"}
              {reading
                ? "阅读时不会附加后台稿件。术语在您确认后才会写入本机。"
                : ui.pending.state.projectAgent
                  ? "将把项目目录交给当前客户端。它能在磁盘上读写并运行命令。下方仅显示初始请求，不包含随后通过工具读取的文件。"
                  : ui.reviewAll || ui.native || ui.provider === "custom"
                    ? "编辑前会显示对照。"
                    : "助手可按要求直接执行可撤销的 TeX 小改动，较大修改先显示对照。"}
              {!reading && p.data && !p.folder
                ? "库内稿件按原设置自动保存。"
                : ""}
            </p>
            {ui.native && (
              <p className="nativeNotice">
                {nativeNames[ui.native.provider]} ·{" "}
                {ui.native.title || "新原生会话"}
                。本轮会保留在客户端，可能使用该会话的全部历史，包括其他客户端加入的内容。下方仅展示
                Adatom 本次提交的内容。请确认正在使用正确的项目。
                {ui.native.provider === "agyDesktop" &&
                  "发送后桌面版也能看到本轮内容，请勿在两端同时发送。"}
              </p>
            )}
            <b>
              {ui.pending.input.labels.join(" · ") || "仅问题"}
              {ui.pending.input.partial ? "（含节选）" : ""}
            </b>
            <details className="requestDetails">
              <summary>查看完整发送内容</summary>
              <pre className="outgoingRequest">{ui.pending.input.request}</pre>
            </details>
            {ui.pending.routine && !ui.missing && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                {ui.pending.state.projectAgent
                  ? "本次对话直接发送项目助手请求"
                  : ui.pending.state.scope === "none"
                    ? "本次对话直接发送问题和已启用的历史"
                    : "本次对话直接发送问题、启用的历史和待审建议、TeX 文件名和当前 TeX 选区或正文"}
                。附件、研究数据与补读另行确认。
              </label>
            )}
            {ui.missing && (
              <p>
                {ui.provider === "custom"
                  ? "请先选择已导入的模型。此处只能预览，不会发送。"
                  : "未找到命令行工具。此处只能预览，不会发送。"}
              </p>
            )}
          </div>
          <footer>
            <button onClick={ui.decline}>取消</button>
            <button
              className="primary"
              disabled={ui.busy || ui.missing}
              onClick={() => void ui.confirm(remember)}
            >
              <Send />
              {remember && ui.pending.routine ? "允许并发送" : "仅发送本轮"}
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
  if (reading)
    return reading.target ? createPortal(surface, reading.target) : null;
  return surface;
}
