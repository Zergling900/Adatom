// @vitest-environment jsdom
import { afterEach, it, expect, vi } from "vitest";
import { cleanup, render, fireEvent, screen } from "@testing-library/react";
import { PluginGuide } from "../src/PluginGuide";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("opens the embedded reference on demand and copies a standalone sample only on click", async () => {
  const copy = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("denied"));
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  const { container } = render(<PluginGuide />);
  const open = screen.getByText("插件开发指南");
  expect(container.querySelector("pre")).toBeNull();
  fireEvent.click(open);
  const title = await screen.findByText(
    "五分钟做一款主题",
    {},
    { timeout: 5000 },
  );
  fireEvent.click(title);
  const section = title.closest("details")!;
  const code = section.querySelector("pre code")!.textContent!;
  expect(JSON.parse(code).schema).toBe("adatom.theme.v1");
  expect(copy).not.toHaveBeenCalled();
  expect(container.querySelector("script,img,iframe,a,form")).toBeNull();
  const button = section.querySelector("button")!;
  fireEvent.click(button);
  await screen.findByText("已复制");
  expect(copy).toHaveBeenCalledWith(code);
  fireEvent.click(button);
  await screen.findByText("请选中下方文字手动复制");
  expect(section.querySelector("pre code")!.textContent).toBe(code);
  fireEvent.click(open);
  expect(open.closest("details")!.open).toBe(false);
});
