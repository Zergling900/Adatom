import { invoke } from "@tauri-apps/api/core";

export interface Family {
  name: string;
  mono: boolean;
  han: boolean;
  aliases: string[];
  index: number;
}
export type Choice = { family: string; file: string; size: number };
export type Asset = { id: string; bytes: number; families: Family[] };
export type Preferences = {
  revision: number;
  ui: Choice;
  code: Choice;
  files: Asset[];
};
export type FontEntry = Family & { file: string; search: string };

export const defaultFonts: Preferences = {
  revision: 0,
  ui: { family: "", file: "", size: 14 },
  code: { family: "", file: "", size: 13 },
  files: [],
};
// The bilingual names and source digests follow Research Vault's desktop picker.
const aliases: Record<string, string> = {
  "Microsoft YaHei": "微软雅黑",
  "Microsoft JhengHei": "微軟正黑體 微软正黑体",
  SimSun: "宋体",
  NSimSun: "新宋体",
  SimHei: "黑体",
  FangSong: "仿宋",
  KaiTi: "楷体",
  PingFang: "苹方 蘋方",
  Songti: "宋体",
  Heiti: "黑体",
  "Noto Sans SC": "思源黑体",
  "Noto Serif SC": "思源宋体",
  "Source Han Sans": "思源黑体",
  "Source Han Serif": "思源宋体",
  "Yu Gothic": "游ゴシック",
  Meiryo: "メイリオ",
  "Hiragino Sans": "ヒラギノ角ゴ",
};
export const normalized = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_-]/gu, "");
export function entries(system: Family[], files: Asset[]): FontEntry[] {
  function entry(face: Family, file = "") {
    const names = [face.name, ...face.aliases];
    for (const [key, values] of Object.entries(aliases)) {
      const words = [key, ...values.split(" ")];
      if (names.some((n) => words.some((a) => n.startsWith(a))))
        names.push(...words);
    }
    return { ...face, file, search: normalized(names.join(" ")) };
  }
  return [
    ...files.flatMap((f) => f.families.map((p) => entry(p, f.id))),
    ...system.map((p) => entry(p)),
  ];
}

const active = new Map<string, FontFace>();
const pending = new Map<string, Promise<string>>();
const fallback = {
  ui: 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif',
  code: "ui-monospace, Menlo, Consolas, monospace",
};
function faceIndex(c: Choice, files: Asset[]) {
  return files
    .find((a) => a.id === c.file)
    ?.families.find((f) => f.name === c.family)?.index;
}
function fontKey(c: Choice, files: Asset[]) {
  const idx = faceIndex(c, files);
  return c.file && idx !== undefined ? "PrivateFont_" + c.file + "_" + idx : "";
}
export function previewStyle(c: Choice, role: "ui" | "code", files: Asset[]) {
  // Use a CSS property value only. Never interpolate a family into a URL or stylesheet.
  const family = fontKey(c, files) || (!c.file ? c.family : "");
  return (family ? JSON.stringify(family) + ", " : "") + fallback[role];
}

export function register(c: Choice, files: Asset[]): Promise<string> {
  if (!c.file) return Promise.resolve("");
  const name = fontKey(c, files);
  if (!name) return Promise.reject(new Error("这个字体副本已移除。"));
  if (active.has(name)) return Promise.resolve(name);
  const loading = pending.get(name);
  if (loading) return loading;
  const job = (async () => {
    const bytes = await invoke<ArrayBuffer>("font_data", {
      id: c.file,
      index: faceIndex(c, files),
    });
    const face = await new FontFace(name, bytes).load();
    document.fonts.add(face);
    active.set(name, face);
    return name;
  })().finally(() => pending.delete(name));
  pending.set(name, job);
  return job;
}
let current = defaultFonts;
export function prune(extra?: Preferences) {
  const keep = [current, extra].flatMap((p) =>
    p ? [fontKey(p.ui, p.files), fontKey(p.code, p.files)] : [],
  );
  for (const [name, face] of active) {
    if (!keep.includes(name)) {
      document.fonts.delete(face);
      active.delete(name);
    }
  }
}
export async function installFonts(prefs: Preferences) {
  const root = document.documentElement;
  const installed = await Promise.allSettled([
    register(prefs.ui, prefs.files),
    register(prefs.code, prefs.files),
  ]);
  for (const [i, k] of (["ui", "code"] as const).entries()) {
    const c = prefs[k];
    if (c.family && installed[i].status === "fulfilled")
      root.style.setProperty("--picked-" + k, previewStyle(c, k, prefs.files));
    else root.style.removeProperty("--picked-" + k);
    const base = defaultFonts[k].size;
    if (c.size !== base) {
      root.style.setProperty("--picked-" + k + "-scale", String(c.size / base));
      root.style.setProperty("--picked-" + k + "-size", c.size + "px");
    } else {
      root.style.removeProperty("--picked-" + k + "-scale");
      root.style.removeProperty("--picked-" + k + "-size");
    }
  }
  current = prefs;
  prune();
  window.dispatchEvent(new Event("typography-change"));
}
export function readFonts() {
  return invoke<Preferences>("font_settings");
}
export function restoreFonts() {
  if ("__TAURI_INTERNALS__" in window)
    void readFonts()
      .then(installFonts)
      .catch(() => {
        /* system fallback, explicit error in picker */
      });
}
