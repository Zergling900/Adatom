import {
  folderAccess,
  saveAccess,
  watchAgent,
  type Access,
  type Progress,
  type ProjectRun,
} from "./projectAgent";
import { confirmOrdinary, setConfirmOrdinary } from "./chatBookmarks";
import { useBeforeQuit } from "./desktopExit";
import { restoreConversation, saveConversation } from "./resume";
import {
  names,
  savedChoice,
  rememberChoice,
  type Choice,
  type Selection,
} from "./ModelPicker";
import { usePacks, refreshPacks } from "./ModelPacks";
import { useState, useRef, useEffect, type RefObject } from "react";
import {
  api,
  err,
  type Article,
  type Editor,
  type Manuscript,
  type Row,
} from "./model";
import {
  createFrame,
  collect,
  prepareInput,
  canReread,
  type Input,
  type RequestState,
} from "./assistantContext";
import {
  decodeAnswer,
  makePlan,
  searchLibrary,
  reviewFiles,
  suggestions,
  reviseProposal,
  type Operation,
  type Reply,
  type Provider,
  type Scope,
  type Frame,
  type Plan,
} from "./assistantPlan";
import { fileName, texFile, defaultEntry, type FileEdit } from "./project";
import type { ProjectState } from "./useProject";
import type { View, Cursor } from "./TeXEditor";
import type { Attachment } from "./ProjectData";
import {
  readCurrent,
  matchingPages,
  readPages,
  readingFrame,
  type ReadingHost,
} from "./readingContext";
import { mergeTerms, type Term } from "./personalTerms";
import {
  threads,
  historyEvent,
  saveThread,
  rememberChats,
  setRememberChats,
  removeThread,
  type Thread,
} from "./chatHistory";

import {
  nativeEngine,
  nativeTurn,
  readNative,
  rememberLink,
  type NativeChat,
  type NativeProvider,
} from "./nativeSessions";

