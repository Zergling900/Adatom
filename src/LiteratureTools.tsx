import { refreshPacks, usePacks } from "./ModelPacks";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useCallback,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { BookOpenText, BellRing } from "lucide-react";
import { ModelPicker, modelLabel, type Selection } from "./ModelPicker";
import { api, err, type Editor, type Snapshot } from "./model";
import { indexPDF } from "./pdf";
type Job = "reading" | "discovery";
type Settings = Selection & { auto: boolean };
type Status = { settings: Settings; count: number; upNext?: string };
type Operation = Job | "index";
type Info = Partial<Record<Job, Status>>;
type Problems = Partial<Record<Operation, string>>;
type Controller = {
  data: Info;
  task?: Operation;
  problems: Problems;
  save: (j: Job, cfg: Settings) => Promise<boolean>;
  retry: (job: Operation) => void;
};
const Context = createContext<Controller | null>(null);
const jobs: Job[] = ["discovery", "reading"];
const titles = {
  discovery: "价值评估",
  reading: "全文阅读",
  index: "建立 PDF 索引",
};
export function LiteratureTools({
  snap,
  editor,
  metadataBusy,
  children,
}: {
  snap: Snapshot;
  editor: Editor;
  metadataBusy: boolean;
  children: ReactNode;
}) {
  const [data, set] = useState<Info>({});
  const [task, start] = useState<Operation>();
  const [problems, fail] = useState<Problems>({});
  const retry = (j: Operation) => fail((v) => ({ ...v, [j]: "" }));
  const live = useRef(true);
  const version = useRef(0);
  const busy = useRef(false);
  const publishTimer = useRef<number | undefined>(undefined);
  const publish = useCallback(() => {
    if (publishTimer.current === undefined) return;
    window.clearTimeout(publishTimer.current);
    publishTimer.current = undefined;
    window.dispatchEvent(new Event("adatom:metadata-ready"));
  }, []);
  const { stamp, unindexed } = useMemo(() => {
    const indexed = new Set(snap.indexed);
    const eligible = new Set<string>(),
      blocked = new Set<string>(),
      seen = new Set<string>(),
      conflict = new Set<string>();
    const tracked = snap.revisions.filter((r) =>
      ["candidate", "summary", "paper"].includes(r.data.kind),
    );
    for (const r of tracked) {
      if (seen.has(r.doc)) conflict.add(r.doc);
      seen.add(r.doc);
    }
    for (const { doc, data: p } of tracked) {
      if (p.kind !== "paper") continue;
      const target =
        p.deleted || p.localOnly === true || conflict.has(doc)
          ? blocked
          : eligible;
      for (const f of p.files ?? [])
        if (f.hash && !indexed.has(f.hash)) target.add(f.hash);
    }
    const stamp =
      tracked.map((r) => r.rev).join("|") +
      "/" +
      (snap.indexed || []).join("|") +
      "/" +
      snap.available.join("|");
    return {
      stamp,
      unindexed: snap.available.find((h) => eligible.has(h) && !blocked.has(h)),
    };
  }, [snap]);
  const refresh = useCallback(async () => {
    const seq = ++version.current;
    const [discovery, reading] = await Promise.all(
      jobs.map((job) => api<Status>("literatureStatus", { job })),
    );
    if (live.current && seq === version.current) set({ discovery, reading });
  }, []);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      version.current++;
      window.clearTimeout(publishTimer.current);
      publishTimer.current = undefined;
    };
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        void refresh().catch((e) =>
          editor.notice("读取文献任务失败 · " + err(e), true),
        ),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [refresh, stamp, editor]);
  async function save(job: Job, settings: Settings) {
    try {
      await api("configureLiterature", {
        job,
        settings,
        consent: settings.auto,
      });
      retry(job);
      await refresh();
      return true;
    } catch (e) {
      editor.notice(err(e), true);
      return false;
    }
  }
  const pending = jobs.find(
    (j) => data[j]?.settings.auto && data[j]!.count > 0 && !problems[j],
  );
  const missing =
    data.reading?.settings.auto && !problems.index ? unindexed : undefined;
  const next: Operation | undefined =
    pending || (missing ? "index" : undefined);
  useEffect(() => {
    // Publish once when drained, and at most once per five minutes during
    // a long batch. The durable outbox also survives an early app exit.
    if (!task && !next) publish();
  }, [task, next, publish]);
  useEffect(() => {
    if (
      !next ||
      task ||
      metadataBusy ||
      busy.current ||
      import.meta.env.VITE_ADATOM_QA === "1"
    )
      return;
    const run = async () => {
      if (!live.current || busy.current) return;
      busy.current = true;
      start(next);
      try {
        if (next === "index") {
          if (missing) await indexPDF(missing);
        } else {
          const changed = await api<boolean>("runLiterature", {
            job: next,
            settings: data[next]!.settings,
          });
          if (changed && live.current && publishTimer.current === undefined) {
            publishTimer.current = window.setTimeout(publish, 300_000);
          }
        }
        if (live.current) {
          await editor.refresh();
          await refresh();
        }
      } catch (e) {
        if (live.current) {
          const why = err(e);
          fail((old) => ({ ...old, [next]: why }));
          editor.notice(titles[next] + "已暂停 · " + why, true);
        }
      } finally {
        if (next !== "index" && data[next]?.settings.provider === "custom")
          void refreshPacks().catch(() => {});
        busy.current = false;
        if (live.current) start(undefined);
      }
    };
    const timer = window.setTimeout(
      () => void run(),
      next === "index" ? 1800 : 3200,
    );
    return () => window.clearTimeout(timer);
  }, [data, task, next, metadataBusy, missing, editor, refresh, publish]);
  return (
    <Context value={{ data, task, problems, save, retry }}>{children}</Context>
  );
}
export function ReadingProgress({ doc }: { doc: string }) {
  const ctx = useContext(Context);
  const status = ctx?.data.reading;
  if (!status?.settings.auto || status.upNext !== doc) return null;
  return (
    <small className="readingProgress" role="status">
      <BookOpenText />
      {ctx?.problems.reading
        ? "全文阅读已暂停，可在设置中继续"
        : ctx?.task === "reading"
          ? "正在阅读正文，完成后将保留页码"
          : "已排入全文阅读"}
    </small>
  );
}
export function LiteratureSettings({ job }: { job: Job }) {
  const ctx = useContext(Context);
  const [draft, edit] = useState<Settings>();
  const [saving, wait] = useState(false);
  const catalog = usePacks();
  const status = ctx?.data[job];
  if (!status || !ctx) return null;
  const { settings, count } = status;
  const selection = draft ?? settings;
  const full = job === "reading";
  const active = ctx.task === job;
  const issue = ctx.problems[job] || (full ? ctx.problems.index : undefined);
  const update = async (v: Settings) => {
    wait(true);
    try {
      if (await ctx.save(job, v)) edit(undefined);
    } finally {
      wait(false);
    }
  };
  return (
    <section className="literatureSettings">
      <div className="miniLine">
        {full ? <BookOpenText /> : <BellRing />}
        <strong>{full ? "全文阅读与科研摘要" : "自动评估与重点提醒"}</strong>
        <span className="spacer" />
        <small role="status">
          {settings.auto
            ? issue
              ? "已暂停"
              : active
                ? titles[job] + "中"
                : full && ctx.task === "index"
                  ? "建立索引中"
                  : count
                    ? "待处理 " + count
                    : "已开启"
            : "未开启"}
        </small>
      </div>
      {draft ? (
        <ModelPicker
          refresh
          label={titles[job] + "模型"}
          value={selection}
          onChange={(v) => edit({ ...v, auto: true })}
          disabled={saving}
        />
      ) : (
        <small>{modelLabel(selection)}</small>
      )}
      {draft?.provider === "custom" && (
        <small style={{ overflowWrap: "anywhere" }}>
          {modelLabel(selection)}
        </small>
      )}
      <small>
        {full
          ? "仅发送普通文献 PDF 可提取的文字，按物理页阅读，长文分段。不发 PDF 文件、笔记、OCR 或稿件。自动处理已有及新增附件，保留作者摘要和历史版本。"
          : "仅发送新候选的题名与公开摘要。判断值得优先阅读时，在每日发现中保留理由和待核对问题。不发送研究项目或检索词。"}
      </small>
      <div className="line">
        {draft ? (
          <>
            <button
              type="button"
              className="primary"
              disabled={
                saving ||
                (selection.provider === "custom" &&
                  !catalog.some((r) => r.id === selection.choice.model))
              }
              onClick={() => void update({ ...draft, auto: true })}
            >
              {selection.provider === "custom"
                ? "确认按此地址自动发送"
                : "允许自动发送并使用订阅"}
            </button>
            <button type="button" onClick={() => edit(undefined)}>
              取消
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="plain"
              disabled={saving}
              onClick={() => edit({ ...settings, auto: true })}
            >
              {settings.auto ? "更换模型" : "开启并选择模型"}
            </button>
            {settings.auto && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void update({ ...settings, auto: false })}
              >
                停用
              </button>
            )}
          </>
        )}
        {settings.auto && issue && (
          <button
            type="button"
            onClick={() => {
              ctx.retry(job);
              if (full) ctx.retry("index");
            }}
          >
            继续处理
          </button>
        )}
      </div>
      {draft && (
        <small>
          仅在本设备、当前库生效，应用打开时使用额度。跳过仅本机、冲突和回收站条目。已完成的记录不会重复付费。
        </small>
      )}
      {settings.auto && issue && <small role="alert">{issue}</small>}
    </section>
  );
}
