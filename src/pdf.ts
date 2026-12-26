import { invoke } from "@tauri-apps/api/core";
import {
  getDocument,
  GlobalWorkerOptions,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { api, blank, doi } from "./model";

GlobalWorkerOptions.workerSrc = workerUrl;
export function openPDF(data: ArrayBuffer) {
  const root = new URL("/pdf/", location.href).href;
  return getDocument({
    data,
    cMapUrl: root + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: root + "standard_fonts/",
    wasmUrl: root + "wasm/",
    iccUrl: root + "iccs/",
    useSystemFonts: true,
    useWasm: false,
  });
}
export const readPDF = (hash: string) =>
  invoke<ArrayBuffer>("read_pdf", { hash });
export async function pageText(pdf: PDFDocumentProxy, n: number) {
  const page = await pdf.getPage(n);
  const text = await page.getTextContent();
  return text.items
    .map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : " ") : ""))
    .join("")
    .trim();
}
export async function extract(pdf: PDFDocumentProxy, cancel?: () => boolean) {
  const out: string[] = [];
  let bytes = 0;
  for (let n = 1; n <= pdf.numPages; n++) {
    if (cancel?.()) throw Error("已取消索引");
    const text = await pageText(pdf, n);
    bytes += new TextEncoder().encode(text).byteLength;
    if (bytes >= 32 * 1024 * 1024) throw Error("正文太长，未建索引");
    out.push(text);
  }
  return out;
}
export async function recognizePage(
  pdf: PDFDocumentProxy,
  hash: string,
  page: number,
) {
  const sheet = await pdf.getPage(page);
  const natural = sheet.getViewport({ scale: 1 });
  const side = Math.max(natural.width, natural.height);
  if (!Number.isFinite(side) || side <= 0) throw Error("PDF 页尺寸无效");
  const viewport = sheet.getViewport({ scale: Math.min(4, 2400 / side) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    await sheet.render({ viewport, canvas }).promise;
    const image = canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
    return await api<number>("recognizePage", { hash, page, image });
  } finally {
    canvas.width = canvas.height = 1;
    sheet.cleanup();
  }
}
export async function indexPDF(hash: string) {
  const task = openPDF(await readPDF(hash));
  try {
    const pages = await extract(await task.promise);
    await api("index", { hash, pages });
  } finally {
    await task.destroy();
  }
}
export interface Repair {
  rev: string;
  source: string;
}
export async function importPDF(
  file: File,
  target?: string,
  collection?: string,
  repair?: Repair,
  firstRev?: string,
) {
  if (!file.size || file.size > 256 * 1024 * 1024)
    throw Error("PDF 为空或超过 256 MiB");
  const bytes = await file.arrayBuffer();
  const task = openPDF(bytes.slice(0));
  try {
    const pdf = await task.promise;
    const info = (await pdf.getMetadata()).info as Record<string, string>;
    const first = await pageText(pdf, 1);
    const metadata = blank();
    if (!target && collection) metadata.collections = [collection];
    const title = typeof info.Title === "string" ? info.Title.trim() : "";
    metadata.title = (
      title && !/^untitled$|^microsoft word/i.test(title)
        ? title
        : file.name.replace(/\.pdf$/i, "")
    ).slice(0, 2048);
    if (info.Author)
      metadata.authors = String(info.Author)
        .slice(0, 4096)
        .split(/\s*[;；]\s*/);
    const detected = [info.doi, info.DOI, first]
      .join("\n")
      .match(/\b10\.\d{4,9}\/[-._;()/:a-zA-Z0-9]+/i);
    if (detected) metadata.doi = doi(detected[0].replace(/[.,;]+$/, ""));
    const meta = new TextEncoder().encode(
      JSON.stringify({
        name: file.name,
        metadata,
        target,
        repair,
        first_rev: firstRev,
      }),
    );
    const packet = new Uint8Array(4 + meta.length + bytes.byteLength);
    new DataView(packet.buffer).setUint32(0, meta.length, true);
    packet.set(meta, 4);
    packet.set(new Uint8Array(bytes), 4 + meta.length);
    const result = await invoke<{
      doc: string;
      hash: string;
      duplicate: boolean;
    }>("import_pdf", packet);
    let indexed = true;
    try {
      await api("index", { hash: result.hash, pages: await extract(pdf) });
    } catch {
      indexed = false;
    }
    return { ...result, indexed };
  } finally {
    await task.destroy();
  }
}
