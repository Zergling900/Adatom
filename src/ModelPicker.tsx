import { getPacks, modelTitle, usePacks } from "./ModelPacks";
import { useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { api, err } from "./model";
import { localKey } from "./localKeys";
import type { Provider } from "./assistantPlan";
import "./modelPicker.css";

export const names: Record<Provider, string> = {
  codex: "Codex",
  agy: "Gemini",
  claude: "Claude",
  custom: "自定义",
};
export type Choice = { model: string; effort: string };
export type Selection = { provider: Provider; choice: Choice };
type Option = { id: string; name: string; efforts: string[] };
const levels = ["low", "medium", "high", "xhigh"];
const basic: Record<Provider, Option[]> = {
  custom: [],
  codex: [
    "6.3-astra",
    "6.2-astra",
    "6.2-sol",
    "6.1-terra",
    "6.1-sol",
    "6-astra",
    "6-sol",
    "6-luna",
  ].map((id) => ({
    id: "gpt-" + id,
    name: "GPT-" + id.replace(/-[a-z]/, (s) => s.toUpperCase()),
    efforts: [
      ...levels,
      "max",
      ...(id.includes("luna") ? [] : ["ultra"]),
      ...(id === "6.3-astra" ? ["persistent"] : []),
    ],
  })),
  agy: ["Neon", "Carbon", "Helium", "Hydrogen"].map((n) => ({
    id: "gemini-" + (n === "Helium" ? "" : "4-") + n.toLowerCase(),
    name: "Gemini " + n,
    efforts: n === "Carbon" ? levels.slice(0, 3) : levels,
  })),
  claude: ["Sonnet", "Opus", "Fable", "Haiku"].map((n) => ({
    id: n.toLowerCase(),
    name: "Claude " + n,
    efforts: n === "Haiku" ? [] : [...levels, "max"],
  })),
};
const labels: Record<string, string> = {
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最高",
  ultra: "Ultra",
  persistent: "持续",
};
export const automatic: Choice = { model: "", effort: "" };
function catalog(p: Provider): Option[] {
  if (p === "custom")
    return getPacks().map((row) => ({
      id: row.id,
      name: modelTitle(row),
      efforts: [],
    }));
  try {
    const data = JSON.parse(
      localStorage.getItem(localKey("catalog/" + p)) || "null",
    );
    if (
      Array.isArray(data) &&
      data.length > 0 &&
      data.every(
        (o) =>
          typeof o.id === "string" &&
          typeof o.name === "string" &&
          Array.isArray(o.efforts),
      )
    )
      return data;
  } catch {
    /* Offline defaults remain available. */
  }
  return basic[p];
}
export function modelLabel({ provider: p, choice: c }: Selection) {
  if (p === "custom") {
    const m = getPacks().find((v) => v.id === c.model);
    return m ? modelTitle(m) : "请先导入并选择模型";
  }
  const model = c.model
    ? catalog(p).find((v) => v.id === c.model)?.name || c.model
    : names[p] + " 默认";
  return [names[p], model, c.effort]
    .filter(Boolean)
    .filter((_, i) => i !== 0 || !model.includes(names[p]))
    .join(" · ");
}
export function savedChoice(scope: string, p: Provider): Choice {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(localKey(scope + "/" + p)) || "null",
    );
    if (typeof parsed?.model === "string" && typeof parsed.effort === "string")
      return parsed;
  } catch {
    /* Do not recover permissions from preferences. */
  }
  return automatic;
}
export function rememberChoice(scope: string, selection: Selection) {
  try {
    localStorage.setItem(
      localKey(scope + "/" + selection.provider),
      JSON.stringify(selection.choice),
    );
  } catch {
    /* Session only. */
  }
}

type ModelPickerProps = {
  value: Selection;
  onChange: (v: Selection) => void;
  disabled?: boolean;
  compact?: boolean;
  singleProvider?: boolean;
  label?: string;
  refresh?: boolean;
};

