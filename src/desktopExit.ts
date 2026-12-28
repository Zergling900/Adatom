import { useEffect, useLayoutEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

// Save hooks belong to the currently mounted document(s). Never write a
// not-yet-opened file, approve an operation, or resend a request to resume.
type Guard = () =>
  string | undefined | void | Promise<string | undefined | void>;
const guards = new Set<Guard>();

export function useBeforeQuit(callback: Guard) {
  const action = useRef(callback);
  useLayoutEffect(() => {
    action.current = callback;
  });
  useLayoutEffect(() => {
    const run = () => action.current();
    guards.add(run);
    return () => {
      guards.delete(run);
    };
  }, []);
}
export async function flushForQuit(steps: Iterable<Guard>) {
  const reasons = new Set<string>();
  for (const step of steps) {
    const message = await step();
    if (message) reasons.add(message);
  }
  return [...reasons].join("\n");
}

export function useDesktopQuit(report: (s: string) => void) {
  const receive = useRef(report);
  useLayoutEffect(() => {
    receive.current = report;
  });
  useEffect(() => {
    if (
      !("__TAURI_INTERNALS__" in window) ||
      import.meta.env.VITE_ADATOM_QA === "1"
    )
      return;
    let active = true,
      closing = false;
    const request = async () => {
      if (closing) return;
      closing = true;
      try {
        const reasons = await flushForQuit([...guards]);
        if (!active) return;
        if (reasons && !(await invoke<boolean>("ask_exit", { reasons })))
          return;
        if (active) await invoke("confirm_exit");
      } catch (e) {
        if (active)
          receive.current("未退出，请检查并保存当前内容。" + String(e));
      } finally {
        closing = false;
      }
    };
    window.addEventListener("desktop-before-quit", request);
    void invoke("ready").catch(() =>
      receive.current("无法启用退出保护。请先保存再退出。"),
    );
    return () => {
      active = false;
      window.removeEventListener("desktop-before-quit", request);
    };
  }, []);
}
