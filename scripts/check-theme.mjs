// Offline authoring check. No app profile, web view or file writes.
import { open, lstat } from "node:fs/promises";
import { parseTheme, maxThemeBytes, contrast } from "../src/themes.ts";

async function check(path) {
  const info = await lstat(path);
  if (!info.isFile() || !info.size || info.size > maxThemeBytes)
    throw Error("请选择不超过 32 KiB 的普通 JSON 文件");
  const handle = await open(path, "r");
  try {
    const bytes = Buffer.alloc(maxThemeBytes + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        used,
        bytes.length - used,
        null,
      );
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > maxThemeBytes) throw Error("超过 32 KiB");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, used),
    );
    const theme = parseTheme(text);
    const c = theme.colors;
    console.log(theme.name, theme.id, theme.version, theme.mode);
    const report = (fg, bg) =>
      console.log(
        "  " + fg + " / " + bg + "  " + contrast(c[fg], c[bg]).toFixed(2),
      );
    for (const fg of ["ink", "muted", "brand"])
      for (const bg of ["surface", "quiet", "tint"]) report(fg, bg);
    report("onBrand", "brand");
  } finally {
    await handle.close();
  }
}
const paths = process.argv.slice(2);
if (!paths.length) {
  console.error("用法  scripts/dev node scripts/check-theme.mjs my-theme.json");
  process.exitCode = 2;
}
for (const path of paths) {
  try {
    if (!path.toLowerCase().endsWith(".json")) throw Error("请选择 .json 文件");
    await check(path);
  } catch (e) {
    console.error("校验失败", e instanceof Error ? e.message : "文件不可用");
    process.exitCode = 1;
  }
}
