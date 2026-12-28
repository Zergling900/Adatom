// QA application only. Exercise genuine PDF.js renders without touching the library.
import { useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { sample } from "./sample";
import { attachFile, forTurn, readSelected } from "./attachedFile";
import { openPDF } from "./pdf";
import { PdfPages } from "./PdfPages";
import { LIVE_LIMIT } from "./pdfFlow";

export async function checkLongPDF() {
  const count = 240;
  // This File follows the same selected-file path as a drop from Finder.
  const attached = await attachFile(new File([sample(3)], "no-import.pdf"));
  const { uploads, context } = forTurn([attached]);
  if (
    !context[0].text.includes("Adatom sample page 1") ||
    context[0].text.includes("page 3")
  )
    throw Error("Wrong first attachment page");
  const next = await readSelected(uploads, [
    { op: "readAttachment", part: 3, path: uploads[0].path },
  ]);
  if (!next.extra[0].text.includes("Adatom sample page 3"))
    throw Error("Wrong PDF continuation");
  const job = openPDF(sample(count).buffer);
  const element = document.createElement("div");
  element.style.cssText =
    "position:fixed;top:0;left:0;width:410px;height:520px;z-index:90";
  document.body.appendChild(element);
  const root = createRoot(element);
  let peak = 0;
  try {
    const pdf = await job.promise;
    function Example() {
      const outer = useRef<HTMLDivElement>(null);
      const [page, set] = useState(1);
      return (
        <div
          ref={outer}
          className="pageScroll"
          style={{ width: "100%", height: "100%" }}
        >
          <PdfPages
            outer={outer}
            flow={true}
            zoom={1}
            pdf={pdf}
            kind="library"
            page={page}
            onPage={set}
          />
        </div>
      );
    }
    root.render(<Example />);
    async function until(what: string, ready: () => boolean) {
      const until = Date.now() + 5000;
      while (Date.now() < until) {
        const live = element.querySelectorAll("canvas").length;
        peak = Math.max(peak, live);
        if (live > LIVE_LIMIT) throw Error("PDF draw window exceeded limit");
        if (ready()) return;
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
      throw Error(
        "PDF scroll timeout " +
          what +
          " " +
          JSON.stringify({
            tiles: element.querySelectorAll(".pdfTile").length,
            page: visible()?.dataset.page,
            width: element.firstElementChild?.clientWidth,
            visible: visible()?.textContent?.slice(0, 100),
          }),
      );
    }
    const visible = () =>
      element.querySelector<HTMLElement>(".pdfTile[data-current=true]");
    const ready = () =>
      !!visible()?.querySelector(".paper[aria-busy=false] canvas");
    await until("initial", ready);
    const area = element.querySelector<HTMLElement>(".pageScroll")!;
    for (const [ratio, expected] of [
      [0.48, 115],
      [1, 240],
      [0.1, 24],
      [0, 1],
    ]) {
      area.scrollTop = ratio * (area.scrollHeight - area.clientHeight);
      await until(String(expected), () => {
        const p = Number(visible()?.dataset.page);
        return (
          ready() &&
          Math.abs(p - expected) <=
            (expected === 240 || expected === 1 ? 0 : 2) &&
          !!visible()?.textContent?.includes("sample page " + p)
        );
      });
    }
    if (peak < 2) throw Error("missing neighbouring pages");
    return peak;
  } finally {
    root.unmount();
    element.remove();
    await job.destroy();
  }
}
