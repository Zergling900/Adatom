import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  builtins,
  sample,
  activeTheme,
  applyTheme,
  install,
  loadPrefs,
  defaults,
  parseTheme,
  contrast,
  maxThemes,
  writingPalette,
  writingRoles,
} from "../src/themes.ts";
test("all writing colors are distinct from body text and readable in shipped appearances", () => {
  for (const t of [...builtins, sample]) {
    const { resolved } = writingPalette(t, defaults);
    assert.equal(new Set([...Object.values(resolved), t.colors.ink]).size, 7);
    for (const role of writingRoles) {
      for (const bg of [t.colors.surface, t.colors.quiet, t.colors.tint]) {
        assert.ok(contrast(resolved[role], bg) >= 4.5, t.id + " " + role);
      }
    }
    const chosen = t.colors.surface;
    const prefs = { ...defaults, writing: { [t.mode]: { comment: chosen } } };
    const adjusted = writingPalette(t, prefs);
    assert.equal(adjusted.requested.comment, chosen);
    assert.ok(contrast(adjusted.resolved.comment, chosen) >= 4.5);
    assert.equal(prefs.writing[t.mode].comment, chosen);
    assert.equal(adjusted.resolved.math, resolved.math);
  }
});
test("mid-tone plugins keep selected and active text on the readable side of the contrast boundary", () => {
  for (const [mode, bg, ink] of [
    ["light", "#797979", "#000000"],
    ["dark", "#737373", "#ffffff"],
  ]) {
    const theme = parseTheme(
      JSON.stringify({
        ...sample,
        mode,
        colors: {
          ink,
          muted: ink,
          brand: ink,
          onBrand: bg,
          surface: bg,
          quiet: bg,
          tint: bg,
        },
      }),
    );
    const { resolved, accent } = writingPalette(theme, defaults);
    assert.equal(accent, mode === "dark" ? "#000000" : "#ffffff");
    for (const c of Object.values(resolved)) assert.ok(contrast(c, bg) >= 4.5);
  }
});
test("restores only known per-appearance colors without passing arbitrary CSS", () => {
  const prefs = loadPrefs(
    JSON.stringify({
      ...defaults,
      writing: {
        light: {
          comment: "#224422",
          math: "url(https://example.invalid)",
          other: "#123456",
          number: "#FFF",
        },
        dark: { comment: "#abcdef", command: [] },
        extra: { math: "#222222" },
      },
    }),
  );
  assert.deepEqual(prefs.writing, {
    light: { comment: "#224422" },
    dark: { comment: "#abcdef" },
  });
  assert.equal(loadPrefs('{"installed":[],"writing":null}').writing, undefined);
  assert.equal(
    loadPrefs(
      '{"installed":[],"writing":{"light":{"math":"#fff000;display:none"}}}',
    ).writing,
    undefined,
  );
});
test("all shipped palettes pass normal-text contrast and follow the OS without changing a manual selection", () => {
  for (const t of [...builtins, sample]) {
    const file = { ...t, id: "example.theme" };
    assert.deepEqual(parseTheme(JSON.stringify(file)), file);
    assert.ok(contrast(t.colors.ink, t.colors.surface) > 7);
  }
  assert.equal(activeTheme(defaults, true).mode, "dark");
  assert.equal(activeTheme(defaults, false).mode, "light");
  assert.equal(activeTheme(install(defaults, sample), true).id, sample.id);
});
test("theme installation accepts data only, including when read back from storage", () => {
  for (const patch of [
    { script: "unsafe" },
    { css: "body{}" },
    { id: "adatom.dusk" },
    { id: "system" },
    { id: "../../file" },
    { author: "author\ncontrol" },
    { name: "wrong\u202eid" },
    { version: "v1" },
    { schema: "adatom.theme.v2" },
    { mode: "dark" },
    { radius: 1 },
    { readingFont: "url(local)" },
    { colors: { ...sample.colors, ink: "#fefefe" } },
    { colors: { ...sample.colors, muted: "url(https://example.invalid/)" } },
    { colors: { ...sample.colors, surface: "#ffffff00" } },
    { colors: { ...sample.colors, onBrand: sample.colors.brand } },
    { colors: [] },
    { colors: { ...sample.colors, extra: "#000000" } },
  ]) {
    const invalid = { ...sample, ...patch };
    assert.throws(() => parseTheme(JSON.stringify(invalid)));
    const restored = loadPrefs(
      JSON.stringify({ installed: [invalid], current: invalid.id }),
    );
    assert.deepEqual(restored.installed, []);
    assert.equal(
      restored.current,
      builtins.find((t) => t.id === invalid.id)?.id ?? "system",
    );
  }
  assert.throws(() =>
    parseTheme(
      JSON.stringify(sample).replace("{", '{"__proto__":{"bad":true},'),
    ),
  );
  assert.throws(() => parseTheme(" ".repeat(32769)));
  assert.equal(loadPrefs("[]").current, "system");
  assert.equal(loadPrefs("not JSON").current, "system");
  assert.equal(parseTheme("\uFEFF" + JSON.stringify(sample)).id, sample.id);
});
test("custom themes update by ID and expose only approved variables", () => {
  let prefs = install(defaults, sample);
  prefs = install(prefs, { ...sample, name: "Updated", version: "2.0.0" });
  assert.equal(prefs.installed.length, 1);
  const root = {
    dataset: {},
    style: {
      setProperty: (k, v) =>
        assert.ok(
          /^--(brand|on-brand|quiet|surface|muted|ink|tint|radius|reading-size|editor-size|reading-font|syntax-(?:accent|comment|command|math|number|reference|argument))$/.test(
            k,
          ) && typeof v === "string",
        ),
    },
  };
  applyTheme(root, prefs, false);
  assert.equal(root.dataset.theme, sample.id);
  assert.deepEqual(loadPrefs(JSON.stringify(prefs)), prefs);
  for (let i = 1; i < maxThemes; i++)
    prefs = install(prefs, { ...sample, id: "demo.id" + i });
  assert.throws(() => install(prefs, { ...sample, id: "demo.overflow" }));
  assert.equal(
    loadPrefs(JSON.stringify({ ...prefs, readingSize: 500 })).readingSize,
    14,
  );
});

test("both complete theme files in the author guide match the installer contract", () => {
  const doc = readFileSync(
    new URL("../docs/THEMES.md", import.meta.url),
    "utf8",
  );
  const files = [...doc.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) =>
    parseTheme(m[1]),
  );
  assert.equal(files.length, 2);
  assert.deepEqual(files[0], sample);
  assert.equal(files[1].mode, "dark");
  assert.equal(
    install(install(defaults, files[0]), files[1]).installed.length,
    2,
  );
});
