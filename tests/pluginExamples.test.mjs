import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { review, convert, exampleData } from "../examples/review.mjs";
import { blank, intent } from "../src/model.ts";
import { evidenceFor } from "../src/evidence.ts";
import { newObservation, observationJSON } from "../src/observations.ts";
import { parseTheme } from "../src/themes.ts";

const fixture = (name) =>
  readFile(new URL("../examples/" + name, import.meta.url), "utf8");
test("extension instructions reproduce the importable theme and model pack", async () => {
  const manual = await readFile(
    new URL("../docs/PLUGINS.md", import.meta.url),
    "utf8",
  );
  const theme = await fixture("pine.adatom-theme.json");
  assert.equal(parseTheme(theme).id, "studio.pine");
  for (const file of [theme, await fixture("local-model.json")]) {
    assert.ok(manual.includes("```json\n" + file + "```"));
  }
});
test("the exporter feeds the standalone review tool without transferring manuscripts", () => {
  const hash = "e".repeat(64);
  const serial = (doc, data) => ({
    doc,
    rev: doc + "-r2",
    parents: [],
    data,
    created: 1,
    device: "demo",
  });
  const paper = serial("demo", {
    ...blank(),
    title: "unpublished-title",
    citeKey: "DemoOne",
    files: [{ name: "fixture.pdf", hash, size: 10 }],
  });
  const record = serial("c1", {
    ...intent("demo", {
      page: 2,
      hash,
      text: "omit-excerpt",
      rects: [[0, 0, 2, 4]],
    }),
    figure: "Fig. 2",
    project: "omit-project",
    manuscript: "omit-manuscript",
    observations: [
      {
        ...newObservation(),
        id: "o1",
        quantity: "energy",
        value: "0.0470",
        unit: "eV",
        uncertainty: "±0.0030",
        origin: "estimated",
        method: "sample",
        conditions: "first\n# demo",
      },
    ],
  });
  const payload = JSON.parse(observationJSON(evidenceFor([paper, record])));
  const text = review(payload);
  for (const expected of [
    "0.0470",
    "读图估计",
    "eV",
    "±0.0030",
    "Fig. 2",
    hash,
    "c1-r2",
    "demo-r2",
    "DemoOne",
    '"page": 2',
  ])
    assert.ok(text.includes(expected), expected);
  for (const excluded of [
    "unpublished-title",
    "omit-excerpt",
    "omit-project",
    "omit-manuscript",
    "\n# demo",
  ])
    assert.ok(!text.includes(excluded));
  const draft = payload.records[0];
  Object.assign(draft, {
    page: null,
    unit: "",
    value: "<0.02",
    pdfSha256: "",
    origin: "calculated",
  });
  assert.match(review(payload), /待核字段.*pdfSha256.*page.*unit/);
  assert.match(review(payload), /自行计算/);
  assert.match(review(payload), /<0\.02/);
  assert.throws(() => review({ ...payload, records: [draft, draft] }), /重复/);
  for (const bad of [
    { page: 0 },
    { value: 0.02 },
    { origin: "unknown" },
    { pdfSha256: "?" },
    { intentId: "" },
  ]) {
    assert.throws(() =>
      review({ ...payload, records: [{ ...draft, ...bad }] }),
    );
  }
  assert.throws(() => review({ ...payload, schema: "future" }));
  assert.throws(() => review({ ...payload, records: [] }));
});
test("tutorial writes a new Markdown file and never replaces the input or an existing output", async () => {
  const base = await mkdtemp(join(tmpdir(), "adatom-demo-"));
  try {
    const input = join(base, "导出 1.json"),
      out = join(base, "核对 1.md");
    const raw = JSON.stringify(exampleData());
    await writeFile(input, raw);
    await convert(input, out);
    const data = await readFile(out, "utf8");
    const demo = join(base, "guide.md");
    await convert("--example", demo);
    assert.equal(await readFile(demo, "utf8"), data);
    assert.match(data, /读图估计/);
    assert.match(data, /"page": 7/);
    assert.match(data, /0\.0470/);
    await assert.rejects(convert(input, out), { code: "EEXIST" });
    await assert.rejects(convert(input, input));
    assert.equal(await readFile(input, "utf8"), raw);
    assert.equal(await readFile(out, "utf8"), data);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
