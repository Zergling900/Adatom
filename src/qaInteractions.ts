import { exerciseGuide } from "./guideExercise";
import { exercisePicker } from "./fontExercise";
import { invoke } from "@tauri-apps/api/core";
import {
  api,
  blank,
  change,
  create,
  selectRows,
  type Snapshot,
  type Article,
} from "./model";
import { draft, prepare, templates, type Template } from "./writing";
import { openPDF, pageText } from "./pdf";
import { threads } from "./chatHistory";
import { sample as themeSample } from "./themes";
import { sample as fixturePDF } from "./sample";

// Synthetic replies for the isolated diagnostic WebView only. The Rust QA
// backend separately refuses real writing requests, including when this queue is empty.
const fixtureAnswers: string[] = [];
export function nativeExamples() {
  const id = "99999999-2222-4444-a888-111111111111";
  return {
    list: {
      entries: [
        { id, title: "表面扩散 · 引言与证据核对", updated: Date.now() },
        {
          id: "99999999-2222-4444-a888-111111111112",
          title: "方法章节的结构与术语",
          updated: Date.now() - 86400000,
        },
      ],
    },
    page: {
      id,
      lines: [
        { role: "user" as const, text: "上次讨论的引言应该从哪里开始？" },
        {
          role: "assistant" as const,
          text: "先说明研究对象和未解决的问题，再交代对照实验。方法细节可以留给下一节。\n\n**下一步**　用同一组条件对比两条路径，区分观测结果和机制解释。",
        },
      ],
    },
  };
}
export function fixtureReply() {
  const answer = fixtureAnswers.shift();
  if (!answer) throw Error("缺少离线对话样例");
  return answer;
}
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const trace = (message: string) => invoke<string>("diagnostic", { message });
const shot = async (s: string) => {
  await wait(300);
  await trace("capture " + s);
};
async function until<T>(
  label: string,
  read: () => T | undefined | null | false,
  ms = 6500,
): Promise<T> {
  const end = Date.now() + ms;
  do {
    const value = read();
    if (value) return value;
    await wait(65);
  } while (Date.now() < end);
  throw Error(
    "timeout " +
      label +
      " " +
      (
        document.querySelector(
          ".compileError,.texWarn,.failure,[role=alert],.writer .status",
        )?.textContent || ""
      ).slice(0, 450),
  );
}
const query = (s: string) => document.querySelector<HTMLElement>(s);
async function itemMenu(selector: string, corner = false) {
  const row = await until(selector, () => query(selector));
  const rect = row.getBoundingClientRect();
  row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: corner ? innerWidth - 1 : rect.left + rect.width * 0.65,
      clientY: corner ? innerHeight - 1 : rect.top + rect.height / 2,
    }),
  );
  const menu = await until("context menu", () => query(".contextMenu"));
  const b = menu.getBoundingClientRect();
  if (b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth)
    throw Error("context menu clipped");
  return menu;
}
async function projectMenu() {
  const row = (name: string) =>
    '.treeRow[data-file="writing/' + name + '.txt"]';
  const tab = (name: string) =>
    '.fileTab[data-file="writing/' + name + '.txt"]';
  const file = row("menu-test");
  if (/Mac/i.test(navigator.platform)) {
    await itemMenu(file);
    await button("复制文件路径", ".contextMenu");
    await until("private macOS pasteboard readback", () =>
      query(".toast")?.textContent?.includes("已复制完整路径"),
    );
    await trace("absolute path verified on an isolated pasteboard");
  }
  await click(file + " [role=treeitem]");
  await until("fixture loaded", () =>
    query(".cm-content")?.textContent?.includes("Synthetic file"),
  );
  await itemMenu(file);
  await shot("file-menu");
  await click('.contextMenu [aria-label="重命名"]');
  const input = () =>
    until("name input", () =>
      document.querySelector<HTMLInputElement>(
        "dialog[open] .fileActionBody input",
      ),
    );
  const field = await input();
  if (field.selectionStart !== 0 || field.selectionEnd !== "menu-test".length)
    throw Error("extension must be unselected");
  async function rename(next: string) {
    const box = await input();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(box, next);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await button("重命名", "dialog[open]");
  }
  await rename("main.tex");
  await until("reject occupied name", () =>
    query(".fileActionBody [role=alert]"),
  );
  await rename("新文件.txt");
  await until(
    "renamed tab and row",
    () =>
      !query(file) &&
      query(row("新文件")) &&
      query(tab("新文件") + ".selected"),
  );
  const title = query(tab("新文件") + " [role=tab]")!;
  title.focus();
  title.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: /Mac/i.test(navigator.platform) ? "Enter" : "F2",
      bubbles: true,
      cancelable: true,
    }),
  );
  await rename("menu-test.txt");
  await until("shortcut rename", () => query(file) && query(tab("menu-test")));
  await itemMenu(tab("menu-test"), true);
  await button("删除…", ".contextMenu");
  await shot("file-delete");
  await button("取消", "dialog[open]");
  if (!query(file)) throw Error("file missing after cancel");
  await click('.fileTab[data-file="writing/main.tex"] [role="tab"]');
  await until("main text before managing other files", () =>
    query(".cm-content")?.textContent?.includes(
      "Adsorption on a model surface",
    ),
  );
  const { EditorView } = await import("@codemirror/view");
  const editor = EditorView.findFromDOM(query(".cm-content")!)!;
  const originalSelection = editor.state.selection;
  editor.dispatch({ selection: { anchor: 7, head: 14 } });
  await itemMenu(file);
  await click('.contextMenu [aria-label="重命名"]');
  await rename("background.txt");
  await until(
    "inactive rename in place",
    () => query(tab("background")) && !query(file),
  );
  await itemMenu(row("background"));
  await button("删除…", ".contextMenu");
  await click("dialog[open] .confirmTrash:not(:disabled)");
  await until(
    "trash closes just this tab",
    () =>
      !query(row("background")) &&
      !query(tab("background")) &&
      query(".cm-content")?.textContent?.includes(
        "Adsorption on a model surface",
      ),
  );
  await click('button[title="刷新文件夹"]');
  if (query(file) || query(row("background")))
    throw Error("trashed file reappeared");
  if (
    EditorView.findFromDOM(query(".cm-content")!) !== editor ||
    editor.state.selection.main.anchor !== 7 ||
    editor.state.selection.main.head !== 14
  )
    throw Error("background action disturbed the editor selection");
  editor.dispatch({ selection: originalSelection });
  await trace(
    "file menu, no-clobber rename, shortcut, cancel, isolated recycle and refresh",
  );
}
async function button(label: string, scope = "") {
  const el = await until(label, () =>
    [...document.querySelectorAll<HTMLButtonElement>(scope + " button")].find(
      (b) => !b.disabled && b.offsetWidth && b.textContent?.trim() === label,
    ),
  );
  el.click();
  await wait(100);
}
async function click(s: string) {
  const el = await until(s, () => query(s));
  el.click();
  await wait(110);
}
export async function addSamples(snap: Snapshot) {
  const a = selectRows(snap.revisions, "paper")[0];
  const paper = {
    ...a.data,
    title: "Surface diffusion and the stability of adatoms on tungsten",
    titleZh: "钨表面扩散与吸附原子的稳定性",
    abstractZh: "合成示例比较两个表面位点。",
    authors: ["Demo, Ada", "Sample, Kai", "Lin, Ming"],
    year: "2026",
    journal: "Materials · Sample",
    tags: ["W(110)", "表面扩散", "分子动力学"],
    collections: ["金属表面 / 钨", "方法与验证"],
    citeKey: "Demo:W110",
    // This synthetic paper allows the mock to inspect pages. The native QA
    // bridge independently prohibits real external assistant requests.
    localOnly: false,
    abstract:
      "We compare two surface sites in an illustrative model system. Temperature is held at 300 K. A higher barrier is observed at the step edge. Synthetic example for the reader.",
    status: "reading" as const,
    starred: true,
  };
  const examples = [
    "Thermal fluctuations near terraces and steps",
    "原子尺度下的金属表面迁移与缺陷形成",
    "Vacancy transport across a tilted boundary",
    "Measuring the onset of island formation",
    "Atomistic modeling of adsorption sites",
    "金属表面における原子の運動",
    "Finite-size effects in atomistic simulations",
  ];
  await api("save", {
    edits: [
      change(a, paper),
      create({
        kind: "summary",
        paper: a.doc,
        hash: paper.files[0].hash,
        version: "adatom-reading-v1",
        model: "合成示例",
        scope: "full",
        pageCount: 2,
        parts: 1,
        emptyPages: [],
        unverifiedPages: [],
        sourceVersion: a.rev,
        inputHash: "sample",
        templateHash: "sample",
        text: "模型显示，在相同温度下，吸附原子跨越台阶比沿平台迁移更困难。[p.1] 台阶可能限制长距离扩散，判断这一点还需要对照更多温度下的迁移率。[p.2]\n\n## 研究设置\n\n对照两类表面位点，保持温度为 \\(T = 300\\,\\mathrm{K}\\)。[p.2]\n\n## 阅读时需要留意\n\n这是一份界面测试样例，只用于检查公式、原文定位和阅读布局。",
        evidence: [
          { page: 1, excerpt: "Adatom sample page 1" },
          { page: 2, excerpt: "Adatom sample page 2" },
        ],
      }),
      create({
        kind: "candidate",
        provider: "crossref",
        project: "示例",
        entry: {
          ...blank(),
          title: "How point defects affect migration along terraces",
          abstract: "A synthetic comparison includes matched control surfaces.",
          journal: "Sample Letters",
          year: "2026",
          authors: ["Example, Ada"],
        },
        state: "new",
        score: 1,
        reason: "题名命中检索条件",
        discovered: Date.now(),
        valueReview: {
          priority: true,
          model: "合成示例",
          basis: "abstract",
          why: "设置了几何条件相同的对照面，有助于区分缺陷和晶面取向的影响。",
          check: "温度和边界条件是否一致？",
        },
      }),
      ...examples.map((title, i) =>
        create({
          ...blank(),
          title,
          added: new Date(2020 - i, 1).toISOString(),
          authors: ["Example, Lee", "Test, Jun"],
          year: String(2025 - i),
          journal: "Simulation Notes",
          status: i % 2 ? "unread" : "done",
          tags: [i % 2 ? "材料模拟" : "缺陷"],
          collections: [i % 3 ? "金属表面" : "方法与验证"],
        }),
      ),
    ],
  });
}
export async function templatesCheck(papers: Article[]) {
  const tools = await api<{
    pdflatex: boolean;
    xelatex: boolean;
    bibtex: boolean;
  }>("writeTools");
  if (!tools.pdflatex || !tools.xelatex || !tools.bibtex) {
    await trace("TeX not installed, optional integration skipped");
    return;
  }
  for (const name of Object.keys(templates) as Template[]) {
    const d = draft(name, "Test", "Lab");
    d.tex = d.tex.replace(
      "\\section{",
      "\\cite{" + papers[0].data.citeKey + "}\n\\section{",
    );
    const project = prepare(d, papers);
    const next = await api<{ id: string; warnings: string[] }>("typeset", {
      project,
    });
    if (next.warnings.some((w) => /undefined|couldn't find/i.test(w)))
      throw Error(name + " " + next.warnings.slice(0, 5).join(" "));
    const bytes = await invoke<ArrayBuffer>("preview_pdf", { id: next.id });
    const task = openPDF(bytes);
    const pdf = await task.promise;
    let content = "";
    for (let i = 1; i <= pdf.numPages; i++) content += await pageText(pdf, i);
    if (!/tungsten/i.test(content))
      throw Error("missing reference " + name + " / " + content.slice(-130));
    await task.destroy();
    await trace("typeset " + name);
  }
}
// The top quarter has exactly one line of black type on white. Compare
// its painted pixels with the text layer independently of saved highlights.
function sampleInk(span: HTMLElement) {
  const canvas = document.querySelector<HTMLCanvasElement>(
    ".pdfTile[data-current=true] .paper canvas",
  )!;
  const frame = canvas.getBoundingClientRect(),
    line = span.getBoundingClientRect();
  const w = canvas.width,
    h = Math.ceil(canvas.height / 4);
  const data = canvas.getContext("2d")!.getImageData(0, 0, w, h).data;
  let x0 = w,
    x1 = -1,
    y0 = h,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (data[p + 3] < 180 || data[p] + data[p + 1] + data[p + 2] > 380)
        continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  if (x1 <= x0 || y1 <= y0 || line.height <= 0)
    throw Error("missing painted text");
  const left = frame.left + (x0 * frame.width) / w,
    right = frame.left + ((x1 + 1) * frame.width) / w;
  const top = frame.top + (y0 * frame.height) / canvas.height,
    bottom = frame.top + ((y1 + 1) * frame.height) / canvas.height;
  return {
    outside: Math.max(
      0,
      line.left - left,
      right - line.right,
      line.top - top,
      bottom - line.bottom,
    ),
    centerY: (line.top + line.bottom - top - bottom) / 2,
    height: line.height,
  };
}
function relative(rect: DOMRect) {
  const page = query(
    ".pdfTile[data-current=true] .paper",
  )!.getBoundingClientRect();
  return [rect.left - page.left, rect.top - page.top, rect.width, rect.height];
}
async function selectSample(scope: string, text: string) {
  if (scope === ".paper") {
    await until("painted reader page", () =>
      query(
        '.pdfTile[data-current=true] .paper[aria-busy="false"] .textLayer span',
      ),
    );
    // A programmatic range does not move focus from the previous chat input
    // the way a pointer selection does in WebView2.
    const input = document.activeElement;
    if (
      input instanceof HTMLTextAreaElement ||
      input instanceof HTMLInputElement
    )
      input.blur();
  }
  if (scope !== ".paper") {
    await until("rendered preview text", () =>
      query(
        scope +
          " .pdfTile[data-current=true] [aria-busy=false] .textLayer span",
      ),
    );
    if (
      document.activeElement instanceof HTMLTextAreaElement ||
      document.activeElement instanceof HTMLInputElement
    )
      document.activeElement.blur();
  }
  const span = await until("selectable text in " + scope, () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        (scope === ".paper"
          ? ".pdfTile[data-current=true] .paper"
          : scope + " .pdfTile[data-current=true]") + " .textLayer span",
      ),
    ].find(
      (s) =>
        s.firstChild?.nodeType === Node.TEXT_NODE &&
        s.textContent?.includes(text),
    ),
  );
  const start = span.textContent!.indexOf(text);
  const range = document.createRange();
  range.setStart(span.firstChild!, start);
  range.setEnd(span.firstChild!, start + text.length);
  if (range.getBoundingClientRect().height < 1) throw Error("empty text layer");
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}
async function popupInView(area: string, selector: string) {
  await until("translation beside selection in " + area, () => {
    const bounds = query(area)?.getBoundingClientRect();
    const box = query(selector)?.getBoundingClientRect();
    const selection = window.getSelection();
    if (!bounds || !box || !selection?.rangeCount) return false;
    const text = selection.getRangeAt(0).getBoundingClientRect();
    return (
      box.width > 0 &&
      box.left >= bounds.left - 1 &&
      box.right <= bounds.right + 1 &&
      box.top >= bounds.top - 1 &&
      box.bottom <= bounds.bottom + 1 &&
      (Math.abs(box.top - text.bottom - 10) < 2 ||
        Math.abs(box.bottom - text.top + 10) < 2)
    );
  });
}
export async function interact() {
  const problems = new Set<string>();
  const observer = new MutationObserver(() => {
    const message = query(".toast.failure,.compileError")?.textContent;
    if (message) problems.add(message);
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  await until("shelf", () =>
    query(".listRow.selected .rowTitle")?.textContent?.includes("tungsten"),
  );
  await shot("shelf");
  await click('button[aria-label="设置"]');
  await exercisePicker(() => shot("fonts"));
  await exerciseGuide("adatom.theme.v1", () => shot("plugins"));
  await trace("offline plugin guide and theme example");
  await click(
    'dialog[aria-label="文献库设置"] button[aria-label="关闭对话框"]',
  );
  await trace("font list, selection, persist and restore");
  const theme = async (name: string, save = true) => {
    await click('button[aria-label="设置"]');
    await click('button[aria-label="主题"]');
    await click('.themeTile[aria-label="' + name + '"]');
    await until(
      "preview " + name,
      () =>
        query(".themeTile[aria-pressed=true]")?.getAttribute("aria-label") ===
        name,
    );
    if (!save) {
      await shot("themes");
      await click(".writingPalette summary");
      const picker = await until(
        "writing colors",
        () =>
          document.querySelectorAll(".writingPalette[open] input[type=color]")
            .length === 6 && query(".writingPalette"),
      );
      picker.scrollIntoView({ block: "center" });
      await shot("writing-palette");
    }
    await button(save ? "应用主题" : "取消", 'dialog[aria-label="主题"]');
    await click(
      'dialog[aria-label="文献库设置"] button[aria-label="关闭对话框"]',
    );
  };
  const initialTheme = document.documentElement.dataset.theme;
  await theme("暖纸", false);
  if (document.documentElement.dataset.theme !== initialTheme)
    throw Error("theme preview changed saved appearance");
  await theme("松夜");
  if (document.documentElement.dataset.appearance !== "dark")
    throw Error("dark theme not applied");
  await shot("dark-shelf");
  await theme("青瓷");
  await click('button[aria-label="设置"]');
  await click('button[aria-label="主题"]');
  const studio = 'dialog[aria-label="主题"]';
  const file = document.querySelector<HTMLInputElement>(
    'input[aria-label="选择 JSON 主题"]',
  )!;
  const transfer = new DataTransfer();
  transfer.items.add(
    new File([JSON.stringify(themeSample)], "example.json", {
      type: "application/json",
    }),
  );
  file.files = transfer.files;
  file.dispatchEvent(new Event("change", { bubbles: true }));
  await until(
    "plugin read",
    () => document.documentElement.dataset.theme === themeSample.id,
  );
  await button("应用主题", studio);
  await click('button[aria-label="主题"]');
  await until(
    "plugin persisted",
    () =>
      query(".themeTile[aria-pressed=true]")?.getAttribute("aria-label") ===
      themeSample.name,
  );
  await shot("theme-plugin");
  await button("移除", studio);
  await button("确认移除", studio);
  await click('.themeTile[aria-label="青瓷"]');
  await button("应用主题", studio);
  await click(
    'dialog[aria-label="文献库设置"] button[aria-label="关闭对话框"]',
  );
  await trace(
    "theme preview, cancellation, switching, plugin installation and removal",
  );
  await click(".fullReading > summary");
  await button("宽屏阅读", ".fullReading");
  await until(
    "reading formula and page numbers",
    () => query(".readingSheet .katex") && query(".readingSheet .pageLink"),
  );
  await shot("reading-sheet");
  await click('.readingSheet button[aria-label="核对原文第 2 页"]');
  await until("reading evidence opens exact PDF page", () =>
    query(
      ".pdfTile[data-current=true] .paper .textLayer span",
    )?.textContent?.includes("page 2"),
  );
  await until(
    "continuous page neighbours",
    () => document.querySelectorAll(".pageScroll .pdfTile").length > 1,
  );
  const pages = query(".pageScroll")!;
  pages.scrollTop = 0;
  await until(
    "scroll to first paper page",
    () => query(".pageScroll [data-current=true]")?.dataset.page === "1",
  );
  await click(".readerTools .pdfMode");
  await until(
    "single page mode",
    () => document.querySelectorAll(".pageScroll .pdfTile").length === 1,
  );
  await click('.readerTools button[title="下一页"]');
  await until(
    "single page navigation",
    () => query(".pageScroll [data-current=true]")?.dataset.page === "2",
  );
  await click(".readerTools .pdfMode");
  await until(
    "back to continuous at page two",
    () =>
      query(".pageScroll .pdfFlow[data-mode=continuous] [data-current=true]")
        ?.dataset.page === "2" && pages.scrollTop > 0,
  );
  await trace("vertical PDF scroll, single page and back with retained page");
  await button("文献库", ".tabs");
  if (query(".fullReading[open]")) await click(".fullReading > summary");
  await trace("full reading sheet, formula and inline page jump");
  const selectedTitle = query(".listRow.selected .rowTitleZh");
  if (!selectedTitle?.textContent?.includes("钨表面"))
    throw Error("Chinese title missing");
  const face = selectedTitle.closest<HTMLElement>(".swipeFace")!;
  face.dispatchEvent(
    new WheelEvent("wheel", {
      deltaX: 52,
      deltaY: 1,
      cancelable: true,
      bubbles: true,
    }),
  );
  await until("trackpad reveal", () => query(".swipeRow .trashAction:enabled"));
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await until(
    "cancel without deletion",
    () =>
      !query(".swipeRow .trashAction:enabled") && query(".listRow.selected"),
  );
  await trace("bilingual row and reversible swipe reveal");
  const articleMenu = await itemMenu(".listRow.selected");
  if (!articleMenu.textContent?.includes("删除文献"))
    throw Error("missing article menu");
  articleMenu.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await until("dismiss article menu", () => !query(".contextMenu"));
  function setQuery(value: string) {
    const field = document.querySelector<HTMLInputElement>(
      'input[aria-label="搜索文献"]',
    )!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  setQuery("sample");
  await until("multiple hit pages", () => query(".pageHits summary"));
  await click(".pageHits summary");
  await until("expanded search pages", () =>
    query(".pageHits[open] button[data-page='2'] mark"),
  );
  await shot("hits");
  await click(".pageHits button[data-page='2']");
  await until("second search hit", () =>
    query(
      ".pdfTile[data-current=true] .paper .textLayer span",
    )?.textContent?.includes("page 2"),
  );
  await button("文献库", ".tabs");
  setQuery("");
  await until("clear hits", () => !query(".pageHits"));
  await trace("all matching pages and native jump");

  await click('button[aria-label="设置"]');
  await button("检查文献库完整性", "dialog[open]");
  await until("health report", () =>
    query(".health")?.textContent?.includes("已逐份核对 1 份 PDF"),
  );
  await shot("health");
  await button("加密备份", "dialog[open]");
  await until(
    "two masked passphrase fields",
    () =>
      document.querySelectorAll(".backupPass input[type=password]").length ===
      2,
  );
  if (
    !document.querySelector<HTMLButtonElement>(
      ".backupPass button[type=submit]",
    )?.disabled
  )
    throw Error("empty password accepted");
  query(".backupPass")?.scrollIntoView({ block: "center" });
  await shot("backup");
  const fields = Array.from(
    document.querySelectorAll<HTMLInputElement>(".backupPass input"),
  );
  for (const field of fields) {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, "demo passphrase example");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  await until(
    "matching passphrases",
    () =>
      !document.querySelector<HTMLButtonElement>(
        ".backupPass button[type=submit]",
      )?.disabled,
  );
  await button("取消", ".backupPass");
  await button("校验加密文件", "dialog[open]");
  await until(
    "single verification field",
    () =>
      document.querySelectorAll(".backupPass input[type=password]").length ===
      1,
  );
  if (document.querySelector<HTMLInputElement>(".backupPass input")!.value)
    throw Error("passphrase carried over");
  await button("取消", ".backupPass");
  await button("从备份恢复", ".profiles");
  const source = document.querySelector<HTMLSelectElement>(".profiles select")!;
  source.value = "file";
  source.dispatchEvent(new Event("change", { bubbles: true }));
  await until("encrypted restore", () =>
    query(".profiles .backupPass input[type=password]"),
  );
  await button("取消", ".profiles .backupPass");
  await trace("portable backup controls and restore mode");
  await click('dialog[open] button[aria-label="关闭对话框"]');
  await button("证据表", ".libraryNav");
  await until(
    "evidence records",
    () => document.querySelectorAll(".evidenceScroll tbody tr").length === 3,
  );
  await until("data format", () =>
    query('.evidenceActions select[aria-label="证据导出格式"]'),
  );
  await until("condition and unit", () =>
    query(".evidenceScroll")?.textContent?.includes("温度 300 K"),
  );
  await shot("evidence");
  const project = await until("evidence projects", () =>
    document.querySelector<HTMLSelectElement>('select[aria-label="引用项目"]'),
  );
  project.value = "Lab demo";
  project.dispatchEvent(new Event("change", { bubbles: true }));
  await until(
    "project rows",
    () => document.querySelectorAll(".evidenceScroll tbody tr").length === 1,
  );
  await button("第 2 页", ".evidenceScroll");
  await until("evidence source page", () =>
    query(
      ".pdfTile[data-current=true] .paper .textLayer span",
    )?.textContent?.includes("page 2"),
  );
  await button("文献库", ".tabs");
  await trace("library audit and evidence project jump");
  await shot("small");
  await shot("narrow");
  await shot("normal");
  const selected = query(".listRow.selected")!;
  selected.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await until("text layer", () =>
    query(
      ".pdfTile[data-current=true] .paper .textLayer span",
    )?.textContent?.includes("page 2"),
  );
  await click('button[title="适应宽度"]');
  await wait(350);
  await click('button[title="文内查找"]');
  const term = await until("find input", () =>
    document.querySelector<HTMLInputElement>('input[placeholder="查找全文"]'),
  );
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(term, "page 2");
  term.dispatchEvent(new Event("input", { bubbles: true }));
  const needle = await until("find marker", () => query(".paper .mark.found"));
  const width = needle.getBoundingClientRect().width;
  if (
    width <= 0 ||
    width >=
      query(
        ".pdfTile[data-current=true] .textLayer span",
      )!.getBoundingClientRect().width
  )
    throw Error("search should only mark the phrase");
  await until("found page", () =>
    query('[aria-label="匹配页数"]')?.textContent?.includes("1 页匹配"),
  );
  await click('button[title="关闭查找"]');
  await until("clear markers", () => !query(".paper .mark.found"));
  await trace("exact phrase overlay and removal");
  {
    await selectSample(".paper", "work function");
    await until("inline work function", () =>
      query(".clipBar .translatedLine")?.textContent?.includes("功函数"),
    );
    if (query(".googleSend"))
      throw Error("no external service should be enabled");
    if (import.meta.env.VITE_ADATOM_PORTABLE_QA !== "1") {
      await selectSample(".paper", "The work function is 4.5 eV.");
      await until(
        "Apple inline selection",
        () => {
          const line = query(".clipBar .translatedLine")?.textContent;
          return line?.includes("Apple 翻译") && line.includes("4.5");
        },
        20000,
      );
      await popupInView(".pageScroll", ".clipBar");
      await shot("translation");
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await until("translation dismissed", () => !query(".clipBar"));
    await trace("local inline translation and dismissal");
  }
  const span = await until("text span", () =>
    query(".pdfTile[data-current=true] .paper .textLayer span"),
  );
  const range = document.createRange();
  range.setStart(span.firstChild!, 0);
  range.setEnd(span.firstChild!, 13);
  if (range.toString() !== "Adatom sample")
    throw Error("multi-word selection mismatch");
  const ink = sampleInk(span);
  const picked = relative(range.getBoundingClientRect());
  const selection = getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await until("annotation", () => query(".clipBar"));
  await button("高亮", ".clipBar");
  const highlight = await until("mark", () => query(".mark.highlight"));
  const saved = relative(highlight.getBoundingClientRect());
  const delta = Math.max(...saved.map((n, i) => Math.abs(n - picked[i])));
  await trace(
    "metric dpr=" +
      window.devicePixelRatio.toFixed(2) +
      " ink_outside_css=" +
      ink.outside.toFixed(2) +
      " center_y_css=" +
      ink.centerY.toFixed(2) +
      " highlight_delta_css=" +
      delta.toFixed(2),
  );
  if (
    !Number.isFinite(ink.outside + ink.centerY + delta) ||
    ink.outside > Math.max(3, ink.height * 0.2) ||
    Math.abs(ink.centerY) > ink.height * 0.35 ||
    delta > 2
  )
    throw Error("text layer or saved rectangle out of tolerance");
  await click('button[title="旋转 90°"]');
  await click('button[title="放大"]');
  // Raster and text rendering finish independently of the controls. Check
  // the painted mark at the requested zoom instead of sampling a blank frame.
  await until("rotated annotation at 125%", () => {
    const rect = query(".mark.highlight")?.getBoundingClientRect();
    return (
      query('.readerTools button[title="适应宽度"]')?.textContent === "125%" &&
      rect &&
      rect.width >= 2 &&
      rect.height > rect.width
    );
  });
  await trace("annotation rotation + zoom");
  for (let i = 0; i < 3; i++) await click('button[title="旋转 90°"]');
  await click('button[title="适应宽度"]');
  await until("restored annotation at 100%", () => {
    const rect = query(".mark.highlight")?.getBoundingClientRect();
    return (
      !!rect &&
      Math.abs(rect.width - saved[2]) < 2 &&
      Math.abs(rect.height - saved[3]) < 2
    );
  });
  const root = query(".pageScroll")!;
  root.scrollTop = 0;
  await until(
    "Markdown preview",
    () => query(".note .markdown strong")?.textContent === "test",
  );
  await shot("reader");
  await button("AI", ".workspace");
  await until("reading assistant", () => query(".readerChat textarea"));
  await click('.readerChat button[title="翻译与摘要"]');
  await until("original research tools", () => query(".research"));
  await button("返回聊天", ".inspector");
  await until("reading assistant restored", () =>
    query(".readerChat textarea"),
  );
  await click(".readerTools button.accent");
  await until(
    "three intents",
    () => document.querySelectorAll(".intent").length === 3,
  );
  await shot("intent");
  await click('button[title="上一页"]');
  await click('button[title="放大"]');
  await until("page switch", () =>
    query(".pdfTile[data-current=true] .textLayer span")?.textContent?.includes(
      "page 1",
    ),
  );
  await button("写作", ".tabs");
  await until("plain chat", () => query(".chatIntro"));
  if (
    query(".chatIntro button,.quickList,.commandMenu,[aria-label='助手模式']")
  )
    throw Error("unexpected task-specific controls");
  const provider = document.querySelector<HTMLSelectElement>(
    'select[aria-label="写作助手"]',
  )!;
  provider.value = "agy";
  provider.dispatchEvent(new Event("change", { bubbles: true }));
  // Exercise both defaults, then inspect outgoing payloads in confirmation mode.
  await click(".writerChat .directHint");
  await until(
    "explicit confirmation preference",
    () => !query(".writerChat .directHint"),
  );
  const fixture = new DataTransfer();
  fixture.items.add(
    new File(
      [
        Uint8Array.from(atob(import.meta.env.VITE_ADATOM_WORD_FIXTURE), (x) =>
          x.charCodeAt(0),
        ),
      ],
      "Word QA.docx",
    ),
  );
  const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(dropEvent, "dataTransfer", { value: fixture });
  query(".writerChat textarea")!.dispatchEvent(dropEvent);
  await until("Word attached to assistant only", () =>
    query(".writerChat .contextChips")?.textContent?.includes("Word QA.docx"),
  );
  await chatMessage("核对 Word 正文");
  const attachedText = await until(
    "Word preview in confirmation mode",
    () => query("dialog[open] .outgoingRequest")?.textContent,
  );
  if (
    !attachedText.includes("钨 · 試料 42") ||
    attachedText.includes("private reaction")
  )
    throw Error("Word context mismatch");
  await button("取消", "dialog[open]");
  await click('.writerChat .contextChips button[title*="Word QA.docx"]');
  await trace("DOCX drag, preview and removal without library import");
  await chatMessage("为一篇合成样例论文规划每一章的段落");
  const example = await until(
    "Gemini blank manuscript preview",
    () => query("dialog[open] .outgoingRequest")?.textContent,
  );
  if (
    !query("dialog[open]")?.textContent?.includes("Gemini") ||
    !example.includes("合成样例论文") ||
    example.includes("Demo:W110") ||
    example.split("\n").at(-1)!.includes("main.tex")
  )
    throw Error("blank planning context leaked library details");
  await button("取消", "dialog[open]");
  await trace(
    "Gemini paragraph planning from an empty editor with no paper contents; cancelled",
  );
  await button("新建稿件", ".writer");
  const input = await until("draft name", () =>
    document.querySelector<HTMLInputElement>(
      ".writer dialog[open] input[required]",
    ),
  );
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(input, "Surface dynamics");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await button("开始写作", "dialog[open]");
  await until("editor", () => query(".cm-editor"));
  await until(
    "new manuscript is private",
    () => query(".chatIntro") && !query(".directHint"),
  );
  await button("引用", ".paneTabs");
  await button("插入引用", ".wSide");
  await until("citation", () =>
    query(".cm-content")?.textContent?.includes("\\cite{Demo:W110}"),
  );
  window.getSelection()?.removeAllRanges();
  await click('.cm-content [data-tex-cite="Demo:W110"]');
  await until("matching article", () =>
    query(".auditPaper")?.textContent?.includes("钨表面"),
  );
  if (!query(".writerChat")?.offsetWidth)
    throw Error("AI dock hidden by citation audit");
  if (query(".citationCheck .auditNotice"))
    throw Error("generated bibliography incorrectly flagged");
  await shot("citation-audit");
  await click('button[aria-label="关闭引用核查"]');
  await trace("editor citation to matching article and local evidence");
  if (import.meta.env.VITE_ADATOM_PORTABLE_QA !== "1") {
    await button("编译", ".writer");
    await button("编译可信源码", "dialog[open]");
    await until(
      "typeset",
      () => query(".texPreview canvas")?.style.width,
      35000,
    );
    await until("notice dismissed", () => !query(".toast"));
    await until(
      "compiled PDF text layer",
      () =>
        query(".texPreview .textLayer span")?.getBoundingClientRect().height,
    );
    await shot("editor");
    await theme("松夜");
    await shot("dark-editor");
    await shot("small");
    await wait(420);
    if (
      !query(".writerChat")?.offsetWidth ||
      !query(".texPreview canvas")?.offsetWidth ||
      query(".writer")!.scrollWidth > window.innerWidth + 2
    )
      throw Error("narrow preview hid chat or overflowed");
    await shot("narrow-preview");
    await shot("normal");
    await theme("青瓷");
    await wait(480);
    await selectSample(".texPreview", "Manuscript");
    await until(
      "translation in compiled PDF",
      () => query(".texPreview .translatedLine span")?.textContent,
      20000,
    );
    await popupInView(".texScroll", ".texPreview .previewTranslation");
    if (query(".texPreview .googleSend"))
      throw Error("compiled PDF must be local");
    await click('.texPreview button[title="关闭译文"]');
    await trace("compiled PDF local selection");
    const handle = await until("compiled preview divider", () =>
      query('.texPreview [role="separator"]'),
    );
    const original = query(".texPreview")!.offsetWidth;
    handle.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
    );
    await until(
      "larger compiled preview",
      () => query(".texPreview")!.offsetWidth > original,
    );
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await until(
      "restore compiled preview",
      () => Math.abs(query(".texPreview")!.offsetWidth - original) < 2,
    );
    await trace("compiled preview divider and reset");
    await button("定位", ".texPreview");
    await until("forward sync", () => query(".texDot"));
  } else {
    await until("draft saved", () =>
      query(".writer")?.textContent?.includes("已保存"),
    );
  }
  await button("文献库", ".tabs");
  async function inspectReturn(view: string) {
    await until("library after writing", () => query(".shelf"));
    const sizes = await until("stable library columns after writing", () => {
      const [nav, shelf, panel] = [".libraryNav", ".shelf", ".inspector"].map(
        (sel) => query(sel)?.getBoundingClientRect(),
      );
      return (
        nav &&
        shelf &&
        panel &&
        !query(".writer")?.offsetWidth &&
        Math.abs(nav.right - shelf.left) < 1 &&
        Math.abs(shelf.right - panel.left) < 1 &&
        Math.abs(panel.right - innerWidth) < 1 &&
        shelf.width >= innerWidth * 0.42 &&
        panel.width >= 270 &&
        panel.width <= Math.max(300, innerWidth * 0.32) &&
        [nav, shelf, panel].map((r) => Math.round(r.width)).join("/")
      );
    });
    await trace(view + " columns " + sizes);
    await shot(view);
  }
  await inspectReturn("library-return");
  await theme("松夜");
  await shot("small");
  await inspectReturn("library-narrow");
  await shot("normal");
  await theme("青瓷");
  await button("写作", ".tabs");
  await until("preserved selection", () =>
    query(".cm-content")?.textContent?.includes("Demo:W110"),
  );
  const snap = await api<Snapshot>("snapshot");
  if (
    !selectRows(snap.revisions, "manuscript")[0].data.tex.includes("Demo:W110")
  )
    throw Error("writer failed to save");
  if (query(".texPreview")) await click('button[title="隐藏排版预览"]');

  async function chatMessage(value: string) {
    const area = await until("question input", () =>
      document.querySelector<HTMLTextAreaElement>(".composer textarea"),
    );
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await click(".sendPrompt:not(:disabled)");
  }
  await model("写作时先讨论表面性质。", "先核对原文中的表面性质。");
  await click(".docTab button");
  await until("same reading assistant", () =>
    query(".readerChat .answer")?.textContent?.includes("核对原文"),
  );
  await until("PDF page restored for discussion", () =>
    query(
      ".pdfTile[data-current=true] .paper .textLayer span",
    )?.textContent?.includes("page 1"),
  );
  await selectSample(".paper", "work function");
  try {
    await until("reading chip", () =>
      query(".readerChat .contextChips")?.textContent?.includes("选段"),
    );
  } catch (error) {
    await trace(
      "reader selection " +
        JSON.stringify({
          ready:
            query(".pdfTile[data-current=true] .paper")?.getAttribute(
              "aria-busy",
            ) === "false",
          selected:
            window.getSelection()?.toString().trim() === "work function",
          popup: !!query(".clipBar"),
          page: query(".readerChat .contextChips")?.textContent?.includes(
            "当前页",
          ),
          focused: document.activeElement?.tagName,
        }),
    );
    throw error;
  }
  const reply = (message: string, actions: object[] = []) =>
    fixtureAnswers.push(JSON.stringify({ message, actions }));
  reply("物理学文献也常用「逸出功」。", [
    { op: "term", source: "work function", translation: "逸出功" },
  ]);
  await chatMessage("把选中的术语按物理学语境加入词典。");
  const chatPayload = async () => {
    const request = await until(
      "reading preview",
      () => query("dialog[open] .outgoingRequest")?.textContent,
    );
    return JSON.parse(request.split("\n").at(-1)!);
  };
  const onlySelection = async () => {
    const s = await chatPayload();
    if (
      s.evidence.length !== 1 ||
      s.evidence[0].text !== "work function" ||
      s.active ||
      s.availableFiles
    )
      throw Error("incorrect selection or writing context");
    return s;
  };
  if (!(await onlySelection()).recentConversation.length)
    throw Error("discussion missing");
  await button("仅发送本轮", "dialog[open]");
  await until(
    "term suggestion",
    () => query(".termProposal del")?.textContent === "功函数",
  );
  if (!query(".clipBar")?.textContent?.includes("功函数"))
    throw Error("term applied without approval");
  await shot("ai");
  await button("更新本机词典", ".termProposal");
  await until("live override", () =>
    query(".clipBar")?.textContent?.includes("逸出功"),
  );
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  await until("whole page chip", () =>
    query(".readerChat .contextChips")?.textContent?.includes("当前页"),
  );
  reply("", [{ op: "searchPages", query: "work function" }]);
  reply("两页都给出 4.5 eV。");
  await chatMessage("其他页的功函数数值相同吗？");
  const first = await chatPayload();
  if (
    first.evidence.length !== 1 ||
    !first.evidence[0].text.includes("page 1") ||
    first.active
  )
    throw Error("wrong page");
  await button("仅发送本轮", "dialog[open]");
  await until("second page approval", () =>
    query("dialog[open]")?.textContent?.includes("补读 PDF"),
  );
  const second = await chatPayload();
  if (
    second.evidence.length !== 2 ||
    !second.evidence[1].text.includes("page 2") ||
    !second.evidence[1].source.includes("命中「work function」") ||
    fixtureAnswers.length !== 1
  )
    throw Error("page read missing or unapproved");
  await button("仅发送本轮", "dialog[open]");
  await until("page comparison completed", () =>
    query(".readerChat")?.textContent?.includes("两页都给出"),
  );
  await button("写作", ".tabs");
  await until("reader discussion in writing", () =>
    query(".writerChat")?.textContent?.includes("两页都给出"),
  );
  await click('.chatHeader button[title="新建对话"]');
  await button("新建对话", "dialog[open]");
  await click('.chatHeader button[title="历史对话"]');
  await until("history list", () =>
    query(".threadRow b")?.textContent?.includes("写作时先讨论"),
  );
  await click(".threadRow .shareToggle input");
  if (threads().filter((t) => t.shared).length !== 1)
    throw Error("chat selection did not persist");
  await shot("chat-history");
  await click(".threadRow button");
  await until("history restored", () =>
    query(".writerChat")?.textContent?.includes("两页都给出"),
  );
  if (query(".termProposal,.directHint,.reviewStrip,.chatWorking"))
    throw Error("replayed old actions");
  await chatMessage("继续刚才的讨论");
  const resumed = await chatPayload();
  if (
    !JSON.stringify(resumed.recentConversation).includes("两页都给出") ||
    !resumed.active ||
    resumed.evidence.some((x: { text: string }) =>
      x.text.includes("Adatom sample page"),
    )
  )
    throw Error("restored history lost or sent an unrequested PDF");
  await button("取消", "dialog[open]");
  await trace(
    "shared chat, reading selection and pages, dictionary approval, history switch, no attachment replay",
  );
  await click('.chatHeader button[title="新建对话"]');
  await button("临时对话", "dialog[open]");
  reply("这是一条临时回答。");
  await chatMessage("仅此窗口的临时提问");
  const temporary = await chatPayload();
  if (temporary.recentConversation.length)
    throw Error("temporary chat inherited earlier context");
  await button("仅发送本轮", "dialog[open]");
  await until("temporary answer", () =>
    query(".writerChat")?.textContent?.includes("这是一条临时回答"),
  );
  await shot("temporary-chat");
  await click('.chatHeader button[title="新建对话"]');
  await button("新建对话", "dialog[open]");
  if (JSON.stringify(threads()).includes("仅此窗口的临时提问"))
    throw Error("temporary answer persisted");
  await trace("temporary discussion excluded from the local archive");
  const beforeNative = JSON.stringify(threads());
  await click('.chatHeader button[title="历史对话"]');
  await button("Antigravity CLI", "dialog[open]");
  await until("native list", () =>
    query("dialog[open] .nativeRow b")?.textContent?.includes("引言与证据"),
  );
  await shot("native-list");
  await click("dialog[open] .nativeRow button");
  await until("native history", () =>
    query(".nativeArchive")?.textContent?.includes("对照实验"),
  );
  if (
    !query(".nativeBar")?.textContent?.includes("复制续聊命令") ||
    query(".reviewStrip,.directHint")
  )
    throw Error("bad native handoff");
  await shot("native-chat");
  await chatMessage("接着上一轮核对实验条件");
  const nativePayload = await chatPayload();
  if (
    nativePayload.recentConversation.length ||
    document
      .querySelector(".outgoingRequest")
      ?.textContent?.includes("对照实验")
  )
    throw Error("native transcript replayed");
  await button("取消", "dialog[open]");
  await click('.chatHeader button[title="历史对话"]');
  await until("local shortcut", () => query(".nativeRecent .nativeRow"));
  await button("Antigravity 桌面版", "dialog[open]");
  await until("desktop history source", () =>
    query("dialog[open] .nativeRow b")?.textContent?.includes("引言与证据"),
  );
  await shot("desktop-list");
  await click("dialog[open] .nativeRow button");
  await until("desktop linked", () =>
    query(".nativeBar")?.textContent?.includes("Antigravity · 桌面版"),
  );
  if (
    !query(".nativeArchive")?.textContent?.includes("对照实验") ||
    query(".nativeBar")?.textContent?.includes("复制续聊命令")
  )
    throw Error("desktop origin or history mismatch");
  await shot("desktop-chat");
  await click('.nativeBar button[aria-label="刷新原生记录"]');
  await until("desktop refreshed", () =>
    query('.nativeBar button[aria-label="刷新原生记录"]:enabled'),
  );
  await click('.chatHeader button[title="历史对话"]');
  await until(
    "separate shortcuts",
    () => document.querySelectorAll(".nativeRecent .nativeRow").length === 2,
  );
  if (
    document.querySelectorAll(".nativeRecent .nativeRow [aria-current=true]")
      .length !== 1
  )
    throw Error("ambiguous active shortcut");
  await shot("native-recent");
  await click(".nativeRecent .nativeRow button:last-child");
  await until(
    "one remaining shortcut",
    () => document.querySelectorAll(".nativeRecent .nativeRow").length === 1,
  );
  await click(".nativeRecent .nativeRow button:last-child");
  await button("关闭", "dialog[open]");
  await click('.chatHeader button[title="新建对话"]');
  await button("新建对话", "dialog[open]");
  if (query(".nativeBar") || JSON.stringify(threads()) !== beforeNative)
    throw Error("native session leaked");
  await trace(
    "native chat import, inert transcript, shortcut removal and isolation",
  );
  await button("打开项目", ".writer .tools");
  await until(
    "working directory",
    () =>
      query(".treeRow[data-file='writing/main.tex']") &&
      query(".cm-content")?.textContent?.includes(
        "Adsorption on a model surface",
      ),
  );
  await until("chat docked right", () => {
    const chat = query(".writerChat"),
      center = query(".texCenter");
    return (
      chat &&
      center &&
      chat.offsetWidth > 0 &&
      chat.getBoundingClientRect().left >=
        center.getBoundingClientRect().right - 1
    );
  });
  await shot("project");
  await button("启用项目助手", ".projectInvite");
  await click(".agentChip");
  await until(
    "working project permission",
    () =>
      document.querySelector<HTMLSelectElement>(".agentSettings select")
        ?.value === "agent",
  );
  await shot("project-access");
  const permission = document.querySelector<HTMLSelectElement>(
    ".agentSettings select",
  )!;
  permission.value = "limited";
  permission.dispatchEvent(new Event("change", { bubbles: true }));
  await until(
    "text-only restored",
    () => !query(".agentChip") && !query(".projectInvite"),
  );
  await click("dialog[open] .dialogTop button");
  await trace(
    "project helper switch is local to the synthetic folder; reverted to text-only",
  );
  await button("文献库", ".tabs");
  await button("AI", ".sideTabs");
  await until("chat follows project back to library", () =>
    query(".readerChat textarea"),
  );
  await inspectReturn("library-chat");
  await shot("small");
  await theme("松夜");
  await inspectReturn("library-chat-small");
  await until("assistant fits after switching", () => {
    const panel = query(".inspector")!.getBoundingClientRect();
    return [".chatHeader", ".composer textarea", ".sendPrompt"].every((sel) => {
      const box = query(".readerChat " + sel)?.getBoundingClientRect();
      return (
        box &&
        box.width > 0 &&
        box.left >= panel.left &&
        box.right <= panel.right + 1 &&
        box.bottom <= panel.bottom + 1
      );
    });
  });
  await shot("normal");
  await theme("青瓷");
  await button("写作", ".tabs");
  await until(
    "project and assistant return",
    () =>
      query(".writerChat textarea") &&
      query(".cm-content")?.textContent?.includes(
        "Adsorption on a model surface",
      ),
  );
  await projectMenu();
  const { EditorView: CodeView } = await import("@codemirror/view");
  const currentSource = () =>
    CodeView.findFromDOM(query(".cm-content")!)!.state.doc.toString();
  const originalSource = currentSource();
  if (!originalSource.includes("中文注释"))
    throw Error("missing comment fixture");
  const syntaxColors = () =>
    until("distinct colors for writing", () => {
      const colors = [
        "",
        " .srcComment",
        " .srcCommand",
        " .srcNumber",
        " .srcMath",
        " .srcReference",
        " .srcArgument",
      ].map((suffix) => {
        const el = query(".editorPane .cm-content" + suffix);
        return el && getComputedStyle(el).color;
      });
      return (
        colors.every(Boolean) &&
        new Set(colors).size === colors.length &&
        colors.join("|")
      );
    });
  const lightColors = await syntaxColors();
  await theme("松夜");
  if ((await syntaxColors()) === lightColors)
    throw Error("writing syntax did not follow appearance");
  const view = CodeView.findFromDOM(query(".editorPane .cm-content")!)!;
  const savedSelection = view.state.selection;
  // A CLI-launched macOS WebView can be behind the active application.
  // Check the real focused selection with the same contrast threshold.
  if (!document.hasFocus()) {
    await trace("focus synthetic editor");
    await until("diagnostic window is active", () => document.hasFocus());
  }
  view.focus();
  const sampleIndex = originalSource.indexOf("Adsorption on a model surface");
  if (sampleIndex < 0) throw Error("dark selection sample missing");
  view.dispatch({
    selection: { anchor: sampleIndex, head: sampleIndex + 10 },
    effects: CodeView.scrollIntoView(sampleIndex, { y: "center" }),
  });
  await wait(150);
  const bg = query(".editorPane .cm-selectionBackground");
  await trace(
    "selection check · document " +
      document.hasFocus() +
      " editor " +
      view.hasFocus +
      " background " +
      (bg ? getComputedStyle(bg).backgroundColor : "absent"),
  );
  await until("focused dark selection has a dark, opaque background", () => {
    const el = query(".editorPane .cm-focused .cm-selectionBackground");
    if (!el) return false;
    const color = getComputedStyle(el).backgroundColor;
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a > 220 && r * 0.213 + g * 0.715 + b * 0.072 < 145;
  });
  await trace("dark editor focused selection stays legible");
  const mathIndex = originalSource.indexOf("$x = 2$");
  if (mathIndex < 0) throw Error("missing hover fixture");
  view.dispatch({
    selection: { anchor: mathIndex + 2 },
    effects: CodeView.scrollIntoView(mathIndex + 2, { y: "center" }),
  });
  const glyph = await until("visible source equation", () => {
    const g = view.coordsForChar(mathIndex + 1);
    const bounds = view.scrollDOM.getBoundingClientRect();
    return g && g.top >= bounds.top && g.bottom <= bounds.bottom && g;
  });
  const x = glyph.left + (glyph.right - glyph.left) * 0.45,
    y = (glyph.top + glyph.bottom) * 0.5;
  const target = document.elementFromPoint(x, y);
  if (!target || !view.contentDOM.contains(target))
    throw Error("formula pointer outside editor");
  target.dispatchEvent(
    new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }),
  );
  await until("KaTeX equation on pointer hover", () =>
    query(".formulaPopover .katex"),
  );
  await trace("CodeMirror math hover, no compiler or external request");
  target.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
  view.dispatch({ selection: savedSelection });
  await shot("dark-project");
  await theme("青瓷");
  if (
    currentSource() !== originalSource ||
    query(".closeFile.unsaved") ||
    (await syntaxColors()) !== lightColors
  )
    throw Error("theme change altered the draft or colors failed to restore");
  await trace("light and dark writing colors preserve source");
  await click('button[aria-label="隐藏中文注释"]');
  if (
    currentSource() !== originalSource ||
    query(".cm-content")?.textContent?.includes("中文注释") ||
    query(".closeFile.unsaved")
  )
    throw Error("hidden comments were edited or visible");
  await shot("comments");
  await click('button[aria-label="显示中文注释"]');
  if (
    currentSource() !== originalSource ||
    !query(".cm-content")?.textContent?.includes("中文注释")
  )
    throw Error("comments not restored");
  await trace("source-preserving Chinese comment toggle");
  async function model(
    prompt: string,
    message: string,
    actions: object[] = [],
  ) {
    fixtureAnswers.push(JSON.stringify({ message, actions }));
    await chatMessage(prompt);
    await button("仅发送本轮", "dialog[open]");
    await until(
      "synthetic chat reply",
      () => fixtureAnswers.length === 0 && !query(".chatWorking"),
    );
  }
  await model(
    "先聊思路，暂时不改。怎样让引言和方法衔接得自然一些？",
    "可以先点明距离和表面能的关系，再说明每个构型如何弛豫。这样读者会更容易理解取样步骤。",
  );
  if (query(".reviewStrip,.treeRow i"))
    throw Error("discussion changed the draft");
  await model(
    "好，按这个思路润色引言和方法，保留原来的含义。",
    "我建议用第一人称串起研究问题和计算步骤，原来的物理含义保持不变。",
    [
      {
        op: "replace",
        path: "writing/main.tex",
        old: "We examine how the surface energy changes with distance.",
        text: "We study the dependence of surface energy on distance.",
      },
      {
        op: "replace",
        path: "writing/main.tex",
        old: "Each configuration was relaxed before sampling the energy.",
        text: "At each distance, we relaxed the configuration before sampling its energy.",
      },
    ],
  );
  await until(
    "red and green code editor",
    () =>
      query(".diffEditor .cm-deletedChunk .cm-deletedLine") &&
      query(".diffEditor .cm-changedLine") &&
      query(".reviewStrip"),
  );
  if (
    query(".treeRow i,.closeFile.unsaved") ||
    !query(".diffEditor [aria-readonly=true]") ||
    !query(".diffEditor")?.textContent?.includes("We study")
  )
    throw Error("unsafe inline review");
  const color = (s: string) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.fillStyle = getComputedStyle(query(s)!).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data;
  };
  const [red, green] = color(".diffEditor .cm-deletedChunk"),
    [r, g] = color(".diffEditor .cm-changedLine");
  if (!(red > green && g > r))
    throw Error("old and new lines must use contrasting colors");
  await shot("revision");
  if (query(".reviewJumps")) {
    await click('[aria-label="下一处修改"]');
    await click('[aria-label="上一处修改"]');
  }
  await click('[aria-label="返回原稿，保留建议"]');
  await until(
    "review original",
    () =>
      query(".cm-content")?.textContent?.includes("We examine") &&
      query(".reviewStrip"),
  );
  await click(".reviewFiles");
  await until("reopened comparison", () =>
    query(".diffEditor .cm-changedLine"),
  );
  await button("全部拒绝", ".reviewStrip");
  await until(
    "rejected cleanly",
    () =>
      query(".cm-content")?.textContent?.includes("We examine") &&
      !query(".reviewStrip,.treeRow i,.closeFile.unsaved"),
  );
  await click('.chatHeader button[title="新建对话"]');
  await button("新建对话", "dialog[open]");
  await model(
    "把论文按大章节拆开，每章单独放在一个 .tex 文件里。",
    "共有四章。建议把正文移入 chapters 目录，用主文件串联各章，标题和作者信息留在原处。",
    [{ op: "split" }],
  );
  const choice = await until("five-file review", () => {
    const el = document.querySelector<HTMLSelectElement>(".reviewHead select");
    return el?.options.length === 5 && query(".diffEditor .cm-changedLine")
      ? el
      : undefined;
  });
  if (choice.value !== "4" || query(".treeRow i,.closeFile.unsaved"))
    throw Error("wrong initial file or premature changes");
  await shot("chat");
  choice.value = "0";
  choice.dispatchEvent(new Event("change", { bubbles: true }));
  await until(
    "new file in review",
    () =>
      query(".diffEditor")?.textContent?.includes("We examine") &&
      query(".reviewLegend")?.textContent?.includes("新建"),
  );
  await shot("small");
  await wait(280);
  await shot("review-small");
  if (
    query(".writer")!.scrollWidth > window.innerWidth + 2 ||
    query(".reviewStrip")!.scrollWidth >
      query(".reviewStrip")!.clientWidth + 2 ||
    !query(".composer textarea")?.offsetHeight
  )
    throw Error("review on a narrow screen");
  await shot("normal");
  await wait(280);
  await button("全部接受", ".reviewStrip");
  await trace(
    "natural chat, inline red and green edits, discard, multi-file review, select file and accept all",
  );
  await until("active chapter", () =>
    query(
      ".fileTab.selected[data-file='writing/chapters/01-introduction.tex']",
    ),
  );
  await click(
    ".treeRow[data-file='writing/chapters/03-results-and-discussion.tex'] button",
  );
  await until("different section", () =>
    query(".cm-content")?.textContent?.includes("energy minimum"),
  );
  await click(".fileTab[data-file='writing/main.tex'] button");
  await until("main file includes", () =>
    query(".cm-content")?.textContent?.includes(
      "\\input{chapters/03-results-and-discussion.tex}",
    ),
  );
  await click(".treeRow[data-file='data/energy.csv'] button");
  await until(
    "scientific data table",
    () =>
      document.querySelectorAll(".sheetGrid tbody tr").length === 33 &&
      query(".chartPreview svg"),
  );
  await click('button[aria-label="选择第 3 行"]');
  await button("附上选中行", ".tableFoot");
  await until("data attachment", () =>
    query(".contextChips")?.textContent?.includes("第 3 行"),
  );
  await shot("dataset");
  await click(".contextChips button:last-child");
  await chatMessage("这一行的数值是多少？");
  const selectedRows = await until(
    "selected rows only",
    () => query("dialog[open] .outgoingRequest")?.textContent,
  );
  if (
    !selectedRows.includes("预览数据行 3–3") ||
    selectedRows.includes("共 33 行")
  )
    throw Error("unselected rows disclosed");
  await button("取消", "dialog[open]");
  await click(
    ".fileTab[data-file='writing/chapters/03-results-and-discussion.tex'] button",
  );
  await until("back to draft", () =>
    query(".cm-content")?.textContent?.includes("energy minimum"),
  );
  await shot("small");
  await wait(360);
  await shot("project-small");
  if (
    query(".writer")!.scrollWidth > window.innerWidth + 2 ||
    query(".texCenter")!.offsetWidth < 280
  )
    throw Error("writer overflow");
  await shot("normal");
  await wait(300);

  const { EditorView } = await import("@codemirror/view");
  const activeEditor = () => EditorView.findFromDOM(query(".cm-content")!)!;
  const cm = activeEditor(),
    at = cm.state.doc.length;
  const marker = "% Run identifier 731583\n";
  cm.dispatch({
    changes: { from: at, insert: marker },
    selection: { anchor: at, head: at + marker.length },
  });
  await until("live editor selection", () =>
    query(".contextChips")?.textContent?.includes(
      "选中 " + marker.length + " 字符",
    ),
  );
  await click(".fileTab[data-file='writing/main.tex'] button");
  await click(
    ".fileTab[data-file='writing/chapters/03-results-and-discussion.tex'] button",
  );
  await until("unsaved tab selection survives", () => {
    const v = activeEditor();
    return (
      v &&
      v.state.selection.main.from === at &&
      v.state.selection.main.to === at + marker.length &&
      v.state.doc.toString().endsWith(marker)
    );
  });
  const tempView = activeEditor();
  const word = "work function";
  tempView.dispatch({
    changes: { from: at, to: at + marker.length, insert: word },
    selection: { anchor: at, head: at + word.length },
  });
  await wait(160);
  await click('button[aria-label="翻译所选文字"]');
  // The reading test approved 逸出功 in the personal dictionary.
  await until("editor personal term translation", () =>
    query(".editorTranslation")?.textContent?.includes("逸出功"),
  );
  await click('.editorTranslation button[aria-label="关闭译文"]');
  await until(
    "editor translation dismissed",
    () => !query(".editorTranslation"),
  );
  for (const shortcut of [
    { key: "t", metaKey: true },
    { key: "t", ctrlKey: true },
    { key: "L", metaKey: true, shiftKey: true },
  ]) {
    tempView.focus();
    const event = new KeyboardEvent("keydown", {
      ...shortcut,
      bubbles: true,
      cancelable: true,
    });
    tempView.contentDOM.dispatchEvent(event);
    if (!event.defaultPrevented)
      throw Error("translation shortcut not handled");
    await until("editor shortcut personal term translation", () =>
      query(".editorTranslation")?.textContent?.includes("逸出功"),
    );
    await click('.editorTranslation button[aria-label="关闭译文"]');
    await until(
      "editor shortcut translation dismissed",
      () => !query(".editorTranslation"),
    );
    if (
      tempView.state.sliceDoc(at, at + word.length) !== word ||
      tempView.state.selection.main.empty
    )
      throw Error("translation changed selection");
  }
  await trace(
    "Cmd+T, Ctrl+T and legacy translation shortcut preserved selection",
  );
  tempView.dispatch({
    changes: { from: at, to: at + word.length, insert: marker },
    selection: { anchor: at, head: at + marker.length },
  });
  await wait(150);
  await trace("editor local translation with unsaved selection");
  const modelMenu = document.querySelector<HTMLSelectElement>(
    'select[aria-label="写作助手"]',
  );
  if (
    !modelMenu ||
    modelMenu.value !== "codex" ||
    [...modelMenu.options]
      .filter((v) => !v.value.includes(":"))
      .map((v) => v.value)
      .join(",") !== "codex,agy,claude" ||
    !modelMenu.querySelector('option[value="codex:gpt-6.3-astra"]')
  )
    throw Error("unexpected writing provider");
  modelMenu.value = "codex:gpt-6.3-astra";
  modelMenu.dispatchEvent(new Event("change", { bubbles: true }));
  const level = await until("model efforts", () =>
    document.querySelector<HTMLSelectElement>(
      'select[aria-label="写作助手思考强度"]:enabled',
    ),
  );
  level.value = "low";
  level.dispatchEvent(new Event("change", { bubbles: true }));
  await until("explicit effort", () => level.value === "low");
  await shot("selection");
  await chatMessage("请核对所选文字里的编号。");
  const outgoing = await until(
    "preview selected text without sending",
    () => query("dialog[open] .outgoingRequest")?.textContent,
  );
  if (!outgoing.includes("731583") || outgoing.includes("energy minimum"))
    throw Error("unexpected selection context");
  await button("取消", "dialog[open]");
  await until("no external data sent", () =>
    query(".messagePair:last-child")?.textContent?.includes("已取消"),
  );
  await trace(
    "Codex preview read unsaved selection across tabs, cancelled before sending",
  );
  activeEditor().dispatch({
    changes: { from: at, to: at + marker.length, insert: "" },
    selection: { anchor: activeEditor().state.doc.line(2).from },
  });
  await wait(120);
  const saveAll = 'button[title^="保存所有修改"]:enabled';
  await click(saveAll);
  // Dirty markers clear before the folder refresh finishes. Closing while
  // the writer is busy would ignore the click and never reopen the folder.
  await until(
    "save complete and no dirty files",
    () =>
      query(saveAll) &&
      !query(".treeRow i") &&
      !query(".closeFile.unsaved") &&
      !query(".compileError"),
  );
  if (import.meta.env.VITE_ADATOM_PORTABLE_QA !== "1") {
    await button("编译", ".writer");
    await button("编译可信源码", "dialog[open]");
    await until(
      "multi file preview",
      () => query(".texPreview canvas")?.style.width,
      35000,
    );
    await button("定位", ".texPreview");
    await until("chapter forward sync", () => query(".texDot"));
    await shot("chapters");
    const marker = query(".texDot")!.getBoundingClientRect();
    await click(".fileTab[data-file='writing/main.tex'] button");
    await until("main before reverse sync", () =>
      query(".fileTab.selected[data-file='writing/main.tex']"),
    );
    query(".texPreview canvas")!.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        clientX: marker.x + 3,
        clientY: marker.y + 14,
      }),
    );
    await until("SyncTeX returns to chapter", () =>
      query(
        ".fileTab.selected[data-file='writing/chapters/03-results-and-discussion.tex']",
      ),
    );
    await trace("SyncTeX round trip to an included chapter");
    await click('button[title="隐藏排版预览"]');
  }
  const previousChapter = query(".fileTab.selected")?.dataset.file;
  const previousSource = currentSource();
  const previousHead = activeEditor().state.selection.main.head;
  if (!previousChapter || !previousSource)
    throw Error("no current chapter before close");
  await button("关闭文件夹", ".explorer");
  await until("folder closed", () => !query(".folderName"));
  await button("打开项目", ".writer .tools");
  await until("restore last chapter instead of opening main.tex", () => {
    return (
      query(".fileTab.selected")?.dataset.file === previousChapter &&
      !!query(".cm-content") &&
      currentSource() === previousSource &&
      activeEditor().state.selection.main.head === previousHead
    );
  });
  await trace("restored last chapter, contents and exact caret");
  await click(".treeRow[data-file='writing/main.tex'] button");
  await until(
    "saved chapter tree",
    () =>
      query(".treeRow[data-file='writing/chapters/01-introduction.tex']") &&
      query(".cm-content")?.textContent?.includes("\\input"),
  );
  await click(
    ".treeRow[data-file='writing/chapters/01-introduction.tex'] button",
  );
  await until("saved chapter body", () =>
    query(".cm-content")?.textContent?.includes("surface energy changes"),
  );
  const xlsx = ".treeRow[data-file='data/measurements.xlsx'] button";
  if (query(xlsx)) {
    await click(xlsx);
    const selector = await until("XLSX visible sheets", () =>
      document.querySelector<HTMLSelectElement>('[aria-label="工作表"]'),
    );
    if (selector.options.length !== 2 || selector.options[0].text !== "Results")
      throw Error("unexpected hidden worksheet");
    await until(
      "cached Excel formula value",
      () =>
        query(".sheetSelector")?.textContent?.includes("含缓存结果") &&
        query(".sheetGrid")?.textContent?.includes("1.5"),
    );
    selector.value = "1";
    selector.dispatchEvent(new Event("change", { bubbles: true }));
    await until(
      "second worksheet",
      () => document.querySelectorAll(".sheetGrid tbody tr").length === 14,
    );
    await chatMessage("这一张工作表里有哪些数据？");
    const autoSheet = await until(
      "active worksheet preview",
      () => query("dialog[open] .outgoingRequest")?.textContent,
    );
    if (!autoSheet.includes("Sweep") || !autoSheet.includes("14 行"))
      throw Error("missing active sheet");
    fixtureAnswers.push(
      "当前工作表 Sweep 有 14 行。可以在图中查看能量随距离的变化，或选中具体行进一步讨论。",
    );
    await button("仅发送本轮", "dialog[open]");
    await until("worksheet report", () =>
      query(".messagePair:last-child .answer")?.textContent?.includes("14 行"),
    );
    await click('button[aria-label="选择第 4 行"]');
    await button("附上选中行", ".tableFoot");
    await until("workbook data chip", () =>
      query(".contextChips")?.textContent?.includes("Sweep"),
    );
    await until(
      "sheet-specific chart",
      () =>
        query(".chartPreview svg") &&
        document.querySelector<HTMLSelectElement>('[aria-label="纵轴"]')
          ?.selectedOptions[0]?.text === "Energy (eV)",
    );
    await until("save notification finished", () => !query(".toast"));
    await shot("workbook");
    await click(".contextChips button:last-child");
    await click(".treeRow[data-file='data/example.png'] button");
    await until(
      "project image",
      () =>
        document.querySelector<HTMLImageElement>(".projectImage img")
          ?.naturalWidth,
    );
    await click(".treeRow[data-file='data/notes.pdf'] button");
    await until("project PDF", () =>
      query(".projectData .tableControls")?.textContent?.includes("1 / 2"),
    );
    {
      await selectSample(".projectPdf", "work function");
      await until("local project translation", () =>
        query(".projectData .translatedLine")?.textContent?.includes("逸出功"),
      );
      if (query(".projectData .googleSend"))
        throw Error("project must be local");
      await popupInView(".projectPdf", ".projectData .previewTranslation");
      await shot("project-translation");
      await click(".projectData .discussSelection");
      await chatMessage("核对预览选段");
      await onlySelection();
      await button("取消", "dialog[open]");
      await click(".contextChips button:last-child");
    }
    await click('.projectData button[title="下一页"]');
    await until(
      "page change clears translation",
      () => !query(".projectData .translatedLine"),
    );
    await until("new project text layer", () =>
      query(
        ".projectPdf .pdfTile[data-current=true] .textLayer span",
      )?.textContent?.includes("page 2"),
    );
    await chatMessage("请概括本页。");
    const payload = await until(
      "page 2 preview",
      () => query("dialog[open] .outgoingRequest")?.textContent,
    );
    if (
      !payload.includes("sample page 2") ||
      payload.includes("sample page 1") ||
      payload.includes("energy minimum")
    )
      throw Error("unexpected PDF scope");
    await button("取消", "dialog[open]");
    await button("附上本页文字", ".projectData");
    await until("PDF attachment", () =>
      query(".contextChips")?.textContent?.includes("p. 2"),
    );
    await click(".fileTab[data-file='data/measurements.xlsx'] button");
    await until(
      "workbook state restored",
      () =>
        query(".sheetGrid tr[aria-selected=true] th")?.textContent?.trim() ===
          "4" &&
        query(".chartPreview svg") &&
        document.querySelector<HTMLSelectElement>('select[aria-label="工作表"]')
          ?.value === "1",
    );
    await click(".fileTab[data-file='data/notes.pdf'] button");
    await until("PDF page restored", () =>
      query(".projectData .tableControls")?.textContent?.includes("2 / 2"),
    );
    await trace("PDF and Excel tab state restored");
    await trace(
      "Excel selected sheet, PNG decoding and PDF single-page subscription preview, cancelled",
    );
  }
  await button("关闭文件夹", ".explorer");
  await until("return to library draft", () =>
    query(".cm-content")?.textContent?.includes("Demo:W110"),
  );
  await trace(
    "project tree, right dock, split, tabs, numeric chart, row attachment, folder save and reopen",
  );

  if (selectRows(snap.revisions, "mark")[0].data.text !== "Adatom sample")
    throw Error("mark text mismatch");
  if (snap.progress[0]?.page !== 1 || snap.progress[0]?.zoom !== 125)
    throw Error("progress not saved by reader");
  await click('button[title="每日发现"]');
  await until("priority reason", () =>
    query(".valueReview.important")?.textContent?.includes("对照面"),
  );
  await shot("reminders");
  await button("明天再看", ".reminderBar");
  await until("deferred", () => !query(".valueReview.important"));
  await button("收件箱 1", 'dialog[aria-label="每日发现"]');
  await button("加入重点提醒", ".reminderBar");
  await until("due again", () => query(".valueReview.important"));
  await button("消除提醒", ".reminderBar");
  await until(
    "dismissed",
    () => !query(".valueReview.important") && !!query(".result .reminderBar"),
  );
  await button("收藏入库", "dialog[open] .result");
  await button("已收藏", 'dialog[aria-label="每日发现"]');
  const attachment = await until("manual PDF attachment", () =>
    document.querySelector<HTMLInputElement>(".discoveryFile input[type=file]"),
  );
  if (query(".discoveryFile")?.textContent?.includes("下载公开 PDF"))
    throw Error("Crossref enabled an automatic URL");
  const upload = new DataTransfer();
  upload.items.add(
    new File([fixturePDF()], "sample.pdf", { type: "application/pdf" }),
  );
  attachment.files = upload.files;
  attachment.dispatchEvent(new Event("change", { bubbles: true }));
  await until(
    "indexed local attachment on saved paper",
    () => query(".discoveryFile") && !query(".discoveryFile input[type=file]"),
  );
  const savedItem = selectRows(
    (await api<Snapshot>("snapshot")).revisions,
    "paper",
  ).find((v) => v.data.source?.startsWith("discovery:"));
  if (!savedItem || savedItem.data.files[0]?.hash !== snap.available[0])
    throw Error("discovery attachment mismatch");
  await trace("saved candidate linked to a user-selected PDF");
  await button("管理订阅", 'dialog[aria-label="每日发现"]');
  const service = document.querySelector<HTMLSelectElement>(
    'select[aria-label="发现服务商"]',
  )!;
  service.value = "claude";
  service.dispatchEvent(new Event("change", { bubbles: true }));
  await until(
    "discovery provider",
    () =>
      document.querySelector<HTMLSelectElement>('select[aria-label="发现模型"]')
        ?.value === "claude",
  );
  await shot("discovery");
  await click('dialog[open] button[aria-label="关闭对话框"]');
  await click('button[aria-label="同步与冲突管理"]');
  await click(".syncForm input[type=checkbox]");
  await button("选择父目录并连接", "dialog[open]");
  await until("paired and opt in off", () =>
    query(".personalSync input:not(:disabled)"),
  );
  if (query(".personalSync input:checked"))
    throw Error("unexpected automatic sharing");
  await click(
    '.personalSync input[aria-label="同步手动选中的对话"]:not(:disabled)',
  );
  await until("chat enrolled", () =>
    query(
      '.personalSync input[aria-label="同步手动选中的对话"]:checked:not(:disabled)',
    ),
  );
  await click('.personalSync input[aria-label="同步个人词典"]:not(:disabled)');
  await until("dictionary enrolled", () =>
    query(
      '.personalSync input[aria-label="同步个人词典"]:checked:not(:disabled)',
    ),
  );
  await button("立即同步", "dialog[open]");
  await until(
    "encrypted personal copies",
    () => document.querySelectorAll(".personalSync label small").length === 2,
    20000,
  );
  await shot("personal-sync");
  const copies = await api<{ copies: { rows: unknown[] }[] }>(
    "personalCopies",
    { kind: "chats" },
  );
  const printed = JSON.stringify(copies);
  if (
    copies.copies.length !== 1 ||
    copies.copies[0].rows.length !== 1 ||
    !printed.includes("两页都给出") ||
    printed.includes("仅此窗口的临时提问") ||
    printed.includes("main.tex") ||
    printed.includes("Adatom sample page")
  )
    throw Error("personal sync did not match selection");
  await button("关闭", "dialog[open]");
  const syncButton = query('button[aria-label="同步与冲突管理"]')!;
  syncButton.blur();
  syncButton.focus();
  await until("sync tip", () =>
    query(".syncTip")?.textContent?.includes("个人词典"),
  );
  if (query(".syncTip")!.textContent!.includes("Adatom-v1"))
    throw Error("tooltip exposed a path");
  await shot("sync-tip");
  syncButton.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await until("tip dismissed", () => !query(".syncTip"));
  await trace(
    "selective encrypted sync, terms and visible sizes in a temporary exchange directory",
  );
  // Exit from a live chapter, with a transcript and unsent composer text.
  await button("写作", ".tabs");
  await button("打开项目", ".writer .tools");
  await until(
    "actual reopen project",
    () =>
      query(".folderName") &&
      query(
        ".treeRow[data-file='writing/chapters/01-introduction.tex'] button",
      ),
  );
  await click(
    ".treeRow[data-file='writing/chapters/01-introduction.tex'] button",
  );
  await until("chapter loaded before app restart", () =>
    query(".cm-content")?.textContent?.includes("surface energy changes"),
  );
  activeEditor().dispatch({ selection: { anchor: 11 } });
  if (!query(".writerChat textarea")?.offsetWidth)
    await button("助手", ".writer .tools");
  await model("QA 续接普通会话", "仅用于 QA 的续接回答");
  const draftBox = query(".writerChat textarea")!;
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )!.set!.call(draftBox, "尚未发送的 QA 草稿");
  draftBox.dispatchEvent(new Event("input", { bubbles: true }));
  await until(
    "stored QA composer",
    () =>
      document.querySelector<HTMLTextAreaElement>(".writerChat textarea")
        ?.value === "尚未发送的 QA 草稿",
  );
  await wait(410);
  observer.disconnect();
  if (problems.size) throw Error([...problems].join(" ").slice(0, 500));
  await trace("native UI selection, progress write, intent and writer");
}

export async function verifyRestart() {
  const { EditorView } = await import("@codemirror/view");
  await until(
    "external writer, last tab and cursor across native restart",
    () => {
      const source = query(".editorPane .cm-content");
      return (
        query(".fileTab.selected")?.dataset.file ===
          "writing/chapters/01-introduction.tex" &&
        source?.textContent?.includes("surface energy changes") &&
        EditorView.findFromDOM(source)?.state.selection.main.head === 11
      );
    },
  );
  await until("completed transcript and unsent draft on restart", () => {
    const box = document.querySelector<HTMLTextAreaElement>(
      ".writerChat textarea",
    );
    return (
      !!box?.offsetWidth &&
      box.value === "尚未发送的 QA 草稿" &&
      query(".writerChat")?.textContent?.includes("仅用于 QA 的续接回答")
    );
  });
  if (query("dialog[open],.chatWorking,.reviewStrip"))
    throw Error("restart replayed operation");
  await trace(
    "restored project, chapter caret and chat draft after process restart",
  );
}
