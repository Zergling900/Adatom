import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

// ASCII only so that string offsets equal byte offsets.
function sample() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>",
  ];
  for (const n of [1, 2]) {
    const text = "BT /F1 24 Tf 48 660 Td (Adatom sample page " + n + ") Tj ET";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 512 720] /Resources << /Font << /F1 7 0 R >> >> /Contents " +
        (2 * n + 2) +
        " 0 R >>",
      "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream",
    );
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let pdf = "%PDF-1.4\n";
  const rows = ["0000000000 65535 f "];
  objects.forEach((body, i) => {
    rows.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += i + 1 + " 0 obj\n" + body + "\nendobj\n";
  });
  const offset = pdf.length;
  pdf += "xref\n0 " + rows.length + "\n" + rows.join("\n") + "\n";
  pdf +=
    "trailer\n<< /Size " +
    rows.length +
    " /Root 1 0 R >>\nstartxref\n" +
    offset +
    "\n%%EOF\n";
  return new TextEncoder().encode(pdf);
}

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
