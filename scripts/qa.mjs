// Build a separate app ID, keep user libraries out of the diagnostic runner.
// Default works without Apple Intelligence, TeX, external models or accounts.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { archive } from "./worksheet-fixture.mjs";
const full = process.argv.includes("--full");
const mac = process.platform === "darwin";
const views = process.argv.includes("--views");
if ((full || views) && !mac) throw Error("--full and --views require macOS");
const env = {
  ...process.env,
  VITE_ADATOM_QA: "1",
  VITE_ADATOM_WORD_FIXTURE: Buffer.from(
    archive(
      {
        "word/document.xml":
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>钨 · 試料 42</w:t></w:r></w:p></w:body></w:document>',
        "word/comments.xml": "<comments>private reaction</comments>",
      },
      true,
    ),
  ).toString("base64"),
  VITE_ADATOM_PORTABLE_QA: full ? "0" : "1",
  ADATOM_TEST_VIEWS: views ? "1" : "0",
};
// The full macOS check also exercises a document from the platform's own
// Word exporter. It gets only the same small synthetic string over stdin.
if (mac && full) {
  const generated = spawnSync(
    "/usr/bin/textutil",
    [
      "-convert",
      "docx",
      "-format",
      "txt",
      "-encoding",
      "UTF-8",
      "-stdin",
      "-stdout",
    ],
    { input: "Adatom Word verification\n钨 · 試料 42" },
  );
  if (generated.status !== 0) throw Error("Could not create the Word fixture");
  env.VITE_ADATOM_WORD_FIXTURE = generated.stdout.toString("base64");
}
function run(cmd, args, limit) {
  const p = spawnSync(cmd, args, { env, stdio: "inherit", timeout: limit });
  if (p.error) throw p.error;
  if (p.status !== 0)
    throw Error("Diagnostic command failed (" + p.status + ")");
}
run(
  process.execPath,
  [
    resolve("node_modules/@tauri-apps/cli/tauri.js"),
    "build",
    "--debug",
    "--features",
    views ? "qa-runner,qa-views" : "qa-runner",
    ...(mac ? ["--bundles", "app"] : ["--no-bundle"]),
    "--config",
    JSON.stringify({
      identifier: "io.github.zergling900.adatom.qa",
      productName: "Adatom QA",
    }),
  ],
  1800000,
);
if (env.ADATOM_TEST_BACKUP)
  run(
    "cargo",
    ["build", "--locked", "-p", "adatom-store", "--bin", "adatom-library"],
    1800000,
  );
run(process.execPath, ["scripts/test-desktop.mjs"], 1500000);
