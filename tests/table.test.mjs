import {
  attachFile,
  forTurn,
  manifest,
  readSelected,
} from "../src/attachedFile.ts";
import { wordText } from "../src/wordText.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { archive, docs, sheetFixture } from "../scripts/worksheet-fixture.mjs";
import { JSDOM } from "jsdom";
import {
  numeric,
  stats,
  parseTable,
  tableExcerpt,
  describeTable,
} from "../src/table.ts";
import { workbook } from "../src/workbook.ts";
import { PreviewCache } from "../src/previewCache.ts";

test("CSV preserves quoted multiline values, missing cells, and inert formulas", () => {
  const t = parseTable(
    "run.csv",
    'step,value,notes\r\n1,"2.5","one,\n""two"""\r\n2,,=SUM(A1:A2)\n3,-4.0D+1,end\n',
  );
  assert.equal(t.rows.length, 3);
  assert.equal(t.rows[0][2], 'one,\n"two"');
  assert.equal(t.rows[1][2], "=SUM(A1:A2)");
  assert.deepEqual(stats(t.rows, 1), {
    count: 2,
    min: -40,
    max: 2.5,
    mean: -18.75,
    missing: 1,
  });
  assert.equal(numeric("1.5 eV"), undefined);
  assert.equal(numeric("−6.0D-02"), -0.06);
  assert.equal(numeric("0x10"), undefined);
  assert.equal(parseTable("run.csv", "a;b\n1;2").rows[0][1], "2");
  assert.equal(parseTable("run.csv", "A\n1\n12", true).rows.length, 1);
  assert.equal(parseTable("run.tsv", "0\t1\n1\t2").rows.length, 2);
  assert.match(tableExcerpt(t, 2, 3), /SUM/);
  assert.doesNotMatch(tableExcerpt(t, 2, 3), /one/);
  assert.match(describeTable(t), /未计入 1 行/);
});
test("scientific formats only report the declared sample", () => {
  const t = parseTable("run.xyz", "2\nframe\nH 0 1 2\nO 1 1 2\n2\nanother\n");
  assert.deepEqual(t.header, ["元素", "x", "y", "z"]);
  assert.equal(t.partial, true);
  assert.equal(t.rows.length, 2);
  assert.equal(parseTable("v.dat", "# demo\n0 1.0\n1 2.0").rows.length, 2);
  assert.equal(
    parseTable("d.json", '[{"x":1},{"x":null,"a":"b"}]').rows[0][1],
    "",
  );
  assert.equal(parseTable("d.jsonl", '{"k":1}\n{"k":2}\n').rows.length, 2);
  assert.equal(parseTable("d.json", "{}"), undefined);
  assert.equal(parseTable("large.csv", "1,2\n".repeat(14000)).partial, true);
});
test("workbook reads visible sheet values, cached formulas only, rejects entities and corrupted ZIP", async () => {
  globalThis.DOMParser = new JSDOM("").window.DOMParser;
  const sheets = await workbook(sheetFixture().buffer);
  assert.deepEqual(sheets.names, ["Results", "Sweep"]);
  const preview = await sheets.read(1);
  assert.equal(preview.table.rows.length, 14);
  assert.equal(stats(preview.table.rows, 1).min, -2);
  for (const method of [true, false]) {
    const wb = await workbook(archive(docs, method));
    assert.deepEqual(wb.names, ["Results"]);
    const { table, cached } = await wb.read(0);
    assert.deepEqual(table.header, ["Distance", "列 2", "能量"]);
    assert.deepEqual(table.rows, [["1.5", "", "3"]]);
    assert.equal(cached, true);
  }
  const bad = archive(docs, false);
  new Uint8Array(bad)[55] ^= 1;
  await assert.rejects(workbook(bad));
  await assert.rejects(
    workbook(archive({ ...docs, "xl/workbook.xml": "<!DOCTYPE a><a/>" }, true)),
  );
});

test("preview bytes are coalesced, bounded and never reused after sync or project changes", async () => {
  const cache = new PreviewCache(6);
  let reads = 0;
  const read = async () => {
    reads++;
    return new ArrayBuffer(3);
  };
  const file = (path, stamp = "a") => ({ path, stamp, size: 3, kind: "sheet" });
  const a = file("a"),
    b = file("b"),
    c = file("c");
  const [one, two] = await Promise.all([
    cache.load(a, read),
    cache.load(a, read),
  ]);
  assert.equal(one, two);
  assert.equal(reads, 1);
  await cache.load(b, read);
  await cache.load(a, read);
  await cache.load(c, read);
  assert.equal(await cache.load(a, read), one);
  await cache.load(b, read);
  assert.equal(reads, 4);
  cache.position(a).sheet = 2;
  cache.retain([file("a", "b")]);
  assert.equal(cache.position(a).sheet, undefined);
  assert.notEqual(await cache.load(file("a", "b"), read), one);
  cache.retain([]);
  const late = cache.load(a, read);
  cache.retain([]);
  await late;
  await cache.load(a, read);
  assert.equal(reads, 7);
  await assert.rejects(
    cache.load(b, async () => {
      throw Error("offline");
    }),
  );
  await cache.load(b, read);
  assert.equal(reads, 8);
});

