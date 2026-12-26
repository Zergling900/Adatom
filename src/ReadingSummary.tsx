import { useMemo, useState } from "react";
import { Copy, Expand } from "lucide-react";
import { Modal } from "./Forms";
import { NoteBody } from "./NoteBody";
import type { Summary } from "./model";

type Props = { summary: Summary; jump: (hash: string, page: number) => void };
export function ReadingBody({ summary: s, jump }: Props) {
  const pages = useMemo(
    () =>
      new Set(
        (s.evidence ?? [])
          .map((e) => e.page)
          .filter(
            (n) =>
              n > 0 &&
              Number.isSafeInteger(n) &&
              (!s.pageCount || n <= s.pageCount) &&
              !s.emptyPages?.includes(n) &&
              !s.unverifiedPages?.includes(n),
          ),
      ),
    [s],
  );
  return (
    <NoteBody
      text={s.text}
      links={{ pages, jump: (page) => jump(s.hash, page) }}
    />
  );
}
export function ReadingSummary({
  summary: s,
  jump,
  title,
  attachment,
  copy,
}: Props & {
  title: string;
  attachment?: number;
  copy: (text: string) => void;
}) {
  const [expanded, expand] = useState(false);
  const [wide, show] = useState(false);
  const label = "全文阅读摘要" + (attachment ? " · 附件 " + attachment : "");
  const preview = s.text
    .slice(0, 220)
    .replace(/^#+\s+|\*\*|\[p\.\s*\d+\]/gm, "")
    .trim();
  const coverage = s.pageCount
    ? s.pageCount -
      (s.emptyPages?.length || 0) +
      " / " +
      s.pageCount +
      " 页有文字 · "
    : "";
  const go = (hash: string, page: number) => {
    show(false);
    jump(hash, page);
  };
  const body = (
    <>
      <div className="miniLine">
        {!wide ? (
          <button type="button" onClick={() => show(true)}>
            <Expand />
            宽屏阅读
          </button>
        ) : (
          <small>
            {coverage}
            {s.model}
          </small>
        )}
        <span className="spacer" />
        <button
          type="button"
          aria-label="复制全文阅读摘要"
          title="复制全文阅读摘要"
          onClick={() => copy(s.text)}
        >
          <Copy />
        </button>
      </div>
      <small>依据 PDF 文字层生成。点页码核对原文，图表和关键数据请复查。</small>
      {!!s.emptyPages?.length && (
        <small className="dangerText">
          第 {s.emptyPages.join("、")} 页无可提取文字，未据此归纳。
        </small>
      )}
      {!!s.unverifiedPages?.length && (
        <small>未能核验的页码已标出，不提供跳转。</small>
      )}
      <ReadingBody summary={s} jump={go} />
      {!!s.evidence?.length && (
        <details className="referencePages">
          <summary>核对来源 · {s.evidence.length} 页</summary>
          <div className="line">
            {s.evidence.map((e) => (
              <button
                key={e.page}
                type="button"
                title={"页首原文 · " + e.excerpt}
                onClick={() => go(s.hash, e.page)}
              >
                第 {e.page} 页
              </button>
            ))}
          </div>
        </details>
      )}
    </>
  );
  return (
    <>
      <details
        className="fullReading"
        onToggle={(e) => expand(e.currentTarget.open)}
      >
        <summary>
          {label}
          <small>
            {coverage}
            {s.model}
          </small>
          {!expanded && <span className="readingLead">{preview}</span>}
        </summary>
        {expanded && !wide && body}
      </details>
      {wide && (
        <Modal large title={label} close={() => show(false)}>
          <article className="readingSheet">
            <h3>{title}</h3>
            {body}
          </article>
        </Modal>
      )}
    </>
  );
}
