export const schema = "adatom.theme.v1";
export const maxThemeBytes = 32768;
export const maxThemes = 24;
export type Colors = Record<
  "surface" | "quiet" | "ink" | "muted" | "brand" | "onBrand" | "tint",
  string
>;
export type Theme = {
  schema: typeof schema;
  id: string;
  name: string;
  version: string;
  author?: string;
  mode: "light" | "dark";
  colors: Colors;
  radius?: number;
  readingFont?: "system" | "serif";
};
export type ThemePrefs = {
  current: string;
  installed: Theme[];
  readingSize: number;
  editorSize: number;
  writing?: WritingOverrides;
};
export const defaults: ThemePrefs = {
  current: "system",
  installed: [],
  readingSize: 14,
  editorSize: 14,
};
function preset(
  id: string,
  name: string,
  mode: Theme["mode"],
  colors: Colors,
  readingFont: Theme["readingFont"] = "system",
): Theme {
  return { schema, id, name, version: "1.0.0", mode, colors, readingFont };
}
export const day = preset("adatom.jade", "青瓷", "light", {
  surface: "#ffffff",
  quiet: "#f4f8f6",
  ink: "#1b302c",
  muted: "#526863",
  brand: "#175e50",
  onBrand: "#ffffff",
  tint: "#e2f2eb",
});
export const dusk = preset("adatom.dusk", "松夜", "dark", {
  surface: "#182424",
  quiet: "#111b1c",
  ink: "#e4efec",
  muted: "#a2b9b4",
  brand: "#89d7ba",
  onBrand: "#122c26",
  tint: "#253e39",
});
export const paper = preset(
  "adatom.paper",
  "暖纸",
  "light",
  {
    surface: "#fffaf0",
    quiet: "#f5eedf",
    ink: "#392e26",
    muted: "#716051",
    brand: "#874322",
    onBrand: "#fffcf6",
    tint: "#f6e6d1",
  },
  "serif",
);
export const builtins = [day, paper, dusk];
export const sample: Theme = {
  schema,
  id: "studio.indigo",
  name: "靛蓝",
  version: "1.0.0",
  author: "Adatom",
  mode: "light",
  colors: {
    surface: "#fcfcff",
    quiet: "#f2f4fa",
    ink: "#222b42",
    muted: "#515e7e",
    brand: "#3b4f9a",
    onBrand: "#ffffff",
    tint: "#e6ecfc",
  },
  radius: 10,
  readingFont: "system",
};
export function activeTheme(prefs: ThemePrefs, night: boolean) {
  return (
    [...builtins, ...prefs.installed].find((t) => t.id === prefs.current) ??
    (night ? dusk : day)
  );
}
function luminance(hex: string) {
  const c = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) =>
      v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4),
    );
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// Keep device preferences independent of the portable theme file. Each
// appearance has its own set of overrides when the OS changes at night.
export const writingLabels = {
  comment: "注释",
  command: "命令",
  math: "公式",
  number: "数字",
  reference: "引用与标签",
  argument: "环境与路径",
};
export type WritingRole = keyof typeof writingLabels;
export type WritingColors = Record<WritingRole, string>;
type WritingOverrides = Partial<Record<Theme["mode"], Partial<WritingColors>>>;
export const writingRoles = Object.keys(writingLabels) as WritingRole[];
const inks: Record<Theme["mode"], WritingColors> = {
  light: {
    comment: "#247344",
    command: "#215ab6",
    math: "#803fac",
    number: "#a44b0b",
    reference: "#ae305e",
    argument: "#006c7a",
  },
  dark: {
    comment: "#87d59d",
    command: "#90beff",
    math: "#d6abff",
    number: "#ffbb78",
    reference: "#ff9fbd",
    argument: "#61d7d5",
  },
};
function readWriting(value: unknown) {
  const result: WritingOverrides = {};
  if (!value || typeof value !== "object") return result;
  for (const mode of ["light", "dark"] as const) {
    const set = (value as WritingOverrides)[mode];
    if (!set || typeof set !== "object") continue;
    for (const role of writingRoles) {
      const color = set[role];
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color))
        (result[mode] ??= {})[role] = color;
    }
  }
  return result;
}
function blend(a: string, b: string, amount: number) {
  const channel = (s: string, i: number) => parseInt(s.slice(i, i + 2), 16);
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(channel(a, i) * (1 - amount) + channel(b, i) * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export function writingPalette(theme: Theme, prefs: ThemePrefs) {
  const { mode, colors } = theme;
  const requested = { ...inks[mode], ...readWriting(prefs.writing)[mode] };
  const resolved = { ...requested };
  const end = mode === "dark" ? "#ffffff" : "#000000";
  // The active line can overlap the selection. A mid-tone custom theme
  // may have too little contrast even at the darkest/lightest text color.
  // In that case tint the backgrounds in the other direction instead.
  function tints(accent: string) {
    const line = mode === "light" ? 0.06 : 0.09;
    const selection = blend(colors.surface, accent, 0.23);
    return [
      blend(colors.surface, accent, line),
      selection,
      blend(selection, accent, line),
    ];
  }
  const accent = tints(colors.brand).every((bg) => contrast(end, bg) >= 4.5)
    ? colors.brand
    : mode === "dark"
      ? "#000000"
      : "#ffffff";
  const backgrounds = [
    colors.surface,
    colors.quiet,
    colors.tint,
    ...tints(accent),
  ];
  for (const role of writingRoles) {
    for (let n = 0; n <= 40; n++) {
      const c = n ? blend(requested[role], end, n / 40) : requested[role];
      resolved[role] = c;
      if (backgrounds.every((b) => contrast(c, b) >= 4.5)) break;
    }
  }
  return { requested, resolved, accent };
}
function exact(
  o: unknown,
  keys: string[],
  where: string,
): asserts o is Record<string, unknown> {
  if (
    !o ||
    typeof o !== "object" ||
    Array.isArray(o) ||
    Object.getPrototypeOf(o) !== Object.prototype
  )
    throw Error(where + "须为 JSON 对象");
  if (Object.keys(o).some((k) => !keys.includes(k)))
    throw Error(where + "含有未支持的字段");
}
function label(value: unknown, limit: number) {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    value.length > 0 &&
    value.length <= limit &&
    !/[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(value)
  );
}
export function parseTheme(json: string): Theme {
  if (new TextEncoder().encode(json).length > maxThemeBytes)
    throw Error("主题文件不能超过 32 KiB");
  let raw: unknown;
  try {
    raw = JSON.parse(json.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("主题应为 UTF-8 JSON，请检查引号、逗号和括号");
  }
  exact(
    raw,
    [
      "schema",
      "id",
      "name",
      "author",
      "version",
      "mode",
      "colors",
      "radius",
      "readingFont",
    ],
    "主题",
  );
  if (raw.schema !== schema) throw Error("仅支持 adatom.theme.v1");
  if (
    typeof raw.id !== "string" ||
    raw.id.length > 64 ||
    !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(raw.id) ||
    raw.id.startsWith("adatom.")
  )
    throw Error("id 需使用小写分段名称，如 studio.indigo，adatom.* 为内置保留");
  if (
    !label(raw.name, 32) ||
    (raw.author !== undefined && !label(raw.author, 64))
  )
    throw Error("请检查主题名称或作者");
  if (
    typeof raw.version !== "string" ||
    !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(raw.version)
  )
    throw Error("版本应形如 1.0.0");
  if (raw.mode !== "light" && raw.mode !== "dark")
    throw Error("mode 应为 light 或 dark");
  if (
    raw.radius !== undefined &&
    !(
      typeof raw.radius === "number" &&
      Number.isInteger(raw.radius) &&
      raw.radius >= 3 &&
      raw.radius <= 14
    )
  )
    throw Error("radius 应为 3 至 14 的整数");
  if (
    raw.readingFont !== undefined &&
    raw.readingFont !== "system" &&
    raw.readingFont !== "serif"
  )
    throw Error("readingFont 只能是 system 或 serif");
  const colors = raw.colors;
  exact(colors, Object.keys(day.colors), "colors");
  for (const k of Object.keys(day.colors)) {
    const v = colors[k];
    if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v))
      throw Error(k + " 必须是 #RRGGBB 六位颜色");
  }
  const c = colors as Colors;
  for (const b of ["surface", "quiet", "tint"] as const) {
    if ((raw.mode === "dark") !== luminance(c[b]) < 0.18)
      throw Error(b + " 的明暗与 mode 不一致");
    for (const f of ["ink", "muted", "brand"] as const) {
      if (contrast(c[f], c[b]) < 4.5)
        throw Error(
          f +
            " 与 " +
            b +
            " 对比度不足 4.5，实测 " +
            contrast(c[f], c[b]).toFixed(2),
        );
    }
  }
  if (contrast(c.onBrand, c.brand) < 4.5)
    throw Error("onBrand 与 brand 对比度不足 4.5");
  return raw as Theme;
}
export function install(p: ThemePrefs, theme: Theme): ThemePrefs {
  const checked = parseTheme(JSON.stringify(theme));
  const rest = p.installed.filter((t) => t.id !== checked.id);
  if (rest.length >= maxThemes)
    throw Error("本机最多安装 24 个主题，请先移除不用的主题");
  return { ...p, installed: [...rest, checked], current: checked.id };
}
export function loadPrefs(text: string | null): ThemePrefs {
  try {
    if (!text || text.length > 1024 * 1024) return defaults;
    const data = JSON.parse(text);
    const installed: Theme[] = [];
    if (!Array.isArray(data.installed)) return defaults;
    for (const item of data.installed.slice(0, maxThemes)) {
      try {
        const t = parseTheme(JSON.stringify(item));
        if (!installed.some((x) => x.id === t.id)) installed.push(t);
      } catch {
        /* A broken plugin must not break app startup. */
      }
    }
    const size = (v: number) =>
      Number.isInteger(v) && v >= 12 && v <= 20 ? v : 14;
    const current = [...builtins, ...installed].some(
      (t) => t.id === data.current,
    )
      ? data.current
      : "system";
    const writing = readWriting(data.writing);
    return {
      current,
      installed,
      readingSize: size(data.readingSize),
      editorSize: size(data.editorSize),
      ...(Object.keys(writing).length ? { writing } : {}),
    };
  } catch {
    return defaults;
  }
}
export function applyTheme(root: HTMLElement, p: ThemePrefs, night: boolean) {
  const t = activeTheme(p, night);
  root.dataset.appearance = t.mode;
  root.dataset.theme = t.id;
  const { resolved, accent } = writingPalette(t, p);
  root.style.setProperty("--syntax-accent", accent);
  for (const role of writingRoles)
    root.style.setProperty("--syntax-" + role, resolved[role]);
  for (const key of Object.keys(day.colors) as (keyof Colors)[]) {
    root.style.setProperty(
      "--" + (key === "onBrand" ? "on-brand" : key),
      t.colors[key],
    );
  }
  root.style.setProperty("--radius", (t.radius ?? 7) + "px");
  root.style.setProperty("--reading-size", p.readingSize + "px");
  root.style.setProperty("--editor-size", p.editorSize + "px");
  root.style.setProperty(
    "--reading-font",
    t.readingFont === "serif"
      ? '"Iowan Old Style","Songti SC","STSong",Georgia,serif'
      : "inherit",
  );
}
