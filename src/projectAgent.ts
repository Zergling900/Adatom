import { localKey } from "./localKeys";
import { api } from "./model";

// A consent preference is bound to the local library, canonical root and
// directory identity. The running capability is issued afresh at every open.
export type Access = "agent" | "limited" | "ask";
export type ProjectRun = {
  id: string;
  identity: string;
  run: string;
  active: string;
  entry: string;
  versions: [string, string][];
};
export type Progress = {
  phase: string;
  events: string[];
  approval?: { key: string; detail: string } | null;
};
export function folderAccess(identity?: string): Access {
  if (!identity) return "limited";
  try {
    const value = localStorage.getItem(
      localKey("assistant-access/" + identity),
    );
    if (value === "agent" || value === "limited") return value;
  } catch {
    /* No preference means no grant. */
  }
  return "ask";
}
export function saveAccess(identity: string, access: Access) {
  localStorage.setItem(localKey("assistant-access/" + identity), access);
}

// No model-supplied text can reach the decision endpoint. One outstanding
// request per child, identified by both the run id and a single-use key.
export function watchAgent(
  { id, run }: ProjectRun,
  report: (status: Progress) => void,
  error: (message: string) => void,
) {
  let ended = false,
    deciding = false,
    failures = 0;
  let timer: number | undefined;
  let version = 0,
    previous = "";
  const request = <T>(kind: string, more: object = {}) =>
    api<T>("workspace", { request: { kind, id, run, ...more } });
  const poll = async () => {
    const stamp = ++version;
    try {
      const status = await request<Progress | null>("agentStatus");
      if (ended || version !== stamp) return;
      failures = 0;
      if (status && previous !== JSON.stringify(status)) {
        previous = JSON.stringify(status);
        report(status);
      }
    } catch {
      if (!ended && ++failures === 3)
        error("暂时无法读取项目助手的进度，请不要重复发送。");
    } finally {
      if (!ended && version === stamp) timer = window.setTimeout(poll, 500);
    }
  };
  timer = window.setTimeout(poll, 200);
  return {
    close() {
      ended = true;
      window.clearTimeout(timer);
    },
    cancel() {
      if (!ended)
        void request("agentCancel").catch(() => {
          if (!ended) error("未能确认停止。请等待本轮结束并检查磁盘文件。");
        });
    },
    async decide(key: string, allow: boolean) {
      if (ended || deciding) return;
      deciding = true;
      try {
        await request("agentDecision", { key, allow });
        if (!ended)
          report({
            phase: allow ? "已允许一次，继续处理…" : "已拒绝，等待助手回复…",
            events: [],
          });
      } catch {
        if (!ended) error("审批请求已失效或连接中断，请核对当前操作。");
      } finally {
        deciding = false;
        if (!ended) {
          previous = "";
          window.clearTimeout(timer);
          void poll();
        }
      }
    },
  };
}
