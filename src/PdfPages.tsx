import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { BookOpen, ScrollText } from "lucide-react";
import type {
  PDFDocumentProxy,
  PDFPageProxy,
  PageViewport,
  RenderTask,
} from "pdfjs-dist";
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import { localKey } from "./localKeys";
import { err } from "./model";
import { PAGE_GAP, pageMap, pageAt, windowFor } from "./pdfFlow";
import "./pdfPages.css";

const modeKey = () => localKey("pdf-layout");
function mode() {
  try {
    return localStorage.getItem(modeKey()) !== "single";
  } catch {
    return true;
  }
}
export function usePageMode() {
  const [flow, set] = useState(mode);
  const title = flow ? "切换为单页翻页" : "切换为连续滚动";
  const button = (
    <button
      className="pdfMode"
      type="button"
      title={title}
      aria-label={title}
      onClick={() => {
        set(!flow);
        try {
          localStorage.setItem(modeKey(), flow ? "single" : "continuous");
        } catch {
          /* Session-only fallback. */
        }
      }}
    >
      {flow ? <ScrollText /> : <BookOpen />}
      <span>{flow ? "连续" : "单页"}</span>
    </button>
  );
  return { flow, button };
}
export type Surface = {
  host: HTMLDivElement;
  view: PageViewport;
  page: number;
};
const surfaces = new WeakMap<Element, Surface>();
export function selectionPage(
  area: HTMLElement | null,
  selection: Selection | null,
) {
  if (
    !area ||
    !selection?.rangeCount ||
    selection.isCollapsed ||
    !area.contains(selection.anchorNode) ||
    !area.contains(selection.focusNode)
  )
    return;
  const element =
    selection.anchorNode instanceof Element
      ? selection.anchorNode
      : selection.anchorNode?.parentElement;
  const host = element?.closest("[data-pdf-surface]");
  if (!host || !host.contains(selection.focusNode)) return;
  return surfaces.get(host);
}

type Options = {
  pdf: PDFDocumentProxy;
  outer: RefObject<HTMLDivElement | null>;
  flow: boolean;
  page: number;
  zoom: number;
  rotation?: number;
  kind: "library" | "project" | "tex";
  onPage: (p: number) => void;
  initial?: number;
  left?: number;
  reset?: number;
  onPosition?: (page: number, offset: number, left: number) => void;
  onActive?: (s?: Surface) => void;
  onPaint?: () => void;
  overlay?: (page: number, view: PageViewport) => ReactNode;
  onLocate?: (page: number, x: number, y: number) => void;
};
type TileOptions = Pick<
  Options,
  "pdf" | "kind" | "flow" | "overlay" | "onActive" | "onPaint" | "onLocate"
