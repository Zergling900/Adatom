import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  BookOpenText,
  ListChecks,
  RefreshCw,
  X,
} from "lucide-react";
import { type Article, type Row, type Paper, yearLabel, err } from "./model";
import { fileName, parent } from "./project";
import type { ProjectState } from "./useProject";
import { evidenceFor } from "./evidence";
import { labels, auditSources, matcher, type Sources } from "./citationAudit";
import { NoteBody } from "./NoteBody";
import { ReadingBody } from "./ReadingSummary";
import type { Evidence } from "./evidence";

function AuditText({
  item: e,
  jump,
}: {
  item: Evidence;
  jump?: (hash: string, page: number) => void;
}) {
  const [expanded, setOpen] = useState(false);
  const d = e.row.data;
  const body =
    d.kind === "summary" && d.scope === "full" && jump ? (
      <ReadingBody summary={d} jump={jump} />
    ) : (
      <NoteBody text={e.text} />
    );
  if (e.text.length <= 420) return body;
  return (
    <details onToggle={(v) => setOpen(v.currentTarget.open)}>
      <summary>{e.text.slice(0, 105)}…</summary>
      {expanded && body}
    </details>
  );
}

const scopes = {
  all: "全部",
  matched: "已匹配",
  external: "仅项目书目",
  issues: "待查",
};
type Scope = keyof typeof scopes;

