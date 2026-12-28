import { archive } from "./officeArchive.ts";

const wordNS = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const skip = new Set([
  "del",
  "moveFrom",
  "instrText",
  "delText",
  "rPr",
  "pPr",
  "drawing",
  "pict",
  "object",
  "txbxContent",
  "sectPr",
  "sdtPr",
  "sdtEndPr",
  "customXmlPr",
  "altChunk",
]);
function hiddenRun(node: Element) {
  const style = node.firstElementChild;
  if (style?.localName !== "rPr") return false;
  return Array.from(style.children).some(
    (child) =>
      ["vanish", "webHidden", "specVanish"].includes(child.localName) &&
      !["0", "false", "off"].includes(
        child.getAttributeNS(node.namespaceURI, "val") ?? "",
      ),
  );
}
// Index only visible text runs in the main document. Never follow links,
// interpret fields, run macros or include revision history and comments.
export async function wordText(data: ArrayBuffer) {
  if (!data.byteLength) throw Error("Word 文件为空，请等下载完成后重试。");
  if (data.byteLength > 32 * 1024 * 1024)
    throw Error("Word 文件超过 32 MiB，请分章节附加。");
  const xml = await archive(data, true).xml("word/document.xml");
  const root = xml.documentElement;
  const ns = root.namespaceURI;
  const body = Array.from(root.children).find(
    (c) => c.localName === "body" && c.namespaceURI === ns,
  );
  if (!ns || !wordNS.has(ns) || root.localName !== "document" || !body)
    throw Error("无法识别 Word 正文，请重新另存为 .docx。");
  const parts: string[] = [];
  let total = 0;
  function add(s: string) {
    total += s.length;
    if (total > 1_000_000) throw Error("Word 正文过长，请分章节附加。");
    parts.push(s);
  }
  // Traverse the XML iteratively. Table cells and rows are delimited even
  // when a cell contains more than one paragraph.
  const todo: [Element, boolean][] = [[body, false]];
  while (todo.length) {
    const [el, done] = todo.pop()!;
    const tag = el.localName;
    if (done) {
      if (tag === "p" || tag === "tr") add("\n");
      if (tag === "tc") {
        if (parts.at(-1) === "\n") parts.pop();
        add("\t");
      }
      continue;
    }
    if (
      el.namespaceURI !== ns ||
      skip.has(tag) ||
      (tag === "r" && hiddenRun(el))
    )
      continue;
    if (tag === "t") {
      for (const child of el.childNodes)
        if (child.nodeType === 3 || child.nodeType === 4)
          add(child.nodeValue || "");
      continue;
    }
    if (tag === "tab") {
      add("\t");
      continue;
    }
    if (tag === "br" || tag === "cr") {
      add("\n");
      continue;
    }
    if (tag === "noBreakHyphen") {
      add("‑");
      continue;
    }
    if (tag === "p" || tag === "tr" || tag === "tc") todo.push([el, true]);
    for (let c = el.lastElementChild; c; c = c.previousElementSibling)
      todo.push([c, false]);
  }
  const text = parts
    .join("")
    .replace(/\t\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  if (!text)
    throw Error(
      "没有找到可读取的 Word 文字。扫描图片或嵌入对象需要先转成文字。",
    );
  return text;
}
