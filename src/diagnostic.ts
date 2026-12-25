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
import { importPDF, openPDF, readPDF, pageText } from "./pdf";
import { sample } from "./sample";
import { addSamples, templatesCheck, interact } from "./qaInteractions";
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
        selectRows(snap.revisions, "mark")[0]?.data.text === "Adatom" &&
          selectRows(snap.revisions, "manuscript")[0]?.data.tex.includes(
            "Demo:W110",
          ),
      );
      await check("QA OK reopen");
      return;
    }
    if (phase === "copy") {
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
      const hashes = snap.available.slice(0, 3);
      for (const hash of hashes) {
        const task = openPDF(await readPDF(hash));
        const pdf = await task.promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 1 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvas, viewport }).promise;
        await check(
          "real canvas and text",
          (await pageText(pdf, 1)).length > 0,
        );
        await task.destroy();
      }
      const text = await api<Hit[]>("search", { query: "surface" });
      await check("real FTS", text.length > 0);
      await check("QA OK copy");
      return;
    }
    if (phase === "first") {
      await check("empty", snap.revisions.length === 0);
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
    await task.destroy();
    const { formatPapers } = await import("./citations");
    const papers = selectRows(snap.revisions, "paper").map((p) => p.data);
    await check(
      "citation",
      formatPapers(papers, "bibtex").toLowerCase().includes("demo"),
    );
    if (phase === "first") {
      const e = await encoder(defaultConfig)(["Diffusion barrier"], "en");
      await check("on-device embedding", e.vectors[0].length === e.dimension);
      const t = await translation(
        defaultConfig,
        "The diffusion barrier is unknown.",
        false,
      );
      await check("on-device generation", t.text.length > 0);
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
    await check("QA ERROR " + err(error));
  }
}
