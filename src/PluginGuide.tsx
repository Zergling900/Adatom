import { useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { BookOpen, ChevronRight } from "lucide-react";
import "./pluginGuide.css";

// Only the document compiled into this app is rendered here. No file, network or model access.
function Sample({ children }: { children: ReactNode }) {
  const [notice, say] = useState("");
  const text = String(children).replace(/\n$/, "");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      say("已复制");
    } catch {
      say("请选中下方文字手动复制");
    }
  }
  return (
    <div className="pg-sample">
      <div>
        <button type="button" onClick={copy}>
          复制示例
        </button>
        <span role="status">{notice}</span>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}
function Read({ text }: { text: string }) {
  return (
    <Markdown
      skipHtml
      unwrapDisallowed
      allowedElements={[
        "p",
        "ul",
        "ol",
        "li",
        "pre",
        "code",
        "strong",
        "em",
        "h3",
        "blockquote",
      ]}
      components={{
        pre: ({ children }) => <>{children}</>,
        code: ({ className, children }) =>
          className?.startsWith("language-") ? (
            <Sample>{children}</Sample>
          ) : (
            <code>{children}</code>
          ),
      }}
    >
      {text}
    </Markdown>
  );
}
export function PluginGuide() {
  const [guide, setGuide] = useState("");
  const [failed, setFailed] = useState(false);
  async function load() {
    setFailed(false);
    try {
      const { default: source } = await import("../docs/PLUGINS.md?raw");
      setGuide(source);
    } catch {
      setFailed(true);
    }
  }
  const [intro, ...parts] = guide
    .replace(/^# [^\n]+\n/, "")
    .trim()
    .split(/^## /m);
  return (
    <details
      className="plugin-guide"
      onToggle={(e) => {
        if (e.currentTarget.open && !guide) void load();
      }}
    >
      <summary>
        <BookOpen size={15} aria-hidden />
        插件开发指南
        <ChevronRight size={15} aria-hidden />
      </summary>
      {!guide ? (
        <p role="status">
          {failed ? "无法打开内置说明，请重新展开。" : "正在打开本机指南…"}
        </p>
      ) : (
        <>
          <div className="pg-intro">
            <Read text={intro} />
          </div>
          {parts.map((part) => {
            const i = part.indexOf("\n"),
              title = part.slice(0, i);
            return (
              <details key={title}>
                <summary>{title}</summary>
                <div className="pg-section">
                  <Read text={part.slice(i + 1)} />
                </div>
              </details>
            );
          })}
        </>
      )}
    </details>
  );
}
