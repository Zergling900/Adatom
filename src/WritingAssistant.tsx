import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Files,
  BookOpen,
  MessagesSquare,
  Minus,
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
import { copyText, err, selectRows, type Article } from "./model";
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

function paperClip(p: Article) {
  return {
    name: p.data.citeKey + " · " + p.data.title,
    source: { doc: p.doc, rev: p.rev },
    localOnly: p.data.localOnly !== false,
    text: [
      p.data.citeKey,
      p.data.title,
      p.data.authors.join(", "),
      p.data.year,
      p.data.doi,
      p.data.abstract,
    ].join("\n"),
  };
}
function AttachMenu({
  host,
  ui,
  done,
  seed,
}: {
  host: AssistantProps;
  ui: UI;
  done: () => void;
  seed: string;
}) {
  const [q, search] = useState(seed),
    [kind, select] = useState<"files" | "papers" | "evidence">("files");
  const files = host.workspace.entries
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
        <button aria-pressed={kind === "files"} onClick={() => select("files")}>
          <Files />
          文件
        </button>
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
function Greeting() {
  return (
    <div className="chatIntro">
      <Sparkles />
      <h3>聊聊你的研究</h3>
      <p>直接提问，或告诉我想怎么改。可以选中一段文字，也可以用 @ 附上资料。</p>
    </div>
  );
}
export function WritingAssistant(host: AssistantProps) {
  const ui = useAssistant(host),
    p = host.workspace;
  const box = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null);
  const [menu, show] = useState<"attach" | "settings" | "context" | "clear">();
  const [copied, mark] = useState(0);
  const [remember, setRemember] = useState(false);
  useEffect(() => setRemember(false), [ui.pending?.id, ui.pending?.step]);
  const selection =
    host.cursor && host.cursor.from !== host.cursor.to && p.editable;
  const implicit = ui.scope === "auto" && selection;
  const active =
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
    if (host.focus) focus();
  }, [host.focus]);
  useEffect(() => {
    if (host.attachment) focus();
  }, [host.attachment]);
  useEffect(() => {
    const v = box.current;
    if (!v) return;
    v.style.height = "auto";
    v.style.height = Math.min(154, Math.max(58, v.scrollHeight)) + "px";
  }, [ui.question]);
  useEffect(() => {
    const l = log.current;
    if (!l) return;
    l.scrollTop = l.scrollHeight;
    let sticky = true;
    const scroll = () => {
      sticky = l.scrollHeight - l.scrollTop - l.clientHeight < 30;
    };
    const observer = new ResizeObserver(() => {
      if (sticky) l.scrollTop = l.scrollHeight;
    });
    observer.observe(l);
    l.addEventListener("scroll", scroll);
    return () => {
      observer.disconnect();
      l.removeEventListener("scroll", scroll);
    };
  }, [ui.items, ui.phase, ui.problem]);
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
    show(undefined);
    void ui.submit();
  };
  return (
    <div className="assistantPanel">
      <div className="chatHeader">
        <MessagesSquare />
        <b>聊天</b>
        <span className="spacer" />
        <button
          title="新建对话"
          disabled={ui.committing}
          onClick={() => {
            if (ui.items.length || ui.question) show("clear");
            else ui.clear();
          }}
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
      <div className="chatLog" role="log" aria-live="polite" ref={log}>
        {!ui.items.length && <Greeting />}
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
            未检测到 {ui.provider === "agy" ? "agy" : "codex"} · 查看设置
          </button>
        )}
        {menu === "attach" && (
          <AttachMenu host={host} ui={ui} done={close} seed="" />
        )}
        <div className="composerFrame">
          <div className="contextChips">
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
                title={v.name + " · 点击移除"}
                key={i}
                onClick={() => ui.add((old) => old.filter((x) => x !== v))}
              >
                <span>{v.name}</span>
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
              title="附加文件、文献或待引用记录"
              aria-label="添加上下文"
              onClick={() => show(menu === "attach" ? undefined : "attach")}
            >
              <Paperclip />
            </button>
            <label className="chatSelect modelSelect">
              <select
                aria-label="写作助手"
                disabled={ui.busy}
                value={ui.provider}
                onChange={(e) => ui.select(e.target.value as Provider)}
              >
                {Object.entries(providers).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </label>
            <span className="spacer" />
            {ui.direct && (
              <button
                className="directHint"
                title="本次对话已允许直接发送，点击恢复逐次确认"
                onClick={ui.revoke}
              >
                直发中
              </button>
            )}
            {ui.busy ? (
              <button
                title={ui.committing ? "正在应用修改" : "停止接收并放弃执行"}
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
                disabled={!ui.question.trim() || !!ui.pending}
                onClick={submit}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
      </div>

      {menu === "clear" && (
        <Modal title="新建对话" close={close}>
          <div className="formBody">
            <p>清除本次聊天、附件与操作计划。已应用的文件修改会保留。</p>
          </div>
          <footer>
            <button onClick={close}>取消</button>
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
                aria-label="自动上下文"
                value={ui.scope}
                onChange={(e) => ui.setScope(e.target.value as Scope)}
              >
                {Object.entries(scopes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {ui.scope === "auto"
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
              可在聊天设置关闭历史。新建对话可清除历史。文件和聊天不会在后台自动发送。
            </p>
            {active && p.get(p.active) !== undefined && p.editable && (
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
              模型
              <select
                value={ui.provider}
                disabled={ui.busy}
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
            {ui.direct && (
              <button className="plain" disabled={ui.busy} onClick={ui.revoke}>
                恢复逐次确认发送
              </button>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={ui.reviewAll}
                disabled={ui.busy}
                onChange={(e) => ui.setReviewAll(e.target.checked)}
              />
              小改动也先看对照
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={ui.useHistory}
                disabled={ui.busy}
                onChange={(e) => ui.includeHistory(e.target.checked)}
              />
              接续最近六轮对话，长消息会节选
            </label>
            <p>
              {ui.provider === "agy"
                ? "使用 Antigravity CLI 的 Google 登录。只会选择 Gemini，无法确认时停止。"
                : "使用 Codex CLI 的 ChatGPT 账号登录。检测到 API 密钥登录时停止。"}
            </p>
            <p>
              每轮独立请求，重复附上的内容可能再次计入用量。命令行工具在临时目录运行。请核对外发内容和账号额度。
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
            {ui.missing ? (
              <p>
                没有检测到{" "}
                {ui.provider === "agy"
                  ? "agy 命令。Antigravity 需要单独的 CLI 和 ACP 登录。"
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
              读取范围 · {scopes[ui.scope]}
            </button>
            <small>
              助手可在应用内导航和修改稿件。多处修改、增建文件、数值或引用变化会先显示对照。新建对话或更换助手时，需重新授权直接发送。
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
          title={
            "核对发送给 " + providers[ui.pending.state.provider] + " 的请求"
          }
          close={ui.decline}
          large
        >
          <div className="formBody">
            <p>
              {ui.pending.step > 0
                ? "助手希望补读文件，请核对下方范围。"
                : "仅在发送时使用订阅助手，可能计入账号用量。"}
              {ui.reviewAll
                ? "编辑前会显示对照。"
                : "助手可按要求直接执行可撤销的 TeX 小改动，较大修改先显示对照。"}
              {p.data && !p.folder ? "库内稿件按原设置自动保存。" : ""}
            </p>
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
                {ui.pending.state.scope === "none"
                  ? "本次对话直接发送问题和已启用的历史"
                  : "本次对话直接发送问题、启用的历史和待审建议、TeX 文件名和当前 TeX 选区或正文"}
                。附件、研究数据与补读另行确认。
              </label>
            )}
            {ui.missing && <p>未找到命令行工具。此处只能预览，不会发送。</p>}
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
}
