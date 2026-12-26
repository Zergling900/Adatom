// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Appearance, Themes } from "../src/ThemeStudio";
import { bindDevice, localKey } from "../src/localKeys";
import { loadPrefs, sample } from "../src/themes";
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  bindDevice("unbound");
  localStorage.clear();
});
const start = () =>
  render(
    <Appearance>
      <Themes />
    </Appearance>,
  );
const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "主题" }));
const press = (name: string) =>
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name }),
  );
const prefs = () => loadPrefs(localStorage.getItem(localKey("themes-v1")));
const upload = (theme: object) => {
  const bytes = new TextEncoder().encode("\uFEFF" + JSON.stringify(theme));
  fireEvent.change(screen.getByLabelText("选择 JSON 主题"), {
    target: {
      files: [
        {
          name: "theme.json",
          size: bytes.byteLength,
          arrayBuffer: async () => bytes.buffer,
        },
      ],
    },
  });
};
it("previews, commits, replaces and removes data themes within the current device", async () => {
  bindDevice("original");
  start();
  open();
  upload({ ...sample, script: "not-supported" });
  await screen.findByRole("alert");
  expect(prefs().installed).toEqual([]);
  upload(sample);
  await screen.findByText(/已预览 靛蓝/);
  const root = document.documentElement;
  expect(root.dataset.theme).toBe(sample.id);
  expect(prefs().installed).toEqual([]);
  press("取消");
  expect(root.dataset.theme).not.toBe(sample.id);
  open();
  upload(sample);
  await screen.findByText(/已预览 靛蓝/);
  fireEvent.change(screen.getByRole("slider", { name: "阅读字号" }), {
    target: { value: "16" },
  });
  press("应用主题");
  expect(prefs().installed).toEqual([sample]);
  expect(root.style.getPropertyValue("--reading-size")).toBe("16px");
  open();
  upload({ ...sample, version: "1.1.0", name: "靛蓝 II" });
  await screen.findByText("替换并预览");
  expect(screen.getByText("应用主题").hasAttribute("disabled")).toBe(true);
  press("保留原版");
  expect(prefs().installed[0].name).toBe(sample.name);
  upload({ ...sample, version: "1.1.0", name: "靛蓝 II" });
  await screen.findByText("替换并预览");
  press("替换并预览");
  press("应用主题");
  expect(prefs().installed.map((x) => x.version)).toEqual(["1.1.0"]);
  cleanup();
  bindDevice("restored");
  start();
  expect(root.dataset.theme).not.toBe(sample.id);
  cleanup();
  bindDevice("original");
  start();
  expect(root.dataset.theme).toBe(sample.id);
  open();
  press("移除");
  press("确认移除");
  press("取消");
  expect(prefs().installed.length).toBe(1);
  open();
  press("移除");
  press("确认移除");
  press("应用主题");
  await waitFor(() => expect(prefs().installed).toEqual([]));
  expect(prefs().current).toBe("system");
});
