import { useState, useEffect, useMemo, useRef } from "react";
import {
  ArrowUpRight,
  ChartLine,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileQuestion,
  Paperclip,
  Table2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { copyText, err } from "./model";
import { fileName, type Entry } from "./project";
import {
  parseTable,
  stats,
  numeric,
  display,
  tableExcerpt,
  describeTable,
  type Table,
  latexTable,
} from "./table";
import { openPDF, pageText } from "./pdf";
import { usePreviewSelection } from "./PreviewSelection";
import { workbook } from "./workbook";
import type { ProjectState } from "./useProject";
import "./projectData.css";
import type { PreviewPosition } from "./previewCache";

export type CitationSource = {
  doc: string;
  rev: string;
  intent?: [string, string];
};
export type Attachment = {
  selectionOnly?: boolean;
  focus?: number;
  source?: CitationSource;
  name: string;
  text: string;
  path?: string;
  localOnly?: boolean;
};
type Attach = (x: Attachment) => void;
export function sizeLabel(n: number) {
  return n >= 1048576
    ? (n / 1048576).toFixed(1) + " MiB"
    : n >= 1024
      ? (n / 1024).toFixed(1) + " KiB"
      : n + " B";
}

function Plot({
  table,
  x,
  y,
  min,
  max,
}: {
  table: Table;
  x: number;
  y: number;
  min: number;
  max: number;
}) {
  const points = useMemo(
    () =>
      table.rows
        .map((r, i) => ({
          x: x < 0 ? i + 1 : numeric(r[x]),
          y: numeric(r[y]),
          i,
        }))
        .filter(
          (p): p is { x: number; y: number; i: number } =>
            p.x !== undefined && p.y !== undefined,
        ),
    [table, x, y],
  );
  const [hover, over] = useState<number>();
  const left = Math.min(...points.map((p) => p.x)),
    right = Math.max(...points.map((p) => p.x));
  if (!points.length)
    return <p className="texWarn">这两列没有可配对的数值。</p>;
  const scale = (v: number, lo: number, hi: number) =>
    hi === lo ? 0.5 : (v - lo) / (hi - lo);
  const sx = (v: number) => 72 + 482 * scale(v, left, right);
  const sy = (v: number) => 138 - 116 * scale(v, min, max);
  const current = points[hover ?? -1];
  const path = points
    .map(
      ({ x, y, i }, index) =>
        (index === 0 || i !== points[index - 1].i + 1 ? "M" : "L") +
        sx(x).toFixed(2) +
        " " +
        sy(y).toFixed(2),
    )
    .join(" ");
  return (
    <div className="chartPreview">
      <svg
        viewBox="0 0 589 174"
        role="img"
        aria-label={table.header[y] + " 数值趋势"}
        onPointerLeave={() => over(undefined)}
        onPointerMove={(e) => {
          const p = e.currentTarget.createSVGPoint();
          p.x = e.clientX;
          p.y = e.clientY;
          const screen = e.currentTarget.getScreenCTM();
          if (!screen) return;
          const point = p.matrixTransform(screen.inverse());
          let d = Infinity,
            closest = 0;
          points.forEach((v, i) => {
            const k = (sx(v.x) - point.x) ** 2 + (sy(v.y) - point.y) ** 2;
            if (k < d) {
              d = k;
              closest = i;
            }
          });
          over(closest);
        }}
      >
        {(min === max ? [0.5] : [0, 0.5, 1]).map((v) => (
          <g key={v}>
            <line
              x1={72}
              x2={554}
              y1={22 + 116 * v}
              y2={22 + 116 * v}
              stroke="var(--line)"
            />
            <text x={64} y={26 + 116 * v} textAnchor="end">
              {display(max - (max - min) * v)}
            </text>
          </g>
        ))}
        {(left === right ? [0.5] : [0, 0.25, 0.5, 0.75, 1]).map((v) => (
          <text key={v} x={72 + 482 * v} y={158} textAnchor="middle">
            {display(left + (right - left) * v)}
          </text>
        ))}
        <path
          d={path}
          stroke="var(--brand)"
          fill="none"
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
        {points.length <= 240 &&
          points.map(({ x, y, i }) => (
            <circle
              key={i}
              cx={sx(x)}
              cy={sy(y)}
              r={2.8}
              fill="var(--leaf)"
              stroke="#fff"
              strokeWidth={1}
            />
          ))}
        {current && (
          <g>
            <line
              x1={sx(current.x)}
              x2={sx(current.x)}
              y1="15"
              y2="142"
              stroke="var(--muted)"
              strokeDasharray="3 3"
            />
            <circle
              cx={sx(current.x)}
              cy={sy(current.y)}
              r={5}
              fill="var(--brand)"
              stroke="var(--surface)"
              strokeWidth={2}
            />
          </g>
        )}
      </svg>
      {current && (
        <small>
          第 {current.i + 1} 行　{display(current.x)} , {display(current.y)}
        </small>
      )}
    </div>
  );
}

function Grid({
  position,
  view,
  table,
  path,
  sheet,
  attach,
}: {
  position: PreviewPosition;
  view: ProjectState["visibleExcerpt"];
  table: Table;
  path: string;
  sheet?: string;
  attach: Attach;
}) {
  const metrics = useMemo(
    () => table.header.map((_, i) => stats(table.rows, i)),
    [table],
  );
  const columns = metrics.flatMap((s, i) => (s ? [i] : []));
  const id = sheet || "";
  const saved = position.grids.get(id);
  const [x, X] = useState(saved?.x ?? (columns.length > 1 ? columns[0] : -1));
  const [y, Y] = useState(saved?.y ?? columns[1] ?? columns[0] ?? -1);
  const [mode, chart] = useState(saved?.mode ?? y >= 0);
  const [page, flip] = useState(saved?.page ?? 0);
  const [selection, choose] = useState<[number, number] | undefined>(
    saved?.selection,
  );
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = viewport.current;
    if (el && saved?.page === page) {
      el.scrollTop = saved.top;
      el.scrollLeft = saved.left;
    }
  }, [page]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const remember = () =>
      position.grids.set(id, {
        x,
        y,
        mode,
        page,
        selection,
        top: el.scrollTop,
        left: el.scrollLeft,
      });
    remember();
    el.addEventListener("scroll", remember);
    return () => el.removeEventListener("scroll", remember);
  }, [id, x, y, mode, page, selection, position]);
  const [status, say] = useState("");
  const per = 100,
    from = page * per,
    to = Math.min(from + per, table.rows.length);
  const lo = selection ? Math.min(...selection) : 1,
    hi = selection ? Math.max(...selection) : Math.min(20, table.rows.length);
  const excerpt = (): Attachment => ({
    path,
    name:
      fileName(path) +
      (sheet ? " · " + sheet : "") +
      " · " +
      (lo === hi ? "第 " + lo : lo + "–" + Math.min(lo + 79, hi)) +
      " 行",
    text: (sheet ? "工作表 " + sheet + "\n" : "") + tableExcerpt(table, lo, hi),
  });
  useEffect(() => {
    if (!hi) return;
    const focus = {
      path,
      read: async () => {
        const sample = excerpt();
        // A selection is a hard boundary, even for aggregate statistics.
        return selection
          ? sample
          : { ...sample, text: describeTable(table) + "\n" + sample.text };
      },
    };
    view.current = focus;
    return () => {
      if (view.current === focus) view.current = undefined;
    };
  }, [view, path, sheet, table, selection, lo, hi]);
  const s = metrics[y];
  const options = columns.map((c) => (
    <option key={c} value={c}>
      {table.header[c]}
    </option>
  ));
  return (
    <>
      <div className="tableControls">
        <span>
          {table.partial ? "样本 · " : ""}
          {table.rows.length} 行 × {table.header.length} 列
        </span>
        {columns.length > 0 && (
          <>
            <button aria-pressed={mode} onClick={() => chart(!mode)}>
              {mode ? <Table2 /> : <ChartLine />}
              {mode ? "仅表格" : "绘图"}
            </button>
            {mode && (
              <>
                <label>
                  X
                  <select
                    aria-label="横轴"
                    value={x}
                    onChange={(e) => X(Number(e.target.value))}
                  >
                    <option value="-1">行号</option>
                    {options}
                  </select>
                </label>
                <label>
                  Y
                  <select
                    aria-label="纵轴"
                    value={y}
                    onChange={(e) => Y(Number(e.target.value))}
                  >
                    {options}
                  </select>
                </label>
              </>
            )}
          </>
        )}
      </div>
      {mode && s && (
        <>
          <Plot table={table} x={x} y={y} min={s.min} max={s.max} />
          <div className="metricRow">
            <span>
              最小值 <b>{display(s.min)}</b>
            </span>
            <span>
              最大值 <b>{display(s.max)}</b>
            </span>
            <span>
              均值 <b>{display(s.mean)}</b>
            </span>
            <span>
              有效 {s.count} / {table.rows.length}
            </span>
          </div>
        </>
      )}
      {(table.ragged > 0 || table.partial) && (
        <div className="dataCaption">
          {table.partial ? "仅统计预览范围。" : ""}
          {table.ragged > 0
            ? "有 " + table.ragged + " 行列数不同，空值与非数值已跳过。"
            : ""}
        </div>
      )}
      <div className="sheetGrid" key={page} ref={viewport}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              {table.header.map((h, i) => (
                <th
                  key={i}
                  className={mode && (i === x || i === y) ? "axis" : ""}
                  title={h}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(from, to).map((row, i) => {
              const n = from + i + 1;
              const select = (range: boolean) =>
                choose(
                  range && selection
                    ? [selection[0], n]
                    : selection && selection[0] === n && selection[1] === n
                      ? undefined
                      : [n, n],
                );
              return (
                <tr
                  key={n}
                  aria-selected={!!selection && n >= lo && n <= hi}
                  onClick={(e) => select(e.shiftKey)}
                >
                  <th>
                    <button
                      title="选择此行，按住 Shift 连选"
                      aria-label={"选择第 " + n + " 行"}
                      onClick={(e) => {
                        e.stopPropagation();
                        select(e.shiftKey);
                      }}
                    >
                      {n}
                    </button>
                  </th>
                  {row.map((cell, j) => (
                    <td key={j} title={cell.slice(0, 2000)}>
                      {cell.length > 500 ? cell.slice(0, 500) + "…" : cell}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="tableFoot">
        {table.rows.length > per && (
          <div>
            <button
              title="上一组"
              disabled={!page}
              onClick={() => flip(page - 1)}
            >
              <ChevronLeft />
            </button>
            {from + 1}–{to}
            <button
              title="下一组"
              disabled={to === table.rows.length}
              onClick={() => flip(page + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        <small>
          {status ||
            (selection
              ? lo === hi
                ? "已选第 " + lo + " 行"
                : "已选 " + lo + "–" + hi + " 行"
              : "点行号选择，Shift 连选")}
        </small>
        <button
          disabled={!hi}
          title="复制选中数据为 LaTeX 表格，最多 80 行"
          onClick={() => {
            void copyText(latexTable(table, lo, hi))
              .then(() => say("已复制"))
              .catch((e) => say(err(e)));
          }}
        >
          <Copy />
          LaTeX
        </button>
        <button
          className="accent"
          disabled={!hi}
          title="把表头和选中行附到聊天框，不自动发送"
          onClick={() => attach(excerpt())}
        >
          <Paperclip />
          {selection ? "附上选中行" : "附上前 " + hi + " 行"}
        </button>
      </div>
    </>
  );
}
function Sheet({
  position,
  view,
  buffer,
  path,
  attach,
}: {
  position: PreviewPosition;
  view: ProjectState["visibleExcerpt"];
  buffer: ArrayBuffer;
  path: string;
  attach: Attach;
}) {
  const [book, set] = useState<Awaited<ReturnType<typeof workbook>>>();
  const [page, show] = useState(position.sheet ?? 0),
    [loaded, render] = useState<{
      page: number;
      table: Table;
      cached: boolean;
    }>();
  const table = loaded?.page === page ? loaded.table : undefined;
  const cached = loaded?.page === page && loaded.cached;
  const [issue, fail] = useState("");
  useEffect(() => {
    let active = true;
    workbook(buffer)
      .then((w) => {
        if (active) set(w);
      })
      .catch((e) => {
        if (active) fail(err(e));
      });
    return () => {
      active = false;
    };
  }, [buffer]);
  useEffect(() => {
    if (!book) return;
    position.sheet = page;
    let active = true;
    render(undefined);
    fail("");
    book
      .read(page)
      .then((r) => {
        if (active) {
          render({ page, table: r.table, cached: r.cached });
        }
      })
      .catch((e) => {
        if (active) fail(err(e));
      });
    return () => {
      active = false;
    };
  }, [book, page]);
  return (
    <>
      {book && (
        <div className="sheetSelector">
          <select
            aria-label="工作表"
            value={page}
            onChange={(e) => show(Number(e.target.value))}
          >
            {book.names.map((name, i) => (
              <option value={i} key={i}>
                {name}
              </option>
            ))}
          </select>
          <span>原始值 · 不执行公式{cached ? " · 含缓存结果" : ""}</span>
        </div>
      )}
      {issue ? (
        <div className="texWarn">{issue}</div>
      ) : table ? (
        <Grid
          position={position}
          view={view}
          key={page}
          table={table}
          path={path}
          sheet={book?.names[page]}
          attach={attach}
        />
      ) : (
        <p className="dataCaption">正在读取工作表…</p>
      )}
    </>
  );
}
function FilePDF({
  view,
  position,
  buffer,
  path,
  attach,
}: {
  view: ProjectState["visibleExcerpt"];
  position: PreviewPosition;
  buffer: ArrayBuffer;
  path: string;
  attach: Attach;
}) {
  const [pdf, set] = useState<PDFDocumentProxy>(),
    [page, flip] = useState(position.pdf?.page ?? 1),
    [zoom, scale] = useState(position.pdf?.zoom ?? 1),
    [issue, fail] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const restore = useRef(position.pdf);
  const selection = usePreviewSelection(pdf, page, (text, n) =>
    attach({
      path,
      text,
      name: fileName(path) + " · 选段 p. " + n,
      selectionOnly: true,
    }),
  );
  const excerpt = async () => {
    if (!pdf) throw Error("请等 PDF 加载完成");
    const text = await pageText(pdf, page);
    if (!text.trim())
      throw Error("本页没有可提取文字，请切换页面或在聊天设置中选择不附文件。");
    return { path, name: fileName(path) + " · p. " + page, text };
  };
  useEffect(() => {
    if (!pdf) return;
    const focus = { path, read: excerpt };
    view.current = focus;
    return () => {
      if (view.current === focus) view.current = undefined;
    };
  }, [view, path, page, pdf]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const remember = () => {
      position.pdf = { page, zoom, top: el.scrollTop, left: el.scrollLeft };
    };
    if (position.pdf?.page !== page) el.scrollTop = 0;
    if (!restore.current) remember();
    el.addEventListener("scroll", remember);
    return () => el.removeEventListener("scroll", remember);
  }, [page, zoom, position]);
  useEffect(() => {
    let alive = true;
    const task = openPDF(buffer.slice(0));
    task.promise
      .then((p) => {
        if (alive) set(p);
      })
      .catch((e) => {
        if (alive) fail(err(e));
      });
    return () => {
      alive = false;
      void task.destroy();
    };
  }, [buffer]);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    const node = canvas.current;
    let alive = true,
      stop = () => {};
    void pdf
      .getPage(page)
      .then((p) => {
        if (!alive) return;
        const w = p.getViewport({ scale: 1 }).width;
        const viewport = p.getViewport({ scale: Math.min(3, 1600 / w) * zoom });
        if (viewport.width * viewport.height > 18000000)
          throw Error("页面过大，请缩小");
        node.width = Math.round(viewport.width);
        node.height = Math.round(viewport.height);
        const el = node.closest<HTMLElement>(".projectPdf");
        if (el && restore.current?.page === page) {
          el.scrollTop = restore.current.top;
          el.scrollLeft = restore.current.left;
        }
        restore.current = undefined;
        if (el)
          position.pdf = { page, zoom, top: el.scrollTop, left: el.scrollLeft };
        const job = p.render({ canvas: node, viewport });
        stop = () => job.cancel();
        fail("");
        return job.promise;
      })
      .catch((e) => {
        if (alive) fail(err(e));
      });
    return () => {
      alive = false;
      stop();
    };
  }, [pdf, page, zoom]);
  return (
    <>
      <div className="tableControls">
        <button
          title="上一页"
          disabled={page <= 1}
          onClick={() => flip(page - 1)}
        >
          <ChevronLeft />
        </button>
        {page} / {pdf?.numPages || "…"}
        <button
          title="下一页"
          disabled={!pdf || page >= pdf.numPages}
          onClick={() => flip(page + 1)}
        >
          <ChevronRight />
        </button>
        <button
          title="缩小页面"
          disabled={zoom <= 0.6}
          onClick={() => scale(zoom - 0.2)}
        >
          <ZoomOut />
        </button>
        <button
          title="放大页面"
          disabled={zoom >= 2}
          onClick={() => scale(zoom + 0.2)}
        >
          <ZoomIn />
        </button>
        <button
          className="accent"
          disabled={!pdf}
          onClick={() =>
            void excerpt()
              .then(attach)
              .catch((e) => fail(err(e)))
          }
        >
          <Paperclip />
          附上本页文字
        </button>
      </div>
      {issue && <div className="texWarn">{issue}</div>}
      <div className="projectPdf" ref={viewport}>
        <div className="projectSheet" style={{ width: 100 * zoom + "%" }}>
          <canvas ref={canvas} />
          {selection.layer}
        </div>
      </div>
      {selection.result}
    </>
  );
}
function Media({
  position,
  entry,
  project,
  attach,
}: {
  position: PreviewPosition;
  entry: Entry;
  project: ProjectState;
  attach: Attach;
}) {
  const [buffer, set] = useState<ArrayBuffer>(),
    [url, source] = useState(""),
    [issue, fail] = useState("");
  useEffect(() => {
    let alive = true,
      url = "";
    project
      .binary(entry.path)
      .then((b) => {
        if (!alive) return;
        if (entry.kind === "image") {
          const ext = entry.path.split(".").at(-1)?.toLowerCase();
          url = URL.createObjectURL(
            new Blob([b], { type: "image/" + (ext === "jpg" ? "jpeg" : ext) }),
          );
          source(url);
        } else set(b);
      })
      .catch((e) => {
        if (alive) fail(err(e));
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [entry.path, entry.stamp]);
  if (issue) return <div className="texWarn">{issue}</div>;
  if (url)
    return (
      <div className="projectImage">
        <img alt={entry.path} src={url} onError={() => fail("图片无法解码")} />
      </div>
    );
  if (!buffer) return <p className="dataCaption">正在读取…</p>;
  return entry.kind === "pdf" ? (
    <FilePDF
      view={project.visibleExcerpt}
      position={position}
      buffer={buffer}
      path={entry.path}
      attach={attach}
    />
  ) : (
    <Sheet
      position={position}
      view={project.visibleExcerpt}
      buffer={buffer}
      path={entry.path}
      attach={attach}
    />
  );
}
export function ProjectData({
  project,
  attach,
}: {
  project: ProjectState;
  attach: Attach;
}) {
  const { selected: e, text, buffer } = project;
  const position = useMemo(
    () => (e ? project.previews.position(e) : undefined),
    [project.previews, e?.path, e?.stamp, e?.size],
  );
  const [raw, toggle] = useState(position?.raw ?? false);
  const table = useMemo(
    () => (e && text ? parseTable(e.path, text, buffer?.truncated) : undefined),
    [e?.path, text, buffer?.truncated],
  );
  if (!e || !position) return null;
  return (
    <section className="projectData" aria-label="项目文件预览">
      <div className="fileMeta">
        <b title={e.path}>{fileName(e.path)}</b>
        <small>
          {sizeLabel(buffer?.size ?? e.size)} · 只读
          {buffer?.truncated ? " · 仅预览开头" : ""}
        </small>
        {table && (
          <button
            onClick={() => {
              position.raw = !raw;
              toggle(!raw);
            }}
          >
            {raw ? "表格" : "原文"}
          </button>
        )}
      </div>
      {["sheet", "image", "pdf"].includes(e.kind) ? (
        <Media
          position={position}
          key={e.stamp}
          entry={e}
          project={project}
          attach={attach}
        />
      ) : e.kind === "other" ? (
        <div className="fileEmpty">
          <FileQuestion />
          <b>此格式暂不支持预览</b>
          <span>{e.path}</span>
        </div>
      ) : table && !raw ? (
        <Grid
          position={position}
          view={project.visibleExcerpt}
          path={e.path}
          table={table}
          attach={attach}
        />
      ) : (
        <>
          <pre className="dataText">{text || "空文件"}</pre>
          <div className="tableFoot">
            <button
              className="accent"
              disabled={!text}
              onClick={() =>
                attach({
                  path: e.path,
                  name: fileName(e.path) + " · 预览",
                  text: text.slice(0, 8000),
                })
              }
            >
              <ArrowUpRight />
              附上开头文字
            </button>
          </div>
        </>
      )}
    </section>
  );
}
