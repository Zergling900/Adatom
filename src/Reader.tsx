import { useEffect, useRef, useState, useCallback } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RotateCw,
  Highlighter,
  Underline,
  BookmarkPlus,
  PanelRight,
  Search,
  Copy,
  ArrowUp,
  ArrowDown,
  X,
} from "lucide-react";
import type {
  PDFDocumentProxy,
  PDFDocumentLoadingTask,
  RenderTask,
  PageViewport,
} from "pdfjs-dist";
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import { openPDF, readPDF, pageText } from "./pdf";
import { OcrPage, useRecognition } from "./Recognition";
import {
  SelectionTranslation,
  useSelectionPosition,
  type SendSelection,
} from "./SelectionTranslation";
import { pdfTerm, highlightText } from "./textMatch";
import {
  api,
  copyText,
  err,
  hashOf,
  type Article,
  type Clip,
  type Mark,
  type Progress,
  type Rect,
  type Row,
  type Editor,
} from "./model";

import type { OpenPDF } from "./readingContext";

// Preserve the order of rapid page changes even across reader remounts.
let positionWrites: Promise<unknown> = Promise.resolve();

export interface Jump {
  hash: string;
  page: number;
  rects?: Rect[];
  text?: string;
}
interface ReaderProps {
  article: Article;
  hash: string;
  progress?: Progress;
  jump?: Jump;
  marks: Row<Mark>[];
  panel: boolean;
  togglePanel: () => void;
  editor: Editor;
  remember: (value: Progress) => void;
  cite: (clip: Partial<Clip>) => void;
  mark: (mark: Mark) => void;
  ai: () => void;
  google?: SendSelection;
  onSelection: (clip?: Clip) => void;
  onPage?: (reader?: OpenPDF) => void;
}

function box(v: PageViewport, [x1, y1, x2, y2]: Rect) {
  const [a, b] = v.convertToViewportPoint(x1, y1),
    [c, d] = v.convertToViewportPoint(x2, y2);
  return {
    left: Math.min(a, c),
    top: Math.min(b, d),
    width: Math.abs(a - c),
    height: Math.abs(b - d),
  };
}

