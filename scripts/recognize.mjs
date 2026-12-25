// Offline macOS smoke test or explicit library enrichment. Do not print
// file names, IDs, text, title or keywords. Always start with a backup.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";
if (process.platform !== "darwin" || !process.argv[2])
  throw Error("Usage on macOS: node scripts/recognize.mjs LIBRARY [--save]");
const library = resolve(process.argv[2]);
const save = process.argv.includes("--save");
const cli = process.env.ADATOM_CLI || resolve("target/debug/adatom-library");
const worker =
  process.env.ADATOM_WORKER || resolve("target/debug/adatom-apple");
function run(cmd, args, input) {
  const p = spawnSync(cmd, args, {
    input: input && JSON.stringify(input),
    encoding: "utf8",
    timeout: 150000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (p.status !== 0) throw Error("Failed to run local tool");
  return p.stdout;
}
const queue = JSON.parse(run(cli, ["ocr-missing", library]));
const base = resolve("node_modules/pdfjs-dist");
let recognized = 0,
  characters = 0,
  failed = 0;
for (const [hash, pgs] of Object.entries(
  Object.groupBy(queue, (row) => row[0]),
)) {
  let task;
  try {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error();
    const data = readFileSync(
      join(library, "objects", hash.slice(0, 2), hash + ".pdf"),
    );
    if (createHash("sha256").update(data).digest("hex") !== hash) throw Error();
    task = getDocument({
      data: new Uint8Array(data),
      verbosity: 0,
      useWasm: false,
      useSystemFonts: true,
      standardFontDataUrl: join(base, "standard_fonts/"),
      cMapUrl: join(base, "cmaps/"),
      cMapPacked: true,
    });
    const pdf = await task.promise;
    for (const [, page] of pgs) {
      try {
        const p = await pdf.getPage(page);
        const natural = p.getViewport({ scale: 1 });
        const viewport = p.getViewport({
          scale: Math.min(4, 2400 / Math.max(natural.width, natural.height)),
        });
        const canvas = createCanvas(
          Math.ceil(viewport.width),
          Math.ceil(viewport.height),
        );
        await p.render({ viewport, canvas }).promise;
        const image = canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
        const { text, engine } = JSON.parse(
          run(worker, [], { op: "recognize", image }),
        );
        if (engine !== "Apple Vision" || typeof text !== "string")
          throw Error();
        if (save)
          run(cli, ["ocr-index", library], { hash, page, text, engine });
        if (text.trim()) recognized++;
        characters += text.trim().length;
        p.cleanup();
        canvas.width = canvas.height = 1;
      } catch {
        failed++;
      }
    }
  } catch {
    failed += pgs.length;
  } finally {
    await task?.destroy();
  }
}
console.log({ pages: queue.length, recognized, characters, failed, save });
if (failed) process.exitCode = 1;
