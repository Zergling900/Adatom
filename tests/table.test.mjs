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
