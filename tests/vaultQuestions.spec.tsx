// @vitest-environment jsdom
import { expect, it, vi, beforeAll, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import EvidenceTable from "../src/EvidenceTable";
import { blank, intent, type Snapshot } from "../src/model";
import { newObservation } from "../src/observations";
import { vaultKey } from "../src/vaultLinks";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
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
  localStorage.clear();
  invoke.mockReset();
});
const workspace = "c".repeat(32),
  topic = "a".repeat(20);
const question = { id: 19, title: "只保留在本机的合成问题", sources: [8, 9] };
const demo = (q = question) => ({
  schema: "research-vault.ailab3.v1",
  workspace,
  topics: [
    {
      id: topic,
      title: "样例研究",
      questions: [q, { id: 20, title: "未选择的问题", sources: [] }],
    },
  ],
});
function show(device = "local", library = "lib", rev = "rev") {
  const observation = {
    ...newObservation(),
    quantity: "测量值",
    value: "0.0050",
    id: "one",
    runId: "run-1",
  };
  const rows = [
    {
      doc: "paper",
      rev: "v1",
      created: 3,
      device,
      parents: [],
      data: { ...blank(), title: "Synthetic paper", citeKey: "TestRef" },
    },
    {
      doc: "research",
      rev,
      created: 2,
      device,
      parents: [],
      data: {
        ...intent("paper"),
        observations: [observation, { ...observation, id: "two" }],
      },
    },
    {
      doc: "private-note",
      rev: "v2",
      created: 1,
      device,
      parents: [],
      data: { kind: "note" as const, paper: "paper", text: "隐藏的笔记" },
    },
  ];
  const snap: Snapshot = {
    revisions: rows,
    device,
    library,
    pending: 0,
    available: [],
    pinned: [],
    indexed: [],
    progress: [],
    idleMinutes: 0,
  };
  render(
    <EvidenceTable
      rows={rows}
      snap={snap}
      project=""
      editor={{ save: vi.fn(), refresh: vi.fn(), notice: vi.fn() }}
      close={vi.fn()}
      edit={vi.fn()}
      locate={vi.fn()}
      open={vi.fn()}
    />,
  );
  return vaultKey(snap);
}
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const upload = async (data: unknown = demo()) => {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  fireEvent.change(screen.getByLabelText("选择 AILab3 问题 JSON"), {
    target: {
      files: [
        {
          name: "private-location.json",
          size: bytes.byteLength,
          arrayBuffer: async () => bytes.buffer,
        },
      ],
    },
  });
};
const choose = async () => {
  await screen.findByText(/已载入/);
  fireEvent.change(screen.getByRole("combobox", { name: "课题" }), {
    target: { value: topic },
  });
  fireEvent.change(screen.getByRole("searchbox", { name: "筛选问题" }), {
    target: { value: "合成" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "研究问题" }), {
    target: { value: "19" },
  });
};
it("persists only a selected excerpt across remounts and isolates other libraries", async () => {
  const key = show();
  click("关联问题");
  await upload();
  await choose();
  expect(localStorage.getItem(key)).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "关联与导出范围" }), {
    target: { value: "two" },
  });
  click("关联所选问题");
  expect(localStorage.getItem(key)).toContain(question.title);
  expect(localStorage.getItem(key)).not.toMatch(
    /未选择的问题|private-location|run-1|隐藏的笔记/,
  );
  expect(invoke).not.toHaveBeenCalled();
  for (const [device, library] of [
    ["local", "temporary"],
    ["restored", "lib"],
  ]) {
    cleanup();
    show(device, library);
    expect(screen.queryByText(/查看关联/)).toBeNull();
  }
  cleanup();
  show();
  click("查看关联 · 1");
  await screen.findByText(/只保留在本机的合成问题/);
  invoke.mockResolvedValue("ok");
  click(/导出关联 JSON · 1 条/);
  await screen.findByText("已导出 1 条关联摘录");
  const output = invoke.mock.calls[0][1].action;
  expect(output.op).toBe("export");
  expect(output.text).not.toMatch(/合成问题|private-location|隐藏的笔记/);
  const packet = JSON.parse(output.text);
  expect(packet.schema).toBe("adatom.observations.v1");
  expect(packet.records).toHaveLength(1);
  expect(packet.records[0]).toMatchObject({
    ailab3: { workspace, topic, question: 19 },
    id: "two",
    value: "0.0050",
    runId: "run-1",
  });
  click("返回证据表");
  fireEvent.change(screen.getByLabelText("证据导出格式"), {
    target: { value: "json" },
  });
  click("导出 JSON");
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  expect(invoke.mock.calls[1][1].action.text).not.toMatch(/ailab3|合成问题/i);
  cleanup();
  show("local", "lib", "revised");
  click("关联待核对");
  expect(
    screen
      .getByRole("button", { name: /导出关联 JSON · 0 条/ })
      .hasAttribute("disabled"),
  ).toBe(true);
  click("解除");
  expect(localStorage.getItem(key)).toBeNull();
});
it("uses checked intents only, flags a changed same-id question, and requires explicit cleanup", async () => {
  const key = show();
  click("AILab3 问题");
  await upload();
  await screen.findByText(/已载入/);
  expect(screen.queryByRole("button", { name: "关联所选问题" })).toBeNull();
  click("返回证据表");
  fireEvent.click(screen.getByLabelText("选择全部筛选结果"));
  click("AILab3 问题");
  expect(screen.getByText("已选 1 条引用")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "课题" }), {
    target: { value: topic },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "研究问题" }), {
    target: { value: "19" },
  });
  click("关联所选问题");
  const current = localStorage.getItem(key);
  await upload({ ...demo(), unexpected: 1 });
  await screen.findByRole("alert");
  expect(localStorage.getItem(key)).toBe(current);
  await upload(demo({ ...question, title: "已修订问题" }));
  await screen.findByText(/版本待核对/);
  cleanup();
  show();
  click("AILab3 问题");
  click("清除本库的本机关联");
  expect(localStorage.getItem(key)).not.toBeNull();
  click("确认清除全部本机关联");
  expect(localStorage.getItem(key)).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});
