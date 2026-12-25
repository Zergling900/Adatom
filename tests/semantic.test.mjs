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
