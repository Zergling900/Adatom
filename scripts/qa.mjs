// Build a separate app ID, keep user libraries out of the diagnostic runner.
// Default works without Apple Intelligence, TeX, external models or accounts.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const full = process.argv.includes("--full");
const mac = process.platform === "darwin";
const views = process.argv.includes("--views");
if ((full || views) && !mac) throw Error("--full and --views require macOS");
const env = {
  ...process.env,
  VITE_ADATOM_QA: "1",
  VITE_ADATOM_PORTABLE_QA: full ? "0" : "1",
  ADATOM_TEST_VIEWS: views ? "1" : "0",
};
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
