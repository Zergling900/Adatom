import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  lastTabs,
  rememberProject,
  saveTabs,
  validTabs,
} from "./writerPosition";
import { localKey } from "./localKeys";
import type { ProjectRun } from "./projectAgent";
import { invoke } from "@tauri-apps/api/core";
import { api, err, type Article, type Manuscript } from "./model";
import { type useManuscript } from "./useManuscript";
import {
  assemble,
  byName,
  bytes,
  checkPath,
  defaultEntry,
  fileName,
  parent,
  texFile,
  validateBatch,
  type Content,
  type Entry,
  type FileEdit,
  type Listing,
} from "./project";
import type { Build } from "./writing";
import type { Attachment } from "./ProjectData";
import { PreviewCache, previewKey } from "./previewCache";

type Session = ReturnType<typeof useManuscript>;
type Buffer = Content & { base: string | null; kind?: Entry["kind"] };
type Folder = Listing & {
  buffers: Record<string, Buffer>;
  changed: string[];
  engine: Manuscript["engine"];
  project: string;
  private: boolean;
};
type Work = {
  key: string;
  folder?: Folder;
  entry: string;
  active: string;
  tabs: string[];
  jump?: { path: string; line: number };
  generation: number;
  undo?: { edits: FileEdit[]; previous: string; entry: string; label: string };
};
type Saved = { written: { path: string; etag: string }[]; error?: string };
const disk = <T>(kind: string, fields: object = {}) =>
  api<T>("workspace", { request: { kind, ...fields } });
const modified = (f: Folder) =>
  Object.keys(f.buffers).filter((p) => f.buffers[p].base !== f.buffers[p].text);
