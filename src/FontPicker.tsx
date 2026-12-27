import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronRight,
  Download,
  Minus,
  Plus,
  Search,
  Type,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import catalog from "./font-sources.json";
import {
  defaultFonts,
  entries,
  installFonts,
  normalized,
  previewStyle,
  prune,
  readFonts,
  register,
  type Asset,
  type Family,
  type FontEntry,
  type Preferences,
} from "./typography";
import "./typography.css";

const example = {
  ui: "春风里的研究笔记\nA quiet morning · 早朝の光",
  code: "const x = 1.024e−3\nE_total[0] = −17.5  // 轨迹",
};
const groups = ["全部", "中文", "等宽", "已添加"];
const roles = ["ui", "code"] as const;
const titles = { ui: "界面字体", code: "等宽与代码" };
function size(n: number) {
  return n < 1048576
    ? Math.round(n / 1024) + " KiB"
    : (n / 1048576).toFixed(1) + " MiB";
}
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function FontButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="ty-entry" type="button" onClick={() => setOpen(true)}>
        <Type size={17} />
        <span>字体与字号</span>
        <ChevronRight size={15} />
      </button>
      {open &&
        createPortal(
          <FontPicker close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}

export function FontPicker({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [prefs, set] = useState(defaultFonts);
  const [ready, maySave] = useState(false);
  const [families, setFamilies] = useState<Family[]>();
  const [role, select] = useState<"ui" | "code">("ui");
  const [filter, filterBy] = useState(0);
  const [sample, write] = useState(example);
  const [query, find] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState("");
  const [unavailable, warn] = useState(false);
  const [catalogue, showCatalogue] = useState(false);
  const [review, confirm] = useState<number>();
  const c = prefs[role];
  const sources = useMemo(
    () => entries(families ?? [], prefs.files),
    [families, prefs.files],
  );
  const visible = useMemo(() => {
    const term = normalized(query);
    return sources.filter(
      (f) =>
        (filter === 0 ||
          (filter === 1 ? f.han : filter === 2 ? f.mono : !!f.file)) &&
        f.search.includes(term),
    );
  }, [sources, query, filter]);
  const selected = prefs.files.find((f) => f.id === c.file);
  const total = prefs.files.reduce((n, file) => n + file.bytes, 0);
  const [min, max] = role === "ui" ? [12, 18] : [11, 22];
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    search.current?.focus();
    let live = true;
    void readFonts()
      .then((p) => {
        if (live) {
          set(p);
          maySave(true);
        }
      })
      .catch((e) => {
        if (live) fail(reason(e));
      });
    void invoke<Family[]>("font_catalog")
      .then((items) => {
        if (live) setFamilies(items);
      })
      .catch(() => {
        if (live) setFamilies([]);
      });
    return () => {
      live = false;
      dialog.close();
      prune();
      void invoke("font_discard").catch(() => {});
    };
  }, []);
  useEffect(() => {
    let live = true;
    if (ready)
      void Promise.all(roles.map((k) => register(prefs[k], prefs.files)))
        .then(() => {
          if (live) {
            prune(prefs);
            warn(false);
          }
        })
        .catch(() => {
          if (live) warn(true);
        });
    return () => {
      live = false;
    };
  }, [ready, prefs]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, filter]);
  function pick(f?: FontEntry) {
    fail("");
    set({
      ...prefs,
      [role]: { ...c, family: f?.name ?? "", file: f?.file ?? "" },
    });
  }
  function change(n: number) {
    set({ ...prefs, [role]: { ...c, size: Math.min(max, Math.max(min, n)) } });
  }
  function remove(id: string) {
    const next = { ...prefs, files: prefs.files.filter((f) => f.id !== id) };
    for (const key of roles)
      if (next[key].file === id)
        next[key] = { ...next[key], family: "", file: "" };
    set(next);
    fail("");
  }
  async function add(downloadIndex?: number) {
    fail("");
    wait(downloadIndex === undefined ? "正在读取字体…" : "正在下载并校验…");
    try {
      const file = await invoke<Asset | null>("font_stage", {
        downloadIndex: downloadIndex ?? null,
      });
      if (!file) return;
      const dup = prefs.files.some((f) => f.id === file.id);
      if (
        !dup &&
        (total + file.bytes > 128 * 1048576 || prefs.files.length >= 32)
      )
        throw Error("超过 128 MiB 或 32 个字体文件，请先移除不再使用的副本。");
      const files = dup ? prefs.files : [file, ...prefs.files];
      const next = {
        ...prefs,
        files,
        [role]: { ...c, family: file.families[0].name, file: file.id },
      };
      await register(next[role], files);
      set(next);
      filterBy(3);
      find("");
      showCatalogue(false);
      confirm(undefined);
    } catch (e) {
      fail(reason(e));
    } finally {
      wait("");
    }
  }
  async function save() {
    fail("");
    wait("正在保存…");
    try {
      await Promise.all(roles.map((k) => register(prefs[k], prefs.files)));
      const applied = await invoke<Preferences>("font_apply", { next: prefs });
      await installFonts(applied);
      close();
    } catch (e) {
      fail(reason(e));
      wait("");
    }
  }
  function cancel() {
    if (busy) return;
    if (catalogue) {
      showCatalogue(false);
      confirm(undefined);
      fail("");
    } else close();
  }
  const source = review === undefined ? undefined : catalog.sources[review];
  return (
    <dialog
      ref={ref}
      className="ty-dialog"
      aria-label="字体与字号"
      onClick={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="ty-title">
        <Type size={19} />
        <strong>字体与字号</strong>
        <button aria-label="关闭字体设置" disabled={!!busy} onClick={cancel}>
          <X size={17} />
        </button>
      </div>
      <div className="ty-body">
        <section className="ty-left">
          <label className="ty-search">
            <Search size={16} />
            <input
              aria-label="搜索字体"
              ref={search}
              value={query}
              placeholder="搜索字体或中文别名"
              onChange={(e) => find(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  visible[0]
                ) {
                  e.preventDefault();
                  pick(visible[0]);
                }
              }}
            />
          </label>
          <div className="ty-groups">
            {groups.map((g, i) => (
              <button
                key={g}
                aria-pressed={filter === i}
                onClick={() => filterBy(i)}
              >
                {g}
              </button>
            ))}
          </div>
          <div className="ty-list" ref={list} aria-label="可用字体">
            {filter === 0 && !query && (
              <button aria-pressed={!c.family} onClick={() => pick()}>
                <span>系统默认</span>
                {!c.family && <Check size={14} />}
              </button>
            )}
            {visible.map((f) => {
              const chosen = c.family === f.name && c.file === f.file;
              return (
                <button
                  key={f.file + "-" + f.name}
                  title={f.name}
                  aria-pressed={chosen}
                  onClick={() => pick(f)}
                >
                  <span
                    style={{
                      fontFamily: previewStyle(
                        { family: f.name, file: f.file, size: 14 },
                        role,
                        prefs.files,
                      ),
                    }}
                  >
                    {f.name}
                  </span>
                  {f.file && <small>本机副本</small>}
                  {chosen && <Check size={14} />}
                </button>
              );
            })}
            {!visible.length && (
              <p>
                {families === undefined
                  ? "正在读取本机字体…"
                  : filter === 3 && !query
                    ? "还没有添加字体。"
                    : "没有匹配项，可更换筛选或导入文件。"}
              </p>
            )}
          </div>
        </section>
        <section className="ty-right">
          <div className="ty-tabs">
            {roles.map((k) => (
              <button
                key={k}
                aria-pressed={role === k}
                onClick={() => select(k)}
              >
                <strong>{titles[k]}</strong>
                <small>
                  {prefs[k].family || "系统默认"} · {prefs[k].size} px
                </small>
              </button>
            ))}
          </div>
          <div className="ty-step">
            <b>字号</b>
            <button
              aria-label="缩小字号"
              disabled={c.size <= min}
              onClick={() => change(c.size - 1)}
            >
              <Minus size={14} />
            </button>
            <select
              aria-label={titles[role] + "字号"}
              value={c.size}
              onChange={(e) => change(+e.target.value)}
            >
              {Array.from({ length: max - min + 1 }, (_, i) => (
                <option key={i} value={min + i}>
                  {min + i} px
                </option>
              ))}
            </select>
            <button
              aria-label="放大字号"
              disabled={c.size >= max}
              onClick={() => change(c.size + 1)}
            >
              <Plus size={14} />
            </button>
          </div>
          <textarea
            aria-label="字体预览"
            spellCheck={false}
            value={sample[role]}
            onChange={(e) => write({ ...sample, [role]: e.target.value })}
            style={{
              fontSize: c.size + "px",
              fontFamily: previewStyle(c, role, prefs.files),
            }}
          />
          {selected && (
            <div className="ty-file">
              <span>
                {selected.families.length} 个字族 · {size(selected.bytes)}
              </span>
              <button onClick={() => remove(selected.id)}>移除本机副本</button>
            </div>
          )}
          {unavailable && (
            <p role="alert">所选副本无法显示，请更换字体或重新导入。</p>
          )}
          {catalogue ? (
            <div className="ty-sources">
              {source ? (
                <>
                  <b>
                    {source.name} · {size(source.size)}
                  </b>
                  <p>
                    从 Google Fonts 官方仓库 raw.githubusercontent.com
                    下载，许可为 SIL OFL 1.1。仅请求字体文件，通过 SHA-256
                    校验后预览。
                  </p>
                  <button disabled={!!busy} onClick={() => void add(review)}>
                    下载并预览
                  </button>
                </>
              ) : (
                catalog.sources.map((s, i) => (
                  <button key={s.hash} onClick={() => confirm(i)}>
                    <Download size={14} />
                    {s.name} · {s.usage} · {size(s.size)}
                  </button>
                ))
              )}
              <button
                disabled={!!busy}
                onClick={() => {
                  if (source) confirm(undefined);
                  else showCatalogue(false);
                  fail("");
                }}
              >
                返回
              </button>
            </div>
          ) : (
            <>
              <div className="ty-tools">
                <button disabled={!!busy || !ready} onClick={() => void add()}>
                  <Plus size={14} />
                  导入本机字体
                </button>
                <button
                  disabled={!!busy || !ready}
                  onClick={() => showCatalogue(true)}
                >
                  <Download size={14} />
                  获取字体
                </button>
              </div>
              <p>
                支持 TTF、OTF、TTC 和 OTC。每个文件最多 48
                MiB。仅在保存后更新本应用的副本，不改动原件。
              </p>
            </>
          )}
        </section>
      </div>
      {(busy || error) && (
        <div role={error ? "alert" : "status"} className="ty-status">
          {error || busy}
        </div>
      )}
      <div className="ty-footer">
        <button
          disabled={!!busy || !ready}
          onClick={() => {
            set({ ...prefs, ui: defaultFonts.ui, code: defaultFonts.code });
            fail("");
          }}
        >
          恢复默认
        </button>
        <button
          disabled={!!busy}
          onClick={() => {
            if (!busy) close();
          }}
        >
          取消
        </button>
        <button
          disabled={!!busy || !ready || unavailable || catalogue}
          className="ty-save"
          onClick={() => void save()}
        >
          保存字体
        </button>
      </div>
    </dialog>
  );
}
