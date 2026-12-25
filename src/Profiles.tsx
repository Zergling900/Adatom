import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderClock, LibraryBig, Plus } from "lucide-react";
import { api, err } from "./model";
type Profile = { id: string; name: string; current: boolean };
type Mode = "new" | "restore" | "rename";
const titles = {
  new: "新建空库",
  restore: "从备份恢复",
  rename: "重命名本机库",
};
export function Profiles({
  busy,
  work,
}: {
  busy: boolean;
  work: (v: boolean) => void;
}) {
  const [items, list] = useState<Profile[]>([]),
    [mode, choose] = useState<Mode>();
  const [name, edit] = useState(""),
    [msg, tell] = useState(""),
    [select, target] = useState<Profile>();
  useEffect(() => {
    api<Profile[]>("profiles")
      .then(list)
      .catch((e) => tell(err(e)));
  }, []);
  const current = items.find((v) => v.current);
  function begin(k: Mode) {
    choose(k);
    target(undefined);
    tell("");
    edit(
      k === "rename"
        ? current?.name || ""
        : k === "restore"
          ? "恢复的文献库"
          : "",
    );
  }
  async function apply() {
    if (!mode || busy || !name.trim()) return;
    work(true);
    tell(
      mode === "restore"
        ? "选择备份文件夹后，程序会检查文献库与每一份 PDF…"
        : "正在保存…",
    );
    try {
      if (mode === "rename") {
        await api("renameLibrary", { name });
        tell("已更新名称");
      } else {
        const id = await api<string | null>("newLibrary", {
          name,
          restore: mode === "restore",
        });
        if (!id) {
          tell("已取消选择");
          return;
        }
        tell(
          mode === "restore"
            ? "恢复与校验完成。可以切换到副本，原库保持不变。"
            : "空库已创建。",
        );
      }
      list(await api<Profile[]>("profiles"));
      choose(undefined);
    } catch (e) {
      tell(err(e));
    } finally {
      work(false);
    }
  }
  async function restart() {
    if (!select) return;
    work(true);
    try {
      await invoke("switch_library", { id: select.id });
    } catch (e) {
      tell(err(e));
      work(false);
    }
  }
  return (
    <section className="profiles">
      <div className="line">
        <LibraryBig />
        <h3>{current?.name || "本机文献库"}</h3>
        <span className="spacer" />
        <button disabled={busy} onClick={() => begin("rename")}>
          改名
        </button>
      </div>
      {items
        .filter((p) => !p.current)
        .map((p) => (
          <div className="line profileEntry" key={p.id}>
            <span>
              {p.name} · {p.id.slice(-6)}
            </span>
            <button
              className="plain"
              disabled={busy}
              onClick={() => {
                choose(undefined);
                target(p);
                tell("");
              }}
            >
              切换
            </button>
          </div>
        ))}
      <div className="line">
        <button className="plain" disabled={busy} onClick={() => begin("new")}>
          <Plus />
          新建空库
        </button>
        <button
          className="plain"
          disabled={busy}
          onClick={() => begin("restore")}
        >
          <FolderClock />
          从备份恢复
        </button>
      </div>
      {mode && (
        <div className="profilePrompt">
          <label>
            文献库名称
            <input
              maxLength={64}
              value={name}
              placeholder="输入本机显示名称"
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {mode === "restore" && (
            <small>
              只选择您信任的 Adatom
              备份文件夹。系统会创建独立副本，配对密钥与订阅许可需单独设置。
            </small>
          )}
          <div className="line">
            <button disabled={busy} onClick={() => choose(undefined)}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy || !name.trim()}
              onClick={apply}
            >
              {mode === "restore" ? "选择备份并恢复" : titles[mode]}
            </button>
          </div>
        </div>
      )}
      {select && (
        <div className="profilePrompt">
          <p>
            重新启动 Adatom 并打开「{select.name}
            」。请先保存未完成的编辑并等待正在执行的任务结束。
          </p>
          <div className="line">
            <button disabled={busy} onClick={() => target(undefined)}>
              取消
            </button>
            <button className="primary" disabled={busy} onClick={restart}>
              重新启动并切换
            </button>
          </div>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