export function CitationCheck({
  workspace: w,
  requested,
  rows,
  papers,
  library,
  open,
  close,
  offset,
}: {
  workspace: ProjectState;
  requested: string;
  rows: Row[];
  papers: Article[];
  library: (a: Article, page?: number, hash?: string) => void;
  open: (path: string, line: number) => void;
  close: () => void;
  offset: number;
}) {
  const [audit, result] = useState<Sources>();
  const [problem, report] = useState("");
  const [key, select] = useState(requested);
  const [scope, filter] = useState<Scope>("all");
  const [epoch, refresh] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef(w.active);
  useEffect(() => {
    let live = true;
    const entry = w.entry;
    result(undefined);
    report("");
    root.current?.focus();
    const load = async (path: string) => {
      if (!live) throw Error("已关闭");
      w.guard(w.key);
      const dir = parent(path).slice(0, -1);
      if (
        dir &&
        !w.files().some((e) => e.path === path) &&
        w
          .files()
          .some(
            (e) => e.lazy && (dir === e.path || dir.startsWith(e.path + "/")),
          )
      )
        await w.refresh([], dir);
      w.guard(w.key);
      if (
        path === parent(entry || anchor.current) + "references.bib" &&
        !w.files().some((f) => f.path === path)
      )
        return undefined;
      return w.read(path);
    };
    void auditSources(entry, anchor.current, load)
      .then((a) => {
        if (live) result(a);
      })
      .catch((e) => {
        if (live) report(err(e));
      });
    return () => {
      live = false;
    };
  }, [w.key, w.entry, epoch]);
  useEffect(() => {
    filter("all");
    select(requested);
  }, [requested]);
  const matches = useMemo(() => {
    if (!audit) return [];
    const match = matcher(papers, audit.bib);
    return Array.from(audit.uses, ([id, positions]) => ({
      id,
      positions,
      ...match(id),
    }));
  }, [papers, audit]);
  const current = key ? matches.find((m) => m.id === key) : matches[0];
  const paper =
    current?.articles.length === 1 && current.reason !== "ambiguous"
      ? current.articles[0]
      : undefined;
  const reference = paper?.data || current?.entries[0]?.paper;
  const details = useMemo(
    () =>
      paper
        ? evidenceFor(
            rows.filter(
              (r) =>
                r.doc === paper.doc ||
                ("paper" in r.data && r.data.paper === paper.doc),
            ),
          ).sort((a, b) => Number(!!b.page) - Number(!!a.page))
        : [],
    [rows, paper],
  );
  const groups = useMemo(
    () => ({
      all: matches,
      matched: matches.filter((m) =>
        ["key", "doi", "title"].includes(m.reason),
      ),
      external: matches.filter((m) => m.reason === "external"),
      issues: matches.filter((m) =>
        ["missing", "ambiguous", "unreadable"].includes(m.reason),
      ),
    }),
    [matches],
  );
  // If a sync resolves the active item, retain that key in the unfiltered list.
  const active = current && groups[scope].includes(current) ? scope : "all";
  const visible = groups[active];
  const at = current ? visible.indexOf(current) : -1;
  const options = (Object.keys(scopes) as Scope[]).filter(
    (s) =>
      s === "all" ||
      (groups[s].length > 0 && groups[s].length < matches.length),
  );
  function choose(s: Scope) {
    filter(s);
    if (current && !groups[s].includes(current)) select(groups[s][0].id);
  }
  const stale =
    !!audit &&
    (Array.from(audit.seen).some(
      ([path, text]) =>
        w.get(path) !== text || w.folder?.changed.includes(path),
    ) ||
      (!!audit.generated && w.files().some((e) => e.path === audit.generated)));
  const go = (a: Article, page?: number, hash?: string) => {
    close();
    library(a, page, hash);
  };
  function title(p: Paper) {
    return (
      <>
        <h3>{p.titleZh || p.title}</h3>
        {p.titleZh && <p>{p.title}</p>}
        <small>
          {[yearLabel(p), p.journal, p.doi].filter(Boolean).join(" · ")}
        </small>
      </>
    );
  }
  return (
    <div
      ref={root}
      role="dialog"
      tabIndex={-1}
      aria-label="引用核查"
      className="citationCheck"
      style={{
        right: offset + 14,
        maxWidth: "calc(100% - " + (offset + 28) + "px)",
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <header className="line">
        <ListChecks />
        <strong>引用核查</strong>
        <span className="spacer" />
        {audit && (
          <small>
            {matches.length} 个键 ·{" "}
            {matches.reduce((n, m) => n + m.positions.length, 0)} 处
          </small>
        )}
        <button
          title="重新核查"
          onClick={() => {
            anchor.current = w.active;
            select("");
            filter("all");
            refresh((n) => n + 1);
          }}
        >
          <RefreshCw />
        </button>
        <button aria-label="关闭引用核查" onClick={close}>
          <X />
        </button>
      </header>
      {!audit ? (
        <p role="status">{problem || "正在核查主文件、章节和书目…"}</p>
      ) : (
        <>
          {!!audit.warnings.length && (
            <details className="auditNotice">
              <summary>有 {audit.warnings.length} 个来源未能核查</summary>
              {audit.warnings.map((v, i) => (
                <p key={i}>{v}</p>
              ))}
            </details>
          )}
          {stale ? (
            <p className="auditNotice">稿件或书目有变化，请重新核查。</p>
          ) : !current ? (
            <p>
              {key
                ? "这条引用已变化，请重新核查。"
                : "主文件和已识别的章节中没有引用。"}
            </p>
          ) : (
            <>
              {options.length > 1 && (
                <div
                  role="group"
                  aria-label="按匹配情况筛选"
                  className="auditFilters"
                >
                  {options.map((s) => (
                    <button
                      type="button"
                      key={s}
                      aria-pressed={s === active}
                      onClick={() => choose(s)}
                    >
                      {scopes[s]} {groups[s].length}
                    </button>
                  ))}
                </div>
              )}
              <div className="auditNav">
                <select
                  value={current.id}
                  onChange={(e) => select(e.target.value)}
                  aria-label="核查引用键"
                >
                  {visible.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {labels[m.reason]}
                    </option>
                  ))}
                </select>
                {visible.length > 1 ? (
                  <div className="auditPager">
                    <button
                      aria-label="上一个引用键"
                      title="上一个引用键"
                      onClick={() =>
                        select(
                          visible[(at + visible.length - 1) % visible.length]
                            .id,
                        )
                      }
                    >
                      <ChevronLeft />
                    </button>
                    <span aria-live="polite">
                      {at + 1} / {visible.length}
                    </span>
                    <button
                      aria-label="下一个引用键"
                      title="下一个引用键"
                      onClick={() =>
                        select(visible[(at + 1) % visible.length].id)
                      }
                    >
                      <ChevronRight />
                    </button>
                  </div>
                ) : (
                  <span>{current.positions.length} 处</span>
                )}
              </div>
              <div key={current.id} className="citationScroll">
                <div className="auditPaper">
                  {reference && title(reference)}
                  {audit.generated && current.reason === "key" && (
                    <small>编译时在临时目录生成 references.bib</small>
                  )}
                  {current.entries.map((e, i) => (
                    <small key={i}>{e.path}</small>
                  ))}
                  {current.reason === "external" && (
                    <p>
                      条目在项目书目里，尚未匹配库内原文。可以正常使用项目书目排版。
                    </p>
                  )}
                  {current.reason === "ambiguous" && (
                    <p>
                      同键或多条匹配，未自动关联。请核对项目书目、DOI
                      和库内引用键。
                    </p>
                  )}
                  {current.reason === "missing" && (
                    <p>在本次读到的书目和文献库中没有找到这个键。</p>
                  )}
                  {current.reason === "wildcard" && (
                    <p>此命令包含整份书目，不对应单篇文献。</p>
                  )}
                  {current.reason === "unreadable" && (
                    <p>找到引用键，书目字段解析不完整，请核对原文件。</p>
                  )}
                  {paper ? (
                    <div className="line">
                      <button className="plain" onClick={() => go(paper)}>
                        <BookOpenText />
                        文献详情
                      </button>
                      {paper.data.files.map(
                        (f, i) =>
                          f.hash && (
                            <button
                              key={f.hash + i}
                              className="accent"
                              title={f.name}
                              onClick={() => go(paper, 1, f.hash)}
                            >
                              打开 PDF{" "}
                              {paper.data.files.length > 1 ? i + 1 : ""}
                              <ArrowUpRight />
                            </button>
                          ),
                      )}
                    </div>
                  ) : (
                    current.articles.map((a) => (
                      <button
                        className="candidateMatch"
                        key={a.doc}
                        onClick={() => go(a)}
                      >
                        {a.data.title}
                        <ArrowUpRight />
                      </button>
                    ))
                  )}
                </div>
                <div className="citeAnchors">
                  {current.positions.length > 1 && (
                    <small>引用 {current.positions.length} 处</small>
                  )}
                  {current.positions.map((pos, i) => (
                    <button
                      key={i}
                      title={pos.path + " · 第 " + pos.line + " 行"}
                      onClick={() => {
                        close();
                        open(pos.path, pos.line);
                      }}
                    >
                      {fileName(pos.path)} · {pos.line}
                    </button>
                  ))}
                </div>
                {paper && (
                  <small>
                    匹配书目只说明来源对应。请结合原页判断文中的说法是否成立。
                  </small>
                )}
                {paper && !details.length && (
                  <p>暂无标注、引用记录、笔记或摘要。</p>
                )}
                {paper &&
                  details.map((e) => {
                    const fresh =
                      !!e.hash &&
                      paper.data.files.some((f) => f.hash === e.hash);
                    const valid = (n?: number) =>
                      !!n && Number.isInteger(n) && n > 0;
                    return (
                      <article key={e.row.doc}>
                        <div className="line">
                          <b>{e.label}</b>
                          {fresh && valid(e.page) && (
                            <button
                              className="accent"
                              onClick={() => go(paper, e.page, e.hash)}
                            >
                              第 {e.page} 页 <ArrowUpRight />
                            </button>
                          )}
                          {!!e.hash && !fresh && (
                            <small>附件已变化，页码跳转停用</small>
                          )}
                        </div>
                        {e.text && (
                          <AuditText
                            item={e}
                            jump={
                              fresh
                                ? (hash, page) => go(paper, page, hash)
                                : undefined
                            }
                          />
                        )}
                        <small>
                          {[e.project, e.section, e.detail]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        {fresh && !!e.references.length && (
                          <div className="citeAnchors">
                            {e.references
                              .filter((r) => valid(r.page))
                              .map((r, i) => (
                                <button
                                  key={i}
                                  title={r.excerpt}
                                  onClick={() => go(paper, r.page, e.hash)}
                                >
                                  第 {r.page} 页
                                </button>
                              ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
