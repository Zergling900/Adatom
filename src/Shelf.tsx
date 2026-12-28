import { useEffect, useMemo, useState, useRef } from "react";
import {
  LibraryBig,
  TableProperties,
  Star,
  Files,
  Trash2,
  Undo2,
  BookOpenText,
  Bookmark,
  Clock3,
  FileQuestion,
  ChevronDown,
  ChevronRight,
  Folder,
  Tag,
  FolderOpen,
  Search,
  X,
  Download,
  Plus,
  FileText,
  ArrowDownWideNarrow,
  PanelLeft,
  PanelRight,
  ChevronsRight,
  Quote,
  CheckCheck,
} from "lucide-react";
import {
  api,
  change,
  collectionPaths,
  compareDuplicateKeys,
  err,
  normalizeQuery,
  searchText,
  attachedText,
  selectRows,
  states,
  type Article,
  type Editor,
  type Hit,
  type Row,
  type Snapshot,
} from "./model";
import { SwipeRow } from "./SwipeRow";
import { ContextMenu, menuAnchor, type Anchor } from "./ContextMenu";
import type { Panel } from "./Inspector";
import type { Jump } from "./Reader";

export type Filter = { key: string; value?: string };
export const all: Filter = { key: "all" };
const sections = [
  { key: "all", icon: LibraryBig, name: "全部文献" },
  { key: "recent", icon: Clock3, name: "最近阅读" },
  { key: "favorite", icon: Star, name: "我的收藏" },
  { key: "todo", icon: Bookmark, name: "待引用" },
  { key: "used", icon: CheckCheck, name: "已引用" },
  { key: "missing", icon: FileQuestion, name: "缺少 PDF" },
  { key: "duplicates", icon: Files, name: "疑似重复" },
  { key: "trash", icon: Trash2, name: "回收站" },
];
type Props = {
  rows: Row[];
  snap: Snapshot;
  active?: Article;
  choose: (a: Article | undefined, t?: Panel) => void;
  open: (a: Article, hash: string, jump?: Jump) => void;
  editor: Editor;
  archive: (a: Article) => void;
  add: () => void;
  evidence: () => void;
  exportRows: (rows: Article[]) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  query: string;
  setQuery: (s: string) => void;
  panel: boolean;
  toggle: () => void;
};
function PageHits({
  hits,
  article,
  open,
}: {
  hits: Hit[];
  article: Article;
  open: Props["open"];
}) {
  const files = article.data.files;
  function page(hit: Hit) {
    const index = files.findIndex((f) => f.hash === hit.hash);
    const name = files[index]?.localName || files[index]?.name;
    return (
      <button
        key={hit.hash + "-" + hit.page}
        className="hit"
        data-page={hit.page}
        title={[name, hit.text].filter(Boolean).join(" · ")}
        onClick={(event) => {
          event.stopPropagation();
          open(article, hit.hash, hit);
        }}
      >
        <ChevronsRight />
        {files.length > 1 ? "附件 " + (index + 1) + " · " : ""}第 {hit.page} 页
        · {hit.ocr ? "OCR · " : ""}
        {hit.text
          .split(/(【[^】]+】)/g)
          .map((fragment, n) =>
            fragment.startsWith("【") && fragment.endsWith("】") ? (
              <mark key={n}>{fragment.slice(1, -1)}</mark>
            ) : (
              fragment
            ),
          )}
      </button>
    );
  }
  return (
    <div onDoubleClick={(e) => e.stopPropagation()}>
      {page(hits[0])}
      {hits.length > 1 && (
        <details className="pageHits" onClick={(e) => e.stopPropagation()}>
          <summary>另有 {hits.length - 1} 页匹配</summary>
          <div>{hits.slice(1).map(page)}</div>
        </details>
      )}
    </div>
  );
}

