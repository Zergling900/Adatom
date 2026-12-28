import { makeTable } from "./table.ts";
import { archive } from "./officeArchive.ts";
function expect(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg);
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
