// @vitest-environment jsdom
import { afterEach, beforeEach, it, vi, expect } from "vitest";
import {
  render,
  cleanup,
  screen,
  waitFor,
  fireEvent,
  act,
} from "@testing-library/react";
import {
  ModelPacks,
  getPacks,
  refreshPacks,
  type Installed,
} from "../src/ModelPacks";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const spec = {
  name: "Sample teacher",
  model: "task-small",
  protocol: "openai" as const,
  baseUrl: "https://example.invalid/v1",
};
const row: Installed = {
  spec,
  id: "a".repeat(32),
  hasKey: false,
  remaining: 0,
  local: false,
};
let records: Installed[] = [];
beforeEach(async () => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  records = [];
  invoke.mockImplementation(async (key: string, { request: r }) => {
    if (key !== "pack_command") throw Error("unexpected command");
    if (r.op === "localModels")
      return {
        schema: "model-pack.v1",
        models: ["small", "large"].map((model) => ({
          ...spec,
          model,
          baseUrl: "http://127.0.0.1:1234/v1",
        })),
      };
    if (r.op === "preview") return JSON.parse(r.text);
    if (r.op === "add") records = [row];
    if (r.op === "remove") records = [];
    if (r.op === "session")
      records = [{ ...row, hasKey: !!r.key, remaining: r.remaining }];
    if (r.op === "test") {
      records = [{ ...row, hasKey: true, remaining: 1 }];
      return true;
    }
    return records;
  });
  await refreshPacks();
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});
const click = (t: string) => fireEvent.click(screen.getByText(t));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ops = () => invoke.mock.calls.map((c) => c[1].request.op);
it("manual entry previews then persists metadata only, session state is refreshed after an explicit test", async () => {
  render(<ModelPacks expanded />);
  click("手动添加");
  change("显示名", spec.name);
  change("基础地址（通常到 /v1）", spec.baseUrl);
  change("模型 ID", spec.model);
  click("预览配置");
  await screen.findByText("确认导入");
  expect(ops()).not.toContain("add");
  expect(ops()).not.toContain("test");
  expect(screen.getByText(spec.baseUrl)).toBeTruthy();
  click("确认导入");
  await screen.findByText(spec.name);
  expect(getPacks()).toEqual([row]);
  click(spec.name);
  const test = screen.getByText("测试连接") as HTMLButtonElement;
  expect(test.disabled).toBe(true);
  change("本次密钥", "memory-only");
  change("本次启动剩余请求数（0–100）", "2");
  click("保存本次设置");
  await waitFor(() => expect(test.disabled).toBe(false));
  expect(
    (screen.getByPlaceholderText("请勿填入地址或 JSON") as HTMLInputElement)
      .value,
  ).toBe("");
  expect(JSON.stringify(getPacks())).not.toContain("memory-only");
  click("测试连接");
  await screen.findByText(/收到 OK/);
  expect(screen.getByDisplayValue("1")).toBeTruthy();
  records = [{ ...row, hasKey: true, remaining: 0 }];
  await act(async () => {
    await refreshPacks();
  });
  expect(test.disabled).toBe(true);
  expect(screen.getByDisplayValue("0")).toBeTruthy();
  click("删除");
  expect(getPacks()).toHaveLength(1);
  click("再次点击确认删除");
  await waitFor(() => expect(getPacks()).toHaveLength(0));
});
it("checks file size before IPC and a cancelled preview makes no connection", async () => {
  render(<ModelPacks expanded />);
  const input = screen.getByLabelText("导入模型 JSON");
  fireEvent.change(input, { target: { files: [{ size: 131073 }] } });
  await screen.findByText(/文件超过/);
  expect(ops()).not.toContain("preview");
  fireEvent.change(input, {
    target: {
      files: [
        {
          size: 123,
          text: async () =>
            JSON.stringify({ schema: "model-pack.v1", models: [spec] }),
        },
      ],
    },
  });
  await screen.findByText("确认导入");
  click("取消");
  expect(ops().filter((x) => x !== "list")).toEqual(["preview"]);
  expect(getPacks()).toHaveLength(0);
});
it("does not render native errors as HTML", async () => {
  render(<ModelPacks expanded />);
  await waitFor(() =>
    expect(ops().filter((o) => o === "list").length).toBeGreaterThan(1),
  );
  invoke.mockRejectedValueOnce(new Error("<b>untrusted</b>"));
  click("手动添加");
  click("预览配置");
  const error = await screen.findByRole("alert");
  expect(error.textContent).toContain("<b>untrusted</b>");
  expect(error.querySelector("b")).toBeNull();
  expect(ops()).not.toContain("add");
});
it("requires an explicit loopback read and imports only the checked model", async () => {
  render(<ModelPacks expanded />);
  click("读取本机列表");
  click("LM Studio · 1234");
  expect(ops()).not.toContain("localModels");
  click("读取");
  await screen.findByText("确认导入");
  expect(
    invoke.mock.calls.find(([, arg]) => arg.request.op === "localModels")?.[1]
      .request,
  ).toEqual({ op: "localModels", port: 1234 });
  expect((screen.getByText("确认导入") as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByLabelText("选择 small"));
  click("确认导入");
  await waitFor(() => expect(ops()).toContain("add"));
  const raw = invoke.mock.calls.find(([, a]) => a.request.op === "add")?.[1]
    .request.text;
  expect(JSON.parse(raw).models.map((s: { model: string }) => s.model)).toEqual(
    ["small"],
  );
  expect(ops()).not.toContain("test");
});
