// Expand filenames without relying on the calling shell (cmd.exe preserves globs).
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
const ui = process.argv[2] === "ui";
const files = readdirSync("tests")
  .filter((n) => n.endsWith(ui ? ".spec.tsx" : ".test.mjs"))
  .sort()
  .map((n) => "tests/" + n);
if (!files.length) throw Error("Test inventory empty");
const args = ui ? ["node_modules/vitest/vitest.mjs", "run"] : ["--test"];
const result = spawnSync(process.execPath, [...args, ...files], {
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
