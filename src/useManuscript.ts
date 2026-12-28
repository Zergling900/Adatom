import { localKey } from "./localKeys";
import { useRef, useState, useEffect } from "react";
import {
  create,
  change,
  err,
  type Editor,
  type Manuscript,
  type Row,
} from "./model";

type Record = Row<Manuscript>;
type Session = { row: Record; data: Manuscript };
const key = (doc: string) => localKey("draft/" + doc);
function lastRecord(records: Record[]) {
  try {
    const saved = localStorage.getItem(localKey("last-manuscript"));
    return records.find((row) => row.doc === saved) || records[0];
  } catch {
    return records[0];
  }
}
function restore(row: Record) {
  // Only recover an unsaved draft belonging to this same document.
  try {
    const s: Session = JSON.parse(localStorage.getItem(key(row.doc)) || "null");
    if (
      s?.row.doc === row.doc &&
      s.data?.kind === "manuscript" &&
      typeof s.data.tex === "string"
    ) {
      if (JSON.stringify(s.data) === JSON.stringify(row.data)) {
        localStorage.removeItem(key(row.doc));
      } else return s;
    }
  } catch {
    /* The library is authoritative if the local cache is unavailable. */
  }
  return { row, data: row.data };
}
export function useManuscript(
  records: Record[],
  editor: Editor,
  opened = true,
) {
  const [current, set] = useState<Session | undefined>(() =>
    records.length ? restore(lastRecord(records)) : undefined,
  );
  const live = useRef(current);
  const [status, report] = useState("");
  const [autosave, automatic] = useState(() => {
    try {
      return localStorage.getItem(localKey("draft-autosave")) !== "manual";
    } catch {
      return true;
    }
  });
  function setAutosave(value: boolean) {
    automatic(value);
    try {
      localStorage.setItem(
        localKey("draft-autosave"),
        value ? "idle" : "manual",
      );
    } catch {
      /* Current session only. */
    }
  }
  const [saving, work] = useState(false);
  const pending = useRef<Promise<void> | undefined>(undefined);
  const [version, render] = useState(0);
  function open(row: Record) {
    live.current = restore(row);
    set(live.current);
    report(live.current.data !== row.data ? "已找回上次未保存的草稿" : "");
    render((x) => x + 1);
  }
  function edit(patch: Partial<Manuscript>) {
    const s = live.current;
    if (!s) return;
    const next = { row: s.row, data: { ...s.data, ...patch } };
    live.current = next;
    set(next);
    try {
      localStorage.setItem(key(s.row.doc), JSON.stringify(next));
      report("");
    } catch {
      report("本机临时空间不足，请立即保存");
    }
  }
  async function commit() {
    work(true);
    try {
      for (;;) {
        const s = live.current;
        if (!s || s.data === s.row.data) return;
        const [saved] = await editor.save([change(s.row, s.data)]);
        if (live.current?.row.doc !== s.row.doc) return;
        const next = {
          row: saved as Record,
          data:
            live.current.data === s.data
              ? (saved.data as Manuscript)
              : live.current.data,
        };
        live.current = next;
        set(next);
        try {
          if (next.data === saved.data) localStorage.removeItem(key(saved.doc));
          else localStorage.setItem(key(saved.doc), JSON.stringify(next));
        } catch {
          /* the library revision has already committed */
        }
        report("");
      }
    } catch (e) {
      report(err(e));
      throw e;
    } finally {
      work(false);
    }
  }
  async function flush() {
    if (!pending.current)
      pending.current = commit().finally(() => {
        pending.current = undefined;
      });
    await pending.current;
  }
  async function select(row: Record) {
    if (row.doc === live.current?.row.doc) return;
    await flush();
    open(row);
  }
  async function add(
    data: Manuscript,
    copy = false,
    onCreated?: (doc: string) => void,
  ) {
    if (!copy) await flush();
    const old = live.current;
    const [created] = await editor.save([create(data)]);
    if (copy && old && old === live.current)
      try {
        localStorage.removeItem(key(old.row.doc));
      } catch {
        /* no storage */
      }
    if (old !== live.current) return;
    onCreated?.(created.doc);
    open(created as Record);
  }
  const record = records.find((x) => x.doc === current?.row.doc);
  const dirty = !!current && current.row.data !== current.data;
  const changed = !!current && record?.rev !== current.row.rev;
  useEffect(() => {
    if (saving || pending.current) return;
    if (!current && records.length) open(lastRecord(records));
    else if (changed && !dirty && record) open(record);
  }, [record?.rev, dirty, saving, records.length]);
  useEffect(() => {
    if (!opened || !autosave || !dirty || saving || changed || status) return;
    const t = window.setTimeout(() => void flush().catch(() => {}), 1800);
    return () => window.clearTimeout(t);
  }, [opened, autosave, current, dirty, saving, changed, status]);
  useEffect(() => {
    if (!opened || !autosave || changed || status) return;
    const save = () => void flush().catch(() => {});
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [opened, autosave, changed, status]);
  return {
    current,
    autosave,
    setAutosave,
    edit,
    select,
    add,
    flush,
    saving,
    dirty,
    version,
    status,
    changed: changed && !saving,
    recover: (data: Manuscript) => {
      edit({ ...data, sources: data.sources || {} });
      render((x) => x + 1);
    },
    snapshot: () => live.current?.data,
  };
}