function initial(key: string): Work {
  return {
    key,
    entry: "main.tex",
    active: "main.tex",
    tabs: ["main.tex"],
    generation: 0,
  };
}
function fileContent(
  w: Work,
  m: Manuscript | undefined,
  path: string,
): string | undefined {
  if (w.folder) return w.folder.buffers[path]?.text;
  return path === "main.tex" ? m?.tex : m?.sources?.[path];
}
function entriesFor(w: Work, m?: Manuscript): Entry[] {
  if (!w.folder && !m) return [];
  const f = w.folder;
  const entries = f
    ? [...f.entries]
    : Object.keys({ "main.tex": "", ...m?.sources }).map((path): Entry => ({
        path,
        kind: "text",
        size: 0,
      }));
  const names = new Set(entries.map((e) => e.path));
  if (f)
    for (const [path, b] of Object.entries(f.buffers))
      if (!names.has(path)) {
        entries.push({ path, kind: b.kind ?? "text", size: b.size });
        names.add(path);
      }
  for (const e of [...entries]) {
    let dir = parent(e.path).slice(0, -1);
    while (dir && !names.has(dir)) {
      entries.push({ path: dir, kind: "dir", size: 0 });
      names.add(dir);
      dir = parent(dir).slice(0, -1);
    }
  }
  return entries.sort((a, b) => byName(a.path, b.path));
}
function initialManuscript(key: string, session: Session): Work {
  const base = initial(key);
  if (!session.current) return base;
  const state = validTabs(
    lastTabs("draft/" + session.current.row.doc),
    entriesFor(base, session.current.data),
  );
  return state ? { ...base, ...state } : base;
}
export function useProject(
  session: Session,
  fail: (msg: string) => void,
  resumeProject = "",
) {
  const [restoring, restore] = useState(!!resumeProject);
  const opening = useRef(false);
  const internalKey = session.current?.row.doc + "-" + session.version;
  const [work, setWork] = useState<Work>(() =>
    initialManuscript(internalKey, session),
  );
  const live = useRef(work),
    opened = useRef(0),
    saving = useRef(false);
  const current = useRef(session);
  current.current = session;
  const dirtySignal = useRef(Promise.resolve());
  const previews = useRef(new PreviewCache()).current;
  const reads = useRef(new Map<string, Promise<Content>>());
  const listingRequest = useRef(0);
  const reconciling = useRef(false);
  const visibleExcerpt = useRef<
    { path: string; read: () => Promise<Attachment> } | undefined
  >(undefined);
  const [busy, setBusy] = useState(false);
  const m = session.current?.data;
  const folder = work.folder;
  const { entry, active } = work;
  const listingKeys = folder
    ? Object.keys(folder.buffers).join("\n")
    : Object.keys(m?.sources || {}).join("\n");
  const entries = useMemo(
    () => entriesFor(work, m),
    [folder?.entries, listingKeys, !!m, work.key],
  );
  const dirty = folder
    ? modified(folder)
    : session.dirty
      ? [active || entry]
      : [];
  const data: Manuscript | undefined = folder
    ? {
        kind: "manuscript",
        title: folder.title,
        project: folder.project,
        template: "folder",
        engine: folder.engine,
        private: folder.private,
        tex: folder.buffers[entry]?.text || "",
      }
    : m;
  function update(next: Work) {
    const old = live.current.folder,
      f = next.folder;
    if (live.current.key !== next.key) previews.retain([]);
    live.current = next;
    setWork(next);
    if (f && !!modified(f).length !== !!(old && modified(old).length)) {
      const dirty = !!modified(f).length;
      dirtySignal.current = dirtySignal.current
        .then(() => disk<void>("dirty", { id: f.id, dirty }))
        .catch((e) => {
          if (live.current.folder?.id === f.id) fail(err(e));
        });
    }
  }
  function guard(key: string) {
    if (key !== live.current.key) throw Error("已切换项目，本次操作已取消");
  }
  useLayoutEffect(() => {
    if (!live.current.folder && live.current.key !== internalKey) {
      opened.current++;
      update(initialManuscript(internalKey, session));
    }
  }, [internalKey]);
  const scope = folder
    ? folder.projectKey
      ? "project/" + folder.projectKey
      : ""
    : "draft/" + (session.current?.row.doc || "library");
  useEffect(() => {
    if (
      restoring ||
      opening.current ||
      !scope ||
      (!folder && (!session.current || work.key !== internalKey))
    )
      return;
    saveTabs(scope, active, work.tabs);
  }, [restoring, scope, active, work.tabs, work.key, internalKey, !!folder]);
  const get = (path: string) =>
    fileContent(live.current, current.current.snapshot(), path);
  const files = () =>
    live.current === work
      ? entries
      : entriesFor(live.current, current.current.snapshot());
  const meta = (path: string) => files().find((e) => e.path === path);
  async function read(path: string): Promise<Content> {
    const w = live.current,
      f = w.folder;
    if (!f) {
      const text = get(path);
      if (text === undefined) throw Error("未找到文件 · " + path);
      return { text, size: bytes(text), truncated: false };
    }
    if (Object.hasOwn(f.buffers, path)) return f.buffers[path];
    const record = f.entries.find((e) => e.path === path);
    if (!record || !["text", "data"].includes(record.kind))
      throw Error("请选择项目内的文本或数据文件");
    const token = w.key + "\n" + path + "\n" + record.stamp;
    let pending = reads.current.get(token);
    if (!pending) {
      pending = disk<Content>("read", { id: f.id, path }).finally(() =>
        reads.current.delete(token),
      );
      reads.current.set(token, pending);
    }
    const result = await pending;
    guard(w.key);
    const now = live.current,
      nowFolder = now.folder!;
    if (nowFolder.buffers[path]) return nowFolder.buffers[path];
    if (
      !nowFolder.entries.some(
        (e) => e.path === path && e.stamp === record.stamp,
      )
    )
      throw Error("文件列表已变化，请重试");
    const value = { ...result, kind: record.kind, base: result.text };
    update({
      ...now,
      folder: {
        ...nowFolder,
        buffers: { ...nowFolder.buffers, [path]: value },
      },
    });
    return value;
  }
  async function binary(path: string) {
    const w = live.current;
    if (!w.folder) throw Error("请先打开项目文件夹");
    const entry = meta(path);
    if (!entry || !["pdf", "image", "sheet"].includes(entry.kind))
      throw Error("无法预览此文件");
    const result = await previews.load(entry, () =>
      invoke<ArrayBuffer>("workspace_binary", { id: w.folder!.id, path }),
    );
    guard(w.key);
    const latest = meta(path);
    if (!latest || previewKey(entry) !== previewKey(latest))
      throw Error("文件已变化，请重新打开");
    return result;
  }
  function focusTab(path: string, line?: number) {
    const w = live.current;
    update({
      ...w,
      active: path,
      tabs: w.tabs.includes(path) ? w.tabs : [...w.tabs, path],
      jump: line ? { path, line } : undefined,
    });
  }
  async function open(path: string, line?: number) {
    const serial = ++opened.current,
      key = live.current.key;
    const e = meta(path);
    if (!e || e.kind === "dir") throw Error("未找到文件 · " + path);
    if (["text", "data"].includes(e.kind)) await read(path);
    if (serial !== opened.current || live.current.key !== key) return;
    focusTab(path, line);
  }
  function closeTab(path: string) {
    const w = live.current,
      idx = w.tabs.indexOf(path);
    const tabs = w.tabs.filter((name) => name !== path);
    update({
      ...w,
      tabs,
      active: w.active === path ? tabs[idx] || tabs.at(-1) || "" : w.active,
      jump: undefined,
    });
  }
  // Tabs restored at startup are metadata only. Read their text on activation.
  useEffect(() => {
    if (
      !folder ||
      restoring ||
      opening.current ||
      !active ||
      folder.buffers[active]
    )
      return;
    const kind = meta(active)?.kind;
    if (kind === "text" || kind === "data")
      void read(active).catch((e) => {
        if (live.current.key === work.key) fail(err(e));
      });
  }, [active, work.key, restoring]);
  async function copyPath(item: Entry) {
    guard(work.key);
    const f = live.current.folder;
    if (!f) return item.path;
    const address = await disk<string | null>("copyPath", {
      id: f.id,
      path: item.path,
      directory: item.kind === "dir",
    });
    guard(f.id);
    return address;
  }
  // These operations originate exclusively in the file menu. They are never
  // part of a model's edit batch or a Ctrl+S save.
  async function changeFile(item: Entry, name: string | null) {
    guard(work.key);
    const { path } = item,
      f = live.current.folder;
    if (saving.current) throw Error("请等待当前文件操作结束");
    if (item.kind === "dir" || (!f && path === "main.tex"))
      throw Error("请选择可修改的文件");
    const nextPath = name === null ? "" : checkPath(parent(path) + name, !f);
    if (name !== null) {
      if (
        !name ||
        fileName(name) !== name ||
        name.startsWith("~") ||
        name.endsWith(".app")
      )
        throw Error("请输入普通文件名，不要包含目录");
      if (nextPath === path) return;
      const key = (v: string) => v.normalize("NFC").toLowerCase();
      if (files().some((e) => e.path !== path && key(e.path) === key(nextPath)))
        throw Error("同一目录中已有这个名称，请换一个文件名");
    }
    let replacement: Entry | undefined;
    if (!f) {
      const m = current.current.snapshot();
      if (
        !m ||
        !Object.hasOwn(m.sources ?? {}, path) ||
        current.current.changed ||
        current.current.saving
      )
        throw Error("稿件已变化，请先核对当前版本");
      const sources = { ...m.sources };
      if (nextPath) sources[nextPath] = sources[path];
      delete sources[path];
      if (bytes(JSON.stringify({ ...m, sources })) > 4 * 1024 * 1024)
        throw Error("库内稿件上限为 4 MiB");
      current.current.edit({ sources });
    } else {
      const present = f.entries.find((e) => e.path === path);
      if (modified(f).includes(path))
        throw Error("这个文件有未保存的修改，请先保存再操作");
      if (
        !item.stamp ||
        !present ||
        present.stamp !== item.stamp ||
        present.size !== item.size ||
        f.changed.includes(path)
      )
        throw Error("文件已变化，请刷新并核对磁盘版本");
      const fields = {
        id: f.id,
        path,
        expected: {
          size: item.size,
          stamp: item.stamp,
          etag: f.buffers[path]?.etag,
        },
      };
      listingRequest.current++;
      saving.current = true;
      setBusy(true);
      try {
        if (name === null) await disk("trash", fields);
        else replacement = await disk<Entry>("rename", { ...fields, name });
        guard(f.id);
      } catch (e) {
        await refresh().catch(() => {});
        throw e;
      } finally {
        saving.current = false;
        setBusy(false);
      }
    }
    opened.current++;
    listingRequest.current++;
    const w = live.current,
      now = w.folder;
    const reopen = !!replacement && replacement.kind !== item.kind;
    const tabs = w.tabs.flatMap((p) =>
      p !== path ? [p] : nextPath && !reopen ? [nextPath] : [],
    );
    const next: Work = {
      ...w,
      tabs,
      active:
        w.active !== path
          ? w.active
          : nextPath && !reopen
            ? nextPath
            : (tabs[w.tabs.indexOf(path)] ?? tabs.at(-1) ?? ""),
      entry: w.entry !== path ? w.entry : texFile(nextPath) ? nextPath : "",
      // Path changes already remount the affected tab. Do not reset another
      // file's cursor, scroll position or unrelated pending edit batch.
      undo:
        w.undo?.entry === path ||
        w.undo?.edits.some((edit) => edit.path === path)
          ? undefined
          : w.undo,
      jump: undefined,
    };
    if (now) {
      const buffers = { ...now.buffers };
      if (nextPath && !reopen && Object.hasOwn(buffers, path))
        buffers[nextPath] = buffers[path];
      delete buffers[path];
      const entries = now.entries.filter((e) => e.path !== path);
      if (replacement) entries.push(replacement);
      previews.retain(entries);
      next.folder = {
        ...now,
        entries,
        buffers,
        changed: now.changed.filter((p) => p !== path),
      };
      if (now.projectKey && w.entry === path && !next.entry) {
        try {
          localStorage.removeItem(localKey("project-main/" + now.projectKey));
        } catch {
          /* Only a local hint. */
        }
      }
    }
    update(next);
    if (reopen && w.active === path)
      await open(nextPath).catch((e) =>
        fail("已重命名，重新打开失败 · " + err(e)),
      );
  }
  async function selectEntry(path: string, engine?: Manuscript["engine"]) {
    if (!live.current.folder || !texFile(path))
      throw Error("请选择 TeX 主文件");
    const key = live.current.key;
    const { text, truncated } = await read(path);
    guard(key);
    if (truncated) throw Error("主文件过大，无法排版");
    const w = live.current;
    update({
      ...w,
      entry: path,
      folder: {
        ...w.folder!,
        engine:
          engine ??
          (/\\(?:documentclass|usepackage)(?:\[[^\]]*\])?\{(?:ctex|fontspec|xeCJK)/i.test(
            text,
          )
            ? "xelatex"
            : w.folder!.engine),
      },
    });
    await open(path);
  }
  async function openFolder() {
    if (live.current.folder || opening.current)
      throw Error("请先关闭当前文件夹");
    await current.current.flush();
    const listing = await disk<Listing | null>("open");
    if (!listing) return false;
    await loadFolder(listing);
    return true;
  }
  useEffect(() => {
    if (!resumeProject || opening.current) return;
    opening.current = true;
    void (async () => {
      const listing = await disk<Listing | null>("resume", {
        key: resumeProject,
      });
      if (!listing || listing.projectKey !== resumeProject)
        throw Error("上次目录不可用");
      await loadFolder(listing);
    })()
      .catch((e) => fail("未能恢复上次项目，请重新选择「打开项目」。" + err(e)))
      .finally(() => {
        opening.current = false;
        restore(false);
      });
  }, []);
  async function loadFolder(listing: Listing) {
    const project = listing.projectKey;
    const nav = project ? lastTabs("project/" + project) : undefined;
    if (project && nav && listing.lazy) {
      const dirs = new Set(
        [nav.active, ...nav.tabs]
          .map((path) => parent(path).slice(0, -1))
          .filter(Boolean),
      );
      for (const path of dirs) {
        if (
          !listing.lazy ||
          listing.entries.some((e) => e.path === path && !e.lazy)
        )
          continue;
        try {
          listing = await disk<Listing>("expand", { id: listing.id, path });
        } catch {
          /* Files may have been renamed while closed. */
        }
      }
    }
    let main = defaultEntry(listing.entries);
    let remembered: Manuscript["engine"] | undefined;
    if (listing.projectKey) {
      try {
        const saved = JSON.parse(
          localStorage.getItem(
            localKey("project-main/" + listing.projectKey),
          ) || "null",
        );
        if (typeof saved?.entry === "string" && texFile(saved.entry)) {
          const dir = parent(saved.entry).slice(0, -1);
          if (dir && listing.lazy)
            listing = await disk<Listing>("expand", {
              id: listing.id,
              path: dir,
            });
          if (
            listing.entries.some(
              (e) => e.path === saved.entry && e.kind === "text",
            )
          ) {
            main = saved.entry;
            if (["pdflatex", "xelatex"].includes(saved.engine))
              remembered = saved.engine;
          }
        }
      } catch {
        /* Moved or inaccessible files never prevent opening the root. */
      }
    }
    opened.current++;
    update({
      key: listing.id,
      entry: main,
      active: "",
      tabs: [],
      generation: 0,
      folder: {
        ...listing,
        buffers: {},
        project: "",
        engine: "pdflatex",
        changed: [],
        private: true,
      },
    });
    if (
      !rememberProject(listing.resumeUnavailable ? undefined : project) ||
      listing.resumeUnavailable
    )
      fail("已打开项目，但无法记住此目录。下次请重新选择。");
    const back = validTabs(nav, listing.entries);
    if (!back) {
      if (main) await selectEntry(main, remembered);
      else {
        const first = listing.entries.find(
          (e) => e.path.toLowerCase() === "readme.md",
        );
        if (first) await open(first.path);
      }
      return;
    }
    const prev = live.current;
    // Only open the active file. A cloud project may have many offline tabs.
    update({
      ...prev,
      tabs: back.tabs,
      folder: { ...prev.folder!, engine: remembered ?? prev.folder!.engine },
    });
    if (back.active) await open(back.active);
    if (main && !remembered && main === back.active) await selectEntry(main);
  }
  async function closeFolder(discard = false) {
    const f = live.current.folder;
    if (!f) return;
    if (saving.current) throw Error("请等待文件保存完毕");
    if (modified(f).length && !discard) throw Error("请先保存项目");
    await dirtySignal.current;
    await disk("close", { id: f.id });
    guard(f.id);
    opened.current++;
    rememberProject();
    update(initialManuscript(internalKey, current.current));
  }
  function changeMeta(patch: Partial<Manuscript>) {
    const w = live.current;
    if (!w.folder) {
      current.current.edit(patch);
      return;
    }
    const f = w.folder;
    update({
      ...w,
      folder: {
        ...f,
        engine: patch.engine ?? f.engine,
        project: patch.project ?? f.project,
        private: patch.private ?? f.private,
      },
    });
  }
  function edit(path: string, value: string) {
    const w = live.current;
    if (w.folder) {
      const f = w.folder,
        b = f.buffers[path];
      if (!b || b.truncated || (b.base !== null && !b.etag)) return;
      update({
        ...w,
        folder: {
          ...f,
          buffers: { ...f.buffers, [path]: { ...b, text: value } },
        },
      });
    } else {
      const s = current.current.snapshot();
      if (!s) return;
      if (path === "main.tex") current.current.edit({ tex: value });
      else if (Object.hasOwn(s.sources || {}, path))
        current.current.edit({ sources: { ...s.sources, [path]: value } });
    }
  }
  // Check every expected version before applying one undoable operation.
  function stage(
    edits: FileEdit[],
    label: string,
    focus?: string,
    main?: string,
  ) {
    const w = live.current,
      s = current.current.snapshot(),
      f = w.folder;
    if (saving.current || (!f && current.current.changed))
      throw Error("请先完成保存或解决同步冲突");
    validateBatch(edits, files(), get);
    const next = {
      ...w,
      generation: w.generation + 1,
      entry: main || w.entry,
      undo: { edits, previous: w.active, entry: w.entry, label },
    };
    if (f) {
      const buffers = { ...f.buffers };
      for (const change of edits) {
        const { path, after } = change,
          b = buffers[path];
        if (b && (b.truncated || (b.base !== null && !b.etag)))
          throw Error("此文件仅供预览 · " + path);
        buffers[path] = b
          ? { ...b, text: after }
          : { text: after, base: null, size: bytes(after), truncated: false };
      }
      next.folder = { ...f, buffers };
      if (!next.entry)
        next.entry = edits.find((e) => texFile(e.path))?.path || "";
    } else if (s) {
      const extra = { ...s.sources };
      let tex = s.tex;
      for (const e of edits)
        if (e.path === "main.tex") tex = e.after;
        else extra[e.path] = e.after;
      if (
        Object.keys(extra).length > 256 ||
        bytes(JSON.stringify({ ...s, tex, sources: extra })) > 4 * 1024 * 1024
      )
        throw Error("库内稿件上限为 4 MiB、256 个附加文件，可使用项目文件夹");
      current.current.edit({ tex, sources: extra });
    } else throw Error("请先新建稿件");
    update(next);
    opened.current++;
    focusTab(focus || edits.at(-1)!.path);
  }
  function undo() {
    const w = live.current,
      f = w.folder,
      s = current.current.snapshot(),
      last = w.undo;
    if (!last || saving.current) return;
    const lost = new Set<string>();
    for (const e of last.edits) {
      if (get(e.path) !== e.after)
        throw Error("修改后又编辑过文件，无法整体撤销。请先撤销后续编辑");
      if (e.before === null) lost.add(e.path);
    }
    const next: Work = {
      ...w,
      generation: w.generation + 1,
      undo: undefined,
      entry: last.entry,
      tabs: w.tabs.filter((p) => !lost.has(p)),
      jump: undefined,
    };
    if (f) {
      const buffers = { ...f.buffers };
      for (const e of last.edits) {
        if (e.before === null) {
          if (buffers[e.path].base !== null)
            throw Error("新建文件已保存到磁盘，无法通过撤销删除");
          delete buffers[e.path];
        } else buffers[e.path] = { ...buffers[e.path], text: e.before };
      }
      next.folder = { ...f, buffers };
    } else if (s) {
      const extra = { ...s.sources };
      let tex = s.tex;
      for (const e of last.edits)
        if (e.path === "main.tex") tex = e.before!;
        else if (e.before === null) delete extra[e.path];
        else extra[e.path] = e.before;
      current.current.edit({ tex, sources: extra });
    }
    next.active = next.tabs.includes(last.previous)
      ? last.previous
      : next.tabs.at(-1) || "";
    update(next);
  }

  useEffect(() => {
    if (
      !folder?.projectKey ||
      !entry ||
      !folder.entries.some((e) => e.path === entry)
    )
      return;
    try {
      localStorage.setItem(
        localKey("project-main/" + folder.projectKey),
        JSON.stringify({ entry, engine: folder.engine }),
      );
    } catch {
      /* Only a local hint for a manually reopened project. */
    }
  }, [folder?.projectKey, folder?.engine, entry, folder?.entries]);
  async function refresh(
    justSaved: string[] = [],
    dir?: string,
    versions?: ProjectRun["versions"],
  ) {
    if (reconciling.current && !versions) return;
    const f = live.current.folder;
    if (!f) return;
    const serial = ++listingRequest.current;
    const { drift = [], ...listing }: Listing & { drift?: string[] } = dir
      ? await disk<Listing>("expand", { id: f.id, path: dir })
      : await disk<Listing>("list", {
          id: f.id,
          ...(versions ? { versions } : {}),
        });
    guard(f.id);
    if (serial !== listingRequest.current) return;
    const w = live.current,
      now = w.folder!;
    previews.retain(listing.entries);
    const before = new Map(now.entries.map((e) => [e.path, e])),
      after = new Map(listing.entries.map((e) => [e.path, e]));
    const changed = new Set(
      now.changed.filter((p) => now.buffers[p] && !justSaved.includes(p)),
    );
    for (const path of drift) if (now.buffers[path]) changed.add(path);
    for (const [path, b] of Object.entries(now.buffers)) {
      if (justSaved.includes(path)) continue;
      const was = before.get(path),
        is = after.get(path);
      if (
        b.base === null
          ? !!is
          : !is || was?.stamp !== is.stamp || was?.size !== is.size
      )
        changed.add(path);
    }
    const tabs = w.tabs.filter((p) => now.buffers[p] || after.has(p));
    const entry =
      w.entry && (now.buffers[w.entry] || after.has(w.entry))
        ? w.entry
        : listing.lazy
          ? ""
          : defaultEntry(listing.entries);
    update({
      ...w,
      entry,
      tabs,
      active: tabs.includes(w.active) ? w.active : tabs.at(-1) || "",
      folder: { ...now, ...listing, changed: [...changed] },
    });
  }
  useEffect(() => {
    if (!folder?.id) return;
    const recheck = () => {
      if (!saving.current) void refresh().catch((e) => fail(err(e)));
    };
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [folder?.id]);
  async function compare(path: string) {
    const f = live.current.folder;
    if (!f || !f.buffers[path]) throw Error("缓存已关闭");
    const content = await disk<Content | null>("compare", { id: f.id, path });
    guard(f.id);
    return content;
  }
  function resolve(
    path: string,
    latest: Content | null,
    useDisk: boolean | "both",
    expected: string,
  ) {
    const w = live.current,
      f = w.folder;
    if (!f || saving.current || f.buffers[path]?.text !== expected)
      throw Error("文件再次改变，请重新比较");
    const original = f.buffers[path];
    const buffers = { ...f.buffers };
    const next: Work = {
      ...w,
      generation: w.generation + 1,
      jump: undefined,
      undo: undefined,
    };
    if (
      useDisk !== true &&
      ((original.base !== null && !original.etag) || original.truncated)
    )
      throw Error("只读预览不能写入项目");
    if (latest) {
      if (useDisk === false && (!latest.etag || latest.truncated))
        throw Error("只读预览不能覆盖磁盘版本");
      buffers[path] = {
        ...latest,
        kind: original.kind,
        text: useDisk ? latest.text : expected,
        base: latest.text,
      };
      if (useDisk === "both") {
        const entries = files();
        const names = new Set(
          entries.map((e) => e.path.normalize("NFC").toLowerCase()),
        );
        let copy = "";
        for (let i = 1; i <= names.size + 1; i++) {
          const name = path.replace(
            /(\.[^./]+)$/,
            "-local" + (i > 1 ? "-" + i : "") + "$1",
          );
          if (!names.has(name.normalize("NFC").toLowerCase())) {
            copy = name;
            break;
          }
        }
        validateBatch(
          [{ path: copy, before: null, after: expected }],
          entries,
          get,
        );
        buffers[copy] = {
          text: expected,
          size: bytes(expected),
          base: null,
          truncated: false,
        };
        next.tabs = [...w.tabs, copy];
        next.active = copy;
      }
    } else if (useDisk === true) {
      // The external file has disappeared. Forget the in-memory tab only.
      delete buffers[path];
      next.tabs = w.tabs.filter((p) => p !== path);
      if (w.active === path) next.active = next.tabs.at(-1) || "";
    } else {
      // A missing target is always restored via the no-clobber create path.
      buffers[path] = {
        text: expected,
        size: bytes(expected),
        base: null,
        truncated: false,
      };
    }
    next.folder = {
      ...f,
      entries: latest ? f.entries : f.entries.filter((e) => e.path !== path),
      buffers,
      changed: f.changed.filter((p) => p !== path),
    };
    if (!latest && useDisk === true && w.entry === path)
      next.entry = defaultEntry(entriesFor(next));
    opened.current++;
    update(next);
  }
  // Native tools see the on-disk version. Never implicitly flush a draft or
  // take a stale buffer as permission to overwrite a newer file.
  async function startAgent(
    identity: string,
    active: string,
    entry: string,
    pins: string[],
  ): Promise<ProjectRun> {
    await dirtySignal.current;
    guard(work.key);
    const w = live.current,
      f = w.folder;
    if (!f || f.agentKey !== identity || !identity)
      throw Error("请重新确认写作项目");
    if (saving.current) throw Error("请先等待当前文件操作完成");
    if (modified(f).length)
      throw Error("有未保存的文件，请先保存再使用项目助手。");
    if (f.changed.length) throw Error("请先核对编辑器中的磁盘更改。");
    const versions: [string, string][] = [];
    for (const path of new Set([active, entry, ...pins, ...w.tabs])) {
      const version = f.buffers[path]?.etag;
      if (version) versions.push([path, version]);
      if (versions.length === 32) break;
    }
    saving.current = true;
    listingRequest.current++;
    setBusy(true);
    return {
      id: f.id,
      identity,
      run: crypto.randomUUID(),
      active,
      entry,
      versions,
    };
  }
  // Runs on success, error and cancellation. The CLI may have written a file
  // before a later operation failed. Reload clean buffers; preserve local
  // edits and deletions for the existing three-way conflict UI.
  async function finishAgent(run: ProjectRun) {
    try {
      guard(run.id);
      reconciling.current = true;
      await refresh([], undefined, run.versions);
      guard(run.id);
      const old = live.current.folder!;
      const incoming = new Map<string, Content>();
      for (const path of old.changed) {
        const b = old.buffers[path];
        if (!b || b.base === null || b.text !== b.base) continue;
        try {
          const value = await compare(path);
          if (value) incoming.set(path, value);
        } catch {
          /* Keep the conflict marker on offline or invalid files. */
        }
      }
      guard(run.id);
      const now = live.current,
        current = now.folder!;
      const buffers = { ...current.buffers },
        changed = new Set(current.changed);
      const edits: FileEdit[] = [];
      const fresh: string[] = [];
      for (const [path, value] of incoming) {
        const b = buffers[path];
        if (
          !b ||
          !changed.has(path) ||
          current.entries !== old.entries ||
          b.text !== b.base ||
          b.etag !== old.buffers[path]?.etag ||
          (b.etag && (!value.etag || value.truncated))
        )
          continue;
        buffers[path] = { ...value, base: value.text, kind: b.kind };
        changed.delete(path);
        if (b.text === value.text) continue;
        fresh.push(path);
        if (b.etag && value.etag)
          edits.push({ path, before: b.text, after: value.text });
      }
      const undo = edits.length
        ? {
            previous: now.active,
            entry: now.entry,
            label: "项目助手修改的已打开文件",
            edits,
          }
        : undefined;
      update({
        ...now,
        folder: { ...current, buffers, changed: [...changed] },
        generation: now.generation + Number(fresh.includes(now.active)),
        undo: undo ?? (fresh.length || changed.size ? undefined : now.undo),
      });
      return { fresh, conflicts: [...changed], undo };
    } finally {
      reconciling.current = false;
      saving.current = false;
      setBusy(false);
    }
  }

  async function save() {
    const f = live.current.folder;
    if (!f) return current.current.flush();
    if (saving.current) throw Error("正在保存项目");
    const changes = modified(f)
      .map((path) => ({
        path,
        text: f.buffers[path].text,
        etag: f.buffers[path].etag || null,
      }))
      .sort(
        (a, b) =>
          Number(a.path === live.current.entry) -
          Number(b.path === live.current.entry),
      );
    if (!changes.length) return;
    saving.current = true;
    listingRequest.current++;
    setBusy(true);
    try {
      const result = await disk<Saved>("save", { id: f.id, changes });
      guard(f.id);
      const w = live.current,
        now = w.folder!,
        buffers = { ...now.buffers };
      for (const item of result.written) {
        const change = changes.find((c) => c.path === item.path)!;
        buffers[item.path] = {
          ...buffers[item.path],
          base: change.text,
          size: bytes(change.text),
          etag: item.etag,
        };
      }
      const saved = result.written.map((v) => v.path);
      const undo = w.undo?.edits.some(
        (e) => e.before === null && saved.includes(e.path),
      )
        ? undefined
        : w.undo;
      update({ ...w, undo, folder: { ...now, buffers } });
      await refresh(saved);
      if (result.error)
        throw Error("已保存 " + saved.length + " 个文件。" + result.error);
      await dirtySignal.current;
    } catch (e) {
      if (live.current.key === f.id) await refresh().catch(() => {});
      throw e;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  async function bundle(papers: Article[]) {
    const w = live.current;
    const engine =
      w.folder?.engine || current.current.snapshot()?.engine || "pdflatex";
    const result = await assemble(
      {
        entry: w.entry,
        engine,
        entries: files(),
        id: w.folder?.id,
        loadParent: w.folder?.lazy
          ? async (dir) => {
              guard(w.key);
              if (
                files().some(
                  (e) =>
                    e.lazy && (dir === e.path || dir.startsWith(e.path + "/")),
                )
              ) {
                await refresh([], dir);
                guard(w.key);
              }
              return files();
            }
          : undefined,
        read: async (path) => {
          if (live.current.folder?.changed.includes(path))
            throw Error("磁盘版本已变化，请先比较 · " + path);
          guard(w.key);
          return read(path);
        },
      },
      papers,
    );
    guard(w.key);
    if (
      live.current.entry !== w.entry ||
      Object.entries(result.originals).some(([p, s]) => get(p) !== s)
    )
      throw Error("准备期间文件发生变化，请重试");
    return result;
  }
  function stale(build: Build) {
    if (
      !data ||
      entry !== build.map["main.tex"] ||
      data.engine !== build.project.engine
    )
      return true;
    if (
      Object.entries(build.originals).some(
        ([p, s]) => get(p) !== s || folder?.changed.includes(p),
      )
    )
      return true;
    if (folder)
      for (const { path } of Object.values(build.project.linked)) {
        if (
          (folder.entries.find((e) => e.path === path)?.stamp || "") !==
          build.stamps[path]
        )
          return true;
      }
    return false;
  }
  const selected = entries.find((e) => e.path === active);
  const editable =
    selected?.kind === "text" &&
    (!folder ||
      folder.buffers[active]?.base === null ||
      !!folder.buffers[active]?.etag) &&
    !folder?.buffers[active]?.truncated &&
    get(active) !== undefined;
  return {
    ...work,
    scope,
    restoring,
    data,
    entries,
    selected,
    dirty,
    busy,
    startAgent,
    finishAgent,
    editable,
    read,
    get,
    files,
    open,
    closeTab,
    copyPath,
    changeFile,
    selectEntry,
    openFolder,
    closeFolder,
    changeMeta,
    edit,
    stage,
    undoLast: undo,
    refresh,
    expand: (dir: string) => refresh([], dir).catch((e) => fail(err(e))),
    compare,
    resolve,
    save,
    bundle,
    stale,
    previews,
    visibleExcerpt,
    binary,
    currentKey: () => live.current.key,
    guard,
    activePath: () => live.current.active,
    buffer: folder?.buffers[active],
    text: get(active) || "",
  };
}
export type ProjectState = ReturnType<typeof useProject>;
