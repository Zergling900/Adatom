// @vitest-environment jsdom
import { vi, expect, it, afterEach, beforeEach } from "vitest";
import {
  screen,
  fireEvent,
  cleanup,
  render,
  waitFor,
} from "@testing-library/react";
import { FontButton } from "../src/FontPicker";
import {
  defaultFonts,
  installFonts,
  entries,
  normalized,
  type Preferences,
} from "../src/typography";
const mock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock }));
const family = {
  name: "PingFang SC",
  aliases: [],
  index: 0,
  mono: false,
  han: true,
};
const mono = {
  name: "Research Mono",
  aliases: [],
  index: 0,
  mono: true,
  han: false,
};
let saved: Preferences;
const by = (name: string) => screen.getByRole("button", { name });
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  saved = structuredClone(defaultFonts);
  mock
    .mockReset()
    .mockImplementation(async (key: string, arg?: { next: Preferences }) => {
      if (key === "font_settings") return saved;
      if (key === "font_catalog") return [family, mono];
      if (key === "font_apply") return (saved = arg!.next);
      if (key === "font_stage") throw Error("校验失败");
      if (key !== "font_discard") throw Error("unexpected " + key);
    });
});
afterEach(async () => {
  cleanup();
  await installFonts(defaultFonts);
});
it("matches aliases and isolates previews, file copies and the two roles", async () => {
  expect(
    entries([{ ...family, name: "Microsoft YaHei" }], [])[0].search,
  ).toContain(normalized("微软雅黑"));
  render(<FontButton />);
  fireEvent.click(by("字体与字号"));
  await screen.findByText(family.name);
  fireEvent.change(screen.getByLabelText("搜索字体"), {
    target: { value: "蘋方" },
  });
  expect(screen.queryByText(mono.name)).toBeNull();
  fireEvent.keyDown(screen.getByLabelText("搜索字体"), { key: "Enter" });
  fireEvent.click(by("放大字号"));
  expect(document.documentElement.style.getPropertyValue("--picked-ui")).toBe(
    "",
  );
  fireEvent.click(by("取消"));
  expect(saved).toEqual(defaultFonts);
  fireEvent.click(by("字体与字号"));
  await screen.findByText(family.name);
  fireEvent.click(by(family.name));
  fireEvent.click(by("放大字号"));
  fireEvent.click(screen.getByText("等宽与代码"));
  fireEvent.click(by("等宽"));
  expect(screen.queryByText(family.name)).toBeNull();
  fireEvent.click(by(mono.name));
  fireEvent.click(by("保存字体"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const sty = document.documentElement.style;
  expect(sty.getPropertyValue("--picked-ui")).toContain(family.name);
  expect(sty.getPropertyValue("--picked-ui-size")).toBe("15px");
  expect(sty.getPropertyValue("--picked-code")).toContain(mono.name);
  expect(saved.code.size).toBe(13);
  fireEvent.click(by("字体与字号"));
  await screen.findByText("PingFang SC · 15 px");
  fireEvent.click(by("恢复默认"));
  fireEvent.click(by("保存字体"));
  await waitFor(() => expect(sty.getPropertyValue("--picked-ui")).toBe(""));
  expect(sty.getPropertyValue("--picked-code")).toBe("");
});
it("requires confirmation and leaves settings intact after a rejected download", async () => {
  render(<FontButton />);
  fireEvent.click(by("字体与字号"));
  await screen.findByText(family.name);
  fireEvent.click(by("获取字体"));
  fireEvent.click(screen.getByText(/Noto Sans SC/));
  expect(mock.mock.calls.some((c) => c[0] === "font_stage")).toBe(false);
  fireEvent.click(by("下载并预览"));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "校验失败",
  );
  expect(mock.mock.calls.filter((c) => c[0] === "font_stage")).toEqual([
    ["font_stage", { downloadIndex: 0 }],
  ]);
  fireEvent.click(by("取消"));
  expect(mock.mock.calls.some((c) => c[0] === "font_apply")).toBe(false);
});
