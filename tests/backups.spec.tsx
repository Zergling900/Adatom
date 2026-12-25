// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Backups } from "../src/Backups";
import { Profiles } from "../src/Profiles";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const sample = "离线备份 example passphrase 01";
const result = {
  path: "example.tar.age",
  available: 2,
  missing: 1,
  missingSources: 3,
};

function View({ profiles = false }: { profiles?: boolean }) {
  const [busy, work] = useState(false);
  return profiles ? (
    <Profiles busy={busy} work={work} />
  ) : (
    <Backups busy={busy} work={work} />
  );
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const available = (name: string) =>
  !(screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
afterEach(() => {
  cleanup();
  invoke.mockReset();
  localStorage.clear();
});

test("requires two matching long passphrases, clears them on cancelled save, and keeps no draft", async () => {
  invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(result);
  render(<View />);
  click("加密备份");
  const fields = Array.from(
    document.querySelectorAll<HTMLInputElement>("input"),
  );
  expect(fields.map((x) => x.type)).toEqual(["password", "password"]);
  fill("设置备份口令", "small");
  expect(available("选择位置并加密")).toBe(false);
  fill("设置备份口令", sample);
  fill("确认备份口令", sample + "!");
  expect(screen.getByRole("alert").textContent).toMatch(/不一致/);
  expect(available("选择位置并加密")).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
  fill("确认备份口令", sample);
  click("选择位置并加密");
  expect(fields.map((x) => x.value)).toEqual(["", ""]);
  await screen.findByText("已取消选择");
  expect(available("选择位置并加密")).toBe(false);
  expect(invoke).toHaveBeenCalledWith("library", {
    action: { op: "backupEncrypted", pass: sample },
  });
  fill("设置备份口令", sample);
  fill("确认备份口令", sample);
  click("选择位置并加密");
  await screen.findByText(/已加密并校验.*来源缺件 3 份/);
  expect(localStorage.length).toBe(0);
  expect(document.querySelector("input[type=password]")).toBeNull();
  expect(document.body.innerHTML).not.toContain(sample);
});

test("verification does not import a library and regular backups do not send a passphrase", async () => {
  invoke
    .mockRejectedValueOnce("口令不匹配")
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce(result);
  render(<View />);
  click("校验加密文件");
  fill("备份口令", sample);
  click("选择文件并校验");
  await screen.findByText("口令不匹配");
  expect((screen.getByLabelText("备份口令") as HTMLInputElement).value).toBe(
    "",
  );
  fill("备份口令", sample);
  click("选择文件并校验");
  await screen.findByText(/文件校验通过.*未创建新库/);
  fireEvent.click(screen.getByText(/普通备份 · 未加密的文件夹/));
  click("本机备份");
  await screen.findByText(/已保存明文备份/);
  expect(invoke.mock.calls.map((x) => x[1].action.op)).toEqual([
    "verifyEncrypted",
    "verifyEncrypted",
    "backup",
  ]);
  expect(invoke.mock.calls.at(-1)?.[1].action).toEqual({ op: "backup" });
});

test("restores into a new profile only after explicit file choice without switching", async () => {
  const original = { name: "Primary", current: true, id: "local-v1" };
  invoke
    .mockResolvedValueOnce([original])
    .mockResolvedValueOnce("new")
    .mockResolvedValueOnce([
      original,
      { name: "Recovered", current: false, id: "new" },
    ]);
  render(<View profiles />);
  await screen.findByText("Primary");
  click("从备份恢复");
  fill("文献库名称", "Recovered");
  fill("备份类型", "file");
  fill("备份口令", sample);
  fill("备份类型", "folder");
  expect(document.querySelector("input[type=password]")).toBeNull();
  fill("备份类型", "file");
  expect(available("选择文件并恢复")).toBe(false);
  fill("备份口令", sample);
  click("选择文件并恢复");
  await screen.findByText(/Recovered · new/);
  expect(invoke.mock.calls.map((x) => x[1].action.op)).toEqual([
    "profiles",
    "restoreEncrypted",
    "profiles",
  ]);
  expect(invoke.mock.calls[1][1].action).toEqual({
    op: "restoreEncrypted",
    name: "Recovered",
    pass: sample,
  });
  expect(screen.getByText("Primary")).toBeTruthy();
  expect(document.querySelector("input[type=password]")).toBeNull();
});
