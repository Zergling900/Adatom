import { invoke } from "@tauri-apps/api/core";
import {
  api,
  create,
  err,
  intent,
  selectRows,
  type Snapshot,
  type Hit,
} from "./model";
import { importPDF, openPDF, readPDF, pageText, recognizePage } from "./pdf";
import { newObservation } from "./observations";
import { bindDevice } from "./localKeys";
import { threads } from "./chatHistory";
import { readTerms } from "./personalTerms";
import { sample } from "./sample";
import {
  addSamples,
  templatesCheck,
  interact,
  verifyRestart,
} from "./qaInteractions";
import { defaultConfig, encoder, translation, summarize } from "./semantic";

async function check(message: string, condition = true) {
  if (!condition) throw Error("failed: " + message);
  return invoke<string>("diagnostic", { message });
}
export async function diagnose() {
  const phase = await check("begin");
  try {
    let snap = await api<Snapshot>("snapshot");
    if (phase === "reopen") {
      await check(
        "reader restart page and zoom",
        snap.progress[0]?.page === 1 && snap.progress[0]?.zoom === 125,
      );
      await check(
        "marks and manuscript persist",
        selectRows(snap.revisions, "mark")[0]?.data.text === "Adatom sample" &&
          selectRows(snap.revisions, "manuscript")[0]?.data.tex.includes(
            "Demo:W110",
          ),
      );
      await check(
        "reading, reminder choice and saved attachment after restart",
        selectRows(snap.revisions, "summary").some(
          (r) =>
            r.data.version === "adatom-reading-v1" &&
            r.data.evidence?.[1].page === 2,
        ) &&
          selectRows(snap.revisions, "candidate").some(
            (r) => r.data.reminder === "dismissed" && r.data.state === "saved",
          ) &&
          selectRows(snap.revisions, "paper").some(
            (r) =>
              r.data.source?.startsWith("discovery:") &&
              r.data.files.length === 1,
          ),
      );
      bindDevice(snap.device);
      await check(
        "dictionary and inert transcripts after restart",
        readTerms().some(
          (t) => t.source === "work function" && t.translation === "逸出功",
        ) &&
          threads().some((t) =>
            t.items.some(
              (m) =>
                m.answer.includes("两页都给出") &&
                !!m.sources?.length &&
                !m.plan,
            ),
          ),
      );
      await check(
        "only selected chat retained for sync",
        !!snap.personalSync?.terms &&
          !!snap.personalSync?.chats &&
          threads().filter((t) => t.shared).length === 1 &&
          !JSON.stringify(threads()).includes("仅此窗口的临时提问"),
      );
      await verifyRestart();
      await check("QA OK reopen");
      return;
    }
    if (phase === "copy" || phase === "allpages") {
      const all = phase === "allpages";
      const papers = selectRows(snap.revisions, "paper");
      await check(
        "real counts " + papers.length + " / " + snap.available.length,
        papers.length > 0 && snap.available.length > 0,
      );
      const { formatPapers } = await import("./citations");
      for (const f of ["bibtex", "biblatex", "ris", "json"] as const) {
        const out = formatPapers(
          papers.map((p) => p.data),
          f,
        );
        await check("real " + f, out.length > papers.length * 10);
      }
      let rendered = 0,
        textPages = 0,
        pages = 0,
        errors = 0;
      let term = "";
      const start = performance.now();
      for (const hash of snap.available) {
        const task = openPDF(await readPDF(hash));
        const canvas = document.createElement("canvas");
        try {
          const pdf = await task.promise;
          pages += pdf.numPages;
          for (let n = 1; n <= (all ? pdf.numPages : 1); n++) {
            try {
              const page = await pdf.getPage(n);
              const natural = page.getViewport({ scale: 1 });
              const viewport = page.getViewport({
                scale: Math.min(
                  1,
                  1600 / Math.max(natural.width, natural.height),
                ),
              });
              canvas.width = Math.ceil(viewport.width);
              canvas.height = Math.ceil(viewport.height);
              await page.render({ canvas, viewport }).promise;
              rendered++;
              const first = await pageText(pdf, n);
              if (first.trim()) textPages++;
              if (!term && snap.indexed.includes(hash))
                term = first.match(/[a-zA-Z]{5,}/)?.[0] || "";
              page.cleanup();
            } catch {
              errors++;
            }
            if ((rendered + errors) % 250 === 0)
              await check("real pages visited " + (rendered + errors));
          }
        } catch {
          errors++;
        } finally {
          canvas.width = canvas.height = 0;
          await task.destroy();
        }
      }
      await check(
        "real rendered=" +
          rendered +
          " text=" +
          textPages +
          " totalPages=" +
          pages +
          " failures=" +
          errors +
          " seconds=" +
          Math.round((performance.now() - start) / 1000),
      );
      await check(
        all ? "every page" : "all first pages",
        rendered === (all ? pages : snap.available.length) && errors === 0,
      );
      if (term) {
        const text = await api<Hit[]>("search", { query: term });
        await check("real FTS", text.length > 0);
      }
      await check("QA OK " + phase);
      return;
    }
    if (phase === "first") {
      await check("empty", snap.revisions.length === 0);
      let rejected = false;
      try {
        await importPDF(
          new File([new Uint8Array([1, 2, 3, 4, 5])], "invalid.pdf", {
            type: "application/pdf",
          }),
        );
      } catch {
        rejected = true;
      }
      const empty = await api<Snapshot>("snapshot");
      await check(
        "damaged input leaves no data",
        rejected &&
          empty.revisions.length === 0 &&
          empty.available.length === 0,
      );
      const file = new File([sample()], "demo.pdf", {
        type: "application/pdf",
      });
      const imported = await importPDF(file);
      await check(
        "binary import + index",
        !imported.duplicate && imported.indexed,
      );
      const duplicate = await importPDF(file);
      await check("dedup", duplicate.duplicate);
      const before = await api<Snapshot>("snapshot");
      rejected = false;
      try {
        await api("save", {
          edits: [
            create({
              kind: "note",
              paper: imported.doc,
              text: "rollback sample",
            }),
            create({
              kind: "note",
              paper: crypto.randomUUID(),
              text: "nonexistent paper",
            }),
          ],
        });
      } catch {
        rejected = true;
      }
      const after = await api<Snapshot>("snapshot");
      await check(
        "failed batch rolled back",
        rejected &&
          before.revisions.length === after.revisions.length &&
          before.pending === after.pending &&
          selectRows(after.revisions, "note").length === 0,
      );

      await api("progress", {
        hash: imported.hash,
        page: 2,
        zoom: 125,
        position: 0.25,
      });
      await api("save", {
        edits: [
          create({
            ...intent(imported.doc, {
              page: 2,
              hash: imported.hash,
              text: "demo",
            }),
            project: "Lab demo",
            observations: [
              {
                ...newObservation(),
                quantity: "温度",
                value: "300",
                unit: "K",
                runId: "demo-001",
                conditions: "W(110)",
                method: "MD",
              },
            ],
          }),
          create(intent(imported.doc)),
          create({ kind: "note", paper: imported.doc, text: "**test**" }),
        ],
      });
      snap = await api<Snapshot>("snapshot");
    }
    await check(
      "persistent snapshot",
      snap.progress[0]?.page === 2 &&
        snap.available.length === 1 &&
        selectRows(snap.revisions, "intent").length === 2 &&
        selectRows(snap.revisions, "note")[0]?.data.text === "**test**",
    );
    const records = await api<Hit[]>("search", { query: "Adatom" });
    await check("full text", records.length === 2);
    const bytes = await readPDF(snap.available[0]);
    const task = openPDF(bytes);
    const pdf = await task.promise;
    await check(
      "text",
      pdf.numPages === 2 && (await pageText(pdf, 2)).includes("page 2"),
    );
    const p = await pdf.getPage(2);
    const canvas = document.createElement("canvas");
    const viewport = p.getViewport({ scale: 1.25 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await p.render({ viewport, canvas }).promise;
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, 640, 180);
    await check(
      "canvas",
      pixels.data.some((v, i) => i % 4 === 0 && v < 100),
    );
    if (phase === "first" && import.meta.env.VITE_ADATOM_PORTABLE_QA !== "1") {
      const hash = snap.available[0];
      const source = await api<string[]>("pages", { hash });
      // Replace only the synthetic fixture's text layer to exercise the full scan pipeline.
      await api("index", { hash, pages: [source[0], ""] });
      const length = await recognizePage(pdf, hash, 2);
      const found = await api<Hit[]>("search", { query: "sample" });
      const original = await api<string[]>("pages", { hash });
      await check(
        "local OCR with isolated provenance",
        length > 6 &&
          found.some((r) => r.page === 2 && r.ocr) &&
          original[1] === "",
      );
      await api("resetOcr", { hash, page: 2 });
      await api("index", { hash, pages: source });
    }
    await task.destroy();
    const { formatPapers } = await import("./citations");
    const papers = selectRows(snap.revisions, "paper").map((p) => p.data);
    await check(
      "citation",
      formatPapers(papers, "bibtex").toLowerCase().includes("demo"),
    );
    if (phase === "first") {
      const { checkLongPDF } = await import("./qaReader");
      const peak = await checkLongPDF();
      await check(
        "240 pages, first/middle/end/back, peak sampled canvases " + peak,
      );
      if (import.meta.env.VITE_ADATOM_PORTABLE_QA === "1") {
        await addSamples(snap);
        await check("portable profile (no TeX or Apple model)");
        await check("QA OK first");
        return;
      }
      const e = await encoder(defaultConfig)(["Diffusion barrier"], "en");
      await check("on-device embedding", e.vectors[0].length === e.dimension);
      const t = await translation(
        defaultConfig,
        "The diffusion barrier is unknown.",
        false,
      );
      await check(
        "on-device translation",
        t.model.startsWith("Apple 翻译") && t.text.length > 0,
      );
      const word = await translation(defaultConfig, "apple", false);
      await check("ordinary word on same helper", word.text.includes("苹果"));
      const term = await translation(defaultConfig, "work function", false);
      await check(
        "direct term without model",
        term.model === "本机术语" && term.text === "功函数",
      );
      await addSamples(snap);
      const refreshed = await api<Snapshot>("snapshot");
      const synthetic = selectRows(refreshed.revisions, "paper").filter(
        (a) => a.data.citeKey === "Demo:W110",
      );
      const summary = await summarize(
        defaultConfig,
        synthetic[0],
        [
          "We held the system at 300 K.",
          "A greater barrier was found at the step.",
        ],
        snap.available[0],
        false,
        () => {},
        () => false,
      );
      await check(
        "on-device multi-page summary",
        summary.scope === "full" && summary.text.trim().length > 0,
      );
      await templatesCheck(synthetic);
    } else if (phase === "restart") {
      await interact();
    }
    await check("QA OK " + phase);
  } catch (error) {
    await check(
      "QA ERROR " +
        (phase === "copy" || phase === "allpages"
          ? "copy diagnostic failed, see last completed check"
          : err(error)),
    );
  }
}
