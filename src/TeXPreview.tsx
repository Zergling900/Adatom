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
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { api, err } from "./model";
import { openPDF } from "./pdf";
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
    [zoom, scale] = useState(1),
    [width, resize] = useState(0);
  const [size, measure] = useState({ x: 1, y: 1 });
  const [point, mark] = useState<{ x: number; y: number; page: number }>();
  const [problem, fail] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  const last = useRef<
    { pdf: PDFDocumentProxy; page: number; w: number; h: number } | undefined
  >(undefined);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const selection = usePreviewSelection(pdf, page, discuss);
  useEffect(() => {
    // Resize the last surface immediately while the splitter moves. Commit
    // one sharp render after the last change, with the text layer at the
    // same displayed width.
    let timer = 0,
      previous = -1;
    const observer = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      if (previous === w) return;
      previous = w;
      window.clearTimeout(timer);
      const node = canvas.current,
        old = last.current;
      if (!old || !node || w < 40) {
        resize(w);
        return;
      }
      const scale = Math.min(
        3,
        Math.max(0.2, ((w - 26) * zoomRef.current) / old.w),
      );
      node.style.width = old.w * scale + "px";
      node.style.height = old.h * scale + "px";
      timer = window.setTimeout(() => resize(w), 110);
    });
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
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
  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !target || width < 40) return;
    let active = true;
    let task: RenderTask | undefined;
    const buffer = document.createElement("canvas");
    if (last.current?.pdf !== pdf || last.current?.page !== page)
      target.style.visibility = "hidden";
    void (async () => {
      const p = await pdf.getPage(page);
      if (!active) return;
      const base = p.getViewport({ scale: 1 });
      measure({ x: base.width, y: base.height });
      const factor = Math.min(
        3,
        Math.max(0.2, ((width - 26) * zoom) / base.width),
      );
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const viewport = p.getViewport({ scale: factor * ratio });
      buffer.width = Math.round(viewport.width);
      buffer.height = Math.round(viewport.height);
      task = p.render({ canvas: buffer, viewport });
      await task.promise;
      if (!active) return;
      target.width = buffer.width;
      target.height = buffer.height;
      const ctx = target.getContext("2d");
      if (!ctx) throw Error("预览画布不可用");
      ctx.drawImage(buffer, 0, 0);
      buffer.width = buffer.height = 1;
      last.current = { pdf, page, w: base.width, h: base.height };
      target.style.width = viewport.width / ratio + "px";
      target.style.height = viewport.height / ratio + "px";
      target.style.visibility = "";
      if (dot.current)
        dot.current.scrollIntoView({ block: "center", inline: "center" });
    })().catch((e) => {
      if (active) fail(err(e));
    });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [page, pdf, width, zoom]);
  useEffect(() => {
    if (point && point.page === page)
      dot.current?.scrollIntoView({ block: "center", inline: "center" });
  }, [point, page]);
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
        <div
          className="texPage"
          title="划选文字翻译 · 双击预览回到源码"
          onDoubleClick={(event) => {
            window.getSelection()?.removeAllRanges();
            const b = event.currentTarget.getBoundingClientRect();
            void lookup({
              page,
              x: ((event.clientX - b.left) / b.width) * size.x,
              y: ((event.clientY - b.top) / b.height) * size.y,
            });
          }}
        >
          <canvas ref={canvas} />
          {selection.layer}
          {point && point.page === page && (
            <div
              className="texDot"
              ref={dot}
              style={{
                top: (point.y / size.y) * 100 + "%",
                left: (point.x / size.x) * 100 + "%",
              }}
            />
          )}
        </div>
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