> & {
  n: number;
  active: boolean;
  width: number;
  rotation: number;
  height: number;
  measure: (n: number, ratio: number) => void;
};
function Tile({
  pdf,
  n,
  width,
  height,
  active,
  rotation,
  flow,
  kind,
  onActive,
  onPaint,
  measure,
  overlay,
  onLocate,
}: TileOptions) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, show] = useState<Surface>();
  const [error, fail] = useState("");
  const painted = useRef(onPaint);
  painted.current = onPaint;
  useLayoutEffect(() => {
    if (!ready || !active || !onActive) return;
    onActive(ready);
    return () => onActive(undefined);
  }, [ready, active, onActive]);
  useLayoutEffect(() => {
    const el = host.current!;
    let live = true,
      job: RenderTask | undefined,
      layer: TextLayer | undefined,
      sheet: PDFPageProxy | undefined;
    const canvas = document.createElement("canvas");
    show(undefined);
    fail("");
    void (async () => {
      const p = await pdf.getPage(n);
      if (!live) return;
      sheet = p;
      const angle = (p.rotate + rotation) % 360;
      const unit = p.getViewport({ scale: 1, rotation: angle });
      const scale = width / unit.width;
      const view = p.getViewport({ scale, rotation: angle });
      if (
        !Number.isFinite(view.height) ||
        view.height <= 0 ||
        view.height > 200000 ||
        !(view.width > 0)
      )
        throw Error("页面尺寸无效");
      measure(n, view.height / view.width);
      // Many long PDFs stay open for hours. Bound raster memory independently
      // of page count, DPI and zoom. Text and annotations use full CSS geometry.
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2.5,
        Math.sqrt((flow ? 4_200_000 : 12_000_000) / (view.width * view.height)),
        16380 / Math.max(view.width, view.height),
      );
      canvas.width = Math.ceil(view.width * ratio);
      canvas.height = Math.ceil(view.height * ratio);
      canvas.style.width = view.width + "px";
      canvas.style.height = view.height + "px";
      const text = document.createElement("div");
      text.className = "textLayer";
      el.style.setProperty("--scale-factor", String(scale));
      el.style.setProperty("--total-scale-factor", String(scale * p.userUnit));
      el.replaceChildren(canvas, text);
      job = p.render({
        canvas,
        viewport: view,
        transform: [ratio, 0, 0, ratio, 0, 0],
      });
      const drawText = async () => {
        try {
          layer = new TextLayer({
            container: text,
            viewport: view,
            textContentSource: p.streamTextContent(),
          });
          await layer.render();
        } catch {
          if (live) text.replaceChildren();
        }
      };
      await Promise.all([job.promise, drawText()]);
      if (!live) return;
      const surface = { host: el, view, page: n };
      surfaces.set(el, surface);
      show(surface);
      painted.current?.();
      if (kind !== "library")
        el.dispatchEvent(new Event("pdf-rendered", { bubbles: true }));
    })().catch((e) => {
      if (live) fail("第 " + n + " 页未能完整显示。" + err(e));
    });
    return () => {
      live = false;
      surfaces.delete(el);
      job?.cancel();
      layer?.cancel();
      el.replaceChildren();
      canvas.width = canvas.height = 0;
      sheet?.cleanup?.();
    };
  }, [pdf, n, width, rotation, flow, measure, kind]);
  return (
    <div
      className={
        "pdfTile " +
        (kind === "library"
          ? "sheet"
          : kind === "project"
            ? "projectSheet"
            : "texPage")
      }
      data-page={n}
      data-current={active}
      style={{ width, height }}
      title={onLocate ? "划选文字翻译 · 双击预览回到源码" : undefined}
      onDoubleClick={
        onLocate &&
        ((event) => {
          if (!ready) return;
          window.getSelection()?.removeAllRanges();
          const b = event.currentTarget.getBoundingClientRect(),
            v = ready.view;
          onLocate(
            n,
            (((event.clientX - b.left) / b.width) * v.width) / v.scale,
            (((event.clientY - b.top) / b.height) * v.height) / v.scale,
          );
        })
      }
    >
      <div
        className={kind === "library" ? "paper" : "previewSelection"}
        ref={host}
        data-pdf-surface={n}
        aria-busy={!ready && !error}
      />
      {ready && overlay?.(n, ready.view)}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
export function PdfPages(props: Options) {
  const { pdf, outer, flow, kind, zoom, rotation = 0, reset = 0 } = props;
  const page = Math.max(1, Math.min(pdf.numPages, props.page));
  const [area, setArea] = useState({ width: 0, height: 0 });
  const callbacks = useRef(props);
  callbacks.current = props;
  const anchor = useRef({ page, offset: props.initial || 0, reset });
  const firstLeft = useRef(props.left ?? 0);
  const ratios = useMemo(() => new Map<number, number>(), [pdf, rotation]);
  const [version, changed] = useState(0);
  const measure = useCallback(
    (n: number, ratio: number) => {
      if (ratios.get(n) !== ratio) {
        ratios.set(n, ratio);
        changed((v) => v + 1);
      }
    },
    [ratios],
  );
  // A parent ref is attached after its children run layout effects. A cached
  // PDF may already be ready on the very first mount of the whole reader.
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    let timer = 0,
      last = 0;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width < 1) return;
      const w = Math.max(80, Math.floor(width)),
        h = Math.round(height || 0);
      clearTimeout(timer);
      const apply = () => {
        last = w;
        setArea((old) =>
          old.width === w && old.height === h ? old : { width: w, height: h },
        );
      };
      if (!last || last === w) apply();
      else timer = window.setTimeout(apply, 90);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [outer]);
  const width = Math.round(
    (kind === "library" ? Math.min(1120, area.width) : area.width) * zoom,
  );
  const offsets = useMemo(
    () => pageMap(pdf.numPages, width, ratios),
    [pdf, width, ratios, version],
  );
  useLayoutEffect(() => {
    if (!width) return;
    const el = outer.current!;
    const extent = (n: number) =>
      flow
        ? offsets[n + 1] - offsets[n]
        : Math.max(1, el.scrollHeight - el.clientHeight);
    if (anchor.current.page !== page || anchor.current.reset !== reset)
      anchor.current = { page, offset: 0, reset };
    const desired =
      (flow ? offsets[page] : 0) + extent(page) * anchor.current.offset;
    if (Math.abs(el.scrollTop - desired) > 0.6) el.scrollTop = desired;
    if (firstLeft.current) {
      el.scrollLeft = firstLeft.current;
      firstLeft.current = 0;
    }
    function scroll() {
      const top = Math.max(0, el.scrollTop);
      const n = flow ? pageAt(offsets, top) : page;
      const value = Math.max(
        0,
        Math.min(1, (top - (flow ? offsets[n] : 0)) / extent(n)),
      );
      const previous = anchor.current;
      anchor.current = { page: n, offset: value, reset };
      if (n !== previous.page) callbacks.current.onPage(n);
      callbacks.current.onPosition?.(n, value, el.scrollLeft);
    }
    el.addEventListener("scroll", scroll, { passive: true });
    return () => el.removeEventListener("scroll", scroll);
  }, [outer, width, area.height, offsets, page, flow, reset]);
  if (!width) return null;
  const pages = windowFor(offsets, page, area.height, flow);
  const last = pages[pages.length - 1];
  const bottom = flow
    ? Math.max(
        0,
        area.height -
          (offsets[pdf.numPages + 1] - offsets[pdf.numPages] - PAGE_GAP),
      )
    : 0;
  return (
    <div
      className="pdfFlow"
      data-mode={flow ? "continuous" : "single"}
      style={{
        width,
        paddingTop: flow ? offsets[pages[0]] : 0,
        paddingBottom: flow
          ? offsets[pdf.numPages + 1] - offsets[last + 1] + bottom
          : 0,
      }}
    >
      {pages.map((n) => (
        <Tile
          key={n}
          n={n}
          width={width}
          height={offsets[n + 1] - offsets[n] - PAGE_GAP}
          active={n === page}
          rotation={rotation}
          flow={flow}
          kind={kind}
          pdf={pdf}
          measure={measure}
          onActive={props.onActive}
          onPaint={props.onPaint}
          overlay={props.overlay}
          onLocate={props.onLocate}
        />
      ))}
    </div>
  );
}
