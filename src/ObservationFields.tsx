import { Plus, Trash2 } from "lucide-react";
import { newObservation, origins } from "./observations";
import type { Observation } from "./model";

export function Observations({
  rows = [],
  change,
}: {
  rows?: Observation[];
  change: (items: Observation[]) => void;
}) {
  return (
    <div className="observationFields">
      {!!rows.length && (
        <p>
          数值按原文保留。未报告的单位或不确定度可留空。读图或推导的结果请标注来源。
        </p>
      )}
      {rows.map((row, index) => {
        function update(patch: Partial<Observation>) {
          change(rows.map((o) => (o.id === row.id ? { ...o, ...patch } : o)));
        }
        function field(
          k: Exclude<keyof Observation, "origin" | "id">,
          label: string,
          hint: string,
        ) {
          return (
            <label>
              {label}
              <input
                type="text"
                maxLength={1024}
                value={row[k]}
                placeholder={hint}
                required={k === "quantity" || k === "value"}
                onChange={(e) => update({ [k]: e.target.value })}
              />
            </label>
          );
        }
        return (
          <fieldset key={row.id}>
            <legend>数据摘录 {index + 1}</legend>
            <div className="line">
              {field("quantity", "物理量或指标", "如 扩散势垒")}
              <label>
                数值来源
                <select
                  value={row.origin}
                  onChange={(e) =>
                    update({ origin: e.target.value as Observation["origin"] })
                  }
                >
                  {Object.entries(origins).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="line">
              {field("value", "数值", "如 0.420")}
              {field("unit", "单位", "如 eV")}
              {field("uncertainty", "不确定度", "如 ±0.015 (1σ)")}
            </div>
            <div className="line">
              {field("method", "研究方法", "如 DFT / NEB")}
              {field("runId", "关联记录 ID", "实验编号或计算任务 ID")}
            </div>
            {field(
              "conditions",
              "体系与条件",
              "如 W(110)、300 K、覆盖度 0.1 ML",
            )}
            <button
              className="link"
              type="button"
              onClick={() => change(rows.filter((o) => o.id !== row.id))}
            >
              <Trash2 />
              移除此条摘录
            </button>
          </fieldset>
        );
      })}
      <button
        className="plain"
        type="button"
        disabled={rows.length >= 128}
        onClick={() => change([...rows, newObservation()])}
      >
        <Plus />
        添加数据摘录
      </button>
    </div>
  );
}
