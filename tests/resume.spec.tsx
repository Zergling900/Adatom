// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { bindDevice, localKey } from "../src/localKeys";
import { saveThread, setRememberChats, removeThread } from "../src/chatHistory";
import { saveOffset, savedOffset } from "../src/chatBookmarks";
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
it("keeps independent project bookmarks across upgrades, closure and opt-out", () => {
  localStorage.setItem(
    localKey("resume-chat"),
    JSON.stringify({
      scope: "older",
      id: "a",
      provider: "codex",
      draft: "from previous version",
      useHistory: true,
    }),
  );
  saveConversation("next", "b", "claude", "do not resend this", false, true, {
    reviewAll: true,
    writingNone: true,
  });
  saveOffset("b", 126);
  expect(restoreConversation("older")?.draft).toBe("from previous version");
  expect(restoreConversation("next")).toMatchObject({
    provider: "claude",
    draft: "do not resend this",
    items: [],
    useHistory: false,
    reviewAll: true,
    writingNone: true,
    readingNone: false,
  });
  expect(savedOffset("b")).toBe(126);
  saveConversation("older", "private", "codex", "sensitive", false, false);
  expect(restoreConversation("older")).toBeUndefined();
  expect(restoreConversation("next")?.draft).toBe("do not resend this");
  setRememberChats(false);
  setRememberChats(true);
  expect(restoreConversation("next")).toBeUndefined();
  expect(savedOffset("b")).toBeUndefined();
});
it("bounds recent drafts, tolerates invalid local values and preserves the active project", () => {
  localStorage.setItem(localKey("resume-chat"), "{");
  expect(restoreConversation("malformed")).toBeUndefined();
  for (let n = 0; n < 11; n++)
    saveConversation("scope" + n, "id" + n, "agy", "draft" + n, true, true);
  expect(restoreConversation("scope0")).toBeUndefined();
  expect(restoreConversation("scope10")?.draft).toBe("draft10");
  expect(() =>
    saveConversation("scope10", "id10", "agy", "a".repeat(100001), false, true),
  ).toThrow();
  expect(restoreConversation("scope10")?.draft).toBe("draft10");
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
