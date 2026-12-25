// Rebuild local FTS pages with the same PDF.js version used in the desktop UI.
// Only hashes and totals go to the terminal, extracted pages stay on stdin.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const library = resolve(process.argv[2]);
const executable =
  process.env.ADATOM_CLI || resolve("target/debug/adatom-library");
const cli = (cmd, input) => {
  const result = spawnSync(executable, [cmd, library], {
    input,
    encoding: "utf8",
  });
  if (result.status !== 0)
    throw new Error(result.stderr || "Build adatom-library first");
  return result.stdout;
};
const hashes = JSON.parse(cli("objects"));
const base = resolve("node_modules/pdfjs-dist");
let pages = 0,
  empty = 0,
  failed = 0,
  imported = 0;
for (const hash of hashes) {
  let loading;
  try {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error();
    const bytes = readFileSync(
      join(library, "objects", hash.slice(0, 2), hash + ".pdf"),
    );
    if (createHash("sha256").update(bytes).digest("hex") !== hash)
      throw new Error();
    loading = getDocument({
      data: new Uint8Array(bytes),
      verbosity: 0,
      useWasm: false,
      useSystemFonts: true,
      standardFontDataUrl: join(base, "standard_fonts/"),
      cMapUrl: join(base, "cmaps/"),
      cMapPacked: true,
    });
    const document = await loading.promise;
    const texts = [];
    for (let i = 1; i <= document.numPages; i++) {
      const p = await document.getPage(i);
      const content = await p.getTextContent();
      texts.push(
        content.items
          .map((item) => item.str || "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim(),
      );
      p.cleanup();
    }
    cli("index", JSON.stringify([hash, texts]));
    pages += texts.length;
    if (texts.every((t) => !t)) empty++;
    imported++;
  } catch {
    failed++;
    console.error("Failed:", hash.slice(0, 10));
  } finally {
    await loading?.destroy();
  }
}
console.log({ imported, pages, empty, failed });
if (failed) process.exitCode = 1;
