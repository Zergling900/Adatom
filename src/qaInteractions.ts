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
        document.querySelector(".compileError,.texWarn,.failure,[role=alert]")
          ?.textContent || ""
      ).slice(0, 450),
  );
}
const query = (s: string) => document.querySelector<HTMLElement>(s);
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
    authors: ["Demo, Ada", "Sample, Kai", "Lin, Ming"],
    year: "2026",
    journal: "Materials · Sample",
    tags: ["W(110)", "表面扩散", "分子动力学"],
    collections: ["金属表面 / 钨", "方法与验证"],
    citeKey: "Demo:W110",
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
// The fixture has exactly one line of black type on a white page. Compare
// its painted pixels with the text layer independently of saved highlights.
function sampleInk(span: HTMLElement) {
  const canvas = document.querySelector<HTMLCanvasElement>(".paper canvas")!;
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
  const page = query(".paper")!.getBoundingClientRect();
  return [rect.left - page.left, rect.top - page.top, rect.width, rect.height];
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
    query(".paper .textLayer span")?.textContent?.includes("page 2"),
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
  await button("证据表", ".sidebar");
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
    query(".paper .textLayer span")?.textContent?.includes("page 2"),
  );
  await button("文献库", ".tabs");
  await trace("library audit and evidence project jump");
  await shot("small");
  await shot("narrow");
  await shot("normal");
  const selected = query(".listRow.selected")!;
  selected.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await until("text layer", () =>
    query(".paper .textLayer span")?.textContent?.includes("page 2"),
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
    width >= query(".textLayer span")!.getBoundingClientRect().width
  )
    throw Error("search should only mark the phrase");
  await until("found page", () =>
    query('[aria-label="匹配页数"]')?.textContent?.includes("1 页匹配"),
  );
  await click('button[title="关闭查找"]');
  await until("clear markers", () => !query(".paper .mark.found"));
  await trace("exact phrase overlay and removal");
  const span = await until("text span", () => query(".paper .textLayer span"));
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
  await wait(320);
  const rect = query(".mark.highlight")?.getBoundingClientRect();
  if (!rect || rect.width < 2 || rect.height <= rect.width)
    throw Error("rotation mismatch");
  await trace("annotation rotation + zoom");
  for (let i = 0; i < 3; i++) await click('button[title="旋转 90°"]');
  await click('button[title="适应宽度"]');
  const root = query(".pageScroll")!;
  root.scrollTop = 0;
  await until(
    "Markdown preview",
    () => query(".note .markdown strong")?.textContent === "test",
  );
  await shot("reader");
  await button("AI", ".workspace");
  await shot("ai");
  await click(".readerTools button.accent");
  await until(
    "three intents",
    () => document.querySelectorAll(".intent").length === 3,
  );
  await shot("intent");
  await click('button[title="上一页"]');
  await click('button[title="放大"]');
  await until("page switch", () =>
    query(".textLayer span")?.textContent?.includes("page 1"),
  );
  await button("写作", ".tabs");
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
  await button("插入引用", ".wSide");
  await until("citation", () =>
    query(".cm-content")?.textContent?.includes("\\cite{Demo:W110}"),
  );
  if (import.meta.env.VITE_ADATOM_PORTABLE_QA !== "1") {
    await button("编译", ".writer");
    await button("编译可信源码", "dialog[open]");
    await until(
      "typeset",
      () => query(".texPreview canvas")?.style.width,
      35000,
    );
    await until("notice dismissed", () => !query(".toast"));
    await shot("editor");
    await button("定位", ".texPreview");
    await until("forward sync", () => query(".texDot"));
  } else {
    await until("draft saved", () =>
      query(".writer")?.textContent?.includes("已保存"),
    );
  }
  await button("文献库", ".tabs");
  await button("写作", ".tabs");
  await until("preserved selection", () =>
    query(".cm-content")?.textContent?.includes("Demo:W110"),
  );
  const snap = await api<Snapshot>("snapshot");
  if (
    !selectRows(snap.revisions, "manuscript")[0].data.tex.includes("Demo:W110")
  )
    throw Error("writer failed to save");
  if (selectRows(snap.revisions, "mark")[0].data.text !== "Adatom sample")
    throw Error("mark text mismatch");
  if (snap.progress[0]?.page !== 1 || snap.progress[0]?.zoom !== 125)
    throw Error("progress not saved by reader");
  await click('button[title="每日发现"]');
  await shot("discovery");
  await click('dialog[open] button[aria-label="关闭对话框"]');
  observer.disconnect();
  if (problems.size) throw Error([...problems].join(" ").slice(0, 500));
  await trace("native UI selection, progress write, intent and writer");
}
