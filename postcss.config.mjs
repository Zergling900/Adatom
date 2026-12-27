// Scale only authored interface type. Keep dimensions, diagrams, PDF, formulas,
// theme-controlled text, and the recovery dialog independent of this preference.
const typography = {
  postcssPlugin: "app-typography",
  Declaration(decl) {
    if (!["font", "font-size"].includes(decl.prop)) return;
    const file = decl.source?.input?.file?.replaceAll("\\", "/") ?? "";
    if (!/\/src\/[^/]+\.css$/.test(file) || /\/(node_modules\/|src\/typography\.css$)/.test(file)) return;
    const m = decl.value.match(/^((?:(?:bold|\d{3}|italic|normal)\s+)*)(\d+(?:\.\d+)?px)(?=\/|\s|$)/);
    if (!m) return;
    const code = /--mono\b|--picked-code|monospace/.test(decl.value);
    const role = code ? "code" : "ui";
    decl.value = m[1] + "calc(" + m[2] + " * var(--picked-" + role + "-scale, 1))" + decl.value.slice(m[0].length);
  }
};
export default {plugins:[typography]};
