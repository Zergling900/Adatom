import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

export type PageLinks = {
  pages: ReadonlySet<number>;
  jump: (page: number) => void;
};

// Keep the stored text unchanged. Make only page references backed by
// non-empty PDF pages interactive, and keep literal code examples literal.
export function displayReading(text: string, pages: ReadonlySet<number>) {
  return text.replace(
    /`{3}[\s\S]*?`{3}|`[^`\n]*`|\\\(([^\\\n]*(?:\\(?!\))[^\\\n]*)*)\\\)|\\\[([\s\S]*?)\\\]|\[p\.\s*(\d{1,6})\](?!\()/gi,
    (raw, inline, block, n) => {
      if (inline !== undefined)
        return inline.trim() ? "$" + inline.trim() + "$" : raw;
      if (block !== undefined)
        return block.trim() ? "\n\n$$\n" + block.trim() + "\n$$\n\n" : raw;
      const num = Number(n);
      return num > 0 && pages.has(num)
        ? "[p." + num + "](#adatom-page-" + num + ")"
        : raw;
    },
  );
}
export default function MarkdownView({
  text,
  links,
}: {
  text: string;
  links?: PageLinks;
}) {
  if (text.length > 150000) return <div className="prose">{text}</div>;
  return (
    <div className="markdown">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [
            rehypeKatex,
            { trust: false, maxExpand: 400, maxSize: 12, strict: "ignore" },
          ],
        ]}
        components={{
          a: ({ href, children }) => {
            const page = Number(href?.match(/^#adatom-page-(\d{1,6})$/)?.[1]);
            if (
              links &&
              page > 0 &&
              links.pages.has(page) &&
              children === "p." + page
            )
              return (
                <button
                  type="button"
                  className="pageLink"
                  aria-label={"核对原文第 " + page + " 页"}
                  title={"打开 PDF 第 " + page + " 页"}
                  onClick={() => links.jump(page)}
                >
                  {children}
                </button>
              );
            return <span className="linkText">{children}</span>;
          },
          img: ({ alt }) => <span>〔图片 · {alt || "不加载外部资源"}〕</span>,
        }}
      >
        {links ? displayReading(text, links.pages) : text}
      </ReactMarkdown>
    </div>
  );
}
