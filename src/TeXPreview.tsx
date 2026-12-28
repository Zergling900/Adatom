import { useState, useEffect, useRef } from "react";
import { ResizeHandle } from "./Explorer";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronRight,
  ChevronLeft,
  Crosshair,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { api, err } from "./model";
import { openPDF } from "./pdf";
import { PdfPages, usePageMode } from "./PdfPages";
import { usePreviewSelection } from "./PreviewSelection";
import type { Build } from "./writing";

export function TeXPreview({
  build,
  sizing,
  discuss,
  source,
  jump,
  line,
  close,
  stale,
}: {
  build: Build;
  sizing?: {
    width: number;
    min: number;
    max: number;
    onSize: (width: number) => void;
    reset: () => void;
  };
  discuss?: (text: string, page: number) => void;
  source?: string;
  jump: (line: number, path: string) => void;
  line: number;
  close: () => void;
  stale: boolean;
}) {
  const [pdf, load] = useState<PDFDocumentProxy>();
  const [page, flip] = useState(1),
    [zoom, scale] = useState(1);
  const { flow, button } = usePageMode();
  const [point, mark] = useState<{ x: number; y: number; page: number }>();
  const [problem, fail] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const selection = usePreviewSelection(root, pdf, page, discuss);
  useEffect(() => {
    let active = true;
    let task: ReturnType<typeof openPDF> | undefined;
    void (async () => {
      const data = await invoke<ArrayBuffer>("preview_pdf", { id: build.id });
      if (!active) return;
      task = openPDF(data);
      const doc = await task.promise;
      if (active) load(doc);
    })().catch((e) => {
      if (active) fail(err(e));
    });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [build.id]);
  // Centre a SyncTeX result once. Scrolling back through this page must
  // not drag the user back to the last highlighted line.
  const centered = useRef<typeof point>(undefined);
  function center(el: HTMLDivElement | null) {
    if (!point || !el || centered.current === point) return;
    centered.current = point;
    requestAnimationFrame(() => {
      if (el.isConnected && centered.current === point)
        el.scrollIntoView({ block: "center", inline: "center" });
    });
  }
  async function lookup(position: object) {
    if (stale) return fail("正文已变更，重新编译后可定位");
    try {
      fail("");
      const result = await api<
        { line: number; path: string } | { x: number; y: number; page: number }
      >("locate", { id: build.id, position });
      if ("line" in result)
        jump(result.line, build.map[result.path] || build.map["main.tex"]);
      else if (pdf && result.page >= 1 && result.page <= pdf.numPages) {
        flip(result.page);
        mark(result);
      }
    } catch (e) {
      fail(err(e));
    }
  }
  return (
    <section
      className="texPreview"
      aria-label="排版预览"
      style={sizing ? { flex: "0 0 " + sizing.width + "px" } : undefined}
    >
      {sizing && <ResizeHandle name="排版 PDF 预览宽度" {...sizing} />}
      <div className="wbar">
        <button
          title="上一页"
          disabled={page <= 1}
          onClick={() => flip(page - 1)}
        >
          <ChevronLeft />
        </button>
        <small>
          {page} / {pdf?.numPages || "…"}
        </small>
        <button
          title="下一页"
          disabled={!pdf || page >= pdf.numPages}
          onClick={() => flip(page + 1)}
        >
          <ChevronRight />
        </button>
        {button}
        <button
          title="缩小"
          disabled={zoom < 0.65}
          onClick={() => scale(zoom - 0.2)}
        >
          <ZoomOut />
        </button>
        <button
          title="放大"
          disabled={zoom > 2.9}
          onClick={() => scale(zoom + 0.2)}
        >
          <ZoomIn />
        </button>
        <button
          title="从当前行定位到 PDF"
          disabled={!pdf || stale || !source}
          onClick={() => lookup({ line, path: source })}
        >
          <Crosshair />
          定位
        </button>
        <button title="隐藏排版预览" onClick={close}>
          <X />
        </button>
      </div>
      <div className="texScroll" ref={root}>
        {pdf && (
          <PdfPages
            outer={root}
            kind="tex"
            flow={flow}
            pdf={pdf}
            page={page}
            zoom={zoom}
            onPage={flip}
            onLocate={(page, x, y) => void lookup({ page, x, y })}
            overlay={(n, v) =>
              point?.page === n && (
                <div
                  className="texDot"
                  ref={center}
                  style={{ top: point.y * v.scale, left: point.x * v.scale }}
                />
              )
            }
          />
        )}
      </div>
      {selection.result}
      {problem ? (
        <p className="texWarn">{problem}</p>
      ) : stale ? (
        <p className="texWarn">显示上一次编译结果</p>
      ) : (
        <small className="texHint">双击 PDF 跳转至源码 · SyncTeX</small>
      )}
      {build.warnings.length > 0 && (
        <details>
          <summary>排版提示 · {build.warnings.length}</summary>
          <pre>{build.warnings.join("\n")}</pre>
        </details>
      )}
    </section>
  );
}