export function Reader({
  article,
  hash,
  progress,
  jump,
  marks,
  editor,
  remember,
  cite,
  mark,
  panel,
  togglePanel,
  ai,
  google,
  onPage,
  onSelection,
}: ReaderProps) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(jump?.page || progress?.page || 1);
  const [zoom, setZoom] = useState(progress?.zoom || 100);
  const [rotation, rotate] = useState(0);
  const [width, setWidth] = useState(0);
  const [error, showError] = useState("");
  const [view, setView] = useState<PageViewport>();
  const [clip, select] = useState<Clip>();
  const [color, pick] = useState("#ffd452");
  const [find, toggleFind] = useState(false);
  const [term, search] = useState("");
  const [results, hits] = useState<number[]>([]);
  const [finding, busy] = useState(false);
  const [looked, look] = useState(false);
  const ocr = useRecognition(hash);
  const recognized = ocr.find((row) => row.hash === hash && row.page === page);
  useEffect(() => {
    if (!pdf || !onPage) return;
    onPage({
      hash,
      page,
      total: pdf.numPages,
      search: (query, skip) =>
        api<number[]>("matchingPages", { hash, query, skip }),
      read: async (n) => {
        const text = ocr.find(
          (row) => row.hash === hash && row.page === n,
        )?.text;
        return text
          ? { text, ocr: true }
          : { text: await pageText(pdf, n), ocr: false };
      },
    });
    return () => onPage(undefined);
  }, [pdf, page, hash, ocr, onPage]);
  const surface = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null);
  const popup = useSelectionPosition(surface, clip);
  const position = useRef(jump ? 0 : progress?.position || 0);
  const loaded = useRef(false);
  const rendered = useRef(false);
  const queued = useRef<number>(0);
  const destination = useRef<Rect[] | undefined>(jump?.rects);
  const stats = useRef({ page, zoom });
  const latest = useRef(remember);
  latest.current = remember;
  stats.current = { page, zoom };

  const savePosition = useCallback(() => {
    clearTimeout(queued.current);
    if (!loaded.current) return;
    const data = {
      hash,
      ...stats.current,
      position: position.current,
    };
    latest.current({ ...data, lastRead: Date.now() });
    positionWrites = positionWrites
      .then(() => api("progress", data))
      .catch((e) => editor.notice(err(e), true));
  }, [hash, editor.notice]);
  useEffect(() => {
    let stale = false;
    let task: PDFDocumentLoadingTask | undefined;
    readPDF(hash)
      .then(async (bytes) => {
        if (stale) return;
        task = openPDF(bytes);
        const doc = await task.promise;
        if (stale) return;
        loaded.current = true;
        setPage((p) => Math.min(doc.numPages, Math.max(1, p)));
        setPdf(doc);
      })
      .catch((e) => {
        if (!stale) showError("无法打开这份 PDF。" + err(e));
      });
    return () => {
      stale = true;
      savePosition();
      loaded.current = false;
      void task?.destroy();
    };
  }, [hash, savePosition]);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(215, Math.floor(entry.contentRect.width))),
    );
    observer.observe(scroll.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    savePosition();
  }, [pdf, page, zoom, savePosition]);
  useEffect(() => {
    if (jump?.hash !== hash) return;
    destination.current = jump.rects;
    position.current = 0;
    if (scroll.current) scroll.current.scrollTop = 0;
    setPage(pdf ? Math.min(pdf.numPages, Math.max(1, jump.page)) : jump.page);
  }, [jump, hash, pdf]);
  useEffect(() => {
    if (!view || !destination.current?.length || !scroll.current) return;
    const y = box(view, destination.current[0]).top;
    scroll.current.scrollTop = Math.max(0, y - 90);
    destination.current = undefined;
  }, [view, jump, page]);
  function goto(n: number) {
    if (!pdf || !Number.isFinite(n)) return;
    position.current = 0;
    if (scroll.current) scroll.current.scrollTop = 0;
    setPage(Math.min(pdf.numPages, Math.max(1, Math.floor(n))));
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (e.key === "Escape") {
        select(undefined);
        onSelection(undefined);
        window.getSelection()?.removeAllRanges();
        toggleFind(false);
      }
      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goto(page - 1);
      }
      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        goto(page + 1);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        toggleFind(true);
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [pdf, page, onSelection]);

  useEffect(() => {
    if (!pdf || !width) return;
    const host = surface.current!;
    let render: RenderTask | undefined,
      text: TextLayer | undefined,
      stale = false;
    rendered.current = false;
    setView(undefined);
    select(undefined);
    showError("");
    async function draw(documentPdf: PDFDocumentProxy) {
      const sheet = await documentPdf.getPage(page);
      if (stale) return;
      const angle = (sheet.rotate + rotation) % 360;
      const scale =
        (Math.min(1120, width) * zoom) /
        100 /
        sheet.getViewport({ scale: 1, rotation: angle }).width;
      const viewport = sheet.getViewport({ scale, rotation: angle });
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2.5,
        Math.sqrt(14_000_000 / (viewport.width * viewport.height)),
        16384 / Math.max(viewport.width, viewport.height),
      );
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      const layer = document.createElement("div");
      layer.className = "textLayer";
      host.style.setProperty("--scale-factor", String(scale));
      host.style.setProperty(
        "--total-scale-factor",
        String(scale * sheet.userUnit),
      );
      host.style.width = viewport.width + "px";
      host.style.height = viewport.height + "px";
      host.replaceChildren(canvas, layer);
      render = sheet.render({
        canvas,
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
      });
      text = new TextLayer({
        container: layer,
        viewport,
        textContentSource: sheet.streamTextContent(),
      });
      const area = scroll.current!;
      area.scrollTop =
        position.current * (area.scrollHeight - area.clientHeight);
      await Promise.all([render.promise, text.render()]);
      if (stale) return;
      rendered.current = true;
      setView(viewport);
    }
    draw(pdf).catch((e) => {
      if (!stale) showError("当前页未能完整显示。" + err(e));
    });
    return () => {
      stale = true;
      render?.cancel();
      text?.cancel();
      host.replaceChildren();
      rendered.current = false;
    };
  }, [pdf, page, width, zoom, rotation]);
  // Opening the assistant resizes the page and rebuilds its text layer.
  // Keep the selected excerpt for chat until the page or document changes.
  useEffect(() => {
    onSelection(undefined);
    return () => onSelection(undefined);
  }, [hash, page, onSelection]);

  useEffect(() => {
    let timer = 0;
    function capture() {
      if (!view || !rendered.current) return;
      const selection = window.getSelection(),
        host = surface.current;
      if (
        !host ||
        !selection?.rangeCount ||
        selection.isCollapsed ||
        !host.contains(selection.anchorNode) ||
        !host.contains(selection.focusNode)
      ) {
        return;
      }
      const range = selection.getRangeAt(0);
      const bounds = host.getBoundingClientRect();
      const rects: Rect[] = [];
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        const [x1, y1] = view.convertToPdfPoint(
          rect.left - bounds.left,
          rect.top - bounds.top,
        );
        const [x2, y2] = view.convertToPdfPoint(
          rect.right - bounds.left,
          rect.bottom - bounds.top,
        );
        rects.push([
          Math.min(x1, x2),
          Math.min(y1, y2),
          Math.max(x1, x2),
          Math.max(y1, y2),
        ]);
      }
      const text = selection.toString().trim();
      if (rects.length && text) {
        const value = { page, hash, text, rects };
        select(value);
        onSelection(value);
      }
    }
    function changed() {
      clearTimeout(timer);
      timer = window.setTimeout(capture, 80);
    }
    document.addEventListener("selectionchange", changed);
    // The text layer may become selectable before the bitmap has finished.
    // The browser does not repeat selectionchange when the viewport is ready.
    // Read the live range again so a cancelled or detached range stays empty.
    capture();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", changed);
    };
  }, [page, hash, view, onSelection]);
  useEffect(() => {
    const needle = pdfTerm(term);
    if (!pdf || !find || !needle) {
      hits([]);
      busy(false);
      look(false);
      return;
    }
    let stopped = false;
    busy(true);
    const timer = window.setTimeout(async () => {
      try {
        const numbers = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          if (stopped) return;
          const text =
            ocr.find((row) => row.hash === hash && row.page === n)?.text ||
            (await pageText(pdf, n));
          if (pdfTerm(text).includes(needle)) numbers.push(n);
        }
        if (!stopped) {
          hits(numbers);
          look(true);
          if (numbers.length) goto(numbers[0]);
        }
      } catch (e) {
        if (!stopped) editor.notice(err(e), true);
      } finally {
        if (!stopped) busy(false);
      }
    }, 320);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pdf, hash, ocr, find, term, editor.notice]);
  useEffect(() => {
    if (!view || !surface.current) return;
    const queries = find
      ? [term]
      : jump?.page === page && jump.text
        ? Array.from(jump.text.matchAll(/【([^】]+)】/g), (m) => m[1])
        : [];
    if (!queries.some((q) => q.trim())) return;
    return highlightText(surface.current, queries, scroll.current);
  }, [view, term, find, jump, page]);

  function add(style: Mark["style"]) {
    if (!clip) return;
    mark({
      ...clip,
      kind: "mark",
      paper: article.doc,
      comment: "",
      color,
      style,
    });
    window.getSelection()?.removeAllRanges();
    select(undefined);
    onSelection(undefined);
  }
  return (
    <section className="reader">
      <div className="readerTools">
        <button
          title="上一页"
          disabled={page <= 1}
          onClick={() => goto(page - 1)}
        >
          <ChevronLeft />
        </button>
        <input
          key={page}
          className="pageNo"
          aria-label="页码"
          defaultValue={page}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            goto(Number(e.target.value));
            e.target.value = String(page);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <small>/ {pdf?.numPages || "–"}</small>
        <button
          title="下一页"
          disabled={!pdf || page >= pdf.numPages}
          onClick={() => goto(page + 1)}
        >
          <ChevronRight />
        </button>
        <i />
        <button
          title="缩小"
          disabled={zoom <= 50}
          onClick={() => setZoom(zoom - 25)}
        >
          <Minus />
        </button>
        <button title="适应宽度" onClick={() => setZoom(100)}>
          {zoom}%
        </button>
        <button
          title="放大"
          disabled={zoom >= 250}
          onClick={() => setZoom(zoom + 25)}
        >
          <Plus />
        </button>
        <button title="旋转 90°" onClick={() => rotate((rotation + 90) % 360)}>
          <RotateCw />
        </button>
        <button title="文内查找" onClick={() => toggleFind(!find)}>
          <Search />
        </button>
        <span className="spacer" />
        <button
          className="accent"
          title="加入待引用"
          onClick={() => cite(clip || { hash, page })}
        >
          <BookmarkPlus />
          待引用
        </button>
        <button aria-pressed={panel} title="切换侧栏" onClick={togglePanel}>
          <PanelRight />
        </button>
      </div>
      {find && (
        <div className="readerTools">
          <input
            autoFocus
            placeholder="查找全文"
            value={term}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") toggleFind(false);
            }}
          />
          <small role="status" aria-label="匹配页数">
            {finding ? "搜索中…" : looked ? results.length + " 页匹配" : ""}
          </small>
          <button
            title="上一处"
            disabled={!results.length}
            onClick={() =>
              goto(results.filter((n) => n < page).at(-1) || results.at(-1)!)
            }
          >
            <ArrowUp />
          </button>
          <button
            title="下一处"
            disabled={!results.length}
            onClick={() => goto(results.find((n) => n > page) || results[0])}
          >
            <ArrowDown />
          </button>
          <button title="关闭查找" onClick={() => toggleFind(false)}>
            <X />
          </button>
        </div>
      )}
      {recognized && (
        <OcrPage key={hash + page} row={recognized} notice={editor.notice} />
      )}
      {clip && (
        <div
          className="clipBar"
          ref={popup}
          onMouseDown={(e) => e.preventDefault()}
        >
          <SelectionTranslation
            key={article.rev}
            text={clip.text}
            google={
              google &&
              ((text) => {
                const current = window.getSelection();
                if (
                  !current?.rangeCount ||
                  current.isCollapsed ||
                  !surface.current?.contains(current.anchorNode) ||
                  !surface.current.contains(current.focusNode) ||
                  current.toString().trim() !== text
                )
                  return Promise.reject(
                    Error("选段已改变，请重新选择后再发送。"),
                  );
                return google(text);
              })
            }
          />
          <div className="clipActions">
            {["#ffd452", "#5cceac", "#ff967f", "#87b2ff"].map((c) => (
              <button
                key={c}
                title={"颜色 " + c}
                className={color === c ? "dot active" : "dot"}
                style={{ background: c }}
                onClick={() => pick(c)}
              />
            ))}
            <button onClick={() => add("highlight")}>
              <Highlighter />
              高亮
            </button>
            <button onClick={() => add("underline")}>
              <Underline />
              划线
            </button>
            <button
              title="复制选段"
              onClick={() =>
                copyText(clip.text)
                  .then(() => editor.notice("已复制"))
                  .catch((e) => editor.notice(err(e), true))
              }
            >
              <Copy />
            </button>
            <button onClick={ai} title="在助手中讨论选段，或查看翻译和摘要">
              更多
            </button>
            <button
              title="取消选择"
              onClick={() => {
                select(undefined);
                onSelection(undefined);
                window.getSelection()?.removeAllRanges();
              }}
            >
              <X />
            </button>
          </div>
        </div>
      )}
      <div
        ref={scroll}
        className="pageScroll"
        onScroll={(e) => {
          if (!rendered.current) return;
          const el = e.currentTarget;
          position.current = Math.min(
            1,
            Math.max(
              0,
              el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight),
            ),
          );
          clearTimeout(queued.current);
          queued.current = window.setTimeout(savePosition, 350);
        }}
        onMouseDown={() => {
          select(undefined);
          onSelection(undefined);
        }}
      >
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : (
          !pdf && <p className="muted">正在打开 PDF…</p>
        )}
        <div className="sheet">
          <div className="paper" ref={surface} aria-busy={!view && !error} />
          {view &&
            marks
              .filter(
                (m) =>
                  hashOf(article.data, m.data) === hash && m.data.page === page,
              )
              .flatMap(({ doc, data: m }) =>
                m.rects.map((r, i) => (
                  <span
                    key={doc + i}
                    className={"mark " + m.style}
                    style={{ ...box(view, r), color: m.color }}
                  />
                )),
              )}
        </div>
      </div>
    </section>
  );
}
