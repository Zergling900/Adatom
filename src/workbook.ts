import { makeTable } from "./table.ts";

// Read only the XML members needed to display a selected sheet. No macros,
// external relationships, embedded objects, formula evaluation or disk unzip.
type Member = {
  size: number;
  method: number;
  start: number;
  length: number;
  crc: number;
};
function expect(
  ok: unknown,
  msg = "工作簿损坏或使用了不支持的 Excel 格式",
): asserts ok {
  if (!ok) throw Error(msg);
}
const decoder = new TextDecoder("utf-8", { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function archive(buffer: ArrayBuffer) {
  const view = new DataView(buffer),
    bytes = new Uint8Array(buffer);
  const u16 = (p: number) => view.getUint16(p, true),
    u32 = (p: number) => view.getUint32(p, true);
  let end = bytes.length - 22;
  while (
    end >= 0 &&
    end >= bytes.length - 65557 &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)
  )
    end--;
  expect(
    end >= 0 &&
      end >= bytes.length - 65557 &&
      u16(end + 4) === 0 &&
      u16(end + 6) === 0,
  );
  const n = u16(end + 10),
    directory = u32(end + 16);
  expect(n <= 4096 && directory + u32(end + 12) <= end);
  const members = new Map<string, Member>();
  let at = directory;
  for (let i = 0; i < n; i++) {
    expect(at + 46 <= end && u32(at) === 0x02014b50);
    const offset = u32(at + 42),
      len = u16(at + 28),
      length = u32(at + 20),
      size = u32(at + 24),
      method = u16(at + 10);
    expect(
      at + 46 + len <= end &&
        offset + 30 <= directory &&
        u32(offset) === 0x04034b50,
    );
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + len));
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    expect(
      start + length <= directory && !members.has(name) && !(u16(at + 8) & 1),
    );
    members.set(name, { length, size, method, start, crc: u32(at + 16) });
    at += 46 + len + u16(at + 30) + u16(at + 32);
  }
  async function xml(name: string) {
    const m = members.get(name);
    expect(m, "工作簿缺少必要的工作表或索引");
    expect(
      m.size <= 8 * 1024 * 1024,
      "单张工作表或共享文本超过 8 MiB，建议导出 CSV 预览",
    );
    const compressed = bytes.subarray(m.start, m.start + m.length);
    let data: Uint8Array = compressed;
    if (m.method === 8) {
      const reader = new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      data = new Uint8Array(m.size);
      let p = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          expect(p + value.length <= m.size);
          data.set(value, p);
          p += value.length;
        }
        expect(p === m.size);
      } finally {
        await reader.cancel().catch(() => {});
      }
    } else expect(m.method === 0 && m.length === m.size);
    let checksum = 0xffffffff;
    for (const b of data)
      checksum = (checksum >>> 8) ^ crcTable[(checksum ^ b) & 255];
    expect((checksum ^ 0xffffffff) >>> 0 === m.crc);
    const raw = decoder.decode(data);
    expect(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(raw));
    const doc = new DOMParser().parseFromString(raw, "application/xml");
    expect(!doc.querySelector("parsererror"));
    return doc;
  }
  return { xml, has: (path: string) => members.has(path) };
}
function elements(node: Document | Element, name: string) {
  return Array.from(node.getElementsByTagNameNS("*", name));
}
const texts = (node: Element) =>
  elements(node, "t")
    .map((t) => t.textContent || "")
    .join("");
export async function workbook(buffer: ArrayBuffer) {
  const zip = archive(buffer);
  const book = await zip.xml("xl/workbook.xml"),
    rels = await zip.xml("xl/_rels/workbook.xml.rels");
  const targets = new Map<string, string>();
  for (const rel of elements(rels, "Relationship")) {
    const id = rel.getAttribute("Id"),
      target = rel.getAttribute("Target") || "";
    if (
      !id ||
      rel.getAttribute("TargetMode") === "External" ||
      !rel.getAttribute("Type")?.endsWith("/worksheet")
    )
      continue;
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(path) && zip.has(path))
      targets.set(id, path);
  }
  const sheets = elements(book, "sheet").flatMap((s) => {
    const id =
      Array.from(s.attributes).find((a) => a.localName === "id")?.value || "";
    const path = targets.get(id);
    return path &&
      (!s.hasAttribute("state") || s.getAttribute("state") === "visible")
      ? [{ name: s.getAttribute("name") || "Sheet", path }]
      : [];
  });
  expect(sheets.length, "没有可预览的可见工作表");
  const strings = zip.has("xl/sharedStrings.xml")
    ? elements(await zip.xml("xl/sharedStrings.xml"), "si").map(texts)
    : [];
  return {
    names: sheets.map((s) => s.name),
    async read(index: number) {
      const xml = await zip.xml(sheets[index].path);
      const rows: string[][] = [];
      let partial = false,
        cached = false;
      for (const r of elements(xml, "row")) {
        if (rows.length >= 12001) {
          partial = true;
          break;
        }
        if (r.getAttribute("hidden") === "1") {
          partial = true;
          continue;
        }
        const values: string[] = [];
        for (const cell of elements(r, "c")) {
          const letters = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
          const i = letters
            ? Array.from(letters).reduce(
                (v, c) => v * 26 + c.charCodeAt(0) - 64,
                0,
              ) - 1
            : values.length;
          if (i >= 120) {
            partial = true;
            continue;
          }
          const value = elements(cell, "v")[0]?.textContent ?? "";
          if (elements(cell, "f").length) cached = true;
          const type = cell.getAttribute("t");
          values[i] =
            type === "inlineStr"
              ? texts(cell)
              : type === "s" && /^\d+$/.test(value)
                ? (strings[Number(value)] ?? "")
                : type === "b"
                  ? value === "1"
                    ? "TRUE"
                    : "FALSE"
                  : value;
        }
        if (values.some(Boolean)) rows.push(values);
      }
      const t = makeTable(rows, partial);
      expect(t, "工作表中没有可预览的单元格");
      return { table: t, cached };
    },
  };
}
