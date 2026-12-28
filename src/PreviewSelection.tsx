import { useEffect, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { MessagesSquare } from "lucide-react";
import { selectionPage } from "./PdfPages";
import {
  SelectionTranslation,
  useSelectionPosition,
} from "./SelectionTranslation";

export function usePreviewSelection(
  area: RefObject<HTMLDivElement | null>,
  pdf: PDFDocumentProxy | undefined,
  page: number,
  discuss?: (text: string, page: number) => void,
) {
  const [clip, choose] = useState<{ page: number; text: string }>();
  const text = clip?.text;
  const popup = useSelectionPosition(area, text);
  useEffect(() => {
    const host = area.current;
    if (!pdf || !host) return;
    choose(undefined);
    let timer = 0;
    function changed() {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const s = window.getSelection(),
          surface = selectionPage(host, s);
        const text = surface && s ? s.toString().trim() : "";
        choose((prev) =>
          surface && text
            ? prev?.page === surface.page && prev.text === text
              ? prev
              : { text, page: surface.page }
            : undefined,
        );
      }, 35);
    }
    // A PDF text layer can become selectable before its canvas is ready.
    host.addEventListener("pdf-rendered", changed);
    changed();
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
      clearTimeout(timer);
      host.removeEventListener("pdf-rendered", changed);
      document.removeEventListener("selectionchange", changed);
      document.removeEventListener("keydown", escape);
    };
  }, [area, pdf, page]);
  return {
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
              discuss(text, clip.page);
              choose(undefined);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <MessagesSquare size={16} />
          </button>
        )}
        <SelectionTranslation
          text={text}
          close={() => {
            choose(undefined);
            window.getSelection()?.removeAllRanges();
          }}
        />
      </div>
    ),
  };
}
