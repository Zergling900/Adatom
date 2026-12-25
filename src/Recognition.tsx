import { useEffect, useRef, useState } from "react";
import { ScanText } from "lucide-react";
import { api, err } from "./model";
import { openPDF, readPDF, recognizePage } from "./pdf";
export interface Recognition {
  page: number;
  engine: string;
  text: string;
  hash: string;
}
interface Queue {
  engine: string | null;
  pages: [string, number][];
}

export function RecognitionSettings({
  version,
  busy,
  work,
}: {
  version: string;
  busy: boolean;
  work: (v: boolean) => void;
}) {
  const [queue, setQueue] = useState<Queue>();
  const [status, report] = useState("");
  const [running, start] = useState(false);
  const cancel = useRef(false);
  useEffect(() => {
    let stale = false;
    api<Queue>("ocrQueue")
      .then((data) => {
        if (!stale) setQueue(data);
      })
      .catch((e) => {
        if (!stale) report(err(e));
      });
    return () => {
      stale = true;
      cancel.current = true;
    };
  }, [version]);
  async function recognize() {
    if (!queue?.engine || busy) return;
    work(true);
    start(true);
    cancel.current = false;
    let done = 0,
      recognized = 0,
      failed = 0,
      reason = "";
    const jobs = new Map<string, number[]>();
    for (const [hash, page] of queue.pages) {
      if (!jobs.has(hash)) jobs.set(hash, []);
      jobs.get(hash)!.push(page);
    }
    try {
      for (const [hash, pages] of jobs) {
        if (cancel.current) break;
        let task;
        try {
          task = openPDF(await readPDF(hash));
          const pdf = await task.promise;
          for (const n of pages) {
            if (cancel.current) break;
            report(
              "本机识别中 · " +
                (done + failed + 1) +
                " / " +
                queue.pages.length,
            );
            try {
              if (await recognizePage(pdf, hash, n)) recognized++;
              done++;
            } catch (e) {
              failed++;
              reason = err(e);
            }
          }
        } catch (e) {
          failed += pages.length;
          reason = err(e);
        } finally {
          await task?.destroy();
        }
      }
      report(
        (cancel.current ? "已停止。" : "") +
          "识别出文字 " +
          recognized +
          " 页，未识别出文字 " +
          (done - recognized) +
          " 页。" +
          (failed ? "失败 " + failed + " 页。" + reason : ""),
      );
      setQueue(await api<Queue>("ocrQueue"));
      window.dispatchEvent(new Event("adatom:ocr"));
    } catch (e) {
      report(err(e));
    } finally {
      start(false);
      work(false);
    }
  }
  if (!queue?.pages.length && !status) return null;
  return (
    <div className="ocrSettings">
      {!!queue?.pages.length && (
        <>
          <p>
            本机已索引 PDF 中有 {queue.pages.length}{" "}
            页没有文字层。识别结果仅供检索和对照，不更改原件，也不用于自动摘要。
          </p>
          {queue.engine ? (
            running ? (
              <button
                className="plain"
                onClick={() => {
                  cancel.current = true;
                }}
              >
                处理完当前页后停止
              </button>
            ) : (
              <button className="plain" disabled={busy} onClick={recognize}>
                <ScanText />用 {queue.engine} 离线识别
              </button>
            )
          ) : (
            <p>
              当前系统未检测到
              Tesseract，请在系统程序目录安装带英文语言包的版本。
            </p>
          )}
        </>
      )}
      {status && <p role="status">{status}</p>}
    </div>
  );
}
export function useRecognition(hash: string) {
  const [list, show] = useState<Recognition[]>([]);
  useEffect(() => {
    let stale = false;
    const refresh = () => {
      void api<Recognition[]>("ocrResults", { hash })
        .then((rows) => {
          if (!stale) show(rows);
        })
        .catch(() => {
          if (!stale) show([]);
        });
    };
    refresh();
    window.addEventListener("adatom:ocr", refresh);
    return () => {
      stale = true;
      window.removeEventListener("adatom:ocr", refresh);
    };
  }, [hash]);
  return list;
}

export function OcrPage({
  row,
  notice,
}: {
  row: Recognition;
  notice: (s: string, error?: boolean) => void;
}) {
  const [confirm, ask] = useState(false);
  async function remove() {
    try {
      await api("resetOcr", { hash: row.hash, page: row.page });
      window.dispatchEvent(new Event("adatom:ocr"));
      notice("已移除本页识别结果，可在设置里重新识别。");
    } catch (e) {
      notice(err(e), true);
    }
  }
  return (
    <details className="ocrResult">
      <summary>
        第 {row.page} 页 · {row.engine}{" "}
        {row.text ? "识别文字，引用前请核对原图" : "未识别出文字"}
      </summary>
      {row.text && <p>{row.text}</p>}
      {confirm ? (
        <>
          <button onClick={remove}>确认移除此页 OCR</button>
          <button onClick={() => ask(false)}>取消</button>
        </>
      ) : (
        <button onClick={() => ask(true)}>清除此页识别结果</button>
      )}
    </details>
  );
}
