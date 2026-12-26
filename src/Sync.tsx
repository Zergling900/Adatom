import { useState, useEffect, useRef, useMemo, useId } from "react";
import { RefreshCw, FolderSync, ShieldCheck, AlertCircle } from "lucide-react";
import { api, err, type Editor, type Row, type Snapshot } from "./model";
import { Modal } from "./Forms";
import { usePersonalSync } from "./PersonalSyncPanel";
export interface Report {
  imported: number;
  published: number;
  uploaded: number;
  downloaded: number;
  pendingFiles?: number;
  fileIssue?: string;
  deferred: number;
  completed: number;
  conflicts: number;
}
interface Wake {
  after: number | null;
  report?: Report;
  error?: string;
}
interface Props {
  snap: Snapshot;
  editor: Editor;
}

function groups(rows: Row[]) {
  const grouped = new Map<string, Row[]>();
  for (const r of rows) {
    if (!grouped.has(r.doc)) grouped.set(r.doc, []);
    grouped.get(r.doc)!.push(r);
  }
  return Array.from(grouped.values()).filter((g) => g.length > 1);
}
export function SyncControl({ snap, editor }: Props) {
  const [show, open] = useState(false);
  const [working, set] = useState(false);
  const personal = usePersonalSync(snap, editor, working);
  const running = working || personal.locked;
  const [error, fail] = useState("");
  const [key, enter] = useState("");
  const [secret, reveal] = useState("");
  const [agree, consent] = useState(false);
  const [history, view] = useState<Row[]>([]);
  const timer = useRef(0);
  const trailing = useRef(0);
  const connected = !!snap.folder;
  const conflicts = useMemo(() => groups(snap.revisions), [snap.revisions]);
  const [hint, hover] = useState(false);
  const tooltip = useId();
  useEffect(() => {
    if (!hint) return;
    const closeTip = (e: KeyboardEvent) => {
      if (e.key === "Escape") hover(false);
    };
    window.addEventListener("keydown", closeTip);
    return () => window.removeEventListener("keydown", closeTip);
  }, [hint]);
  const last = snap.lastSync;
  const trouble = !!(
    error ||
    personal.issue ||
    conflicts.length ||
    last?.pendingFiles ||
    last?.deferred
  );
  const label = running
    ? "正在交换"
    : trouble
      ? "需要检查"
      : !connected
        ? "本机文献库"
        : snap.pending
          ? "等待发布"
          : last
            ? "本机交换完成"
            : "等待首次交换";
  async function dispatch(signal: string) {
    if (signal !== "input") set(true);
    if (signal === "manual") window.clearTimeout(trailing.current);
    try {
      const result = await api<Wake>("sync", { signal });
      window.clearTimeout(timer.current);
      if (result.after !== null)
        timer.current = window.setTimeout(
          () => void dispatch("timer"),
          Math.max(10, result.after),
        );
      if (result.report || result.error) {
        fail(result.error || "");
        if (result.error) editor.notice(result.error, true);
        else if (result.report?.pendingFiles)
          editor.notice(
            "元数据已同步，仍有 " +
              result.report.pendingFiles +
              " 个附件等待传输",
            true,
          );
        else if (signal === "manual")
          editor.notice("已写入本机交换目录，云端状态请查看网盘客户端");
        await editor.refresh();
        if (result.report && !result.error) await personal.afterPass();
      }
    } catch (e) {
      fail(err(e));
      editor.notice(err(e), true);
    } finally {
      if (signal !== "input") set(false);
    }
  }
  useEffect(() => {
    if (!connected) return;
    void dispatch("open");
    const publish = () => void dispatch("publication");
    window.addEventListener("adatom:metadata-ready", publish);

    function activity(e: Event) {
      if (!e.isTrusted) return;
      window.clearTimeout(trailing.current);
      trailing.current = window.setTimeout(() => void dispatch("input"), 200);
    }
    const events = ["keydown", "pointerdown", "wheel", "input"];
    for (const t of events)
      window.addEventListener(t, activity, { passive: true });
    return () => {
      window.removeEventListener("adatom:metadata-ready", publish);
      window.clearTimeout(trailing.current);
      window.clearTimeout(timer.current);
      for (const t of events) window.removeEventListener(t, activity);
    };
  }, [snap.folder]);
  async function run(op: string, args: object = {}) {
    set(true);
    fail("");
    try {
      const result = await api<string | null>(op, args);
      if (op === "syncKey") {
        reveal(result || "");
        return;
      }
      await editor.refresh();
      if (op === "setIdle") await dispatch("input");
      enter("");
      reveal("");
      consent(false);
    } catch (e) {
      fail(err(e));
    } finally {
      set(false);
    }
  }
  function close() {
    open(false);
    enter("");
    reveal("");
    view([]);
    consent(false);
  }
  return (
    <>
      <div
        className="syncCluster"
        onMouseEnter={() => hover(true)}
        onMouseLeave={() => hover(false)}
        onFocus={() => hover(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) hover(false);
        }}
      >
        {connected && (
          <button
            aria-label="立即同步"
            aria-describedby={hint ? tooltip : undefined}
            disabled={running}
            onClick={() => dispatch("manual")}
          >
            <RefreshCw className={running ? "spin" : ""} />
          </button>
        )}
        <button
          className="local"
          aria-describedby={hint ? tooltip : undefined}
          aria-label="同步与冲突管理"
          onClick={() => {
            hover(false);
            open(true);
          }}
        >
          {trouble ? (
            <AlertCircle className="syncAlert" />
          ) : connected ? (
            <FolderSync />
          ) : (
            <i />
          )}
          {conflicts.length
            ? conflicts.length + " 个冲突"
            : connected
              ? snap.pending
                ? snap.pending + " 条待同步"
                : "已连接目录"
              : "本地库"}
        </button>
        {hint && !show && (
          <div id={tooltip} role="tooltip" className="syncTip">
            <strong className={trouble ? "syncAlert" : ""}>
              <ShieldCheck />
              {label}
            </strong>
            {connected ? (
              <>
                <small>
                  {last
                    ? "上次完成 " + new Date(last.completed).toLocaleString()
                    : "启动及空闲时自动交换"}{" "}
                  · 空闲 {snap.idleMinutes} 分钟
                </small>
                <div className="syncStats">
                  <div>
                    <b>{snap.pending}</b>待发布
                  </div>
                  <div>
                    <b>{last?.pendingFiles || 0}</b>待传附件
                  </div>
                  <div>
                    <b>{conflicts.length + personal.conflicts}</b>冲突
                  </div>
                </div>
                {!!last?.deferred && (
                  <small>暂缺父版本 {last.deferred} 条</small>
                )}
                <span>
                  手选对话 <b>{personal.status("chats")}</b>
                </span>
                <span>
                  个人词典 <b>{personal.status("terms")}</b>
                </span>
                <small>
                  {trouble
                    ? "点击查看同步与冲突管理。"
                    : "点击圆箭头立即同步。"}{" "}
                  云端进度请在网盘客户端查看。
                </small>
              </>
            ) : (
              <small>点击连接加密交换目录或查看冲突。</small>
            )}
          </div>
        )}
      </div>
      {show && (
        <Modal title="同步与冲突管理" close={close} large>
          <div className="formBody syncForm">
            <h3>
              <ShieldCheck /> 加密交换目录
            </h3>
            <p>
              在每台设备选择由 OneDrive 或 Google Drive
              同步的父目录。程序只在其中使用
              Adatom-v1。交换内容包括书目、笔记、稿件、版本历史、摘要、向量和
              PDF，排除本机数据库、服务密钥和阅读位置。
            </p>
            {connected ? (
              <>
                <small>{snap.folder}</small>
                <p>
                  本机尚有 {snap.pending} 条变更待写入。
                  {snap.lastSync &&
                    "上次完成于 " +
                      new Date(snap.lastSync.completed).toLocaleString() +
                      "，接收 " +
                      snap.lastSync.imported +
                      " 条，发布 " +
                      snap.lastSync.published +
                      " 条，暂缺父版本 " +
                      snap.lastSync.deferred +
                      " 条。"}
                </p>
                {!!snap.lastSync?.pendingFiles && (
                  <p role="status" className="notice">
                    已导入元数据。还有 {snap.lastSync.pendingFiles}{" "}
                    个附件未完成传输，下次同步会重试。{snap.lastSync.fileIssue}
                  </p>
                )}
                <div className="notice">
                  本机交换目录写入成功后，云端传输由网盘客户端完成。文件名、大小和时间仍可见。建议让网盘常驻
                  changes 目录，仅按需下载 pdf 目录。
                </div>
                {personal.controls}
                <label>
                  打开文献库、手动操作或本机空闲后同步
                  <select
                    value={snap.idleMinutes}
                    disabled={running}
                    onChange={(e) =>
                      run("setIdle", { minutes: Number(e.target.value) })
                    }
                  >
                    {[1, 5, 10, 15, 30, 60].map((n) => (
                      <option value={n} key={n}>
                        {n} 分钟
                      </option>
                    ))}
                  </select>
                </label>
                <div className="line">
                  <button
                    className="primary"
                    disabled={running}
                    onClick={() => dispatch("manual")}
                  >
                    <RefreshCw />
                    立即同步
                  </button>
                  <button
                    className="plain"
                    disabled={running}
                    onClick={() => (secret ? reveal("") : run("syncKey"))}
                  >
                    {secret ? "隐藏" : "显示配对密钥"}
                  </button>
                  <button
                    className="plain"
                    disabled={running}
                    onClick={() => run("disconnect")}
                  >
                    断开此设备
                  </button>
                </div>
                {secret && (
                  <label>
                    仅交给自己的其他设备。请离线保管，丢失后无法解密。
                    <textarea
                      rows={2}
                      readOnly
                      value={secret}
                      onFocus={(e) => e.target.select()}
                    />
                  </label>
                )}
              </>
            ) : (
              <>
                <p>
                  第一台设备新建目录后，离线保存配对密钥。其他设备请用空库加入并输入密钥。密钥保存在本机，备份中不包含它。
                </p>
                <label>
                  配对密钥（首次创建时留空）
                  <input
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(e) => enter(e.target.value)}
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={agree}
                    onChange={(e) => consent(e.target.checked)}
                  />
                  我确认此目录和资料可用于上述同步
                </label>
                <button
                  className="primary"
                  disabled={running || !agree}
                  onClick={() =>
                    run("linkFolder", { secret: key.trim() || null })
                  }
                >
                  选择父目录并连接
                </button>
              </>
            )}
            {!!conflicts.length && <h3>并发修改 · 选择保留版本</h3>}
            {conflicts.map((g) => (
              <section key={g[0].doc} className="preview">
                <p>所有版本均保留在历史记录。请选择当前显示的内容。</p>
                {g.map((r) => (
                  <details key={r.rev}>
                    <summary>
                      {r.data.kind} · {new Date(r.created).toLocaleString()} ·{" "}
                      {r.device.slice(0, 8)}
                    </summary>
                    <pre>{JSON.stringify(r.data, null, 2)}</pre>
                    <button
                      className="plain"
                      onClick={async () => {
                        try {
                          await editor.save([
                            {
                              doc: r.doc,
                              parents: g.map((z) => z.rev),
                              data: r.data,
                            },
                          ]);
                          view(await api<Row[]>("history", { doc: r.doc }));
                        } catch (e) {
                          fail(err(e));
                        }
                      }}
                    >
                      采用此版
                    </button>
                  </details>
                ))}
                {g.every((r) => r.data.kind === "note" && !r.data.deleted) && (
                  <button
                    className="accent"
                    onClick={async () => {
                      try {
                        await editor.save([
                          {
                            doc: g[0].doc,
                            parents: g.map((z) => z.rev),
                            data: {
                              ...g[0].data,
                              text: g
                                .map((r) =>
                                  "text" in r.data ? r.data.text : "",
                                )
                                .join("\n\n---\n\n"),
                            } as Row["data"],
                          },
                        ]);
                      } catch (e) {
                        fail(err(e));
                      }
                    }}
                  >
                    合并为一条笔记，保留各版正文
                  </button>
                )}
              </section>
            ))}
            {history.length > 0 && (
              <details>
                <summary>已合并的历史版本</summary>
                <pre>
                  {JSON.stringify(
                    history.map((h) => h.data),
                    null,
                    2,
                  )}
                </pre>
              </details>
            )}
            {error && (
              <p role="alert" className="dangerText">
                {error}
              </p>
            )}
          </div>
          <footer>
            <button className="plain" onClick={close}>
              关闭
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