import { forTurn, readSelected } from "./attachedFile";
export type AssistantProps = {
  workspace: ProjectState;
  visible: boolean;
  reading?: ReadingHost;
  activity?: (value: boolean) => void;
  fileLock?: (value: boolean) => void;
  dictionary?: {
    glossary: string;
    personal: Term[];
    saveTerms: (next: Term[]) => void;
  };
  view: RefObject<View | null>;
  cursor?: Cursor;
  editor: Editor;
  rows: Row[];
  papers: Article[];
  tools?: {
    codex: boolean;
    agy: boolean;
    claude?: boolean;
    agyScoped?: boolean;
  };
  library: (a: Article, page?: number, hash?: string) => void;
  navigate: (
    page: "library" | "add" | "settings" | "evidence" | "semantic",
    query?: string,
  ) => void;
  panel: (pane: "files" | "refs" | "outline" | "versions") => void;
  openDialog: (
    dialog: "compile" | "export" | "preview" | "save" | "new",
  ) => void;
  focus: number;
  attachment?: Attachment;
  clearAttachment: () => void;
  close: () => void;
  seed?: ChatSeed;
  resumeKey?: string;
  reviewing?: string;
  preview?: (files?: FileEdit[], index?: number) => void;
  createDraft: (m: Manuscript, seed: ChatSeed) => Promise<void>;
};
export const providers = names;
export const scopes: Record<Scope, string> = {
  auto: "跟随编辑器",
  file: "当前文件",
  tabs: "已打开的文本",
  project: "项目文件",
  none: "不附文件",
};
export type ChatSeed = {
  native?: NativeChat;
  thread?: string;
  temporary?: boolean;
  provider: Provider;
  items: Message[];
  useHistory: boolean;
  reviewAll: boolean;
};
export type Message = {
  id: number;
  question: string;
  provider: string;
  labels: string[];
  answer: string;
  error?: string;
  status?: "planning" | "review" | "done" | "cancelled" | "approval";
  plan?: Plan;
  frame?: Frame;
  papers?: Article[];
  history?: boolean;
  ephemeral?: boolean;
  sources?: Input["sources"];
  applied?: boolean;
  proposed?: Operation[];
  agentUndo?: ProjectState["undo"];
  projectReport?: string;
  terms?: Term[];
  previousTerms?: Term[];
};
type Pending = {
  id: number;
  state: RequestState;
  input: Input;
  step: number;
  routine: boolean;
  checkContext: () => void;
};
export function useAssistant(props: AssistantProps) {
  const p = props.workspace;
  const [resume] = useState(() =>
    props.seed || !props.resumeKey
      ? undefined
      : restoreConversation(props.resumeKey),
  );
  const seed = props.seed ?? resume;
  const reading = props.reading;
  const [thread, changeThread] = useState<string>(
    () => seed?.thread ?? crypto.randomUUID(),
  );
  const [native, setNative] = useState<NativeChat | undefined>(seed?.native);
  // A follow-up read can happen before React renders the first native reply.
  // Track the just-issued ID immediately and discard it on every switch.
  const activeNative = useRef<NativeChat | undefined>(seed?.native);
  const [refreshing, setRefreshing] = useState(false);
  const [remember, rememberLocally] = useState(rememberChats);
  const [temporary, makeTemporary] = useState(seed?.temporary ?? false);
  const [shared, markShared] = useState(false);
  const [provider, pick] = useState<Provider>(seed?.provider ?? "codex");
  const [choice, setChoice] = useState<Choice>(() =>
    savedChoice("writing", provider),
  );
  function selectModel(v: Selection) {
    if (
      busy ||
      pending ||
      (activeNative.current &&
        v.provider !== nativeEngine(activeNative.current.provider))
    )
      return;
    if (v.provider !== provider) select(v.provider);
    else if (provider === "custom" && choice.model !== v.choice.model) {
      setItems((prev) =>
        prev.map((m) => ({ ...m, history: false, proposed: undefined })),
      );
    }
    setChoice(v.choice);
    rememberChoice("writing", v);
    revoke();
  }
  const [useHistory, includeHistory] = useState(seed?.useHistory ?? true);
  const [writingScope, setWritingScope] = useState<Scope>(
    resume?.writingNone ? "none" : "auto",
  );
  const [readingScope, setReadingScope] = useState<Scope>(
    resume?.readingNone ? "none" : "auto",
  );
  const setScope = reading ? setReadingScope : setWritingScope;
  const [reviewAll, setReviewAll] = useState(seed?.reviewAll ?? false);
  // The preview waiver is per conversation and provider. It is distinct
  // from the local, per-folder project tools preference below.
  const [confirmEach, requirePreview] = useState(confirmOrdinary);
  const [grant, permit] = useState<string>();
  const revoke = () => permit(undefined);
  const [question, write] = useState(resume?.draft ?? ""),
    [items, setItems] = useState<Message[]>(seed?.items ?? []);
  const [files, pin] = useState<string[]>([]);
  const pins = reading ? [] : files;
  const [writingClips, addWriting] = useState<Attachment[]>([]);
  const [readingClips, addReading] = useState<Attachment[]>([]);
  const clips = reading ? readingClips : writingClips;
  const add = reading ? addReading : addWriting;
  const folderIdentity = p.folder?.agentKey || "";
  const [trusted, trust] = useState(() => ({
    identity: folderIdentity,
    value: folderAccess(folderIdentity),
  }));
  const access: Access =
    trusted.identity === folderIdentity
      ? trusted.value
      : folderAccess(folderIdentity);
  const supportsAgent = !!folderIdentity && !reading && provider !== "custom";
  const hasReview = items.some(
    (m) => m.status === "review" && m.frame && m.plan,
  );
  const projectAgent =
    supportsAgent &&
    access === "agent" &&
    writingScope === "auto" &&
    !reviewAll &&
    !hasReview &&
    !clips.some((c) => c.selectionOnly && !c.localFile);
  const [progress, progressTo] = useState<Progress>();
  const monitor = useRef<ReturnType<typeof watchAgent> | null>(null);
  const cancelling = useRef(false);
  function chooseAccess(value: Access) {
    if (!supportsAgent || busy || pending || hasReview) return;
    revoke();
    if (value === "agent") {
      setWritingScope("auto");
      setReviewAll(false);
    }
    trust({ identity: folderIdentity, value });
    try {
      saveAccess(folderIdentity, value);
    } catch {
      fail("无法保存此项目的权限偏好，设置只在本次有效。");
    }
  }
  const scope = reading
    ? clips.some((c) => c.localFile)
      ? "none"
      : readingScope
    : !projectAgent &&
        writingScope === "auto" &&
        clips.some((c) => c.selectionOnly)
      ? "none"
      : writingScope;
  const direct =
    !native &&
    !reading &&
    provider !== "custom" &&
    (scope === "none" || scope === "auto") &&
    (!confirmEach || grant === p.key + ":" + provider + ":" + scope);
  function chooseConfirmation(value: boolean) {
    revoke();
    requirePreview(value);
    try {
      setConfirmOrdinary(value);
    } catch {
      fail("本机无法保存发送偏好，此设置仅在当前对话生效。");
    }
  }
  const [problem, fail] = useState(""),
    [phase, report] = useState(""),
    [pending, approve] = useState<Pending>();
  const last = useRef(seed?.items.at(-1)?.id ?? 0),
    historyFailed = useRef(false),
    stopped = useRef(0),
    app = useRef(props);
  app.current = props;
  const applying = useRef(new Set<number>());
  const review = items.findLast(
    (m) =>
      m.status === "review" &&
      m.frame &&
      m.plan &&
      !!m.frame.reading === !!reading,
  );
  const confirming = useRef<number | undefined>(undefined);
  const packs = usePacks();
  const missing =
    provider === "custom"
      ? !packs.some((m) => m.id === choice.model)
      : import.meta.env.VITE_ADATOM_QA !== "1" && !props.tools?.[provider];
  const [committing, setCommitting] = useState(false);
  const busy = !!phase || committing || refreshing;
  const bookmarkFailed = useRef(false);
  useEffect(() => {
    if (!props.resumeKey) return;
    try {
      saveConversation(
        props.resumeKey,
        thread,
        provider,
        question,
        useHistory,
        remember && !temporary && !native,
        {
          reviewAll,
          writingNone: writingScope === "none",
          readingNone: readingScope === "none",
        },
      );
      bookmarkFailed.current = false;
    } catch {
      bookmarkFailed.current = true;
      fail("无法保存当前对话位置或草稿，请先复制重要内容。");
    }
  }, [
    props.resumeKey,
    thread,
    provider,
    question,
    useHistory,
    reviewAll,
    writingScope,
    readingScope,
    remember,
    temporary,
    native,
  ]);
  useBeforeQuit(() => {
    if (committing) throw Error("助手仍在应用改动。");
    if (historyFailed.current || bookmarkFailed.current)
      return "部分对话或草稿未能保存，请先复制需要保留的内容。";
    if (busy || pending || hasReview)
      return "助手仍在工作或有待审建议，退出将中止当前操作并丢弃未确认的建议。";
    if ((temporary || !remember || !!native) && (question || items.length))
      return "临时对话或输入内容不会在本机恢复。";
  });
  const reviewOnly =
    !reading &&
    scope === "auto" &&
    !!props.reviewing &&
    (props.reviewing !== p.active || !p.editable);
  useEffect(
    () => () => {
      stopped.current = last.current;
      monitor.current?.cancel();
    },
    [],
  );
  useEffect(() => {
    function refresh(e?: Event) {
      try {
        markShared(!!threads().find((t) => t.id === thread)?.shared);
        if (
          (e as CustomEvent | undefined)?.detail?.detached?.includes(thread)
        ) {
          revoke();
          fail(
            "其他设备已更新或停止同步这段对话。当前窗口只在本机继续，请从历史中查看同步版本。",
          );
        }
      } catch (e) {
        fail(err(e));
      }
    }
    refresh();
    window.addEventListener(historyEvent, refresh);
    return () => window.removeEventListener(historyEvent, refresh);
  }, [thread]);
  useEffect(() => {
    if (
      native ||
      !remember ||
      temporary ||
      !items.length ||
      items === resume?.items
    )
      return;
    try {
      saveThread(thread, provider, items);
      historyFailed.current = false;
    } catch (e) {
      historyFailed.current = true;
      fail("本机会话保存失败，当前窗口可继续。 " + err(e));
    }
  }, [items, provider, thread, remember, temporary, native]);
  useEffect(() => {
    revoke();
    addReading([]);
  }, [!!reading, reading?.paper?.doc, reading?.hash]);
  function attach(x: Attachment) {
    add((prev) => [...prev.filter((v) => v.name !== x.name), x].slice(-6));
  }
  useEffect(() => {
    if (props.attachment && !reading) {
      attach(props.attachment);
      props.clearAttachment();
    }
  }, [props.attachment, !!reading]);
  function current(id: number) {
    return (
      id === last.current &&
      id > stopped.current &&
      app.current.workspace.currentKey() === p.key
    );
  }
  function assertSurface() {
    const now = app.current.reading;
    if (
      app.current.workspace.currentKey() !== p.key ||
      !!reading !== !!now ||
      (reading &&
        (!now?.target ||
          now.paper?.doc !== reading.paper?.doc ||
          now.paper?.rev !== reading.paper?.rev ||
          now.hash !== reading.hash ||
          now.pdf?.page !== reading.pdf?.page))
    )
      throw Error("当前视图或文献已变化，已停止后续读取与操作。请核对后再问。");
  }
  function patch(id: number, partial: Partial<Message>) {
    setItems((list) =>
      list.map((m) => (m.id === id ? { ...m, ...partial } : m)),
    );
  }
  function stop() {
    if (committing) return;
    if (monitor.current) {
      cancelling.current = true;
      progressTo(undefined);
      report("正在停止并检查磁盘改动…");
      monitor.current.cancel();
      return;
    }
    stopped.current = last.current;
    patch(last.current, {
      status: "cancelled",
      answer: "已停止接收回复，未应用建议。已发出的请求可能仍会计入用量。",
      frame: undefined,
      plan: undefined,
    });
    approve(undefined);
    report("");
  }
  function clear(asTemporary = false) {
    if (committing || refreshing || monitor.current) return;
    activeNative.current = undefined;
    setNative(undefined);
    makeTemporary(asTemporary);
    if (phase || pending) stop();
    stopped.current = last.current;
    changeThread(crypto.randomUUID());
    setItems([]);
    fail("");
    pin([]);
    addReading([]);
    addWriting([]);
    write("");
    revoke();
    props.preview?.();
    setReadingScope("auto");
    setWritingScope("auto");
    applying.current.clear();
  }
  function bindNative(chat: NativeChat) {
    activeNative.current = chat;
    setNative(chat);
    if (chat.id && remember) {
      try {
        rememberLink(chat);
      } catch (e) {
        fail("无法保存本机快捷入口。" + err(e));
      }
    }
  }
  function connect(chat: NativeChat, carry = false) {
    if (busy || pending || hasReview) throw Error("请先处理当前请求或待审修改");
    if (carry) {
      if (
        temporary ||
        !remember ||
        native ||
        provider !== nativeEngine(chat.provider)
      )
        throw Error("不能沿用当前对话，请新建原生会话");
      changeThread(crypto.randomUUID());
      revoke();
      fail("");
    } else {
      clear();
      const engine = nativeEngine(chat.provider);
      pick(engine);
      setChoice(savedChoice("writing", engine));
    }
    bindNative(chat);
  }
  function newNative(service: NativeProvider, carry = false) {
    connect({ id: "", provider: service, title: "", lines: [] }, carry);
  }
  // Only a foreground, explicitly linked desktop thread may be refreshed.
  // Debounce window switches, with no polling and no refresh during approvals.
  useEffect(() => {
    if (
      !props.visible ||
      !native?.id ||
      native.provider !== "agyDesktop" ||
      busy ||
      pending ||
      hasReview
    )
      return;
    let timer: number | undefined;
    const focus = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (
          activeNative.current === native &&
          !document.hidden &&
          !document.querySelector("dialog[open]")
        )
          void refreshNative(true);
      }, 450);
    };
    const blur = () => window.clearTimeout(timer);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      blur();
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, [props.visible, native, busy, pending, hasReview, remember]);
  async function refreshNative(automatic = false) {
    const linked = activeNative.current;
    if (!linked?.id || busy || pending || hasReview) return;
    setRefreshing(true);
    if (!automatic) fail("");
    try {
      const page = await readNative(linked.provider, linked.id);
      if (
        linked !== activeNative.current ||
        app.current.workspace.currentKey() !== p.key
      )
        return;
      if (linked.provider === "agyDesktop" && page.revision === linked.revision)
        return;
      // Refreshing an open thread must not recreate a removed shortcut.
      const updated = { ...linked, ...page };
      activeNative.current = updated;
      setNative(updated);
      setItems([]);
      revoke();
    } catch (e) {
      fail(err(e));
    } finally {
      setRefreshing(false);
    }
  }
  function switchThread(t: Thread) {
    if (t.id === thread || busy || pending || hasReview) return;
    clear();
    changeThread(t.id);
    pick(t.provider);
    setChoice(savedChoice("writing", t.provider));
    // Keep IDs monotonic so late answers can never patch a restored turn.
    setItems(t.items.map((m) => ({ ...m, id: ++last.current })));
  }
  function savePreference(on: boolean) {
    try {
      setRememberChats(on);
      rememberLocally(on);
    } catch (e) {
      fail("本机保存设置失败。 " + err(e));
    }
  }
  function deleteThread(id: string) {
    if (busy || pending || (hasReview && id === thread))
      throw Error("请先处理待审修改");
    const rest = removeThread(id);
    if (id === thread) clear();
    return rest;
  }
  function applyTerms(m: Message, undo = false) {
    const dictionary = app.current.dictionary;
    if (!dictionary || !m.terms || m.status !== "done" || !!m.applied !== undo)
      return;
    try {
      const prior = dictionary.personal;
      if (undo) {
        if (
          !m.previousTerms ||
          JSON.stringify(mergeTerms(m.previousTerms, m.terms)) !==
            JSON.stringify(prior)
        )
          throw Error("词典已有其他改动，请在聊天设置中管理单个词条");
        dictionary.saveTerms(m.previousTerms);
      } else dictionary.saveTerms(mergeTerms(prior, m.terms));
      patch(m.id, { applied: !undo, previousTerms: undo ? undefined : prior });
      fail("");
    } catch (e) {
      fail("未改动词典。 " + err(e));
    }
  }
  function select(v: Provider) {
    if (
      activeNative.current ||
      v === provider ||
      busy ||
      pending ||
      !Object.hasOwn(providers, v)
    )
      return;
    pick(v);
    setChoice(savedChoice("writing", v));
    revoke();
    fail("");
    // Keep an outstanding review visible locally, but never carry the previous
    // provider's proposed text, operations or history to the new provider.
    setItems((prev) =>
      prev.map((m) => ({ ...m, history: false, proposed: undefined })),
    );
  }
  async function probe() {
    if (busy || missing || pending) return;
    fail("");
    report("检查协议…");
    try {
      await api("writingAgent", {
        provider,
        consent: false,
        text: null,
        sources: [],
      });
      fail("协议握手成功。未发送稿件，尚未验证账号调用。");
    } catch (e) {
      fail(err(e));
    } finally {
      report("");
    }
  }
  function capture(): Frame {
    if (reading) return readingFrame(p.key, props.papers);
    const v = props.view.current;
    let c = props.cursor;
    if (v && p.editable) {
      const { head, from, to } = v.state.selection.main;
      const line = v.state.doc.lineAt(head);
      c = {
        path: p.active,
        from,
        to,
        head,
        line: line.number,
        column: head - line.from + 1,
      };
    }
    const frame = createFrame(
      p,
      c,
      props.papers,
      projectAgent ? "file" : scope,
      pins,
    );
    // A comparison may have replaced a table or PDF on screen. Never fall
    // back to the hidden data file when its selection reader unmounts.
    if (reviewOnly) {
      frame.active = "";
      frame.cursor = undefined;
    }
    return frame;
  }
  async function execute(id: number, plan: Plan, frame: Frame) {
    if (
      applying.current.has(id) ||
      (stopped.current >= id && id === last.current)
    )
      return;
    const host = app.current,
      project = host.workspace;
    applying.current.add(id);
    setCommitting(true);
    patch(id, { error: undefined });
    let committed = false;
    try {
      project.guard(frame.key);
      if (plan.library.length) {
        for (const edit of plan.library) {
          const row = host.rows.find((r) => r.doc === edit.doc);
          if (edit.parents.length && (!row || !edit.parents.includes(row.rev)))
            throw Error("文献版本已变化，请重新生成方案");
        }
        await host.editor.save(plan.library, "助手操作已写入文献库");
        committed = true;
      }
      if (plan.draft) {
        if (project.folder || project.data)
          throw Error("项目已变化，未创建新稿。");
        const seed: ChatSeed = {
          native: activeNative.current,
          thread,
          temporary,
          provider,
          useHistory,
          reviewAll,
          items: items.map((m) => ({
            ...m,
            frame: undefined,
            plan: undefined,
            proposed: undefined,
            ...(m.id === id
              ? { applied: true, status: "done" as const, error: undefined }
              : {}),
          })),
        };
        await host.createDraft(plan.draft, seed);
        committed = true;
      }
      if (plan.edits.length) {
        if (plan.edits.some((e) => project.folder?.changed.includes(e.path)))
          throw Error("磁盘内容已变化，请先比较原稿。");
        const main =
          !project.entry && project.folder
            ? defaultEntry(
                plan.edits.map((e) => ({
                  path: e.path,
                  kind: "text",
                  size: 0,
                })),
              )
            : undefined;
        project.stage(plan.edits, "助手修改", main || plan.edits[0].path, main);
        host.panel("files");
        committed = true;
      }
      for (const op of plan.actions) {
        project.guard(frame.key);
        switch (op.op) {
          case "open":
            await project.open(op.path, op.line);
            break;
          case "find": {
            const matches = searchLibrary(host.papers, op.query);
            patch(id, {
              papers: matches,
              ...(!matches.length ? { answer: "文献库未找到匹配项。" } : {}),
            });
            break;
          }
          case "undo":
            if (!frame.undo || frame.undo !== project.undo)
              throw Error("最近的修改已变化，无法直接撤销。");
            project.undoLast();
            committed = true;
            break;
          case "paper": {
            const a = host.papers.find((p) => p.data.citeKey === op.key);
            if (!a) throw Error("文献已变化");
            host.library(
              a,
              op.page,
              op.page ? a.data.files[0]?.hash : undefined,
            );
            break;
          }
          case "show": {
            const v = op.view;
            if (
              v === "refs" ||
              v === "outline" ||
              v === "files" ||
              v === "versions"
            ) {
              if (v === "versions" && project.folder) host.openDialog("save");
              else host.panel(v);
            } else if (
              v === "library" ||
              v === "evidence" ||
              v === "settings" ||
              v === "semantic" ||
              v === "add"
            )
              host.navigate(v);
            else {
              if (v !== "new" && !project.data) throw Error("请先打开稿件");
              if (
                ["compile", "preview", "export"].includes(v) &&
                !project.entry
              )
                throw Error("请先指定主 TeX 文件");
              host.openDialog(v);
            }
            break;
          }
        }
      }
      if (!frame.reading) host.preview?.();
      patch(id, {
        status: "done",
        applied: true,
        frame: undefined,
        proposed: undefined,
      });
    } catch (e) {
      if (!committed) applying.current.delete(id);
      else if (!frame.reading) host.preview?.();
      patch(id, {
        error: (committed ? "修改已生效，后续操作中止。" : "") + err(e),
        status: committed ? "done" : "review",
        applied: committed,
      });
    } finally {
      setCommitting(false);
    }
  }

  async function finish(
    id: number,
    frame: Frame,
    reply: Reply,
    fromFile = false,
  ) {
    if (!current(id)) return;
    const plan = makePlan(reply, frame);
    if (plan.terms) {
      patch(id, {
        answer: reply.message || "请核对以下术语。",
        status: "done",
        history: true,
        terms: plan.terms,
      });
      return;
    }
    const work = !!(
      plan.edits.length ||
      plan.actions.length ||
      plan.library.length ||
      plan.draft
    );
    const files = reviewFiles(plan);
    // An unrelated question doesn't dismiss the proposal being discussed.
    // A revised batch supersedes it, without applying either to the original.
    const pendingEdits = review?.plan && reviewFiles(review.plan).length;
    const auto =
      !fromFile &&
      !native &&
      !plan.manual &&
      !(files.length && (reviewAll || provider === "custom" || pendingEdits));
    if (work && review && (files.length || !auto || plan.library.length)) {
      patch(review.id, {
        status: "cancelled",
        frame: undefined,
        plan: undefined,
        proposed: undefined,
      });
      if (!frame.reading) props.preview?.();
    }
    patch(id, {
      answer: reply.message || (work ? "已整理操作。" : "本次没有提出修改。"),
      status: work ? "review" : "done",
      plan: work ? plan : undefined,
      frame: work ? frame : undefined,
      proposed: work && !auto ? reply.actions : undefined,
      history: true,
    });
    if (work && auto && current(id)) await execute(id, plan, frame);
    else if (files.length)
      props.preview?.(
        files,
        Math.max(
          0,
          files.findIndex((f) => f.path === (props.reviewing || frame.active)),
        ),
      );
  }
  function problemFor(id: number, e: unknown) {
    if (!current(id)) return;
    patch(id, { status: "done", error: err(e) });
    report("");
    approve(undefined);
  }
  async function askModel(
    id: number,
    state: RequestState,
    step = 0,
    approved?: Input,
  ): Promise<void> {
    if (!current(id)) return;
    assertSurface();
    const frame = state.frame;
    const input =
      approved ||
      prepareInput(
        state,
        pins,
        (path) => !!app.current.workspace.folder?.buffers[path]?.truncated,
      );
    if (!current(id)) return;
    patch(id, { labels: input.labels, sources: input.sources });
    const ordinary =
      state.provider !== "custom" &&
      !activeNative.current &&
      !reading &&
      step === 0 &&
      !state.clips.length &&
      !pins.length &&
      !input.sources.length &&
      (!!state.projectAgent ||
        state.scope === "none" ||
        (state.scope === "auto" &&
          (!frame.entries.length ||
            !frame.active ||
            (texFile(frame.active) &&
              frame.entries.some(
                (e) => e.path === frame.active && e.kind === "text",
              )))));
    // An explicit file drop and Send authorizes only the selected files for
    // this question. Keep previews for native sessions, custom endpoints,
    // binary data, third-party sources and mixed project/library requests.
    const selectedOnly =
      !!state.uploads?.length &&
      state.clips.every((c) => c.filePart) &&
      !state.uploads.some((v) => v.last?.binary) &&
      !confirmEach &&
      !state.native &&
      state.provider !== "custom" &&
      (state.scope === "none" || !!state.projectAgent) &&
      !pins.length &&
      !state.asked.length &&
      !input.sources.length &&
      !state.review;
    if (!approved && ((!selectedOnly && (!ordinary || !direct)) || missing)) {
      // The render which created the preview owns the original paper, page and
      // revision. A later render may already be looking at a different source.
      approve({
        id,
        state,
        step,
        input,
        routine: ordinary,
        checkContext: assertSurface,
      });
      patch(id, { status: "approval" });
      report("");
      return;
    }
    if (
      import.meta.env.VITE_ADATOM_QA !== "1" &&
      state.provider !== "custom" &&
      !app.current.tools?.[state.provider]
    )
      throw Error("未找到所选助手，请检查聊天设置");
    report(
      step ? (reading ? "正在核对补读页…" : "正在核对其他文件…") : "正在生成…",
    );
    patch(id, { status: "planning" });
    if (step === 0 && state.uploads?.length) {
      // Release the composer's references once this turn actually starts.
      // Subsequent reads use only the captured, question-local set.
      add((old) => old.filter((clip) => !clip.localFile));
    }
    let answer: string;
    const linked = activeNative.current;
    let run: ProjectRun | undefined;
    try {
      if (state.projectAgent) {
        if (
          !projectAgent ||
          state.projectAgent !== folderIdentity ||
          frame.key !== p.key
        )
          throw Error("请重新确认项目权限。");
        if (
          [...frame.sent].some(
            ([path]) => p.get(path) !== frame.snapshots.get(path),
          )
        )
          throw Error("预览后文件有变化，请核对再发。");
        run = await p.startAgent(
          state.projectAgent,
          frame.active,
          frame.entry,
          pins,
        );
        if (!current(id)) return;
        assertSurface();
        cancelling.current = false;
        monitor.current = watchAgent(
          run,
          (next) => {
            if (!current(id) || cancelling.current) return;
            progressTo(next);
            report(next.approval ? "等待您审批…" : next.phase);
          },
          fail,
        );
      }
      if (import.meta.env.VITE_ADATOM_QA === "1") {
        answer = (await import("./qaInteractions")).fixtureReply();
      } else if (linked) {
        if (nativeEngine(linked.provider) !== state.provider || temporary)
          throw Error("当前会话来源已变化，未发送");
        const reply = await nativeTurn(
          linked,
          state.prompt,
          input,
          choice,
          run,
        );
        if (!current(id) || linked !== activeNative.current) return;
        bindNative(reply.chat);
        answer = reply.answer;
      } else {
        answer = await api<string>("writingAgent", {
          provider: state.provider,
          choice,
          sources: input.sources,
          consent: true,
          text: input.request,
          ...(run ? { project: run } : {}),
        }).finally(() => {
          if (state.provider === "custom") void refreshPacks().catch(() => {});
        });
      }
    } finally {
      if (run) {
        monitor.current?.close();
        monitor.current = null;
        progressTo(undefined);
        try {
          const { fresh, conflicts, undo } = await p.finishAgent(run);
          if (current(id))
            patch(id, {
              agentUndo: undo,
              projectReport: [
                fresh.length
                  ? "已从磁盘刷新 " +
                    fresh.map(fileName).slice(0, 3).join("、") +
                    (fresh.length > 3 ? " 等 " + fresh.length + " 个文件" : "")
                  : "",
                conflicts.length
                  ? "保留本机版本，请比较磁盘更改 · " +
                    conflicts.map(fileName).slice(0, 3).join("、")
                  : "",
              ]
                .filter(Boolean)
                .join("。"),
            });
        } catch (e) {
          if (current(id))
            fail("项目助手可能已经写入文件，刷新失败，请核对磁盘。" + err(e));
        }
        if (cancelling.current && current(id)) {
          patch(id, {
            status: "cancelled",
            answer: "已停止。停止前写入磁盘的文件仍会保留，请核对项目。",
          });
          stopped.current = id;
          report("");
        }
      }
    }
    if (!current(id)) return;
    // Project tools have already run in the provider. Never interpret a
    // command, edit or JSON example in its final prose as an Adatom action.
    let decoded: Reply;
    if (state.projectAgent) {
      decoded = { message: answer, actions: [] };
      if (state.uploads?.length && answer.includes("readAttachment")) {
        try {
          const v = decodeAnswer(answer);
          if (
            v.actions.length &&
            v.actions.every((a) => a.op === "readAttachment")
          )
            decoded = v;
        } catch {
          /* Plain text response. */
        }
      }
      if (!decoded.actions.length) {
        patch(id, { answer: answer.trim(), status: "done", history: true });
        report("");
        return;
      }
    } else decoded = decodeAnswer(answer);
    if (decoded.actions.some((a) => a.op !== "term")) assertSurface();
    const reads = decoded.actions.flatMap((a) =>
      a.op === "readAttachment" ? [a] : [],
    );
    if (reads.length) {
      if (!state.uploads?.length)
        throw Error("附件地址已过期，请重新附加文件。");
      if (step >= 2)
        throw Error("本轮已补读两次，请指定文件中需要的部分重新提问。");
      report("正在本机读取所选附件…");
      const { extra, uploads } = await readSelected(state.uploads, reads);
      if (!current(id)) return;
      assertSurface();
      return askModel(
        id,
        { ...state, uploads, clips: [...state.clips, ...extra] },
        step + 1,
      );
    }
    const pages = decoded.actions.flatMap((a) =>
      a.op === "readPage" ? [a.page] : [],
    );
    const search = decoded.actions.find((a) => a.op === "searchPages");
    if (pages.length || search) {
      if (!reading || !frame.reading || !state.pages || state.scope === "none")
        throw Error("本次请求未附 PDF，无法补读页面");
      if (step >= 2) throw Error("已补读两轮。请切到需要的页面继续提问");
      if (search) {
        report("正在本篇查找「" + search.query + "」…");
        pages.push(
          ...(await matchingPages(reading, search.query, state.pages.seen)),
        );
        if (!current(id)) return;
        assertSurface();
      }
      report("正在提取第 " + pages.join("、") + " 页…");
      const extra = await readPages(
        reading,
        pages,
        state.pages.seen,
        search?.query,
      );
      if (!current(id)) return;
      return askModel(
        id,
        {
          ...state,
          pages: { ...state.pages, seen: [...state.pages.seen, ...pages] },
          clips: [...state.clips, ...extra],
        },
        step + 1,
      );
    }
    const requested = decoded.actions.flatMap((a) =>
      a.op === "read" ? [a.path] : [],
    );
    if (requested.length) {
      if (reading) throw Error("阅读时不能补读后台稿件");
      if (step >= 2) throw Error("已完成两轮文件读取。请补充指定文件后再试");
      canReread(state, requested);
      report("正在读取 " + requested.map(fileName).join("、"));
      await collect(state, requested, p);
      if (!current(id)) return;
      return askModel(
        id,
        { ...state, asked: [...state.asked, ...requested] },
        step + 1,
      );
    }
    if (decoded.actions.some((a) => a.op === "revise")) {
      if (!review?.frame || !review.proposed || !state.review)
        throw Error("当前对话没有附上待审建议");
      const revision = reviseProposal(
        review.proposed,
        input.suggestions,
        decoded,
      );
      await finish(id, review.frame, revision, !!state.uploads?.length);
    } else await finish(id, frame, decoded, !!state.uploads?.length);
    if (current(id)) report("");
  }
  async function confirm(remember = false) {
    if (
      !pending ||
      phase ||
      confirming.current === pending.id ||
      !current(pending.id)
    )
      return;
    const { id, state, step, input } = pending;
    confirming.current = id;
    try {
      pending.checkContext();
      if (remember && pending.routine && !missing)
        permit(state.frame.key + ":" + state.provider + ":" + state.scope);
      approve(undefined);
      report("正在提交…");
      await askModel(id, state, step, input);
    } catch (e) {
      if (
        current(id) &&
        activeNative.current?.provider === "agyDesktop" &&
        err(e).includes("桌面会话已更新")
      ) {
        write((draft) => draft || state.prompt);
      }
      problemFor(id, e);
    } finally {
      if (confirming.current === id) confirming.current = undefined;
    }
  }
  function decline() {
    if (pending)
      patch(pending.id, {
        status: "cancelled",
        answer: "已取消本次外部发送。",
      });
    approve(undefined);
    report("");
  }
  async function submit(override?: string, saveFirst = false) {
    const prompt = (override ?? question).trim();
    if (!prompt || busy || pending) return;
    fail("");
    if (projectAgent && p.dirty.length) {
      if (!saveFirst) {
        fail("项目助手使用磁盘文件，请先保存，或点击「保存并发送」。");
        return;
      }
      setCommitting(true);
      try {
        await p.save();
        p.guard(p.key);
      } catch (e) {
        fail("没有发送。" + err(e));
        return;
      } finally {
        setCommitting(false);
      }
    }
    if (projectAgent && p.folder?.changed.length) {
      fail("请先比较磁盘更改，核对后再发送。");
      return;
    }
    const id = ++last.current;
    const frame = capture();
    setItems((old) => [
      ...old
        .filter((m, i) => i >= old.length - 23 || m.status === "review")
        .map((m) =>
          m.status === "review"
            ? m
            : { ...m, frame: undefined, plan: undefined, agentUndo: undefined },
        ),
      {
        id,
        question: prompt,
        ephemeral: temporary || !remember,
        provider:
          providers[provider] +
          (import.meta.env.VITE_ADATOM_QA === "1" ? " · 模拟" : ""),
        labels: [],
        answer: "",
        status: "planning",
      },
    ]);
    write("");
    report("准备上下文…");
    try {
      const { context, uploads } = forTurn(clips);
      const paper =
        reading && scope !== "none" ? await readCurrent(reading) : undefined;
      if (paper?.clip) context.unshift(paper.clip);
      if (
        !reading &&
        scope !== "none" &&
        !reviewOnly &&
        !projectAgent &&
        p.active &&
        !pins.includes(p.active) &&
        !context.some((c) => c.path === p.active)
      ) {
        const visible = p.visibleExcerpt.current;
        const media =
          p.selected?.kind === "sheet" || p.selected?.kind === "pdf";
        if (
          visible &&
          visible.path === p.active &&
          (media || scope === "auto")
        ) {
          context.push(await visible.read());
          p.guard(frame.key);
        } else if (media) {
          throw Error(
            "当前预览还没有可用的文字。请等页面加载完，或选择不附文件。",
          );
        }
      }
      const history = (useHistory && !activeNative.current?.id ? items : [])
        .filter((m) => m.history && m.answer && !m.error)
        .map((m) => ({
          user: m.question,
          assistant:
            m.answer +
            (m.terms ? "\nSuggested terms: " + JSON.stringify(m.terms) : "") +
            (m.status === "review"
              ? "\nProposal is still under review."
              : m.applied
                ? "\nAccepted in Adatom."
                : m.status === "cancelled"
                  ? "\nNot applied."
                  : ""),
          sources: m.sources,
        }));
      const proposal =
        !reading &&
        (useHistory || !!native) &&
        scope !== "none" &&
        review?.history &&
        review.frame &&
        review.proposed &&
        review.plan &&
        reviewFiles(review.plan).length
          ? {
              viewing: props.reviewing,
              snippets: suggestions(review.proposed, review.frame.active),
              sources: review.sources,
            }
          : undefined;
      const state: RequestState = {
        review: proposal,
        pages: paper?.pages,
        provider,
        prompt,
        scope,
        clips: context,
        uploads,
        frame,
        history,
        native: !!activeNative.current,
        projectAgent: projectAgent ? folderIdentity : undefined,
        asked: [],
      };
      if (!reading) await collect(state, pins, p);
      if (current(id)) await askModel(id, state);
    } catch (e) {
      problemFor(id, e);
    }
  }
  function undo(m: Message) {
    if (!m.applied || !p.undo || m.plan?.edits !== p.undo.edits || busy) return;
    try {
      p.undoLast();
      patch(m.id, { applied: false, status: "cancelled" });
    } catch (e) {
      fail(err(e));
    }
  }
  return {
    provider,
    choice,
    native,
    connect,
    newNative,
    refreshNative,
    refreshing,
    selectModel,
    thread,
    temporary,
    shared,
    remember,
    savePreference,
    threads,
    switchThread,
    deleteThread,
    applyTerms,
    hasReview,
    select,
    direct,
    confirmEach,
    chooseConfirmation,
    access,
    supportsAgent,
    projectAgent,
    chooseAccess,
    progress,
    decide: (key: string, allow: boolean) =>
      monitor.current?.decide(key, allow),
    revoke,
    reviewAll,
    setReviewAll,
    review,
    undo,
    scope,
    setScope: (value: Scope) => {
      revoke();
      setScope(value);
    },
    question,
    write,
    items,
    problem,
    fail,
    phase,
    busy,
    committing,
    reviewOnly,
    useHistory,
    includeHistory,
    missing,
    pins,
    pin,
    clips,
    add,
    attach,
    pending,
    confirm,
    decline,
    submit,
    stop,
    clear,
    probe,
    execute,
    discard: (id: number) => {
      if (busy || pending || id !== review?.id) return;
      if (!reading) props.preview?.();
      patch(id, {
        status: "cancelled",
        plan: undefined,
        frame: undefined,
        proposed: undefined,
      });
    },
  };
}
