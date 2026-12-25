import type { Evidence } from "./evidence.ts";
import type { Observation } from "./model.ts";

// Keep the reported value verbatim. Ranges, limits, decimal zeros, units
// and uncertainty cannot be recovered from a rounded floating-point value.
export const origins = {
  reported: "文中报告",
  estimated: "读图估计",
  calculated: "自行计算",
} as const;
export function newObservation(): Observation {
  return {
    id: crypto.randomUUID(),
    quantity: "",
    value: "",
    unit: "",
    uncertainty: "",
    conditions: "",
    method: "",
    runId: "",
    origin: "reported",
  };
}
export function observationLabel(o: Observation) {
  const parts = [o.value, o.unit, o.uncertainty]
    .map((v) => v.trim())
    .filter(Boolean)
    .join(" ");
  return [
    o.quantity + " " + parts,
    origins[o.origin],
    o.method,
    o.conditions,
    o.runId,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function observations(items: Evidence[]) {
  return items.flatMap(
    ({ row, paper, hash, page, project, manuscript, section, text }) => {
      const d = row.data,
        p = paper.data;
      if (d.kind !== "intent") return [];
      return (d.observations ?? []).map((o) => ({
        id: o.id,
        quantity: o.quantity,
        value: o.value,
        unit: o.unit,
        uncertainty: o.uncertainty,
        origin: o.origin,
        method: o.method,
        conditions: o.conditions,
        runId: o.runId,
        paperId: paper.doc,
        paperRevision: paper.rev,
        citeKey: p.citeKey,
        title: p.title,
        doi: p.doi,
        year: p.year,
        pdfSha256: hash || "",
        page: page ?? null,
        figure: d.figure,
        excerpt: text,
        intentId: row.doc,
        intentRevision: row.rev,
        project,
        manuscript,
        section,
      }));
    },
  );
}
export function observationJSON(items: Evidence[]) {
  return (
    JSON.stringify(
      { schema: "adatom.observations.v1", records: observations(items) },
      null,
      2,
    ) + "\n"
  );
}
function csvCell(value: unknown) {
  const text = String(value ?? "");
  // Avoid formula execution in spreadsheet readers, including leading whitespace.
  const dangerous =
    /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(text) &&
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text);
  return '"' + (dangerous ? "'" : "") + text.replaceAll('"', '""') + '"';
}
export function observationCSV(items: Evidence[]) {
  const data = observations(items);
  if (!data.length) throw Error("选择中还没有数据摘录");
  const headers = Object.keys(data[0]) as (keyof (typeof data)[number])[];
  return (
    "\ufeff" +
    [
      headers.join(","),
      ...data.map((row) => headers.map((k) => csvCell(row[k])).join(",")),
    ].join("\r\n") +
    "\r\n"
  );
}
