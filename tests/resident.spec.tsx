// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { due, Updates, UpdateNotice } from "../src/Updates";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});
it("requires opt-in, checks at most daily, and tolerates clock changes", () => {
  const day = 86_400_000;
  expect(due(false, undefined, day)).toBe(false);
  expect(due(true, undefined, day)).toBe(true);
  expect(due(true, day, 2 * day - 1)).toBe(false);
  expect(due(true, day, 2 * day)).toBe(true);
  expect(due(true, day + 1, day)).toBe(true);
});
it("coalesces checks, never installs automatically and distinguishes an offline result", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  render(
    <>
      <Updates />
      <UpdateNotice />
    </>,
  );
  expect(invoke).not.toHaveBeenCalled();
  vi.mocked(invoke).mockResolvedValueOnce({
    latest: "90.10.1",
    newer: true,
    download: true,
  });
  const button = screen.getByRole("button", { name: "检查更新" });
  fireEvent.click(button);
  fireEvent.click(button);
  const download = await screen.findByRole("button", { name: "下载安装包" });
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(download);
  expect(invoke).toHaveBeenLastCalledWith("open_release", {
    download: "90.10.1",
  });
  const auto = screen.getByRole("checkbox");
  fireEvent.click(auto);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(invoke).toHaveBeenCalledTimes(2);
  fireEvent.click(auto);
  vi.mocked(invoke).mockRejectedValueOnce("离线，请重试");
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByText("离线，请重试")).toBeTruthy());
  expect(screen.queryByText("没有更高的正式版本。")).toBeNull();
  expect(screen.queryByText("下载安装包")).toBeNull();
});

import {
  flushForQuit,
  useDesktopQuit,
  useBeforeQuit,
} from "../src/desktopExit";
it("flushes in order and never exits across a save failure", async () => {
  const saved: string[] = [];
  await expect(
    flushForQuit([
      async () => {
        await Promise.resolve();
        saved.push("notes");
      },
      () => {
        saved.push("draft");
        throw Error("disk full");
      },
      () => {
        saved.push("extra");
      },
    ]),
  ).rejects.toThrow("disk full");
  expect(saved).toEqual(["notes", "draft"]);
});
it("keeps the current window on cancellation and coalesces repeated quit requests", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const calls: string[] = [];
  let ok = false;
  vi.mocked(invoke).mockImplementation(async (command) => {
    calls.push(command);
    return (command === "ask_exit" ? ok : undefined) as never;
  });
  function App() {
    useBeforeQuit(async () => {
      calls.push("save");
      return "有未保留的内容";
    });
    useDesktopQuit(() => {
      throw Error("unexpected failure");
    });
    return null;
  }
  render(<App />);
  await act(async () => {
    window.dispatchEvent(new Event("desktop-before-quit"));
    window.dispatchEvent(new Event("desktop-before-quit"));
  });
  expect(calls).toEqual(["ready", "save", "ask_exit"]);
  ok = true;
  await act(async () => {
    window.dispatchEvent(new Event("desktop-before-quit"));
  });
  expect(calls.slice(-3)).toEqual(["save", "ask_exit", "confirm_exit"]);
});
