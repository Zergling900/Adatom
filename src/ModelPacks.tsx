import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Plus,
  Plug,
  Trash2,
  Upload,
  Download,
  ChevronRight,
  Server,
  Globe,
  Check,
} from "lucide-react";
import "./modelPacks.css";

const types = {
  openai: "OpenAI · Chat Completions",
  responses: "OpenAI · Responses",
  anthropic: "Anthropic · Messages",
};
export type Spec = {
  name: string;
  model: string;
  protocol: keyof typeof types;
  baseUrl: string;
};
type Pack = { schema: "model-pack.v1"; models: Spec[] };
export type Installed = {
  id: string;
  spec: Spec;
  remaining: number;
  hasKey: boolean;
  local: boolean;
};
const subscribers = new Set<() => void>();
let records: Installed[] = [];
let generation = 0;
const command = <T,>(op: string, payload: Record<string, unknown> = {}) =>
  invoke<T>("pack_command", { request: { op, ...payload } });
function notify(list: Installed[]) {
  records = list;
  generation++;
  for (const cb of subscribers) cb();
}
export async function refreshPacks() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  const stamp = generation;
  const list = await command<Installed[]>("list");
  if (stamp === generation) notify(list);
}
export function usePacks() {
  return useSyncExternalStore(
    (fn) => {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
    () => records,
  );
}
export function getPacks() {
  return records;
}
export function modelTitle(m: Installed) {
  return m.spec.name + " · " + m.spec.model + " · " + m.spec.baseUrl;
}
const example: Spec = {
  name: "",
  protocol: "openai",
  baseUrl: "http://127.0.0.1:11434/v1",
  model: "",
};
export function ModelPacks({ expanded = false }: { expanded?: boolean }) {
  const rows = usePacks();
  const [active, select] = useState(""),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  const [editing, edit] = useState(false),
    [spec, setSpec] = useState(example),
    [preview, show] = useState<Pack>();
  const [key, secret] = useState(""),
    [limit, budget] = useState(0),
    [status, say] = useState(""),
    [removing, remove] = useState(false);
  const [detecting, discover] = useState(false),
    [port, listen] = useState(11434),
    [skip, omit] = useState<number[]>([]);
  const current = rows.find((r) => r.id === active);
  useEffect(() => {
    budget(current?.remaining ?? 0);
  }, [current?.id, current?.remaining]);
  function clear() {
    discover(false);
    omit([]);
    select("");
    secret("");
    remove(false);
    edit(false);
    show(undefined);
    setSpec(example);
    fail("");
    say("");
  }
  useEffect(() => {
    refreshPacks().catch((e) => fail(String(e)));
  }, []);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    say("");
    fail("");
    try {
      await task();
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
    }
  }
  const preflight = async (text: string) => {
    const value = await command<Pack>("preview", { text });
    show(value);
    edit(false);
    select("");
    secret("");
  };
  async function change(op: string, payload: Record<string, unknown>) {
    const next = await command<Installed[]>(op, payload);
    notify(next);
    return next;
  }
  return (
    <details
      className="mp"
      open={expanded || undefined}
      onToggle={(e) => {
        if (!e.currentTarget.open) clear();
      }}
    >
      <summary>
        <Plug size={16} /> 导入模型 <span>{rows.length} 个配置</span>
        <ChevronRight size={15} />
      </summary>
      <div className="mp-body">
        <p>
          支持本机服务和远程 HTTPS
          接口。配置文件只包含公开连接信息。请核对地址，密钥单独填写，只在本次启动内使用。
        </p>
        <div className="mp-bar">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              clear();
              edit(true);
            }}
          >
            <Plus />
            手动添加
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              clear();
              discover(true);
            }}
          >
            <Server />
            读取本机列表
          </button>
          <label className="mp-import">
            <Upload />
            导入 JSON
            <input
              type="file"
              disabled={busy}
              accept=".json,application/json"
              aria-label="导入模型 JSON"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                clear();
                void run(async () => {
                  if (f.size > 131072) throw Error("文件超过 128 KiB");
                  await preflight(await f.text());
                });
              }}
            />
          </label>
        </div>
        {detecting && (
          <div className="mp-edit">
            <p>
              先启动兼容 OpenAI 的服务。只读取当前端口的
              /v1/models，不带密钥或问题。请选择可以生成文字的模型。
            </p>
            <label>
              本机端口 · 127.0.0.1
              <input
                inputMode="numeric"
                type="number"
                min="1"
                max="65535"
                value={port || ""}
                onChange={(e) => listen(Number(e.target.value))}
              />
            </label>
            <div className="mp-bar">
              <button
                type="button"
                disabled={busy}
                onClick={() => listen(11434)}
              >
                Ollama · 11434
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => listen(1234)}
              >
                LM Studio · 1234
              </button>
              <button
                type="button"
                className="mp-accent"
                disabled={
                  busy || !Number.isInteger(port) || port < 1 || port > 65535
                }
                onClick={() =>
                  void run(async () => {
                    const pack = await command<Pack>("localModels", { port });
                    show(pack);
                    omit(pack.models.map((_, i) => i));
                    discover(false);
                  })
                }
              >
                读取
              </button>
              <button type="button" disabled={busy} onClick={clear}>
                取消
              </button>
            </div>
          </div>
        )}
        {editing && (
          <div className="mp-edit">
            <label>
              显示名
              <input
                placeholder="例如 我的本机模型"
                maxLength={48}
                value={spec.name}
                onChange={(e) => setSpec({ ...spec, name: e.target.value })}
              />
            </label>
            <label>
              协议
              <select
                value={spec.protocol}
                onChange={(e) =>
                  setSpec({
                    ...spec,
                    protocol: e.target.value as Spec["protocol"],
                  })
                }
              >
                {Object.entries(types).map(([id, t]) => (
                  <option key={id} value={id}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              基础地址（通常到 /v1）
              <input
                value={spec.baseUrl}
                onChange={(e) => setSpec({ ...spec, baseUrl: e.target.value })}
                spellCheck={false}
              />
            </label>
            <label>
              模型 ID
              <input
                placeholder="服务端实际使用的模型名"
                value={spec.model}
                onChange={(e) => setSpec({ ...spec, model: e.target.value })}
                spellCheck={false}
              />
            </label>
            <div className="mp-bar">
              <button
                type="button"
                className="mp-accent"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    preflight(
                      JSON.stringify({
                        schema: "model-pack.v1",
                        models: [spec],
                      }),
                    ),
                  )
                }
              >
                预览配置
              </button>
              <button type="button" onClick={clear}>
                取消
              </button>
            </div>
          </div>
        )}
        {preview && (
          <div className="mp-preview">
            <b>请核对以下 {preview.models.length} 个模型</b>
            {preview.models.map((s, i) => (
              <label key={i} className="mp-select">
                <input
                  type="checkbox"
                  aria-label={"选择 " + s.model}
                  checked={!skip.includes(i)}
                  disabled={busy}
                  onChange={(e) =>
                    omit(
                      e.target.checked
                        ? skip.filter((x) => x !== i)
                        : [...skip, i],
                    )
                  }
                />
                <span>
                  {s.name} · {types[s.protocol]}
                  <br />
                  {s.model} → <strong>{s.baseUrl}</strong>
                </span>
              </label>
            ))}
            <div className="mp-bar">
              <button
                type="button"
                className="mp-accent"
                disabled={busy || skip.length === preview.models.length}
                onClick={() =>
                  void run(async () => {
                    const next = await change("add", {
                      text: JSON.stringify({
                        ...preview,
                        models: preview.models.filter(
                          (_, i) => !skip.includes(i),
                        ),
                      }),
                    });
                    clear();
                    say(
                      "已添加 " +
                        (next.length - rows.length) +
                        " 项，跳过完全相同的配置。尚未发送问题。",
                    );
                  })
                }
              >
                确认导入
              </button>
              <button type="button" disabled={busy} onClick={clear}>
                取消
              </button>
            </div>
          </div>
        )}
        {rows.map((r) => (
          <div key={r.id}>
            <button
              type="button"
              aria-expanded={r.id === active}
              className="mp-row"
              disabled={busy}
              onClick={() => {
                clear();
                if (r.id !== active) {
                  select(r.id);
                  budget(r.remaining);
                }
              }}
            >
              {r.local ? <Server /> : <Globe />}
              <span>
                <b>{r.spec.name}</b> · {r.spec.model}
                <small>
                  {r.spec.baseUrl}　{types[r.spec.protocol]}
                </small>
              </span>
              <span>{r.local ? "本机" : r.remaining + " 次"}</span>
              <ChevronRight />
            </button>
            {current?.id === r.id && (
              <div className="mp-edit">
                <label>
                  本次密钥{r.hasKey ? " · 已设置，留空保留" : ""}
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="请勿填入地址或 JSON"
                    value={key}
                    onChange={(e) => secret(e.target.value)}
                  />
                </label>
                {!r.local && (
                  <label>
                    本次启动剩余请求数（0–100）
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={limit}
                      onChange={(e) => budget(Number(e.target.value))}
                    />
                  </label>
                )}
                <p>
                  仅在您信任此服务时使用。测试只发送要求回复 OK
                  的一句话。远程请求每次扣一次，包括测试及失败尝试。更换密钥后请先保存。
                </p>
                <div className="mp-bar">
                  <button
                    className="mp-accent"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (
                          !Number.isInteger(limit) ||
                          limit < 0 ||
                          limit > 100
                        )
                          throw Error("次数必须是 0 至 100 之间的整数");
                        await change("session", {
                          id: r.id,
                          key: key || null,
                          remaining: limit,
                        });
                        secret("");
                        say("本次会话已更新");
                      })
                    }
                  >
                    <Check />
                    保存本次设置
                  </button>
                  <button
                    disabled={busy || !!key || (!r.local && !r.remaining)}
                    type="button"
                    onClick={() =>
                      void run(async () => {
                        try {
                          await command("test", { id: r.id });
                          say("收到 OK，模型可用");
                        } finally {
                          await refreshPacks();
                          budget(
                            getPacks().find((v) => v.id === r.id)?.remaining ??
                              0,
                          );
                        }
                      })
                    }
                  >
                    测试连接
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (await command<boolean>("export", { id: r.id }))
                          say("已导出不含密钥的配置");
                      })
                    }
                  >
                    <Download />
                    导出
                  </button>
                  {r.hasKey && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await change("session", {
                            id: r.id,
                            key: "",
                            remaining: 0,
                          });
                          secret("");
                          budget(0);
                          say("已清除密钥");
                        })
                      }
                    >
                      清除密钥
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!removing) {
                        remove(true);
                        return;
                      }
                      void run(async () => {
                        await change("remove", { id: r.id });
                        clear();
                        say("已删除，关联任务需重新指定模型");
                      });
                    }}
                  >
                    <Trash2 />
                    {removing ? "再次点击确认删除" : "删除"}
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {error && <small role="alert">{error}</small>}
        {(status || busy) && (
          <small role="status">{busy ? "正在处理…" : status}</small>
        )}
      </div>
    </details>
  );
}
