import { refreshPacks } from "./ModelPacks";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FolderOpen, Languages } from "lucide-react";
import { api, err, type Article, type Editor, type Snapshot } from "./model";
import { ModelPicker, modelLabel, type Selection } from "./ModelPicker";
import { LiteratureTools, LiteratureSettings } from "./LiteratureTools";
type Settings = Selection & { auto: boolean };
type Status = { settings: Settings; count: number; abstracts: number };
type Controller = {
  status?: Status;
  running: boolean;
  problem: string;
  progress: string;
  apply: (s: Settings) => Promise<void>;
  run: (doc?: string) => void;
  pause: () => void;
  paused: boolean;
};
const Context = createContext<Controller | undefined>(undefined);

export function PaperTools({
  snap,
  editor,
  children,
}: {
  snap: Snapshot;
  editor: Editor;
  children: ReactNode;
}) {
  const [status, set] = useState<Status>();
  const [problem, fail] = useState("");
  const [progress, report] = useState("");
  const [running, work] = useState(false);
  const [paused, hold] = useState(false);
  const lock = useRef(false);
  const stop = useRef(false);
  const mounted = useRef(true);
  const stamp =
    snap.revisions
      .filter((r) => ["paper", "note", "mark", "summary"].includes(r.data.kind))
      .map((r) => r.rev)
      .sort()
      .join() +
    "/" +
    [...snap.available].sort().join();
  const papers = snap.revisions
    .filter((r) => r.data.kind === "paper")
    .map((r) => r.rev)
    .sort()
    .join();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop.current = true;
    };
  }, []);
  useEffect(() => {
    if (!papers) return;
    const timer = window.setTimeout(
      () =>
        void api("articleFolders", { doc: null }).catch((e) =>
          editor.notice("本机文献文件夹更新失败 · " + err(e), true),
        ),
      650,
    );
    return () => window.clearTimeout(timer);
  }, [stamp, editor]);
  useEffect(() => {
    let live = true;
    void api<Status>("paperAiStatus")
      .then((info) => {
        if (live && info?.settings) set(info);
      })
      .catch((e) => {
        if (live) fail(err(e));
      });
    return () => {
      live = false;
    };
  }, [papers]);
  async function apply(settings: Settings) {
    if (lock.current) return;
    try {
      await api("setPaperAi", { settings, consent: settings.auto });
      set(await api<Status>("paperAiStatus"));
      fail("");
      report("已保存本机设置");
      hold(false);
    } catch (e) {
      fail(err(e));
    }
  }
  async function run(doc?: string, manual = true) {
    if (lock.current || !status || (!manual && !status.settings.auto)) return;
    const { settings } = status;
    lock.current = true;
    stop.current = false;
    work(true);
    fail("");
    hold(false);
    let done = 0;
    try {
      const limit = doc ? 1 : status.count;
      while (!stop.current && mounted.current && done < limit) {
        report("已整理 " + done + " / " + limit + " · " + modelLabel(settings));
        const count = await api<number>("runPaperAi", {
          settings,
          consent: manual,
          doc: doc ?? null,
        });
        if (!count) break;
        done += count;
        if (!mounted.current) return;
        await editor.refresh();
        set(await api<Status>("paperAiStatus"));
        if (doc) break;
      }
      report((stop.current ? "已暂停 · " : "") + "本次整理 " + done + " 条");
      if (manual && done) editor.notice("已更新 " + done + " 条中文书目");
    } catch (e) {
      fail(err(e));
      hold(true);
      editor.notice("中文书目整理已暂停 · " + err(e), true);
    } finally {
      if (settings.provider === "custom") void refreshPacks().catch(() => {});
      if (done > 0 && mounted.current)
        window.dispatchEvent(new Event("adatom:metadata-ready"));
      lock.current = false;
      work(false);
    }
  }
  useEffect(() => {
    if (
      import.meta.env.VITE_ADATOM_QA === "1" ||
      !status?.count ||
      !status.settings.auto ||
      paused ||
      running
    )
      return;
    const t = window.setTimeout(() => void run(undefined, false), 2400);
    return () => window.clearTimeout(t);
  }, [status, running, paused]);
  return (
    <Context
      value={{
        status,
        running,
        problem,
        progress,
        apply,
        paused,
        run,
        pause: () => {
          stop.current = true;
          hold(true);
        },
      }}
    >
      <LiteratureTools
        snap={snap}
        editor={editor}
        metadataBusy={
          running || !!(status?.count && status.settings.auto && !paused)
        }
      >
        {children}
      </LiteratureTools>
    </Context>
  );
}