test("Word attachment reads only visible body text with table boundaries, without field instructions, comments or embedded objects", async () => {
  globalThis.DOMParser = new JSDOM("").window.DOMParser;
  const main =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    "<w:p><w:r><w:t>日文</w:t><w:tab/><w:t>&amp; English</w:t><w:instrText>INCLUDE this</w:instrText></w:r></w:p>" +
    "<w:del><w:r><w:t>deleted</w:t></w:r></w:del>" +
    "<w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r>" +
    "<w:drawing><w:t>embedded</w:t></w:drawing>" +
    "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>" +
    "<w:tc><w:p><w:r><w:t>42</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>";
  for (const method of [true, false]) {
    const data = archive(
      {
        "word/document.xml": main,
        "word/comments.xml": "<comment>private</comment>",
        "word/header1.xml": "bad",
      },
      method,
    );
    const result = await attachFile(new File([data], "Draft.DOCX"));
    assert.equal(result.text, "日文\t& English\nA\t42");
    assert.equal(result.selectionOnly, true);
    assert.equal(result.localFile.initial.label, "Word 正文");
    assert.equal("path" in result, false);
    new Uint8Array(data)[50] ^= 1;
    await assert.rejects(wordText(data));
  }
  await assert.rejects(
    wordText(archive({ "word/document.xml": "<!DOCTYPE a>" + main }, false)),
  );
  await assert.rejects(
    wordText(archive({ "word/header1.xml": main }, true)),
    /正文/,
  );
  await assert.rejects(attachFile(new File(["stub"], "draft.doc")), /另存/);
  await assert.rejects(attachFile(new File([], "draft.docx.download")), /下载/);
  await assert.rejects(
    attachFile({ size: 34 * 1024 * 1024, name: "big.docx" }),
    /32 MiB/,
  );
});

test("only selected files can be read on demand and the capability expires each turn", async () => {
  const payload = "only the selected file, never the directory";
  const clip = await attachFile(
    new File([payload], "folder/measure.unknown"),
    true,
  );
  const first = forTurn([clip]),
    next = forTurn([clip]);
  const info = manifest(first.uploads);
  assert.equal(info[0].name, "measure.unknown");
  assert.equal(info[0].bytes, payload.length);
  assert.notEqual(info[0].path, manifest(next.uploads)[0].path);
  assert.deepEqual(Object.keys(info[0]).sort(), ["bytes", "name", "path"]);
  assert.equal(first.context.length, 0);
  const req = { op: "readAttachment", path: info[0].path, part: 1 };
  await assert.rejects(readSelected(next.uploads, [req]), /本轮/);
  await assert.rejects(
    readSelected(first.uploads, [{ ...req, path: "../measure.unknown" }]),
    /本轮/,
  );
  await assert.rejects(readSelected(first.uploads, [req, req]), /已提供/);
  const result = await readSelected(first.uploads, [req]);
  assert.equal(result.extra[0].text, payload);
  assert.deepEqual(manifest(result.uploads)[0].seen, [1]);
  await assert.rejects(readSelected(result.uploads, [req]), /已提供/);
  await assert.rejects(
    readSelected(result.uploads, [{ ...req, part: 2 }]),
    /超出/,
  );
});
test("direct text reads are bounded, extension-independent and retain UTF-8 and UTF-16 pairs across boundaries", async () => {
  for (const [body, encoding] of [
    ["a".repeat(12287) + "😸试料\n", "utf8"],
    ["\uFEFF" + "b".repeat(6142) + "🌸之后", "utf16le"],
  ]) {
    const file = new File([Buffer.from(body, encoding)], "run.newformat");
    const eager = await attachFile(file);
    const { uploads, context } = forTurn([eager]);
    assert.equal(uploads[0].last.count, 2);
    assert.ok(context[0].partial);
    const { extra } = await readSelected(uploads, [
      { op: "readAttachment", path: uploads[0].path, part: 2 },
    ]);
    assert.equal(context[0].text + extra[0].text, body.replace(/^\uFEFF/, ""));
  }
});
test("spreadsheets use visible sheets and opaque data is explicitly labelled", async () => {
  globalThis.DOMParser = new JSDOM("").window.DOMParser;
  const { uploads, context } = forTurn([
    await attachFile(new File([sheetFixture().buffer], "sample.xlsx")),
  ]);
  assert.ok(context[0].name.includes("Results"));
  assert.equal(uploads[0].last.count, 2);
  const part = await readSelected(uploads, [
    { op: "readAttachment", path: uploads[0].path, part: 2 },
  ]);
  assert.ok(part.extra[0].name.includes("Sweep"));
  const opaque = await attachFile(new File([new Uint8Array(8192)], "raw.bin"));
  assert.equal(opaque.localFile.initial.binary, true);
  assert.equal(opaque.text.split(" ").length, 256);
  assert.match(opaque.localFile.initial.label, /非文档正文/);
});