export function ModelPicker(props: ModelPickerProps) {
  // An external service selector can change mid-request. Keep feedback
  // and the in-flight state scoped to the provider that requested it.
  return (
    <ProviderOptions
      key={props.singleProvider ? props.value.provider : undefined}
      {...props}
    />
  );
}

function ProviderOptions({
  value,
  onChange,
  disabled = false,
  compact = false,
  singleProvider = false,
  label = "模型",
  refresh = false,
}: ModelPickerProps) {
  const packs = usePacks();
  const [loading, setLoading] = useState(false);
  const [status, report] = useState("");
  const { provider, choice } = value;
  const choices = catalog(provider);
  const current = choices.find((o) => o.id === choice.model);
  const efforts = current?.efforts ?? [];
  const group = singleProvider
    ? [provider]
    : (Object.keys(names) as Provider[]).filter(
        (p) => p !== "custom" || packs.length || provider === "custom",
      );
  async function reload() {
    setLoading(true);
    report("");
    try {
      const options = await api<Option[]>("agentModels", { provider });
      if (!options.length) throw Error("服务没有列出可用模型");
      localStorage.setItem(
        localKey("catalog/" + provider),
        JSON.stringify(options),
      );
      report(
        names[provider] +
          " · " +
          options.length +
          " 个模型" +
          (provider === "claude" ? "别名，实际权限以订阅为准" : ""),
      );
    } catch (e) {
      report(err(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className={"modelPicker" + (compact ? " compact" : "")}>
      <label title={modelLabel(value)}>
        <select
          aria-label={label}
          disabled={disabled || loading}
          value={provider + (choice.model ? ":" + choice.model : "")}
          onChange={(e) => {
            const [p, id = ""] = e.target.value.split(":") as [
              Provider,
              string?,
            ];
            report("");
            onChange({ provider: p, choice: { model: id, effort: "" } });
          }}
        >
          {group.map((p) => (
            <optgroup
              key={p}
              label={
                p === "custom"
                  ? "已导入的模型"
                  : p === "agy"
                    ? "Gemini · Antigravity"
                    : p === "claude"
                      ? "Claude Code"
                      : "Codex · ChatGPT"
              }
            >
              <option value={p} disabled={p === "custom"}>
                {p === "custom"
                  ? packs.length
                    ? "选择具体模型"
                    : "请先导入配置"
                  : singleProvider
                    ? "默认模型"
                    : names[p]}
              </option>
              {catalog(p).map((o) => (
                <option key={o.id} value={p + ":" + o.id}>
                  {o.name}
                </option>
              ))}
              {p === provider && choice.model && !current && (
                <option value={p + ":" + choice.model}>
                  {p === "custom" ? "配置已移除" : choice.model} · 待核对
                </option>
              )}
            </optgroup>
          ))}
        </select>
        <ChevronDown />
      </label>
      <label title={current ? "思考强度" : "选择具体模型后可设置思考强度"}>
        <select
          aria-label={label + "思考强度"}
          disabled={disabled || loading || !efforts.length}
          value={choice.effort}
          onChange={(e) =>
            onChange({
              provider,
              choice: { ...choice, effort: e.target.value },
            })
          }
        >
          <option value="">{compact ? "思考" : "默认思考强度"}</option>
          {efforts.map((v) => (
            <option key={v} value={v}>
              {compact ? labels[v] || v : (labels[v] || v) + " · " + v}
            </option>
          ))}
          {!!choice.effort && !efforts.includes(choice.effort) && (
            <option value={choice.effort}>{choice.effort} · 待核对</option>
          )}
        </select>
        <ChevronDown />
      </label>
      {provider === "custom" && !compact && <small>{modelLabel(value)}</small>}
      {refresh && provider !== "custom" && (
        <button
          type="button"
          className="plain"
          title="读取所选服务的模型列表，不发送内容"
          disabled={disabled || loading}
          onClick={() => void reload()}
        >
          <RefreshCw className={loading ? "spin" : ""} />
          刷新模型
        </button>
      )}
      {status && <small role="status">{status}</small>}
    </div>
  );
}
