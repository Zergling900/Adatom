import { useEffect, useMemo, useState, useRef } from "react";
import {
  ChevronRight,
  ChevronDown,
  File,
  FileText,
  FileCode2,
  FileImage,
  FilePlus2,
  Files,
  BookOpen,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  Table2,
  X,
  FileType2,
  PanelLeftClose,
  Undo2,
  Check,
  TriangleAlert,
} from "lucide-react";
import { byName, fileName, parent, texFile, type Entry } from "./project";
import type { ProjectState } from "./useProject";
import type { FileActions } from "./FileActions";
import { sizeLabel } from "./ProjectData";

export function FileIcon({
  path,
  kind,
}: {
  path: string;
  kind?: Entry["kind"];
}) {
  if (texFile(path)) return <FileType2 className="texIcon" />;
  if (/\.bib$/i.test(path)) return <BookOpen className="bibIcon" />;
  if (/\.(?:csv|tsv|xlsx|dat|xy|xyz|xvg|table)$/i.test(path))
    return <Table2 className="tableIcon" />;
  if (kind === "image") return <FileImage className="imgIcon" />;
  if (kind === "pdf") return <FileText className="pdfIcon" />;
  if (/\.(?:json|jsonl|py|jl|m|r|yaml|toml|xml|ipynb)$/i.test(path))
    return <FileCode2 className="codeIcon" />;
  return kind === "other" ? <File /> : <FileText />;
}
export function ResizeHandle({
  name,
  width,
  min,
  max,
  left,
  reset,
  onSize,
}: {
  name: string;
  width: number;
  min: number;
  max: number;
  left?: boolean;
  reset?: () => void;
  onSize: (width: number) => void;
}) {
  const start = useRef<[number, number] | null>(null);
  const set = (n: number) => onSize(Math.max(min, Math.min(max, n)));
  return (
    <div
      className="railDrag"
      role="separator"
      tabIndex={0}
      aria-label={name}
      aria-orientation="vertical"
      title={"拖动调整" + name + (reset ? " · 双击均分" : "")}
      onDoubleClick={reset}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      onPointerDown={(e) => {
        e.preventDefault();
        start.current = [e.clientX, width];
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current)
          set(
            start.current[1] + (left ? 1 : -1) * (e.clientX - start.current[0]),
          );
      }}
      onPointerUp={() => {
        start.current = null;
      }}
      onLostPointerCapture={() => {
        start.current = null;
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          set(width + (e.key === "ArrowRight" ? 12 : -12) * (left ? 1 : -1));
        } else if (e.key === "Enter" && reset) {
          e.preventDefault();
          reset();
        }
      }}
    />
  );
}
type Props = {
  project: ProjectState;
  open: (name: string) => void;
  actions: FileActions;
};
export function FileTabs({ project: p, open, actions }: Props) {
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = tabs.current;
    if (!node) return;
    const reveal = () =>
      node
        .querySelector(".fileTab.selected")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    return () => observer.disconnect();
  }, [p.active]);
  if (!p.tabs.length) return null;
  return (
    <div
      className="fileTabs"
      role="tablist"
      aria-label="已打开的项目文件"
      ref={tabs}
      onWheel={(e) => {
        if (e.deltaY && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {p.tabs.map((path, i) => {
        const e = p.entries.find((v) => v.path === path);
        const changed = p.dirty.includes(path);
        const same = p.tabs.some(
          (k) => k !== path && fileName(k) === fileName(path),
        );
        return (
          <div
            className={"fileTab" + (path === p.active ? " selected" : "")}
            key={path}
            data-file={path}
            onContextMenu={(ev) => e && actions.context(ev, e)}
            onAuxClick={(e) => {
              if (e.button === 1) p.closeTab(path);
            }}
          >
            <button
              role="tab"
              aria-selected={path === p.active}
              aria-label={path}
              tabIndex={path === p.active ? 0 : -1}
              title={path}
              aria-haspopup="menu"
              aria-keyshortcuts={
                p.folder || path !== "main.tex" ? actions.renameKey : undefined
              }
              onClick={(ev) => {
                ev.currentTarget.focus({ preventScroll: true });
                open(path);
              }}
              onKeyDown={(ev) => {
                if (e) actions.shortcut(ev, e);
                if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
                  const n =
                    (i + (ev.key === "ArrowRight" ? 1 : -1) + p.tabs.length) %
                    p.tabs.length;
                  ev.preventDefault();
                  open(p.tabs[n]);
                  tabs.current
                    ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                    [n].focus();
                }
              }}
            >
              <FileIcon path={path} kind={e?.kind} />
              <span>{fileName(path)}</span>
              {same && <small>{parent(path) || "/"}</small>}
            </button>
            <button
              className={"closeFile" + (changed ? " unsaved" : "")}
              title={changed ? "关闭标签，保留未保存的修改" : "关闭标签"}
              aria-label={"关闭 " + path}
              onClick={() => p.closeTab(path)}
            >
              <X />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function tree(entries: Entry[], fold: Set<string>, query: string) {
  const q = query.trim().toLowerCase();
  if (q)
    return entries
      .filter((e) => e.kind !== "dir" && e.path.toLowerCase().includes(q))
      .map((e) => ({ e, level: 0 }));
  const children = new Map<string, Entry[]>();
  for (const e of entries) {
    const dir = parent(e.path);
    if (!children.has(dir)) children.set(dir, []);
    children.get(dir)!.push(e);
  }
  const visible: { e: Entry; level: number }[] = [];
  function descend(dir: string, level: number) {
    const list = children.get(dir) || [];
    list.sort(
      (a, b) =>
        Number(b.kind === "dir") - Number(a.kind === "dir") ||
        byName(a.path, b.path),
    );
    for (const e of list) {
      visible.push({ e, level });
      if (e.kind === "dir" && !fold.has(e.path))
        descend(e.path + "/", level + 1);
    }
  }
  descend("", 0);
  return visible;
}
type ExplorerProps = Props & {
  add: () => void;
  refresh: () => void;
  close: () => void;
  main: (path: string) => void;
  undo: () => void;
  compare: (path: string) => void;
};
export function Explorer({
  project: p,
  actions,
  open,
  add,
  refresh,
  close,
  main,
  undo,
  compare,
}: ExplorerProps) {
  const [query, filter] = useState("");
  const [limit, more] = useState(450);
  const [fold, set] = useState<Set<string>>(
    () =>
      new Set(
        p.entries
          .filter(
            (e) =>
              e.kind === "dir" &&
              (p.folder?.lazy || e.path.includes("/")) &&
              !/\/(chapters|sections)$/i.test(e.path) &&
              !p.active.startsWith(e.path + "/"),
          )
          .map((e) => e.path),
      ),
  );
  const treeBox = useRef<HTMLDivElement>(null);
  const shown = useMemo(
    () =>
      tree(
        p.entries,
        new Set([
          ...fold,
          ...p.entries.filter((e) => e.lazy).map((e) => e.path),
        ]),
        query,
      ),
    [p.entries, fold, query],
  );
  const selected = shown.findIndex((v) => v.e.path === p.active);
  useEffect(() => {
    if (!p.active) return;
    set((prev) => {
      const next = new Set(
        [...prev].filter((n) => !p.active.startsWith(n + "/")),
      );
      return next.size === prev.size ? prev : next;
    });
  }, [p.active]);
  useEffect(() => {
    if (selected >= limit) more(selected + 5);
    treeBox.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, limit]);
  function toggle(path: string) {
    if (p.entries.find((e) => e.path === path)?.lazy) {
      set((prev) => new Set([...prev].filter((n) => n !== path)));
      void p.expand(path);
      return;
    }
    const next = new Set(fold);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    set(next);
  }
  const title = p.data?.title || "项目";
  return (
    <div className="explorer">
      <div className="explorerTitle">
        <Files />
        <b title={title}>{title}</b>
        <button title="新建项目文件" onClick={add}>
          <FilePlus2 />
        </button>
        {p.folder && (
          <button title="刷新文件夹" onClick={refresh}>
            <RefreshCw />
          </button>
        )}
      </div>
      <label className="fileSearch">
        <Search />
        <input
          type="search"
          placeholder={p.folder?.lazy ? "查找已展开的文件" : "查找文件"}
          aria-label="查找项目文件"
          value={query}
          onChange={(e) => {
            filter(e.target.value);
            more(450);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query && shown[0]) {
              open(shown[0].e.path);
              filter("");
            }
            if (e.key === "Escape") filter("");
          }}
        />
        {!query && <kbd>⌘ P</kbd>}
      </label>
      <div
        className="projectTree"
        role="tree"
        aria-label="项目文件"
        ref={treeBox}
        onKeyDown={(ev) => {
          const items = [
            ...ev.currentTarget.querySelectorAll<HTMLButtonElement>(
              "[role=treeitem]",
            ),
          ];
          const index = items.indexOf(ev.target as HTMLButtonElement);
          if (index === -1) return;
          const curr = shown[index]?.e;
          const move = (i: number) => {
            if (items[i]) {
              ev.preventDefault();
              items[i].focus();
            }
          };
          if (ev.key === "ArrowDown") move(index + 1);
          if (ev.key === "ArrowUp") move(index - 1);
          if (ev.key === "ArrowRight" && curr?.kind === "dir") {
            if (curr.lazy || fold.has(curr.path)) toggle(curr.path);
            else move(index + 1);
          }
          if (ev.key === "ArrowLeft" && curr) {
            if (curr.kind === "dir" && !curr.lazy && !fold.has(curr.path))
              toggle(curr.path);
            else
              move(
                shown.findIndex((v) => v.e.path + "/" === parent(curr.path)),
              );
          }
        }}
      >
        {shown.slice(0, limit).map(({ e, level }) => {
          const dir = e.kind === "dir",
            path = e.path,
            expanded = !e.lazy && !fold.has(path),
            primary = p.entry === path;
          const dirty = p.dirty.includes(path),
            changed = p.folder?.changed.includes(path);
          return (
            <div
              className={"treeRow" + (p.active === path ? " selected" : "")}
              key={path}
              data-file={path}
              onContextMenu={(ev) => actions.context(ev, e)}
            >
              <button
                role="treeitem"
                aria-level={level + 1}
                aria-expanded={dir ? expanded : undefined}
                aria-selected={p.active === path}
                style={{
                  paddingLeft: 10 + Math.min(level, 8) * 14 + (dir ? 0 : 17),
                }}
                title={
                  path +
                  (dir
                    ? ""
                    : p.folder
                      ? " · " +
                        sizeLabel(p.folder.buffers[path]?.size ?? e.size)
                      : "") +
                  (primary ? " · 主文件" : "")
                }
                aria-haspopup="menu"
                aria-keyshortcuts={
                  !dir && (p.folder || path !== "main.tex")
                    ? actions.renameKey
                    : undefined
                }
                onKeyDown={(ev) => actions.shortcut(ev, e)}
                onClick={(ev) => {
                  ev.currentTarget.focus({ preventScroll: true });
                  if (dir) toggle(path);
                  else open(path);
                }}
              >
                {dir ? (
                  expanded ? (
                    <>
                      <ChevronDown />
                      <FolderOpen />
                    </>
                  ) : (
                    <>
                      <ChevronRight />
                      <Folder />
                    </>
                  )
                ) : (
                  <FileIcon path={path} kind={e.kind} />
                )}
                <span>
                  {fileName(path)}
                  {query && <small>{parent(path)}</small>}
                </span>
                {dirty && <i aria-label="未保存" />}
                {primary && <em>主</em>}
              </button>
              {changed ? (
                <button
                  title="比较磁盘版本"
                  className="treeAction alert"
                  onClick={() => compare(path)}
                >
                  <TriangleAlert />
                </button>
              ) : !primary && p.folder && texFile(path) && !dir ? (
                <button
                  title="设为编译主文件"
                  className="treeAction"
                  onClick={() => main(path)}
                >
                  <Check />
                </button>
              ) : null}
            </div>
          );
        })}
        {shown.length > limit && (
          <button onClick={() => more(limit + 450)}>再显示 450 项</button>
        )}
        {!shown.length && (
          <div className="wBlank">{query ? "无匹配文件" : "文件夹为空"}</div>
        )}
      </div>
      {p.folder?.lazy && (
        <small className="explorerHint">
          按需展开目录 · 选择主文件后记住排版设置
        </small>
      )}
      {p.folder && (p.folder.limited || p.folder.skipped > 0) && (
        <small className="explorerHint">
          {p.folder.limited ? "已达 10,000 项上限。" : ""}
          {p.folder.skipped
            ? "跳过 " + p.folder.skipped + " 个链接或不可读项。"
            : ""}
        </small>
      )}
      {p.undo && (
        <button className="explorerFoot" onClick={undo}>
          <Undo2 />
          撤销{p.undo.label}
        </button>
      )}
      {p.folder ? (
        <button
          className="explorerFoot"
          title="关闭文件夹并回到库内稿件"
          onClick={close}
        >
          <PanelLeftClose />
          关闭文件夹
        </button>
      ) : (
        <small className="explorerHint">库内稿件 · 保存时保留版本</small>
      )}
    </div>
  );
}
