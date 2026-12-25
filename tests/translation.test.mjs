import assert from "node:assert/strict";
import { test } from "node:test";
import { materialsTerms } from "../src/translationTerms.ts";
import {
  planSelection,
  googleTranslation,
  validProject,
} from "../src/translation.ts";
import { defaultConfig, translation } from "../src/semantic.ts";

test("32 original sample terms are unique and can be looked up without IPC", async () => {
  assert.equal(materialsTerms.length, 32);
  assert.equal(new Set(materialsTerms.map(([s]) => s.toLowerCase())).size, 32);
  for (const [source, expected] of materialsTerms) {
    const out = await translation(
      defaultConfig,
      "  " + source.toUpperCase() + "  ",
      false,
    );
    assert.equal(out.model, "本机术语");
    assert.equal(out.text, expected);
  }
  assert.equal(planSelection("apple", defaultConfig).exact, "");
  assert.equal(planSelection("Work\nfunction.", defaultConfig).exact, "功函数");
  assert.equal(
    planSelection("spin–orbit coupling", defaultConfig).exact,
    "自旋轨道耦合",
  );
  assert.equal(
    planSelection("exchange-\ncorrelation functional", defaultConfig).exact,
    "交换关联泛函",
  );
  assert.equal(
    planSelection("pseudo\u00adpotential", defaultConfig).exact,
    "赝势",
  );
});

test("multiword matches preserve the longest terms and leave numbers, units and standalone ambiguous words alone", () => {
  const text =
    "The projected density of states and density of states differ. The diffusion barrier is 0.15 eV. Spin and relaxation.";
  const { spans } = planSelection(text, defaultConfig);
  assert.deepEqual(
    spans.filter((x) => x.replacement).map((x) => x.replacement),
    ["投影态密度", "态密度", "扩散势垒"],
  );
  assert.equal(spans.map((x) => x.text).join(""), text);
  assert.equal(spans.at(-1).text, " is 0.15 eV. Spin and relaxation.");
  for (const bad of [
    "work functionally",
    "mywork function",
    "spin only",
    "surface energy2",
    "x_work function",
    "a work functionx",
  ]) {
    assert.deepEqual(planSelection(bad, defaultConfig).spans, [{ text: bad }]);
  }
});

test("technical plurals and PDF line breaks preserve original measurements and surrounding text", () => {
  const original =
    "The work\nfunctions at 8–10 nm were compared.\nTwo adatoms and oxygen vacancies contributed.";
  const plan = planSelection(original, defaultConfig);
  assert.equal(plan.spans.map((s) => s.text).join(""), original);
  assert.deepEqual(
    plan.spans.flatMap((s) => (s.replacement ? [s.replacement] : [])),
    ["功函数", "吸附原子", "氧空位"],
  );
  assert.equal(
    planSelection("lattice constants", defaultConfig).exact,
    "晶格常数",
  );
  assert.equal(
    planSelection("adsorption energies", defaultConfig).exact,
    "吸附能",
  );
  assert.equal(
    planSelection("k-point meshes", defaultConfig).exact,
    "k 点网格",
  );
  assert.equal(
    planSelection("work functions", {
      ...defaultConfig,
      glossary: "work function = 逸出功",
    }).exact,
    "逸出功",
  );
  assert.equal(
    planSelection(
      "The exchange-\ncorrelation functional is unknown.",
      defaultConfig,
    ).spans[1].replacement,
    "交换关联泛函",
  );
});
test("private glossary overrides stay literal and only apply to the Chinese target", async () => {
  const settings = {
    ...defaultConfig,
    glossary:
      "Work function = 逸出功\nbroken line\n.* = literal\n[a] = sample\n(a+)+ = test",
  };
  assert.equal(
    (await translation(settings, "work function", false)).text,
    "逸出功",
  );
  assert.equal(
    planSelection("The work function is 4 eV.", settings).spans[1].replacement,
    "逸出功",
  );
  assert.equal(planSelection("apple", settings).exact, "");
  for (const [language, code] of [
    ["English", "en"],
    ["日本語", "ja"],
  ]) {
    assert.deepEqual(
      planSelection("work function", { ...settings, language }),
      { target: code, spans: [{ text: "work function" }], exact: "" },
    );
  }
  assert.throws(() => planSelection("  ", settings));
  assert.throws(() => planSelection("x".repeat(8001), settings));
  assert.equal(
    planSelection("work function ".repeat(401), settings).spans.length,
    1,
  );
});

test("Google is denied before IPC if consent, revision, credentials or remaining allowance are absent", async () => {
  const session = { project: "sample-project", token: "sample" };
  const article = { doc: "local", rev: "current", data: { localOnly: false } };
  for (const data of [
    {},
    { localOnly: true },
    { localOnly: false, deleted: true },
  ])
    await assert.rejects(
      googleTranslation("apple", "简体中文", { ...article, data }, session, 1),
      /未授权/,
    );
  await assert.rejects(
    googleTranslation("apple", "简体中文", { ...article, rev: "" }, session, 1),
    /未授权/,
  );
  for (const [project, token, n] of [
    ["sample-project", "sample", 0],
    ["example", "", 1],
    ["//other", "sample", 1],
  ])
    await assert.rejects(
      googleTranslation("apple", "简体中文", article, { project, token }, n),
      /设置/,
    );
  assert.equal(validProject("123456789"), true);
  assert.equal(validProject("sample-project"), true);
  assert.equal(validProject("http://invalid"), false);
  assert.equal(validProject("sample-project/../api"), false);
});
