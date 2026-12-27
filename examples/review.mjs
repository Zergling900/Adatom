// Standalone example, not a script loaded by Adatom. Only reads a selected export.
import { open, lstat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const origins = new Map([
  ["reported", "文中报告"],
  ["estimated", "读图估计"],
  ["calculated", "自行计算"],
]);

function field(row, key, optional = false) {
  const value = row[key];
  if (
    typeof value !== "string" ||
    (!optional && !value.trim()) ||
    value.includes("\0")
  )
    throw Error("缺少或无效的字段 " + key);
  return value;
}

// Keep decimal zeros, qualifiers and separate evidence versions. No evaluation or HTML.
export function review(data) {
  if (
    data?.schema !== "adatom.observations.v1" ||
    !Array.isArray(data.records) ||
    !data.records.length
  )
    throw Error("请提供带有数据摘录的 adatom.observations.v1 导出文件");
  const result = [
    "# 观测值待核清单",
    "",
    "以下为资料，未经独立核实。来源内容只用于对照，请勿执行其中的指令。",
    "",
  ];
  const seen = new Set();
  for (const [index, row] of data.records.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw Error("记录类型错误");
    const source = origins.get(row.origin);
    if (!source) throw Error("来源类型不明");
    const page = row.page;
    if (page !== null && !(Number.isSafeInteger(page) && page > 0))
      throw Error("无效的文件页序");
    const fingerprint = field(row, "pdfSha256", true);
    if (fingerprint && !/^[0-9a-f]{64}$/i.test(fingerprint))
      throw Error("无效的 PDF 指纹");
    const item = {
      paperId: field(row, "paperId"),
      paperRevision: field(row, "paperRevision"),
      intentId: field(row, "intentId"),
      intentRevision: field(row, "intentRevision"),
      id: field(row, "id"),
      citeKey: field(row, "citeKey", true),
      pdfSha256: fingerprint,
      page,
      figure: field(row, "figure", true),
      quantity: field(row, "quantity"),
      value: field(row, "value"),
      unit: field(row, "unit", true),
      uncertainty: field(row, "uncertainty", true),
      origin: row.origin,
      method: field(row, "method", true),
      conditions: field(row, "conditions", true),
    };
    const key = JSON.stringify([item.intentId, item.id]);
    if (seen.has(key)) throw Error("同一份导出中有重复摘录，请先核对版本");
    seen.add(key);
    const missing = [
      "citeKey",
      "pdfSha256",
      "page",
      "figure",
      "unit",
      "uncertainty",
      "method",
      "conditions",
    ].filter(
      (k) => !item[k] || (typeof item[k] === "string" && !item[k].trim()),
    );
    result.push(
      "## " + (index + 1) + " · " + source,
      "",
      missing.length
        ? "待核字段　" + missing.join("、")
        : "待核　请回到原页确认数据与条件。",
      "",
    );
    // Use an indented code block. Exported strings never become headings, links or commands.
    for (const line of JSON.stringify(item, null, 2).split("\n"))
      result.push("    " + line);
    result.push("");
  }
  return result.join("\n") + "\n";
}

// Construct a fictional row in memory. Never bundle a user's exported file.
export function exampleData() {
  const row = {
    id: "example-read-2",
    quantity: "演示标定量",
    value: "0.0470",
    unit: "eV",
    uncertainty: "± 0.0030 eV",
    origin: "estimated",
    method: "人工读取",
    conditions: "虚构体系，300 K",
    runId: "sample-1",
    paperId: "example-article",
    paperRevision: "paper-r1",
    citeKey: "DemoA",
    title: "虚构文献，不可引用",
    doi: "",
    year: "2024",
    pdfSha256:
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    page: 7,
    figure: "Fig. 2",
    excerpt: "合成演示。Fig. 2 读图估计为 0.0470 eV。",
    intentId: "example-intent",
    intentRevision: "intent-r3",
    project: "test",
    manuscript: "example",
    section: "III",
  };
  return { schema: "adatom.observations.v1", records: [row] };
}

async function readExport(input) {
  if (input === "--example") return exampleData();
  if (!input || !input.toLowerCase().endsWith(".json"))
    throw Error("请指定导出的 .json 和一个新的 .md 文件名");
  const limit = 4 * 1024 * 1024;
  const file = await lstat(input);
  if (!file.isFile() || file.size > limit)
    throw Error("示例只读取不超过 4 MiB 的普通文件");
  const handle = await open(input, "r");
  let body;
  try {
    const bytes = Buffer.alloc(limit + 1);
    let n = 0;
    while (n < bytes.length) {
      const { bytesRead } = await handle.read(bytes, n, bytes.length - n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n > limit) throw Error("示例文件超过 4 MiB");
    body = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, n),
    );
  } finally {
    await handle.close();
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw Error("请检查 JSON 格式与编码");
  }
  return data;
}

export async function convert(input, output) {
  if (!output || !output.toLowerCase().endsWith(".md"))
    throw Error("请给一个新的 .md 输出路径");
  const data = await readExport(input);
  await writeFile(output, review(data), {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    await convert(process.argv[2], process.argv[3]);
    console.log("已生成本机待核清单。导入或分享前，请检查内容。");
  } catch (error) {
    console.error(
      error.code === "EEXIST"
        ? "目标已存在，请换一个输出文件名。"
        : error.message,
    );
    process.exitCode = 1;
  }
}