export function PaperSettings() {
  const ctx = useContext(Context);
  const [draft, edit] = useState<Settings>();
  const [confirm, ask] = useState(false);
  if (!ctx?.status)
    return ctx?.problem ? <p role="alert">{ctx.problem}</p> : null;
  const { status, running, problem, progress, apply, paused, run, pause } = ctx;
  const settings = draft ?? status.settings;
  return (
    <>
      <LiteratureSettings job="reading" />
      <section className="paperAiSettings">
        <h3>中文题名与作者摘要简述</h3>
        <ModelPicker
          value={settings}
          label="书目模型"
          refresh
          onChange={(v) => {
            edit({
              ...v,
              auto:
                v.provider === "custom" || settings.provider === "custom"
                  ? false
                  : settings.auto,
            });
            ask(false);
          }}
          disabled={running}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={settings.auto}
            disabled={running}
            onChange={(e) => {
              edit({ ...settings, auto: e.target.checked });
              ask(false);
            }}
          />
          自动整理本机新增、同步及待补全的书目
        </label>
        <small>
          仅向 {modelLabel(settings)}{" "}
          发送题名和已有摘要，消耗所选模型额度。没有作者摘要时只译题名。跳过明确禁止书目外发、冲突及回收站条目。此项不发送
          PDF、笔记和作者名单。全文阅读另行授权。
        </small>
        <div className="line">
          {draft ? (
            <>
              <button
                type="button"
                className="primary"
                disabled={running}
                onClick={async () => {
                  await apply(draft);
                  edit(undefined);
                }}
              >
                {draft.auto ? "允许发送并保存" : "保存设置"}
              </button>
              <button type="button" onClick={() => edit(undefined)}>
                取消
              </button>
            </>
          ) : running ? (
            <button type="button" disabled={paused} onClick={pause}>
              {paused ? "本批结束后暂停" : "暂停整理"}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="plain"
                disabled={!status.count}
                onClick={() => {
                  if (confirm) {
                    ask(false);
                    run();
                  } else ask(true);
                }}
              >
                {confirm
                  ? "确认发送 " +
                    status.count +
                    " 条题名和 " +
                    status.abstracts +
                    " 条摘要"
                  : (paused ? "继续整理" : "补全中文书目") +
                    "（" +
                    status.count +
                    "）"}
              </button>
              {confirm && (
                <button type="button" onClick={() => ask(false)}>
                  取消
                </button>
              )}
            </>
          )}
        </div>
        {progress && <small role="status">{progress}</small>}
        {problem && <small role="alert">{problem}</small>}
      </section>
    </>
  );
}

export function ArticleActions({
  article,
  editor,
}: {
  article: Article;
  editor: Editor;
}) {
  const ctx = useContext(Context);
  const [asking, ask] = useState("");
  const selection = ctx?.status?.settings;
  const open = () =>
    void api("articleFolders", { doc: article.doc }).catch((e) =>
      editor.notice(err(e), true),
    );
  return (
    <div className="articleActions">
      <button
        className="plain"
        onClick={open}
        title="本机 PDF、文献.md 和笔记.md · 请在 Adatom 内编辑"
      >
        <FolderOpen />
        文献文件夹
      </button>
      {selection &&
        article.data.localOnly !== true &&
        !article.data.deleted && (
          <button
            title="重新生成中文题名和作者摘要简述"
            disabled={ctx?.running}
            onClick={() => ask(article.rev)}
          >
            <Languages />
            更新中文
          </button>
        )}
      {selection && asking === article.rev && (
        <div className="notice">
          <p>
            将题名{article.data.abstract ? "和作者摘要" : ""}发给{" "}
            {modelLabel(selection)}，覆盖本条中文书目。保留原始题名和摘要。
          </p>
          <button
            disabled={ctx?.running}
            onClick={() => {
              ask("");
              ctx?.run(article.doc);
            }}
          >
            确认更新
          </button>
          <button onClick={() => ask("")}>取消</button>
        </div>
      )}
    </div>
  );
}
