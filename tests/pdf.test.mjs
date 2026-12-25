import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { sample } from "../src/sample.ts";

if (process.argv[2]) writeFileSync(process.argv[2], sample(), { flag: "wx" });

test("two-page fixture exposes selectable source text and scaled viewports", async (t) => {
  const task = getDocument({
    data: sample(),
    useWasm: false,
    useSystemFonts: true,
  });
  t.after(() => task.destroy());
  const doc = await task.promise;
  assert.equal(doc.numPages, 2);
  for (const n of [1, 2]) {
    const page = await doc.getPage(n);
    assert.equal(page.getViewport({ scale: 1.25 }).width, 640);
    assert.equal(
      (await page.getTextContent()).items[0].str,
      "Adatom sample page " + n,
    );
  }
});

test("empty input is rejected", async (t) => {
  const task = getDocument({ data: new Uint8Array(), useWasm: false });
  t.after(() => task.destroy());
  await assert.rejects(task.promise, /empty/i);
});
