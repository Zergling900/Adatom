import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, useSyncExternalStore } from "react";
import { version } from "../package.json";
import "./updates.css";

type Result = { latest: string; newer: boolean; download: boolean };
type Status = {
  auto: boolean;
  busy: boolean;
  info?: Result;
  error?: string;
  at?: number;
  notify?: boolean;
};
const pref = "desktop/updates/v1";
const day = 86_400_000;
const native = () =>
  typeof window !== "undefined" &&
  "__TAURI_INTERNALS__" in window &&
  import.meta.env.VITE_ADATOM_QA !== "1";
const listeners = new Set<() => void>();
function preferences(): Status {
  try {
    const saved = JSON.parse(localStorage.getItem(pref) || "{}");
    return {
      auto: saved.auto === true,
      at: Number.isSafeInteger(saved.at) ? saved.at : undefined,
      busy: false,
    };
  } catch {
    return { auto: false, busy: false };
  }
}
let state = preferences();
function set(patch: Partial<Status>, persist = false) {
  state = { ...state, ...patch };
  if (persist) {
    try {
      localStorage.setItem(
        pref,
        JSON.stringify({ auto: state.auto, at: state.at }),
      );
    } catch {
      state = {
        ...state,
        auto: false,
        error: "无法保存更新偏好，请手动检查。",
      };
    }
  }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
function useStatus() {
  return useSyncExternalStore(subscribe, () => state);
}

export function due(auto: boolean, last: number | undefined, now: number) {
  return auto && (!last || last > now || now - last >= day);
}

async function check(automatic: boolean) {
  if (!native() || state.busy) return;
  const now = Date.now();
  if (automatic && !due(state.auto, state.at, now)) return;
  set(
    { busy: true, error: undefined, info: undefined, notify: false, at: now },
    true,
  );
  try {
    const info = await invoke<Result>("check_update");
    set({ busy: false, info, notify: automatic && state.auto && info.newer });
  } catch (e) {
    set({ busy: false, error: String(e) });
  }
}
async function open(download?: string) {
  try {
    await invoke("open_release", { download: download ?? null });
  } catch (e) {
    set({ error: String(e) });
  }
}

export function UpdateNotice() {
  const { info, auto, notify, error } = useStatus();
  useEffect(() => {
    if (!native() || !auto) return;
    const checkVisible = () => {
      if (!document.hidden) void check(true);
    };
    const timer = window.setTimeout(checkVisible, 3500);
    window.addEventListener("focus", checkVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", checkVisible);
    };
  }, [auto]);
  if (!auto || !notify || !info?.newer) return null;
  return (
    <aside className="app-update app-update-notice" role="status">
      <strong>Adatom {info.latest} 已发布</strong>
      <small>{error || "可在设置里下载。安装前请保存并完整退出。"}</small>
      <div className="app-update-actions">
        <button type="button" onClick={() => void open()}>
          查看新版
        </button>
        <button type="button" onClick={() => set({ notify: false })}>
          稍后
        </button>
      </div>
    </aside>
  );
}

export function Updates() {
  const { auto, busy, info, error, at } = useStatus();
  const [opened, mark] = useState(false);
  if (!native()) return null;
  return (
    <section className="app-update" aria-label="应用更新">
      <div className="app-update-head">
        <strong>Adatom {version}</strong>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            mark(false);
            void check(false);
          }}
        >
          {busy ? "检查中…" : "检查更新"}
        </button>
      </div>
      <label>
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => set({ auto: e.target.checked, notify: false }, true)}
        />
        每天首次打开或返回时自动检查
      </label>
      <small>连接 GitHub，不发送本地工作内容。 只检查版本，不自动安装。</small>
      <div className="app-update-results" role="status">
        {error ||
          (info
            ? info.newer
              ? "可更新到 " + info.latest
              : "没有更高的正式版本。"
            : at && !busy
              ? "上次检查 · " + new Date(at).toLocaleString()
              : null)}
      </div>
      {opened && (
        <small>
          请在浏览器中确认下载。安装前保存工作，再右键点击托盘图标选择退出。
        </small>
      )}
      <div className="app-update-actions">
        {info?.download && (
          <button
            type="button"
            onClick={() => {
              mark(true);
              void open(info.latest);
            }}
          >
            下载安装包
          </button>
        )}
        <button type="button" onClick={() => void open()}>
          GitHub 发布页 ↗
        </button>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event("desktop-before-quit"))}
        >
          退出 Adatom
        </button>
      </div>
      <small>关闭窗口后仍在后台运行。左键点击图标返回，右键选择退出。</small>
    </section>
  );
}
