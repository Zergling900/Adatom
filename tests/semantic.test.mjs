import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, create } from "../src/model.ts";
import { semantic, chunks, cosine } from "../src/semantic.ts";
function embed(revision) {
  return async (inputs) => ({
    vectors: inputs.map((t) => (t.startsWith("Surface") ? [1, 0] : [0, 1])),
    dimension: 2,
    model: "local",
    version: revision,
    dtype: "float32",
    normalization: "l2",
  });
}
test("embeddings are scoped to version, source fingerprint and paper", async () => {
  const a = create({
    ...blank(),
    title: "Surface diffusion",
    abstract: "Example",
  });
  const b = create({ ...blank(), title: "Clouds" });
  const rows = [a, b];
  const search = (rev) =>
    semantic(
      rows,
      "Surface",
      embed(rev),
      async (edits) => rows.push(...edits),
      () => {},
    );
  const first = await search("1");
  assert.equal(first.generated, 2);
  assert.equal(first.results[0].doc, a.doc);
  assert.equal((await search("1")).matched, 2);
  a.data.abstract = "Corrected";
  assert.equal((await search("1")).generated, 1);
  assert.equal((await search("2")).matched, 0);
  assert.throws(() => cosine([1], [1, 0]));
});
test("bad vectors are rejected and text chunks carry their page", async () => {
  const a = create({ ...blank(), title: "Unknown" });
  const s = await semantic(
    [a],
    "Example",
    async () => ({ dimension: 2, vectors: [[NaN, 0]] }),
    async () => {},
    () => {},
  );
  assert.equal(s.errors.length, 1);
  assert.equal(s.results.length, 0);
  const parts = chunks(["", "A".repeat(4500), "tail"]);
  assert.equal(parts.length, 3);
  assert.ok(parts[1].startsWith("[p. 2]"));
  assert.ok(parts[2].startsWith("[p. 3]"));
});

import {
  fuseRanks,
  currentSummary,
  verifyEvidence,
  sources,
  fingerprint,
  summarize,
  defaultConfig,
} from "../src/semantic.ts";
test("language models fuse document ranks, never raw cosine across spaces", () => {
  const a = (doc, score, language) => ({
    doc,
    score,
    language,
    space: language,
    excerpt: doc,
    source: "title",
  });
  const result = fuseRanks(
    [
      [a("A", 0.2, "en"), a("B", 0.1, "en"), a("A", 0.15, "en")],
      [a("C", 0.99, "zh-Hans"), a("D", 0.98, "zh-Hans")],
    ],
    "en",
  );
  assert.deepEqual(
    result.map((r) => r.doc),
    ["A", "C", "B", "D"],
  );
  assert.equal(result[0].rank, 1);
  assert.equal(result[2].rank, 2);
});
test("summaries are tied to the actual abstract or PDF hash", async () => {
  const a = create({ ...blank(), title: "Example", abstract: "Original" });
  const s = create({
    kind: "summary",
    paper: a.doc,
    scope: "abstract",
    text: "Summary",
    inputHash: await fingerprint("Original"),
  });
  assert.equal(await currentSummary(a, s.data), true);
  assert.equal((await sources([a], [s])).length, 2);
  a.data.abstract = "Corrected";
  assert.equal((await sources([a], [s])).length, 1);
  assert.equal(
    await currentSummary(a, { ...s.data, scope: "full", hash: "missing" }),
    false,
  );
});
test("unavailable and blank page links do not become evidence", () => {
  const r = verifyEvidence("X [p. 2]. Y [p. 1]. Z [p. 9].", [
    "",
    "Source material",
  ]);
  assert.deepEqual(r.evidence, [{ page: 2, excerpt: "Source material" }]);
  assert.deepEqual(r.unverifiedPages, [1, 9]);
  assert.ok(!r.text.includes("[p. 9]"));
});
test("remote summaries reject protected abstracts and even single-page full text before IPC", async () => {
  const c = { ...defaultConfig, provider: "https" };
  const a = create({ ...blank(), title: "Example", abstract: "Private" });
  await assert.rejects(
    summarize(
      c,
      a,
      null,
      "",
      true,
      () => {},
      () => false,
    ),
    /外部服务/,
  );
  a.data.localOnly = false;
  await assert.rejects(
    summarize(
      c,
      a,
      ["one page"],
      "hash",
      true,
      () => {},
      () => false,
    ),
    /外部服务/,
  );
});

test("an imported model requires explicit opt-in and cannot silently read pages, generate vectors or translate local-only data", async () => {
  const { generate, summarize, defaultConfig } =
    await import("../src/semantic.ts");
  const c = { ...defaultConfig, provider: "pack", model: "b".repeat(32) };
  const a = { data: { abstract: "generic", localOnly: false } };
  await assert.rejects(
    generate(c, "translate", "generic", false, a),
    /未经授权/,
  );
  await assert.rejects(
    generate(c, "translate", "generic", true, { data: { localOnly: true } }),
    /未经授权/,
  );
  await assert.rejects(generate(c, "translate", "generic", true), /未经授权/);
  await assert.rejects(
    summarize(
      c,
      a,
      ["generic"],
      "doc",
      true,
      () => {},
      () => false,
    ),
    /外部服务仅可单次/,
  );
});
