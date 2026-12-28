// Dedicated debug build with VITE_ADATOM_QA=1. Runs the embedded diagnostic
// in an isolated disposable profile. No external browser driver.
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { sheetFixture } from "./worksheet-fixture.mjs";
import { sample } from "../src/sample.ts";
const root = mkdtempSync(join(tmpdir(), "adatom-selftest-"));
const exe = resolve(
  process.platform === "win32"
    ? "target/debug/adatom.exe"
    : process.platform === "darwin"
      ? "target/debug/bundle/macos/Adatom QA.app/Contents/MacOS/adatom"
      : "target/debug/adatom",
);
try {
  // Check for named TeX workspaces before removing the test profile.
  const scratch = join(root, "scratch");
  mkdirSync(scratch, { mode: 0o700 });
  const backup = process.env.ADATOM_TEST_BACKUP;
  if (!backup) {
    writeFileSync(join(root, "measurements.xlsx"), sheetFixture());
    writeFileSync(join(root, "notes.pdf"), sample());
    copyFileSync("src-tauri/icons/icon.png", join(root, "example.png"));
  }
  if (backup) {
    const r = spawnSync(
      resolve(
        "target/debug/adatom-library" +
          (process.platform === "win32" ? ".exe" : ""),
      ),
      ["restore", backup, join(root, "libraries/local-v1")],
      { encoding: "utf8" },
    );
    if (r.status !== 0) throw Error(r.stderr);
  }
  for (const phase of backup
    ? [process.env.ADATOM_QA_ALL_PAGES === "1" ? "allpages" : "copy"]
    : ["first", "restart", "reopen"]) {
    const p = spawnSync(exe, ["--adatom-fixture-window"], {
      env: {
        ...process.env,
        ADATOM_TEST_HOME: root,
        ADATOM_DIAGNOSTIC: phase,
        TMPDIR: scratch,
        TEMP: scratch,
        TMP: scratch,
      },
      encoding: "utf8",
      timeout: backup ? 1200000 : 180000,
      killSignal: "SIGKILL",
    });
    console.log(p.stderr.slice(-2600));
    if (readdirSync(scratch).some((name) => name.startsWith("adatom-tex-")))
      throw Error("TeX workspace left after " + phase);
    if (phase === "restart" && process.env.ADATOM_TEST_VIEWS === "1") {
      mkdirSync(".tools/views", { recursive: true });
      for (const name of [
        "shelf",
        "library-return",
        "library-narrow",
        "library-chat",
        "library-chat-small",
        "themes",
        "writing-palette",
        "fonts",
        "plugins",
        "theme-plugin",
        "reading-sheet",
        "dark-shelf",
        "dark-editor",
        "dark-project",
        "citation-audit",
        "reminders",
        "sync-tip",
        "comments",
        "narrow-preview",
        "hits",
        "editor",
        "project",
        "project-access",
        "file-menu",
        "file-delete",
        "selection",
        "chat",
        "revision",
        "review-small",
        "dataset",
        "workbook",
        "project-small",
        "chapters",
        "reader",
        "translation",
        "project-translation",
        "narrow",
        "intent",
        "ai",
        "chat-history",
        "native-list",
        "native-chat",
        "native-recent",
        "desktop-list",
        "desktop-chat",
        "personal-sync",
        "temporary-chat",
        "notes",
        "discovery",
        "evidence",
        "health",
        "backup",
      ]) {
        const file = name + ".png";
        if (existsSync(join(root, file)))
          copyFileSync(join(root, file), join(".tools/views", file));
      }
    }
    if (p.error || p.status !== 0 || !p.stderr.includes("QA OK " + phase))
      throw Error(
        "Embedded diagnostic failed: " + phase + " " + (p.error || p.status),
      );
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
