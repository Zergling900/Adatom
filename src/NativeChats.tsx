import { useState, useRef, useEffect } from "react";
import {
  ArrowUpRight,
  ArrowUp,
  ChevronDown,
  History,
  Link2,
  Link2Off,
  Copy,
  Monitor,
  RefreshCw,
  Search,
  Terminal,
} from "lucide-react";
import { api, copyText, err } from "./model";
import type { useAssistant } from "./useAssistant";
import {
  nativeNames,
  readNative,
  listNative,
  launchCodex,
  recentLinks,
  forgetLink,
  type NativeProvider,
  type Link,
  type NativeRow,
  type NativeChat,
} from "./nativeSessions";
import MarkdownView from "./MarkdownView";
import "./nativeSessions.css";
type UI = ReturnType<typeof useAssistant>;
type Select = (row: Link) => void;
const formatTime = (n: number | string) =>
  Number.isNaN(new Date(n).getTime()) ? "" : new Date(n).toLocaleString();
const short = (s: string) => s.slice(0, 8);
function Row({
  row,
  disabled,
  choose,
  forget,
  active,
}: {
  row: Link;
  disabled: boolean;
  choose: Select;
  forget?: () => void;
  active?: boolean;
}) {
  return (
    <div className="threadRow nativeRow">
      <button
        type="button"
        disabled={disabled}
        aria-current={active}
        onClick={() => choose(row)}
        title={row.title || row.id}
      >
        <Link2 />
        <span>
          <b>{row.title || "未命名对话"}</b>
          <small>
            {nativeNames[row.provider]} · {formatTime(row.updated)} ·{" "}
            {short(row.id)}
          </small>
        </span>
      </button>
      {forget && (
        <button
          type="button"
          title="移除本机快捷入口，保留原生记录"
          aria-label={"移除关联 " + row.title}
          disabled={disabled}
          onClick={forget}
        >
          <Link2Off />
        </button>
      )}
    </div>
  );
}
export function RecentLinks({
  filter,
  choose,
  disabled,
  ui,
}: {
  filter: string;
  choose: Select;
  disabled: boolean;
  ui: UI;
}) {
  const [error, fail] = useState("");
  const [links, update] = useState<Link[]>(() => {
    try {
      return recentLinks();
    } catch (e) {
      fail(err(e));
      return [];
    }
  });
  const rows = links.filter((l) =>
    [l.title, l.id, nativeNames[l.provider]].some((s) =>
      s.toLowerCase().includes(filter.trim().toLowerCase()),
    ),
  );
  if (error) return <small role="alert">{error}</small>;
  if (!rows.length) return null;
  return (
    <div className="nativeRecent">
      <small className="nativeCaption">最近关联 · 仅此设备</small>
      <div className="threadList">
        {rows.map((row) => (
          <Row
            key={row.provider + row.id}
            row={row}
            choose={choose}
            disabled={disabled}
            active={
              ui.native?.id === row.id && ui.native.provider === row.provider
            }
            forget={() => {
              try {
                update(forgetLink(row));
              } catch (e) {
                fail(err(e));
              }
            }}
          />
        ))}
      </div>
    </div>
  );
}
function Browser({
  provider,
  choose,
  disabled,
}: {
  provider: NativeProvider;
  choose: Select;
  disabled: boolean;
}) {
  const [query, search] = useState(""),
    [rows, update] = useState<NativeRow[]>([]),
    [cursor, more] = useState<string>(),
    [error, fail] = useState(""),
    [busy, loading] = useState(true);
  const token = useRef(0);
  const q = query.trim().toLowerCase();
  const isCodex = provider === "codex";
  const desktop = provider === "agyDesktop";
  const remote = isCodex ? q : "";
  async function load(after?: string) {
    const id = ++token.current;
    loading(true);
    fail("");
    try {
      const result = await listNative(provider, after, remote || undefined);
      if (id !== token.current) return;
      update((old) => [
        ...new Map(
          [...(after ? old : []), ...result.entries].map((r) => [r.id, r]),
        ).values(),
      ]);
      more(result.cursor || undefined);
    } catch (e) {
      if (id === token.current) fail(err(e));
    } finally {
      if (id === token.current) loading(false);
    }
  }
  useEffect(() => {
    update([]);
    more(undefined);
    loading(true);
    const timer = setTimeout(() => void load(), remote ? 350 : 0);
    return () => {
      clearTimeout(timer);
      token.current++;
    };
  }, [remote]);
  const matches = rows.filter(
    (x) =>
      isCodex ||
      x.title.toLowerCase().includes(q) ||
      x.id.toLowerCase().includes(q),
  );
  return (
    <>
      <div className="nativeFilter">
        <label className="historyQuery">
          <Search size={16} />
          <input
            type="search"
            autoFocus
            aria-label="搜索原生会话"
            placeholder={
              isCodex
                ? "搜索本机 Codex 标题"
                : desktop
                  ? "搜索桌面会话标题或编号"
                  : "搜索 CLI 标题或编号"
            }
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button
          type="button"
          aria-label="刷新原生列表"
          onClick={() => void load()}
          disabled={busy || disabled}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      <small className="syncHint">
        {isCodex
          ? "同一台电脑的 Codex 和 VS Code 会话。可在两个客户端间切换，请避免同时发送。"
          : desktop
            ? "与本机 Antigravity 桌面版共用同一条记录。等另一端回复完成后再发言，切回 Adatom 时会刷新。"
            : "这里是 CLI 的独立记录。要续接桌面上的原会话，请选择「Antigravity 桌面版」。"}{" "}
        选择后只读取问答。
      </small>
      {error && <small role="alert">{error}</small>}
      <div className="threadList" aria-busy={busy}>
        {matches.map((row) => (
          <Row
            key={row.id}
            row={{ ...row, provider }}
            disabled={disabled || busy}
            choose={choose}
          />
        ))}
        {busy && (
          <small role="status" className="nativeCaption">
            正在读取 {nativeNames[provider]} 的会话列表…
          </small>
        )}
        {!busy && !error && !matches.length && (
          <small className="nativeCaption">没有找到对应的原生对话</small>
        )}
      </div>
      {cursor && (
        <button disabled={busy || disabled} onClick={() => void load(cursor)}>
          <ChevronDown size={14} />
          更多会话
        </button>
      )}
    </>
  );
}
type Tab = "local" | NativeProvider;
export function HistoryTabs({
  ui,
  close,
  query,
  children,
}: {
  ui: UI;
  close: () => void;
  query: string;
  children: React.ReactNode;
}) {
  const [tab, pick] = useState<Tab>("local");
  const [busy, loading] = useState(false),
    [error, fail] = useState("");
  const token = useRef(0);
  useEffect(
    () => () => {
      token.current++;
    },
    [],
  );
  const disabled = busy || ui.busy || !!ui.pending || ui.hasReview;
  async function choose(row: Link) {
    if (disabled) return;
    const t = ++token.current;
    loading(true);
    fail("");
    try {
      const history = await readNative(row.provider, row.id);
      if (t !== token.current) return;
      ui.connect({
        ...history,
        provider: row.provider,
        title: row.title || "未命名对话",
      });
      close();
    } catch (e) {
      if (t === token.current) fail(err(e));
    } finally {
      if (t === token.current) loading(false);
    }
  }
  return (
    <>
      <div role="group" aria-label="对话来源" className="nativeTabs">
        {(["local", "codex", "agyDesktop", "agy"] as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            disabled={busy}
            onClick={() => {
              pick(key);
              fail("");
            }}
          >
            {key === "local" ? (
              <History />
            ) : key === "codex" ? (
              <Link2 />
            ) : key === "agyDesktop" ? (
              <Monitor />
            ) : (
              <Terminal />
            )}
            {key === "local" ? "Adatom" : nativeNames[key]}
          </button>
        ))}
      </div>
      {ui.hasReview && <small>请先处理待审修改，再切换对话。</small>}
      {ui.question && <small>切换前请留意，未发出的输入和附件不会保存。</small>}
      {busy && (
        <small role="status" className="nativeCaption">
          正在读取原生对话，关闭窗口可取消切换…
        </small>
      )}
      {error && <small role="alert">{error}</small>}
      {tab === "local" ? (
        <div className="nativeLocal" inert={busy}>
          <RecentLinks
            filter={query}
            disabled={disabled}
            ui={ui}
            choose={choose}
          />
          {children}
        </div>
      ) : (
        <Browser key={tab} provider={tab} choose={choose} disabled={disabled} />
      )}
    </>
  );
}

