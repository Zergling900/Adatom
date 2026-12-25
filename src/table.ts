// Research tables are read-only. Never evaluate formula-like cells.
export type Table = {
  header: string[];
  rows: string[][];
  partial: boolean;
  ragged: number;
  offset: number;
};
const LIMIT = 12000,
  WIDTH = 120;
export function numeric(value: string | undefined) {
  const s = (value || "")
    .trim()
    .replace(/^[−]/, "-")
    .replace(/([0-9.])[dD]([+-]?\d+)$/, "$1e$2");
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}
export function stats(rows: string[][], col: number) {
  let count = 0,
    min = Infinity,
    max = -Infinity,
    mean = 0;
  for (const row of rows) {
    const n = numeric(row[col]);
    if (n === undefined) continue;
    count++;
    min = Math.min(min, n);
    max = Math.max(max, n);
    mean = mean * ((count - 1) / count) + n / count;
  }
  return count
    ? { count, min, max, mean, missing: rows.length - count }
    : undefined;
}
export function makeTable(
  raw: string[][],
  partial = false,
  headers?: boolean,
): Table | undefined {
  if (!raw.length) return;
  const count = raw
    .slice(0, LIMIT + 1)
    .reduce((n, row) => Math.max(n, row.length), 0);
  if (!count) return;
  const width = Math.min(count, WIDTH);
  const hasHeader =
    headers ??
    (raw.length > 1 && !raw[0].some((x) => numeric(x) !== undefined));
  const header = Array.from(
    { length: width },
    (_, i) => (hasHeader && raw[0][i]?.trim()) || "列 " + (i + 1),
  );
  const subset = raw.slice(Number(hasHeader), LIMIT + Number(hasHeader));
  const rows = subset.map((row) =>
    Array.from({ length: width }, (_, i) => row[i] ?? ""),
  );
  return {
    header,
    rows,
    partial: partial || raw.length > LIMIT + Number(hasHeader) || count > WIDTH,
    ragged: subset.filter((row) => row.length !== width).length,
    offset: Number(hasHeader),
  };
}
function delimited(text: string, sep: string, partial: boolean) {
  const records: string[][] = [];
  let row: string[] = [],
    s = "",
    quoted = false,
    clipped = false;
  function add() {
    if (row.length < WIDTH) row.push(s);
    else clipped = true;
    s = "";
  }
  function finish() {
    add();
    if (row.some((v) => v.trim())) records.push(row);
    row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        s += '"';
        i++;
      } else if (quoted || !s) quoted = !quoted;
      else s += c;
    } else if (c === sep && !quoted) add();
    else if (c === "\n" && !quoted) {
      finish();
      if (records.length > LIMIT) {
        clipped = i < text.length - 1 || clipped;
        break;
      }
    } else s += c;
  }
  if (!partial && !quoted && (s || row.length)) finish();
  return makeTable(records, partial || clipped || quoted);
}
function printable(v: unknown) {
  if (v == null) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
export function parseTable(
  path: string,
  input: string,
  partial = false,
): Table | undefined {
  const name = path.toLowerCase(),
    text = input.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  if (name.endsWith(".json") || name.endsWith(".jsonl")) {
    try {
      const obj = name.endsWith(".json")
        ? JSON.parse(text)
        : text
            .split("\n")
            .slice(0, partial ? -1 : undefined)
            .filter(Boolean)
            .map((s) => JSON.parse(s));
      const list = Array.isArray(obj) ? obj : obj?.records || obj?.data;
      if (!Array.isArray(list) || !list.length) return;
      if (list.every(Array.isArray))
        return makeTable(
          list
            .slice(0, LIMIT + 1)
            .map((r) => r.slice(0, WIDTH + 1).map(printable)),
          partial || list.length > LIMIT + 1,
        );
      if (!list.every((r) => r && typeof r === "object" && !Array.isArray(r)))
        return;
      const sample = list.slice(0, LIMIT),
        keys = new Set<string>();
      for (const row of sample)
        for (const key of Object.keys(row))
          if (keys.size <= WIDTH) keys.add(key);
      const names = [...keys].slice(0, WIDTH);
      return makeTable(
        [
          names,
          ...sample.map((row) =>
            names.map((k) =>
              printable(Object.hasOwn(row, k) ? row[k] : undefined),
            ),
          ),
        ],
        partial || sample.length < list.length || keys.size > WIDTH,
        true,
      );
    } catch {
      return;
    }
  }
  if (!/\.(?:tsv|csv|dat|xy|xvg|xyz|table)$/.test(name)) return;
  if (name.endsWith(".tsv")) return delimited(text, "\t", partial);
  if (name.endsWith(".csv")) {
    const line = text.split("\n", 1)[0].replace(/"(?:[^"]|"")*"/g, "");
    const sep = [",", ";", "\t"].sort(
      (a, b) => line.split(b).length - line.split(a).length,
    )[0];
    return delimited(text, sep, partial);
  }
  const lines = text.split("\n");
  if (partial) lines.pop();
  if (name.endsWith(".xyz") && /^\s*\d+\s*$/.test(lines[0])) {
    const n = Number(lines[0]);
    const data = lines
      .slice(2, Math.min(n, LIMIT) + 2)
      .filter((s) => s.trim())
      .map((s) => s.trim().split(/\s+/));
    const extra = data
      .slice(0, 8)
      .reduce((n, row) => Math.max(n, row.length - 4), 0);
    const header = [
      "元素",
      "x",
      "y",
      "z",
      ...Array.from(
        { length: Math.min(extra, WIDTH) },
        (_, i) => "属性 " + (i + 1),
      ),
    ];
    return makeTable(
      [header, ...data],
      partial ||
        n > LIMIT ||
        n > data.length ||
        lines.slice(n + 2).some((x) => x.trim()),
      true,
    );
  }
  const plain = lines.filter((s) => s.trim() && !/^\s*[#@!]/.test(s));
  if (plain[0]?.includes(","))
    return delimited(plain.join("\n") + (partial ? "\n" : ""), ",", partial);
  return makeTable(
    plain.slice(0, LIMIT + 1).map((s) => s.trim().split(/\s+/, WIDTH + 1)),
    partial || plain.length > LIMIT + 1,
  );
}
export const display = (n: number) =>
  Number.isFinite(n) ? String(+n.toPrecision(6)) : "—";
export function tableExcerpt(t: Table, from: number, to: number) {
  const lo = Math.max(1, Math.min(from, to)),
    hi = Math.min(t.rows.length, Math.max(from, to));
  const sample = t.rows.slice(lo - 1, hi);
  const visible = sample.slice(0, 80);
  return [
    "预览数据行 " +
      lo +
      "–" +
      (lo + visible.length - 1) +
      (t.partial ? "，仅部分数据" : "") +
      (visible.length < sample.length ? "，已截取前 80 行" : ""),
    JSON.stringify({ columns: t.header, rows: visible }),
  ].join("\n");
}
export function describeTable(t: Table) {
  const cols = t.header.flatMap((label, i) => {
    const s = stats(t.rows, i);
    if (!s) return [];
    return [
      label +
        " · " +
        s.count +
        " 个数值，最小 " +
        display(s.min) +
        "，最大 " +
        display(s.max) +
        "，均值 " +
        display(s.mean) +
        (s.missing ? "，未计入 " + s.missing + " 行" : ""),
    ];
  });
  return [
    (t.partial ? "预览样本" : "表内数据") +
      "共 " +
      t.rows.length +
      " 行、" +
      t.header.length +
      " 列。",
    ...cols.slice(0, 16),
    ...(t.ragged ? ["有 " + t.ragged + " 行列数不一致。"] : []),
    ...(cols.length > 16 ? ["仅列出前 16 个数值列。"] : []),
  ].join("\n");
}

export function latexTable(t: Table, from: number, to: number) {
  const escapes: Record<string, string> = {
    "\\": "\\textbackslash{}",
    "~": "\\textasciitilde{}",
    "^": "\\textasciicircum{}",
  };
  const cell = (s: string) =>
    s
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[\\~^%$#&_{}]/g, (k) => escapes[k] || "\\" + k);
  const row = (values: string[]) => values.map(cell).join(" & ") + " \\\\";
  const lo = Math.max(1, Math.min(from, to));
  return [
    "\\begin{tabular}{" + "l".repeat(t.header.length) + "}",
    "\\hline",
    row(t.header),
    "\\hline",
    ...t.rows.slice(lo - 1, Math.min(lo + 79, Math.max(from, to))).map(row),
    "\\hline",
    "\\end{tabular}",
  ].join("\n");
}