it("preserves concurrent updates and damaged state instead of overwriting", async () => {
  const key = show();
  click("关联问题");
  await upload();
  await choose();
  localStorage.setItem(key, "invalid");
  click("关联所选问题");
  await screen.findByText(/本机关联已变化/);
  cleanup();
  show();
  click("AILab3 问题");
  expect(screen.getByText(/原记录未覆盖/)).toBeTruthy();
  expect(localStorage.getItem(key)).toBe("invalid");
  click("清除本库的本机关联");
  click("确认清除全部本机关联");
  expect(localStorage.getItem(key)).toBeNull();
});
it("suspends exports only when a linked question disappears from a listed topic, across remounts", async () => {
  const key = show();
  click("关联问题");
  await upload();
  await choose();
  click("关联所选问题");
  const current = localStorage.getItem(key);
  const empty = { ...demo().topics[0], questions: [] };
  for (const list of [
    { ...demo(), workspace: "d".repeat(32), topics: [empty] },
    { ...demo(), topics: [{ ...empty, id: "e".repeat(20) }] },
  ]) {
    await upload(list);
    await screen.findByText(/已载入/);
    expect(localStorage.getItem(key)).toBe(current);
    expect(
      screen
        .getByRole("button", { name: /导出关联 JSON · 2 条/ })
        .hasAttribute("disabled"),
    ).toBe(false);
  }
  await upload({ ...demo(), topics: [empty] });
  await screen.findByText(/但未列出此问题/);
  await screen.findByText(/1 项关联需核对/);
  const blocked = () =>
    screen
      .getByRole("button", { name: /导出关联 JSON · 0 条/ })
      .hasAttribute("disabled");
  expect(blocked()).toBe(true);
  click(/导出关联 JSON · 0 条/);
  expect(invoke).not.toHaveBeenCalled();
  cleanup();
  show();
  click("关联待核对");
  expect(blocked()).toBe(true);
  await upload();
  await choose();
  expect(blocked()).toBe(true);
  click("替换所选关联");
  expect(localStorage.getItem(key)).toBe(current);
  expect(
    screen
      .getByRole("button", { name: /导出关联 JSON · 2 条/ })
      .hasAttribute("disabled"),
  ).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
});
