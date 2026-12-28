// Browser-selected files are capabilities. Only the chosen File can be read.
// The model never supplies a filesystem path. Never serialize the File or
// retain a handle in a transcript, persisted draft or workspace frame.
import type { Attachment } from "./ProjectData.tsx";
import { wordText } from "./wordText.ts";
import { workbook } from "./workbook.ts";

export type FileRequest = { op: "readAttachment"; path: string; part: number };
type Piece = {
  text: string;
  count: number;
  unit: "段" | "页" | "表" | "字节段";
  label?: string;
  limited?: boolean;
  binary?: boolean;
};
export type SelectedFile = {
  name: string;
  bytes: number;
  read: (part: number) => Promise<Piece>;
  initial?: Piece;
};
export type TurnFile = {
  path: string;
  selected: SelectedFile;
  seen: number[];
  last?: Piece;
};
const block = 12288;
const maxContainer = 32 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
function title(file: File) {
  const name = file.name
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .split(/[\\/]/)
    .at(-1)
    ?.trim();
  if (
    !name ||
    /\.(download|part|crdownload|tmp)$/i.test(name) ||
    /^~\$/.test(name)
  )
    throw Error("请选择已经下载或保存完成的文件。");
  if (name.length > 240) throw Error("文件名过长，请缩短后附加。");
  if (!file.size) throw Error("文件为空，或还没有下载完成。");
  if (!Number.isSafeInteger(file.size) || file.size > block * 2_000_000)
    throw Error("文件过大，请拆分后再附加。");
  return name;
}
function checkPart(part: number, count: number) {
  if (!Number.isSafeInteger(part) || part < 1 || part > count)
    throw Error("已超出所选文件范围，请检查段号、页码或工作表编号。");
}
function binaryPiece(bytes: Uint8Array, size: number, part: number): Piece {
  const count = Math.ceil(size / 256);
  checkPart(part, count);
  return {
    text: Array.from(bytes.slice(0, 256), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join(" "),
    count,
    unit: "字节段",
    binary: true,
    limited: true,
    label: "十六进制，起始字节 " + (part - 1) * 256 + "，非文档正文",
  };
}
async function readSlice(file: File, start: number, end: number) {
  const bytes = await file.slice(start, end).arrayBuffer();
  if (bytes.byteLength !== Math.min(file.size, end) - start)
    throw Error("文件已变化，请重新附加。");
  return new Uint8Array(bytes);
}
// Read only a bounded region, even for logs and scientific data with an
// unfamiliar extension. A UTF-8 code point belongs to the block containing
// its first byte. For UTF-16, retain surrogate pairs across block boundaries.
async function plain(file: File, part: number): Promise<Piece> {
  const head = await readSlice(file, 0, Math.min(256, file.size));
  const utf16 =
    head[0] === 255 && head[1] === 254
      ? "utf-16le"
      : head[0] === 254 && head[1] === 255
        ? "utf-16be"
        : undefined;
  const from = (part - 1) * block;
  const total = Math.ceil(file.size / block);
  let asBinary = !utf16 && head.some((b) => b === 0);
  if (!asBinary && part <= total) {
    const data = await readSlice(file, from, from + block + 4);
    let start = 0,
      end = Math.min(data.length, block);
    if (utf16) {
      const unit = (i: number) =>
        utf16 === "utf-16le"
          ? data[i] + (data[i + 1] << 8)
          : (data[i] << 8) + data[i + 1];
      if (part > 1 && (unit(0) & 0xfc00) === 0xdc00) start += 2;
      if (end < data.length && (unit(end - 2) & 0xfc00) === 0xd800) end += 2;
    } else {
      if (part > 1) while (start < 3 && (data[start] & 0xc0) === 0x80) start++;
      while (end < data.length && (data[end] & 0xc0) === 0x80) end++;
    }
    let text = "";
    try {
      text = (utf16 ? new TextDecoder(utf16, { fatal: true }) : decoder).decode(
        data.subarray(start, end),
      );
    } catch {
      asBinary = true;
    }
    if (!asBinary && !/[\x00-\x06\x0e-\x1a]/.test(text))
      return { text, count: total, unit: "段" };
    asBinary = true;
  }
  if (!asBinary) checkPart(part, total);
  const pos = (part - 1) * 256;
  checkPart(part, Math.ceil(file.size / 256));
  return binaryPiece(
    part === 1 ? head : await readSlice(file, pos, pos + 256),
    file.size,
    part,
  );
}

function selectedFile(file: File): SelectedFile {
  const name = title(file);
  let word: string[] | undefined;
  async function load(part: number): Promise<Piece> {
    if (/\.(doc|docm|rtf|dotx)$/i.test(name))
      throw Error("此 Word 格式请用 Word 另存为 .docx，不能直接更改扩展名。");
    if (!/\.(docx|pdf|xlsx)$/i.test(name)) return plain(file, part);
    if (file.size > maxContainer)
      throw Error("PDF 或 Office 文件超过 32 MiB，请分章节附加。");
    if (/\.docx$/i.test(name)) {
      if (!word) {
        const text = await wordText(await file.arrayBuffer());
        word = text.match(/[\s\S]{1,6000}/gu) ?? [];
      }
      checkPart(part, word.length);
      return {
        text: word[part - 1],
        count: word.length,
        unit: "段",
        label: "Word 正文",
      };
    }
    if (/\.pdf$/i.test(name)) {
      const { openPDF, pageText } = await import("./pdf");
      const job = openPDF(await file.arrayBuffer());
      try {
        const doc = await job.promise;
        checkPart(part, doc.numPages);
        const text = await pageText(doc, part);
        return {
          text: text || "此页没有可提取的文字。未执行 OCR。",
          count: doc.numPages,
          unit: "页",
          label: "PDF",
          limited: !text,
        };
      } finally {
        await job.destroy();
      }
    }
    const book = await workbook(await file.arrayBuffer());
    checkPart(part, book.names.length);
    const { table, cached } = await book.read(part - 1);
    const text = [table.header, ...table.rows.slice(0, 1000)]
      .map((row) => row.join("\t"))
      .join("\n");
    return {
      text,
      count: book.names.length,
      unit: "表",
      label:
        book.names[part - 1].slice(0, 64) + (cached ? " · 公式缓存值" : ""),
      limited: table.partial || table.rows.length > 1000,
    };
  }
  return {
    name,
    bytes: file.size,
    async read(part) {
      try {
        checkPart(part, 2_000_000);
        const piece = await load(part);
        // Prevent pathological PDF pages or very wide spreadsheets from
        // monopolising the preview. prepareInput applies the final byte budget.
        if (piece.text.length > 24000) {
          piece.text = piece.text
            .slice(0, 24000)
            .replace(/[\ud800-\udbff]$/, "");
          piece.limited = true;
        }
        return piece;
      } catch (error) {
        if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message))
          throw error;
        throw Error("读取失败，请检查格式、密码和本机下载状态，再重新附加。");
      }
    },
  };
}
function excerpt(name: string, piece: Piece): Attachment {
  const part = piece.label ? " · " + piece.label : "";
  return {
    name: name + part,
    text: piece.text,
    selectionOnly: true,
    filePart: true,
    partial: piece.count > 1 || piece.limited,
  };
}
export async function attachFile(
  file: File,
  defer = false,
): Promise<Attachment> {
  const selected = selectedFile(file);
  if (!defer) selected.initial = await selected.read(1); // Does not contact a model.
  const first = selected.initial;
  return {
    name: selected.name,
    text: first?.text || "",
    selectionOnly: true,
    localFile: selected,
  };
}
function labeled(selected: SelectedFile, piece: Piece, part: number) {
  return excerpt(
    selected.name + " · 第 " + part + "/" + piece.count + " " + piece.unit,
    piece,
  );
}
export function forTurn(clips: Attachment[]) {
  const uploads: TurnFile[] = [];
  const context: Attachment[] = [];
  for (const clip of clips) {
    const selected = clip.localFile;
    if (!selected) {
      context.push(clip);
      continue;
    }
    if (uploads.length >= 6) throw Error("每次最多附加 6 份本机文件。");
    const path =
      "attachment://" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const first = selected.initial;
    uploads.push({ path, selected, seen: first ? [1] : [], last: first });
    if (first) context.push(labeled(selected, first, 1));
  }
  return { uploads, context };
}
export function manifest(files: TurnFile[]) {
  return files.map(({ path, selected, seen, last }) => ({
    path,
    name: selected.name,
    bytes: selected.bytes,
    ...(last ? { parts: last.count, unit: last.unit, seen } : {}),
  }));
}
export async function readSelected(files: TurnFile[], requests: FileRequest[]) {
  if (!requests.length || requests.length > 3)
    throw Error("每轮最多补读三处附件。");
  const uploads = files.map((v) => ({ ...v, seen: [...v.seen] }));
  const plan = requests.map((request) => {
    const ref = uploads.find((v) => v.path === request.path);
    if (!ref) throw Error("只能读取本轮手动附加的文件。");
    if (ref.seen.includes(request.part))
      throw Error("助手请求了已提供的段落，请指定其他部分。");
    checkPart(request.part, ref.last?.count ?? 2_000_000);
    ref.seen.push(request.part);
    return { ref, part: request.part };
  });
  const extra: Attachment[] = [];
  for (const { ref, part } of plan) {
    const piece = await ref.selected.read(part);
    if (ref.last && piece.unit !== ref.last.unit)
      throw Error("文件编码或格式不一致，请核对本机文件。");
    ref.last = piece;
    extra.push(labeled(ref.selected, piece, part));
  }
  return { uploads, extra };
}
