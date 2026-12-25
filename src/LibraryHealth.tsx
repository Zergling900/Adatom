import { useState } from "react";
import { ShieldCheck, ChevronRight } from "lucide-react";
import { api, err, selectRows, visibleRows, type Snapshot } from "./model";

type Report = {
  revisions: number;
  heads: number;
  verified: number;
  verifiedBytes: number;
  pages: number;
  ocrPages: number;
  emptyPages: number;
  missingSources: number;
  missing: string[];
  damaged: string[];
  untracked: number;
  conflicts: number;
  unavailablePins: number;
};

export function LibraryHealth({
  snap,
  busy,
  work,
  locate,
}: {
  snap: Snapshot;
  busy: boolean;
  work: (v: boolean) => void;
  locate: (id: string) => void;
}) {
  const [report, show] = useState<Report>();
  const [message, tell] = useState("");
  const [filter, choose] = useState("all");
  async function check() {
    work(true);
    show(undefined);
    choose("all");
    tell("正在校验全部修订、全文索引和本地 PDF…");
    try {
      show(await api<Report>("audit"));
      tell("");
    } catch (error) {
      tell("检查未完成 · " + err(error));
    } finally {
      work(false);
    }
  }
  const issues =
    report &&
    selectRows(visibleRows(snap.revisions), "paper").flatMap((p) =>
      p.data.files.flatMap((f) => {
        const code = !f.hash
          ? "来源缺件"
          : report.damaged.includes(f.hash)
            ? "文件损坏"
            : report.missing.includes(f.hash)
              ? "本机暂无副本"
              : "";
        if (!code || (filter !== "all" && code !== filter)) return [];
        return [
          {
            title: p.data.title,
            doc: p.doc,
            code,
            name: f.localName || f.name,
          },
        ];
      }),
    );
  return (
    <>
      <button className="plain" onClick={check} disabled={busy}>
        <ShieldCheck />
        检查文献库完整性
      </button>
      {message && <p role="status">{message}</p>}
      {report && (
        <div className="health" aria-live="polite">
          <b>
            已逐份核对 {report.verified} 份 PDF ·{" "}
            {(report.verifiedBytes / 1048576).toFixed(1)} MiB
          </b>
          <p>
            共 {report.revisions} 条修订，当前版本 {report.heads} 条，索引{" "}
            {report.pages} 页（含 {report.ocrPages} 页 OCR，{report.emptyPages}{" "}
            页无文字）。冲突 {report.conflicts} 个，固定但不可用{" "}
            {report.unavailablePins} 份。
          </p>
          <p>
            来源缺件 {report.missingSources} 份 · 本机暂无副本{" "}
            {report.missing.length} 份 · 损坏 {report.damaged.length} 份 ·
            未关联 {report.untracked} 份
          </p>
          {(!!report.damaged.length || !!report.untracked) && (
            <p className="dangerText">
              已保留原文件。请从独立备份恢复到新库后核对，避免覆盖原库。
            </p>
          )}
          {!!issues &&
            report.missingSources +
              report.missing.length +
              report.damaged.length >
              0 && (
              <>
                <div className="miniLine">
                  <span>当前文献中可定位的条目</span>
                  <select
                    value={filter}
                    aria-label="附件状态"
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="all">全部</option>
                    {["来源缺件", "本机暂无副本", "文件损坏"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </div>
                <div className="healthList">
                  {issues.map((item, i) => (
                    <button
                      key={i}
                      title={item.name}
                      disabled={busy}
                      onClick={() => locate(item.doc)}
                    >
                      <small>{item.code}</small>
                      <span>{item.title}</span>
                      <ChevronRight />
                    </button>
                  ))}
                  {!issues.length && (
                    <p>
                      当前筛选没有可定位的在库文献。汇总统计也包括历史与回收站的附件。
                    </p>
                  )}
                </div>
              </>
            )}
        </div>
      )}
    </>
  );
}
