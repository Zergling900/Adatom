import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { BookOpenText, Download, FilePlus2 } from "lucide-react";
import {
  type Article,
  type Candidate,
  type Editor,
  type Row,
  err,
} from "./model";
import { importPDF } from "./pdf";

export function DiscoveryFile({
  candidate: r,
  paper,
  editor,
  visit,
}: {
  candidate: Row<Candidate>;
  paper?: Article;
  editor: Editor;
  visit: (id: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const [busy, work] = useState(false);
  const [problem, fail] = useState("");
  if (!paper)
    return <small>未找到对应的收藏条目，请检查文献库和回收站。</small>;
  const p = paper.data;
  const arxiv =
    r.data.provider === "arxiv" &&
    !r.data.localOnly &&
    !r.data.entry.localOnly &&
    !p.localOnly &&
    p.url === r.data.entry.url &&
    /^https?:\/\/arxiv\.org\/abs\/(?:[0-9]{4}\.[0-9]{4,5}|[a-zA-Z][a-zA-Z.-]{0,31}\/[0-9]{7})(?:v[1-9][0-9]{0,5})?$/.test(
      p.url,
    );
  async function attach(file?: File) {
    if (!paper || lock.current || (!file && !arxiv)) return;
    lock.current = true;
    work(true);
    fail("");
    try {
      if (!file) {
        const bytes = await invoke<ArrayBuffer>("arxiv_pdf", {
          request: {
            candidate: r.doc,
            revision: r.rev,
            paper: paper.doc,
            paperRev: paper.rev,
            confirmed: true,
          },
        });
        const id = p.url.split("/abs/").at(-1)!.replaceAll("/", "-");
        file = new File([bytes], "arXiv-" + id + ".pdf", {
          type: "application/pdf",
        });
      }
      const result = await importPDF(
        file,
        paper.doc,
        undefined,
        undefined,
        paper.rev,
      );
      await editor.refresh();
      editor.notice(
        result.indexed
          ? "PDF 已添加并建立索引"
          : "PDF 已添加，索引未完成，可在设置中补建",
        !result.indexed,
      );
    } catch (e) {
      fail(err(e));
      editor.notice(err(e), true);
    } finally {
      lock.current = false;
      work(false);
    }
  }
  return (
    <div className="discoveryFile">
      {!p.files.length && (
        <>
          <small>
            {arxiv
              ? "点击下载仅向 arXiv 请求对应的公开 PDF，最大 64 MiB。"
              : ""}
            添加附件后按本机全文阅读设置处理。
          </small>
          <input
            aria-label="选择已收藏文献的 PDF"
            ref={picker}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void attach(file);
            }}
          />
        </>
      )}
      <div className="line">
        <button
          type="button"
          className="plain"
          onClick={() => visit(paper.doc)}
        >
          <BookOpenText />
          文献详情
        </button>
        {!p.files.length && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              <FilePlus2 />
              添加已有 PDF
            </button>
            {arxiv && (
              <button
                type="button"
                className="accent"
                disabled={busy}
                onClick={() => void attach()}
              >
                <Download />
                下载公开 PDF
              </button>
            )}
          </>
        )}
        {busy && <small role="status">正在获取并检查附件…</small>}
      </div>
      {problem && (
        <small role="alert" className="dangerText">
          {problem}
        </small>
      )}
    </div>
  );
}
