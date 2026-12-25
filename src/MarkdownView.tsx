import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

export default function MarkdownView({ text }: { text: string }) {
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
          a: ({ children }) => <span className="linkText">{children}</span>,
          img: ({ alt }) => <span>〔图片 · {alt || "不加载外部资源"}〕</span>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
