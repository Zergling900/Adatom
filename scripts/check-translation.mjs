// Optional macOS 26.4+ integration check for the actual bundled helper. Uses
// synthetic strings only, without opening Adatom, a library or a cloud client.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { planSelection } from "../src/translation.ts";
import { defaultConfig } from "../src/semantic.ts";

const app =
  "target/release/bundle/macos/Adatom.app/Contents/MacOS/adatom-apple";
const examples = [
  ["apple", ["苹果"]],
  ["The work function is 4.5 eV.", ["功函数", "4.5", "eV"]],
  ["Work functions were compared.", ["功函数"]],
  ["The adsorption energy is -0.37 eV per atom.", ["吸附能", "-0.37", "eV"]],
  [
    "The lattice constant increased from 3.52 Å to 3.55 Å.",
    ["晶格常数", "3.52", "3.55", "Å"],
  ],
  ["A single adatom diffuses across the surface.", ["吸附原子"]],
  [
    "A pseudopotential and an exchange-correlation functional are used.",
    ["赝势", "交换关联泛函"],
  ],
  ...["0.05", "0.15", "0.25", "0.37", "1.15", "2.25", "3.52"].map((n) => [
    "The diffusion barrier is " + n + " eV lower on Cu(111) than on Cu(100).",
    ["扩散势垒", n, "eV", "111", "100"],
  ]),
];
const input = examples
  .map(([source]) => {
    const { target, spans, exact } = planSelection(source, defaultConfig);
    assert.equal(exact, "");
    return JSON.stringify({ target, spans }) + "\n";
  })
  .join("");
const run = spawnSync(app, ["--translate"], {
  input,
  encoding: "utf8",
  timeout: 90000,
});
if (run.error) throw run.error;
assert.equal(run.status, 0);
const lines = run.stdout.trim().split("\n");
assert.equal(lines.length, examples.length);
for (const [i, line] of lines.entries()) {
  const result = JSON.parse(line);
  if (result.error) throw Error(result.error);
  const [source, expected] = examples[i];
  assert.equal(result.version, "en/zh-Hans", source);
  const text = result.text.replaceAll("−", "-");
  for (const needle of expected)
    assert.ok(text.includes(needle), source + " → " + text);
  const numbers = (s) => s.match(/-?\d+(\.\d+)?/g)?.sort();
  assert.deepEqual(numbers(text), numbers(source), source + " → " + text);
}
console.log(
  "Checked",
  examples.length,
  "on-device translations in one process.",
);
