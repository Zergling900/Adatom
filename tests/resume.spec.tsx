// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { bindDevice } from "../src/localKeys";
import { saveThread, setRememberChats, removeThread } from "../src/chatHistory";
import type { Article } from "../src/model";
import {
  saveConversation,
  restoreConversation,
  saveReading,
  restoreReading,
} from "../src/resume";
beforeEach(() => {
  localStorage.clear();
  bindDevice("test-library");
});
it("restores only this workspace's own completed messages, with no operations or file permissions", () => {
  saveThread("thread-one", "codex", [
    {
      id: 1,
      question: "Question",
      answer: "Response",
      labels: [],
      provider: "Codex",
      status: "done",
      history: true,
      proposed: [{ op: "replace" }],
    } as never,
  ]);
  saveConversation("draft/one", "thread-one", "codex", "typed", false, true);
  const resumed = restoreConversation("draft/one")!;
  expect(resumed.items.map((m) => m.answer)).toEqual(["Response"]);
  expect(resumed.draft).toBe("typed");
  expect(resumed.items[0].proposed).toBeUndefined();
  expect(resumed.reviewAll).toBe(false);
  expect(resumed.useHistory).toBe(false);
  expect(restoreConversation("draft/two")).toBeUndefined();
  bindDevice("another-library");
  expect(restoreConversation("draft/one")).toBeUndefined();
  bindDevice("test-library");
  removeThread("thread-one");
  expect(restoreConversation("draft/one")).toBeUndefined();
});
it("temporary conversations and disabled history leave no bookmark", () => {
  saveConversation("scope", "id", "agy", "draft", true, true);
  expect(restoreConversation("scope")?.provider).toBe("agy");
  saveConversation("scope", "private", "agy", "absent", true, false);
  expect(restoreConversation("scope")).toBeUndefined();
  saveConversation("scope", "id", "agy", "draft", true, true);
  setRememberChats(false);
  setRememberChats(true);
  expect(restoreConversation("scope")).toBeUndefined();
});
it("opens only tabs still local and matching the same paper", () => {
  const tabs = [
    { doc: "paper", hash: "A" },
    { doc: "paper", hash: "B" },
    { doc: "deleted", hash: "C" },
  ];
  saveReading({
    tabs,
    selected: "paper",
    panel: "ai",
    side: true,
    current: "B",
  });
  const rows = [
    { doc: "paper", data: { files: [{ hash: "A" }, { hash: "B" }] } },
    { doc: "deleted", data: { deleted: true, files: [{ hash: "C" }] } },
  ] as Article[];
  const info = restoreReading(["A", "C"], rows)!;
  expect(info.tabs).toEqual([tabs[0]]);
  expect(info.current).toBe("");
  expect(restoreReading(["A", "B"], rows)?.current).toBe("B");
});