export function NativeBar({ ui, chat }: { ui: UI; chat: NativeChat }) {
  const [copied, mark] = useState(false);
  const codex = chat.provider === "codex";
  const desktop = chat.provider === "agyDesktop";
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => mark(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const provider = nativeNames[chat.provider];
  async function open() {
    try {
      if (codex) {
        await launchCodex(chat.id);
        return;
      }
      if (desktop) {
        await copyText(chat.title || chat.id);
        mark(true);
        return;
      }
      const cmd = await api<string>("nativeSession", {
        request: { kind: "cliCommand", id: chat.id },
      });
      await copyText(cmd);
      mark(true);
    } catch (e) {
      ui.fail(err(e));
    }
  }
  return (
    <div className="nativeBar">
      <span title={chat.title || provider}>
        {desktop ? <Monitor /> : <Link2 />}
        {desktop ? "Antigravity · 桌面版" : codex ? "Codex" : "Gemini · CLI"}
        {!chat.id ? " · 下次发送后保留" : codex ? " · 原生会话" : ""}
      </span>
      {chat.id && (
        <>
          <button
            title={
              desktop
                ? "切回 Adatom 时自动刷新。点此立即读取桌面版已完成的问答"
                : "从客户端重新读取已完成的问答"
            }
            aria-label="刷新原生记录"
            disabled={!!ui.pending || ui.busy || ui.hasReview}
            onClick={() => void ui.refreshNative()}
          >
            <RefreshCw
              className={ui.refreshing ? "nativeRefreshing" : undefined}
            />
          </button>
          <button
            disabled={!!ui.pending || ui.busy}
            onClick={() => void open()}
            title={
              codex
                ? "在 Codex 中继续"
                : desktop
                  ? "复制标题，在本机 Antigravity 桌面版查找这条记录"
                  : "复制到终端后回车，用官方 CLI 继续同一会话"
            }
          >
            {codex ? <ArrowUpRight /> : desktop ? <Copy /> : <Terminal />}
            {codex
              ? "在 Codex 中继续"
              : desktop
                ? copied
                  ? "已复制"
                  : chat.title
                    ? "复制标题"
                    : "复制编号"
                : copied
                  ? "已复制命令"
                  : "复制续聊命令"}
          </button>
        </>
      )}
    </div>
  );
}
export function NativeLog({ chat }: { chat: NativeChat }) {
  const [n, show] = useState(8),
    [error, fail] = useState(""),
    [busy, loading] = useState(false);
  const [older, setOlder] = useState<NativeChat>(chat);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOlder(chat);
    show(8);
    fail("");
  }, [chat.lines]);
  const amount = older.lines.length;
  async function previous() {
    const scroll = area.current?.parentElement;
    const before = scroll?.scrollHeight ?? 0;
    if (n >= amount && older.cursor) {
      loading(true);
      fail("");
      try {
        const first = await readNative(chat.provider, chat.id, older.cursor);
        setOlder({
          ...older,
          lines: [...first.lines, ...older.lines],
          cursor: first.cursor,
          clipped: older.clipped || first.clipped,
        });
      } catch (e) {
        fail(err(e));
        return;
      } finally {
        loading(false);
      }
    }
    show((s) => s + 10);
    requestAnimationFrame(() => {
      if (scroll) scroll.scrollTop += scroll.scrollHeight - before;
    });
  }
  if (!chat.id) return null;
  return (
    <div className="nativeArchive" ref={area}>
      {older.clipped && (
        <small>过长的历史仅展示节选，原生记录仍在客户端。</small>
      )}
      {(n < amount || older.cursor) && (
        <button
          onClick={() => void previous()}
          disabled={busy}
          className="nativeOlder"
        >
          <ArrowUp size={14} />
          {busy ? "正在读取…" : "更早的消息"}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
      {older.lines.slice(-n).map((line, i) =>
        line.role === "user" ? (
          <div className="userMessage" key={i}>
            {line.text}
          </div>
        ) : (
          <div key={i} className="answer">
            <div className="messageBy">
              <b>{nativeNames[chat.provider]}</b>
            </div>
            <MarkdownView text={line.text} />
          </div>
        ),
      )}
      {!!amount && <div className="nativeBoundary">以上为原生记录 · 只读</div>}
    </div>
  );
}
