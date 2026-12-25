// macOS: cache local embeddings and measure index reuse; do not output article data.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { semantic } from "../src/semantic.ts";
import { visibleRows } from "../src/model.ts";
const dir = resolve(process.argv[2]);
const reuseOnly = process.argv.includes("--reuse-only");
function run(bin, args, input) {
  const path =
    bin === "adatom-library"
      ? process.env.ADATOM_CLI
      : process.env.ADATOM_WORKER;
  const r = spawnSync(path || resolve("target/debug/" + bin), args, {
    encoding: "utf8",
    input: JSON.stringify(input),
    maxBuffer: 128 * 1024 * 1024,
    timeout: 120000,
  });
  if (r.status !== 0) throw Error(r.stderr || "local helper failed");
  return JSON.parse(r.stdout);
}
const cli = (cmd, input) => run("adatom-library", [cmd, dir], input);
const embed = async (inputs, language) => {
  if (reuseOnly && (inputs.length !== 1 || !queries.includes(inputs[0])))
    throw Error("Expected cached documents");
  const res = run("adatom-apple", [], { op: "embed", inputs, language });
  if (res.error) throw Error(res.error);
  return res;
};
const queries = ["tungsten surface diffusion", "helium bubble formation"];
for (const query of queries) {
  const rows = visibleRows(cli("semantic-input"));
  const { generated, matched, errors, results } = await semantic(
    rows,
    query,
    embed,
    async (edits) => {
      if (reuseOnly) throw Error("Unexpected generation on receiving device");
      return cli("store-vectors", edits);
    },
    () => {},
  );
  console.log({
    generated,
    matched,
    errors,
    results: results.length,
    top: results[0]?.score,
  });
  if (
    errors.length ||
    !results.length ||
    (reuseOnly && (generated || !matched))
  )
    process.exitCode = 1;
}
