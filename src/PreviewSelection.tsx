import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { MessagesSquare } from "lucide-react";
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  SelectionTranslation,
  useSelectionPosition,
} from "./SelectionTranslation";

// Project and TeX canvases have different backing resolutions. Fit the text
// to the displayed sheet in CSS pixels, independently of the device ratio.
export function usePreviewSelection(
  pdf: PDFDocumentProxy | undefined,
  page: number,
  discuss?: (text: string, page: number) => void,
) {
  const layer = useRef<HTMLDivElement>(null);
  const [text, choose] = useState("");
  const popup = useSelectionPosition(layer, text);
  useEffect(() => {
    const host = layer.current;
    if (!pdf || !host) return;
    let live = true,
      timer = 0;
    let rendering: TextLayer | undefined;
    function draw() {
      rendering?.cancel();
      host!.replaceChildren();
      choose("");
      const width = host!.getBoundingClientRect().width;
      if (width < 1) return;
      void pdf!
        .getPage(page)
        .then((sheet) => {
          if (!live || width !== host!.getBoundingClientRect().width) return;
          const scale = width / sheet.getViewport({ scale: 1 }).width;
          const viewport = sheet.getViewport({ scale });
          host!.style.setProperty("--scale-factor", String(scale));
          host!.style.setProperty(
            "--total-scale-factor",
            String(scale * sheet.userUnit),
          );
          const container = document.createElement("div");
          container.className = "textLayer";
          host!.replaceChildren(container);
          rendering = new TextLayer({
            container,
            viewport,
            textContentSource: sheet.streamTextContent(),
          });
          return rendering.render();
        })
        .catch(() => {
          /* A missing text layer must not interrupt the PDF canvas. */
        });
    }
    let resizeTimer = 0,
      previous = 0;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width === previous) return;
      window.clearTimeout(resizeTimer);
      const first = previous === 0;
      previous = width;
      if (first) {
        draw();
        return;
      }
      host.style.visibility = "hidden";
      resizeTimer = window.setTimeout(() => {
        host.style.visibility = "";
        draw();
      }, 100);
    });
    observer.observe(host);
    function changed() {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const s = window.getSelection();
        if (
          !s?.rangeCount ||
          s.isCollapsed ||
          !host!.contains(s.anchorNode) ||
          !host!.contains(s.focusNode)
        ) {
          choose("");
          return;
        }
        choose(s.toString().trim());
      }, 80);
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        host!.contains(window.getSelection()?.anchorNode ?? null)
      )
        window.getSelection()?.removeAllRanges();
    }
    document.addEventListener("selectionchange", changed);
    document.addEventListener("keydown", escape);
    return () => {
      live = false;
      clearTimeout(timer);
      window.clearTimeout(resizeTimer);
      host.style.visibility = "";
      rendering?.cancel();
      observer.disconnect();
      host.replaceChildren();
      document.removeEventListener("selectionchange", changed);
      document.removeEventListener("keydown", escape);
    };
  }, [pdf, page]);
  return {
    layer: <div className="previewSelection" ref={layer} />,
    result: text && (
      <div
        className="previewTranslation"
        ref={popup}
        onMouseDown={(e) => e.preventDefault()}
      >
        {discuss && text.length <= 8000 && (
          <button
            className="discussSelection"
            title="把选段附到聊天"
            onClick={() => {
              discuss(text, page);
              choose("");
              window.getSelection()?.removeAllRanges();
            }}
          >
            <MessagesSquare size={16} />
          </button>
        )}
        <SelectionTranslation
          text={text}
          close={() => {
            choose("");
            window.getSelection()?.removeAllRanges();
          }}
        />
      </div>
    ),
  };
}
