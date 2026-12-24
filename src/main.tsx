import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { getDocument, GlobalWorkerOptions, TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import "./style.css";
import mark from "./mark.svg";

GlobalWorkerOptions.workerSrc = workerUrl;

function Page({ pdf, page, width }: { pdf: PDFDocumentProxy; page: number; width: number }) {
  const surface = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const host = surface.current!;
    let render: RenderTask | undefined;
    let text: TextLayer | undefined;
    let stale = false;
    setError("");
    async function draw() {
      const sheet = await pdf.getPage(page);
      if (stale) return;
      const scale = width / sheet.getViewport({ scale: 1 }).width;
      const viewport = sheet.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2,
        Math.sqrt(12_000_000 / (viewport.width * viewport.height)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      const layer = document.createElement("div");
      layer.className = "textLayer";
      host.style.setProperty("--scale-factor", String(scale));
      host.style.setProperty("--total-scale-factor", String(scale * sheet.userUnit));
      host.style.width = viewport.width + "px";
      host.style.height = viewport.height + "px";
      host.replaceChildren(canvas, layer);
      render = sheet.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      text = new TextLayer({ container: layer, viewport, textContentSource: sheet.streamTextContent() });
      await Promise.all([render.promise, text.render()]);
    }
    draw().catch(() => {
      if (!stale) setError("此页未能完整显示。请检查文件或尝试其他页面。");
    });
    return () => {
      stale = true;
      render?.cancel();
      text?.cancel();
      host.replaceChildren();
    };
  }, [pdf, page, width]);
  return <>{error && <p role="alert">{error}</p>}<div className="paper" ref={surface} /></>;
}

function Reader() {
  const [file, setFile] = useState<File>();
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [error, setError] = useState("");
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const area = useRef<HTMLElement>(null);

  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    area.current?.scrollTo(0, 0);
  }, [file, page]);
  useEffect(() => {
    if (!file) return;
    let task: PDFDocumentLoadingTask | undefined;
    let stale = false;
    file.arrayBuffer().then(async data => {
      if (stale) return;
      task = getDocument({ data, useWasm: false, useSystemFonts: true });
      const doc = await task.promise;
      if (!stale) setPdf(doc);
    }).catch(() => {
      if (!stale) setError("无法打开，请选择未加密且完整的 PDF。");
    });
    return () => {
      stale = true;
      void task?.destroy();
    };
  }, [file]);

  function open(next?: File) {
    setPdf(undefined);
    setError("");
    setPage(1);
    setZoom(100);
    setFile(next);
  }
  const picker = <label className="open">打开本地 PDF
    <input type="file" accept="application/pdf,.pdf" onChange={e => {
      const next = e.target.files?.[0];
      e.target.value = "";
      if (next) open(next);
    }} />
  </label>;
  return <>
    <header>
      <img src={mark} alt="" width="35" height="35" /><strong>Adatom</strong>
      <small>阅读器验证版</small>
      <span className="name" title={file?.name}>{file?.name}</span>
      {file && <><button onClick={() => open()}>关闭</button>{picker}</>}
    </header>
    {pdf && <nav aria-label="阅读工具">
      <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
      <span>{page} / {pdf.numPages}</span>
      <button disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}>下一页</button>
      <i />
      <button aria-label="缩小" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
      <button title="恢复默认宽度" onClick={() => setZoom(100)}>{zoom}%</button>
      <button aria-label="放大" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}>+</button>
    </nav>}
    <main ref={area}>
      {!file ? <section>
        <img src={mark} alt="" width="76" height="76" />
        <h1>打开一篇论文</h1>
        <p>检查分页、缩放和文字选择。文件只在本机打开，关闭后不保留。</p>
        {picker}
      </section> : pdf ?
        <Page pdf={pdf} page={page} width={Math.min(880, Math.max(320, windowWidth - 72)) * zoom / 100} /> :
        <p role="status">{error || "正在读取…"}</p>}
    </main>
  </>;
}
createRoot(document.getElementById("root")!).render(<Reader />);