export function Shelf({
  rows,
  snap,
  active,
  choose,
  open,
  editor,
  archive,
  add,
  exportRows,
  evidence,
  filter,
  setFilter,
  query,
  setQuery,
  panel,
  toggle,
}: Props) {
  const [revealed, reveal] = useState("");
  const [menu, showMenu] = useState<{ anchor: Anchor; article: Article }>();
  useEffect(() => {
    reveal("");
    showMenu(undefined);
  }, [filter.key, filter.value, query]);
  const [sort, order] = useState("added");
  const [status, chooseStatus] = useState("");
  const [matches, setMatches] = useState<Hit[]>([]);
  const [indexEpoch, requery] = useState(0);
  useEffect(() => {
    const refresh = () => requery((n) => n + 1);
    window.addEventListener("adatom:ocr", refresh);
    return () => window.removeEventListener("adatom:ocr", refresh);
  }, []);
  const [marked, mark] = useState<string[]>([]);
  const [left, showLeft] = useState(true);
  const [facets, filterFacets] = useState("");
  const [expanded, expand] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const text = normalizeQuery(query);
  const cache = useMemo(() => {
    const papers = rows.filter((r) => r.data.kind === "paper") as Article[];
    const live = papers.filter((a) => !a.data.deleted);
    const progress = new Map(snap.progress.map((p) => [p.hash, p]));
    const intents = selectRows(rows, "intent");
    const byPaper = new Map<string, typeof intents>();
    for (const row of intents) {
      const key = row.data.paper;
      if (!byPaper.has(key)) byPaper.set(key, []);
      byPaper.get(key)!.push(row);
    }
    const local = new Set(snap.available);
    const dups = compareDuplicateKeys(live);
    const attached = new Map<string, string[]>();
    for (const r of rows) {
      if (!("paper" in r.data) || r.data.deleted) continue;
      const id = r.data.paper;
      if (!attached.has(id)) attached.set(id, []);
      const words = attachedText(r.data);
      if (words) attached.get(id)!.push(words);
    }
    const entries = papers.map((a) => {
      const p = a.data,
        own = byPaper.get(a.doc) ?? [];
      let keywords: string | undefined;
      const available = p.files.find((f) => local.has(f.hash));
      const last = p.files
        .map((f) => progress.get(f.hash))
        .filter(Boolean)
        .sort((a, b) => b!.lastRead - a!.lastRead)[0];
      const flags: string[] = [];
      if (p.deleted) flags.push("trash");
      else {
        flags.push("all");
        if (p.starred) flags.push("favorite");
        if (last) flags.push("recent");
        if (!available || p.files.some((f) => !f.hash || !local.has(f.hash)))
          flags.push("missing");
        if (dups.has(a.doc)) flags.push("duplicates");
        if (own.some((i) => i.data.cited)) flags.push("used");
        if (own.some((i) => !i.data.cited)) flags.push("todo");
      }
      return {
        a,
        p,
        flags,
        last,
        own,
        available,
        collections: collectionPaths(p),
        // A full reading can be much longer than the citation. Only normalize
        // it for records that reach an actual text search, once per snapshot.
        get keywords() {
          return (keywords ??= searchText(p, attached.get(a.doc) || []));
        },
      };
    });
    const order = new Intl.Collator("zh-CN", { numeric: true });
    function count(values: string[]) {
      const map = new Map<string, number>();
      for (const v of values) if (v) map.set(v, (map.get(v) || 0) + 1);
      return [...map.entries()].sort(([a], [b]) => order.compare(a, b));
    }
    const top = entries.filter((x) => !x.p.deleted);
    return {
      entries,
      stats: new Map(count(entries.flatMap((x) => x.flags))),
      collections: count(top.flatMap((x) => x.collections)),
      tags: count(top.flatMap((x) => x.p.tags)).sort((a, b) => b[1] - a[1]),
      projects: count(
        top.flatMap((x) => [...new Set(x.own.map((i) => i.data.project))]),
      ),
    };
  }, [rows, snap]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && ["k", "f"].includes(e.key)) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    setMatches([]);
    if (
      query.trim().length < 2 &&
      !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
        query,
      )
    )
      return;
    let closed = false;
    const handle = window.setTimeout(
      () =>
        api<Hit[]>("search", { query })
          .then((r) => {
            if (!closed) setMatches(r);
          })
          .catch((e) => editor.notice(err(e), true)),
      220,
    );
    return () => {
      closed = true;
      clearTimeout(handle);
    };
  }, [query, editor.notice, indexEpoch, snap.indexed.length]);
  useEffect(() => {
    list.current?.scrollTo(0, 0);
    mark([]);
  }, [filter, status, query, sort]);
  const byHash = new Map<string, Hit[]>();
  for (const h of matches) {
    if (!byHash.has(h.hash)) byHash.set(h.hash, []);
    byHash.get(h.hash)!.push(h);
  }
  const { key, value = "" } = filter;
  const shown = cache.entries
    .filter((e) => {
      if (key !== "trash" && e.p.deleted) return false;
      if (status && e.p.status !== status) return false;
      if (
        !e.flags.includes(key) &&
        !(key === "collection" && e.collections.includes(value)) &&
        !(key === "tag" && e.p.tags.includes(value)) &&
        !(key === "project" && e.own.some((i) => i.data.project === value))
      )
        return false;
      return (
        text.every((s) => e.keywords.includes(s)) ||
        e.p.files.some((f) => byHash.has(f.hash))
      );
    })
    .sort((a, b) => {
      if (key === "recent" || sort === "read")
        return (b.last?.lastRead || 0) - (a.last?.lastRead || 0);
      if (sort === "title") return a.p.title.localeCompare(b.p.title);
      if (sort === "year") return b.p.year.localeCompare(a.p.year);
      if (sort === "author")
        return (a.p.authors[0] || "").localeCompare(b.p.authors[0] || "");
      return b.p.added.localeCompare(a.p.added) || b.a.created - a.a.created;
    });
  const output = shown
    .filter((e) => !marked.length || marked.includes(e.a.doc))
    .map((e) => e.a);
  const title =
    sections.find((s) => s.key === key)?.name || value.split(" / ").at(-1);
  function filterBy(next: Filter) {
    setFilter(next);
    chooseStatus("");
    setQuery("");
  }
  useEffect(() => {
    if (!shown.length && active) choose(undefined);
    if (shown.length && !shown.some((e) => e.a.doc === active?.doc))
      choose(
        shown[0].a,
        key === "project" || key === "todo" || key === "used"
          ? "intents"
          : "info",
      );
  }, [active?.doc, shown[0]?.a.doc, filter, query, status]);
  function facet(
    kind: "collection" | "tag" | "project",
    name: string,
    data: [string, number][],
    Icon: typeof Tag,
  ) {
    const names = new Set(data.map(([s]) => s));
    return (
      <details open={kind !== "tag" || undefined} className="facet" key={kind}>
        <summary>
          <ChevronRight />
          {name}
          <span>{data.length}</span>
        </summary>
        {data
          .filter(([s]) =>
            s.toLowerCase().includes(facets.trim().toLowerCase()),
          )
          .map(([s, n]) => {
            const parts = kind === "collection" ? s.split(" / ") : [s];
            const nested = parts.length > 1;
            const parent = parts.slice(0, -1).join(" / ");
            if (
              nested &&
              !facets &&
              names.has(parent) &&
              parts
                .slice(1)
                .some(
                  (_, i) =>
                    !expanded.includes(parts.slice(0, i + 1).join(" / ")),
                )
            )
              return null;
            const children =
              kind === "collection" &&
              data.some(([t]) => t.startsWith(s + " / "));
            const active = key === kind && value === s;
            return (
              <div
                className={"facetLine " + (active ? "selected" : "")}
                key={s}
                style={{ paddingLeft: Math.min(56, (parts.length - 1) * 12) }}
              >
                {children && (
                  <button
                    aria-label={"展开 " + s}
                    className="expand"
                    onClick={() =>
                      expand((e) =>
                        e.includes(s) ? e.filter((x) => x !== s) : [...e, s],
                      )
                    }
                  >
                    {expanded.includes(s) ? <ChevronDown /> : <ChevronRight />}
                  </button>
                )}
                <button
                  className="navLink"
                  title={s}
                  onClick={() => {
                    filterBy({ key: kind, value: s });
                    if (children && !expanded.includes(s))
                      expand([...expanded, s]);
                  }}
                >
                  <Icon />
                  <span>{parts.at(-1)}</span>
                  <small>{n}</small>
                </button>
              </div>
            );
          })}
        {!data.length && (
          <p className="hint">
            {kind === "project" ? "填写引用意图后显示项目" : "在书目信息中添加"}
          </p>
        )}
      </details>
    );
  }
  function archiveRow(article: Article) {
    showMenu(undefined);
    reveal("");
    mark((prev) => prev.filter((id) => id !== article.doc));
    archive(article);
  }
  return (
    <>
      {menu &&
        shown.some(
          ({ a }) => a.rev === menu.article.rev && a.doc === menu.article.doc,
        ) && (
          <ContextMenu
            anchor={menu.anchor}
            title={menu.article.data.title}
            close={() => showMenu(undefined)}
          >
            <button
              role="menuitem"
              className={menu.article.data.deleted ? "" : "dangerText"}
              onClick={() => archiveRow(menu.article)}
            >
              {menu.article.data.deleted ? (
                <>
                  <Undo2 />
                  恢复文献
                </>
              ) : (
                <>
                  <Trash2 />
                  删除文献
                </>
              )}
            </button>
          </ContextMenu>
        )}
      {left && (
        <aside className="libraryNav">
          <div className="sideScroll">
            <h4>文献库</h4>
            {sections.map((s) => (
              <button
                key={s.key}
                className={"navLink " + (key === s.key ? "selected" : "")}
                onClick={() => filterBy({ key: s.key })}
              >
                <s.icon />
                <span>{s.name}</span>
                <small>{cache.stats.get(s.key) || 0}</small>
              </button>
            ))}
            <button className="navLink" onClick={evidence}>
              <TableProperties />
              <span>证据表</span>
            </button>
            {facet("project", "研究项目", cache.projects, FolderOpen)}
            <div className="facetFilter">
              <Search />
              <input
                aria-label="筛选集合或标签"
                placeholder="筛选集合与标签"
                value={facets}
                onChange={(e) => filterFacets(e.target.value)}
              />
              {facets && (
                <button onClick={() => filterFacets("")}>
                  <X />
                </button>
              )}
            </div>
            {facet("collection", "集合", cache.collections, Folder)}
            {facet("tag", "标签", cache.tags, Tag)}
          </div>
        </aside>
      )}
      <main className="shelf">
        <div className="listTop">
          <button title="切换导航" onClick={() => showLeft(!left)}>
            <PanelLeft />
          </button>
          <h1>{title}</h1>
          <span className="count">{shown.length}</span>
          <span className="spacer" />
          <button
            className="plain"
            title="导出勾选项，未勾选时导出当前列表"
            disabled={!output.length}
            onClick={() => exportRows(output)}
          >
            <Download />
            {marked.length ? "导出 " + output.length : "导出"}
          </button>
          <button className="primary" onClick={add}>
            <Plus />
            添加文献
          </button>
          <button aria-pressed={panel} title="切换详情" onClick={toggle}>
            <PanelRight />
          </button>
        </div>
        <div className="queryBar">
          <div className="search">
            <Search />
            <input
              aria-label="搜索文献"
              ref={input}
              type="text"
              value={query}
              maxLength={1024}
              placeholder="搜索题名、作者、标签、笔记或全文"
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
              }}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button onClick={() => setQuery("")}>
                <X />
              </button>
            ) : (
              <kbd>⌘ K</kbd>
            )}
          </div>
          <select
            aria-label="按阅读状态筛选"
            value={status}
            onChange={(e) => chooseStatus(e.target.value)}
          >
            <option value="">全部状态</option>
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div className="tableHead">
          <input
            type="checkbox"
            aria-label="全选"
            checked={
              !!shown.length &&
              output.length === shown.length &&
              marked.length > 0
            }
            onChange={(e) =>
              mark(e.target.checked ? shown.map((r) => r.a.doc) : [])
            }
          />
          <span>
            {marked.length ? "已选择 " + output.length + " 篇" : "题名 / 作者"}
          </span>
          <span className="spacer" />
          <ArrowDownWideNarrow />
          <select
            aria-label="排序"
            value={key === "recent" ? "read" : sort}
            disabled={key === "recent"}
            onChange={(e) => order(e.target.value)}
          >
            <option value="added">添加时间</option>
            <option value="year">发表年份</option>
            <option value="title">题名</option>
            <option value="author">作者</option>
            <option value="read">最近阅读</option>
          </select>
        </div>
        <div className="paperList" ref={list} role="list" aria-label="文献列表">
          {shown.map(({ a, p, flags, last, own, available }) => {
            const hits = p.files.flatMap((f) => byHash.get(f.hash) || []);
            return (
              <SwipeRow
                key={a.doc}
                title={p.title}
                open={revealed === a.doc && !p.deleted}
                disabled={p.deleted}
                setOpen={(v) =>
                  reveal((prev) => (v ? a.doc : prev === a.doc ? "" : prev))
                }
                remove={() => archiveRow(a)}
              >
                <div
                  className={
                    "listRow " + (active?.doc === a.doc ? "selected" : "")
                  }
                  onClick={() => choose(a)}
                  onContextMenu={(e) => {
                    reveal("");
                    showMenu({ anchor: menuAnchor(e), article: a });
                  }}
                  onDoubleClick={() => {
                    if (available) open(a, available.hash);
                  }}
                >
                  <input
                    type="checkbox"
                    checked={marked.includes(a.doc)}
                    aria-label={"选择 " + p.title}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      mark(
                        e.target.checked
                          ? [...marked, a.doc]
                          : marked.filter((id) => id !== a.doc),
                      )
                    }
                  />
                  <div className="rowText">
                    <button
                      className="rowTitle"
                      aria-haspopup="menu"
                      title={p.title}
                      onKeyDown={(e) => {
                        if (
                          e.key === "ContextMenu" ||
                          (e.key === "F10" && e.shiftKey)
                        )
                          showMenu({ anchor: menuAnchor(e), article: a });
                        if (e.key === "Enter" && available)
                          open(a, available.hash);
                      }}
                    >
                      {p.title}
                    </button>
                    {p.titleZh && p.titleZh !== p.title && (
                      <div className="rowTitleZh" title={p.titleZh}>
                        {p.titleZh}
                      </div>
                    )}
                    <div className="byline">
                      <span>
                        {p.authors
                          .slice(0, 2)
                          .map((t) => t.split(",")[0])
                          .join(", ") +
                          (p.authors.length > 2 ? " et al." : "") ||
                          "作者未录入"}
                      </span>
                      {p.year && (
                        <>
                          <b>·</b>
                          <strong>{p.year}</strong>
                        </>
                      )}
                      {p.journal && (
                        <>
                          <b>·</b>
                          <em>{p.journal}</em>
                        </>
                      )}
                    </div>
                    <div className="signals">
                      <span className={"state " + p.status}>
                        {states[p.status]}
                      </span>
                      {last && <small>第 {last.page} 页</small>}
                      {flags.includes("todo") && (
                        <span className="pending">
                          <Bookmark />
                          待引用
                        </span>
                      )}
                      {!!own.length && own.every((i) => i.data.cited) && (
                        <span className="cited">
                          <Quote />
                          已引用
                        </span>
                      )}
                      {p.tags.slice(0, 2).map((t) => (
                        <span className="tag" key={t}>
                          {t}
                        </span>
                      ))}
                      {p.files.some((f) => !f.hash) ? (
                        <small>来源缺件</small>
                      ) : (
                        !available && <small>无本地 PDF</small>
                      )}
                    </div>
                    {!!hits.length && (
                      <PageHits
                        key={query}
                        hits={hits}
                        article={a}
                        open={open}
                      />
                    )}
                  </div>
                  <div className="rowButtons">
                    <button
                      title={p.starred ? "取消收藏" : "收藏"}
                      className={p.starred ? "starred" : ""}
                      onClick={(e) => {
                        e.stopPropagation();
                        void editor
                          .save([change(a, { starred: !p.starred })])
                          .catch(() => {});
                      }}
                    >
                      <Star fill={p.starred ? "currentColor" : "none"} />
                    </button>
                    {available && (
                      <button
                        className="openFile"
                        title="打开 PDF 阅读"
                        onClick={(e) => {
                          e.stopPropagation();
                          open(a, available.hash);
                        }}
                      >
                        <FileText />
                        PDF
                      </button>
                    )}
                  </div>
                </div>
              </SwipeRow>
            );
          })}
          {!shown.length && (
            <div className="empty">
              <BookOpenText />
              <h2>
                {!cache.entries.length
                  ? "从第一篇论文开始"
                  : "这里还没有匹配的文献"}
              </h2>
              <p>
                {!cache.entries.length
                  ? "拖入 PDF 或从 Zotero 导入本机副本。"
                  : "换个关键词或重置筛选条件。"}
              </p>
              <button
                className="accent"
                onClick={() => (cache.entries.length ? filterBy(all) : add())}
              >
                {cache.entries.length ? "显示全部" : "添加文献"}
              </button>
            </div>
          )}
        </div>
        <div className="listFoot">
          <span>
            {marked.length
              ? output.length + " 篇已选"
              : "共 " + shown.length + " 篇"}
          </span>
          <span>
            {query && matches.length >= 250 ? "全文显示前 250 页匹配 · " : ""}
            双击打开 PDF
          </span>
        </div>
      </main>
    </>
  );
}
