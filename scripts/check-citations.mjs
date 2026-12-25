// Read-only round trips. Do not print titles, citation keys or file paths.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { formatPapers, importCitations } from "../src/citations.ts";
import { visibleRows, selectRows } from "../src/model.ts";
const result = spawnSync(
  process.env.ADATOM_CLI || resolve("target/debug/adatom-library"),
  ["semantic-input", resolve(process.argv[2])],
  { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 },
);
if (result.status !== 0) throw Error("Cannot read library");
const papers = selectRows(visibleRows(JSON.parse(result.stdout)), "paper").map(
  (r) => r.data,
);
const canon = (v) =>
  String(v || "")
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
let failed = 0;
for (const f of [
  "bibtex",
  "biblatex",
  "ris",
  "json",
  "apa",
  "vancouver",
  "harvard1",
]) {
  try {
    const text = formatPapers(papers, f);
    if (!text.trim()) throw Error();
    if (["apa", "vancouver", "harvard1"].includes(f)) {
      console.log(f, "output chars", text.length);
      continue;
    }
    const out = importCitations(text);
    const byID = new Map(out.map((p) => [p.citeKey, p]));
    const sameOrder = out.length === papers.length;
    const changed = {};
    const keyed = papers.filter((a) => byID.has(a.citeKey)).length;
    for (const key of [
      "title",
      "authors",
      "year",
      "journal",
      "doi",
      "volume",
      "issue",
      "pages",
      "publisher",
      "url",
      "abstract",
      "type",
    ]) {
      let n = 0;
      for (const [i, a] of papers.entries()) {
        const b = byID.get(a.citeKey) || (sameOrder ? out[i] : undefined);
        if (!b || canon(a[key]) !== canon(b[key])) n++;
      }
      if (n) changed[key] = n;
    }
    console.log(
      f,
      papers.length,
      "->",
      out.length,
      "matching keys",
      keyed,
      "normalized differences",
      JSON.stringify(changed),
    );
    if (
      !sameOrder ||
      (f === "json" && (Object.keys(changed).length || keyed !== papers.length))
    )
      failed++;
  } catch {
    failed++;
    const rejects = papers.filter((p) => {
      try {
        const s = formatPapers([p], f);
        if (!["apa", "vancouver", "harvard1"].includes(f)) importCitations(s);
        return false;
      } catch {
        return true;
      }
    });
    console.log(f, "failed, individual rejects", rejects.length);
  }
}
if (failed) process.exitCode = 1;
