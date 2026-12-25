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
  range.setEnd(span.firstChild!, 6);
  const selection = getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await until("annotation", () => query(".clipBar"));
  await button("高亮", ".clipBar");
  await until("mark", () => query(".mark.highlight"));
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
  if (selectRows(snap.revisions, "mark")[0].data.text !== "Adatom")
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
