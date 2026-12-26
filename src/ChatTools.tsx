import { useEffect, useState } from "react";
import { HistoryTabs } from "./NativeChats";
import { historyEvent, selectThread } from "./chatHistory";
import { Check, History, Search, Trash2, Undo2 } from "lucide-react";
import { Modal } from "./Forms";
import { err } from "./model";
import { currentDefinition } from "./translation";
import {
  providers,
  type useAssistant,
  type Message,
  type AssistantProps,
} from "./useAssistant";

type UI = ReturnType<typeof useAssistant>;
type Dictionary = NonNullable<AssistantProps["dictionary"]>;

export function ChatHistory({ ui, close }: { ui: UI; close: () => void }) {
  const [error, fail] = useState("");
  const [chats, update] = useState(() => {
    try {
      return ui.threads();
    } catch (e) {
      fail(err(e));
      return [];
    }
  });
  const [query, filter] = useState("");
  useEffect(() => {
    const refresh = () => {
      try {
        update(ui.threads());
        remove("");
      } catch (e) {
        fail(err(e));
      }
    };
    window.addEventListener(historyEvent, refresh);
    return () => window.removeEventListener(historyEvent, refresh);
  }, []);
  const [removing, remove] = useState("");
  const matches = chats
    .slice()
    .sort((a, b) => Number(!!b.shared) - Number(!!a.shared))
    .filter((t) =>
      [
        t.title,
        providers[t.provider],
        ...t.items.flatMap((m) => [m.question, m.answer]),
      ].some((v) => v.toLowerCase().includes(query.toLowerCase().trim())),
    );
  return (
    <Modal title="历史对话" close={close}>
      <div className="formBody">
        <HistoryTabs ui={ui} close={close} query={query}>
          <label className="historyQuery">
            <Search size={16} />
            <input
              type="search"
              autoFocus
              aria-label="搜索历史对话"
              placeholder="搜索问题和回复"
              value={query}
              onChange={(e) => {
                filter(e.target.value);
                remove("");
              }}
            />
          </label>
          <small className="syncHint">
            已选 {chats.filter((t) => t.shared).length}{" "}
            个。勾选后同步已有及后续问答，最多最近 24
            轮，可能含原文。请在各设备的“同步与冲突管理”中开启。取消勾选后保留各设备的本机记录。同步含
            Claude 消息的对话前，请先在各设备更新到 0.4 或更高版本。
          </small>
          {error && <p role="alert">{error}</p>}
          <div className="threadList">
            {matches.map((t) => {
              const active = t.id === ui.thread;
              return (
                <div key={t.id} className="threadRow">
                  <button
                    aria-current={active}
                    disabled={ui.hasReview && !active}
                    onClick={() => {
                      ui.switchThread(t);
                      close();
                    }}
                  >
                    {active ? <Check /> : <History />}
                    <span>
                      <b>{t.title}</b>
                      <small>
                        {providers[t.provider]} ·{" "}
                        {new Date(t.updated).toLocaleString()} ·{" "}
                        {t.items.length} 轮
                      </small>
                      {!!t.shared && (
                        <small className="lastReply">
                          {t.items.at(-1)?.answer?.slice(0, 64)}
                        </small>
                      )}
                    </span>
                  </button>
                  <label className="check shareToggle">
                    <input
                      type="checkbox"
                      aria-label={"同步对话 " + t.title}
                      checked={!!t.shared}
                      disabled={!ui.remember && !t.shared}
                      onChange={(e) => {
                        try {
                          update(
                            selectThread(t.id, e.target.checked, t.updated),
                          );
                          fail("");
                          remove("");
                        } catch (e) {
                          fail(err(e));
                        }
                      }}
                    />
                    同步
                  </label>
                  <button
                    aria-label={
                      (removing === t.id ? "确认删除对话 " : "删除对话 ") +
                      t.title
                    }
                    disabled={active && ui.hasReview}
                    onClick={() => {
                      if (removing !== t.id) {
                        remove(t.id);
                        return;
                      }
                      try {
                        update(ui.deleteThread(t.id));
                        remove("");
                      } catch (e) {
                        fail(err(e));
                      }
                    }}
                  >
                    {removing === t.id ? "确认删除" : <Trash2 size={15} />}
                  </button>
                </div>
              );
            })}
            {!matches.length && (
              <small>
                {chats.length ? "没有找到匹配的对话" : "暂无已完成的对话"}
              </small>
            )}
          </div>
          <small>
            未选对话只在本机保存。切回时不会发送消息，也不会恢复附件、操作或直发权限。用“＋”开临时对话可跳过历史。
          </small>
        </HistoryTabs>
      </div>
      <footer>
        <button className="primary" onClick={close}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function TermProposal({
  m,
  dict,
  ui,
}: {
  m: Message;
  dict: Dictionary;
  ui: UI;
}) {
  if (!m.terms?.length) return null;
  const changes = m.terms.map((t) => ({
    ...t,
    old: currentDefinition(t.source, dict),
  }));
  const same = changes.every((t) => t.old === t.translation);
  const replacing = changes.some((t) => t.old && t.old !== t.translation);
  return (
    <div className="termProposal" aria-label="本机词典建议">
      {changes.map((t) => (
        <div key={t.source}>
          <b>{t.source}</b>
          <span>
            {!m.applied && t.old && t.old !== t.translation && (
              <del>{t.old}</del>
            )}{" "}
            {t.translation}
          </span>
        </div>
      ))}
      {m.applied ? (
        <button onClick={() => ui.applyTerms(m, true)}>
          <Undo2 />
          撤销词典修改
        </button>
      ) : same ? (
        <small>词典中已有相同译法</small>
      ) : (
        <button className="accent" onClick={() => ui.applyTerms(m)}>
          <Check />
          {replacing ? "更新本机词典" : "加入本机词典"}
        </button>
      )}
    </div>
  );
}

export function PersonalTerms({ dict }: { dict: Dictionary }) {
  const [removing, remove] = useState("");
  const [error, fail] = useState("");
  return (
    <details className="personalTerms">
      <summary>本机词典 · {dict.personal.length} 条个人译法</summary>
      <small>
        向助手说「把这个术语加入词典」，核对后即可用于英译简中划词。个人译法优先于内置示例和模型设置中的术语表。
      </small>
      {error && <p role="alert">{error}</p>}
      <div>
        {dict.personal.map((t) => (
          <div className="threadRow" key={t.source}>
            <span>
              {t.source} · {t.translation}
            </span>
            <button
              aria-label={"移除译法 " + t.source}
              onClick={() => {
                if (removing !== t.source) {
                  remove(t.source);
                  return;
                }
                try {
                  dict.saveTerms(dict.personal.filter((entry) => entry !== t));
                  remove("");
                  fail("");
                } catch (e) {
                  fail(err(e));
                }
              }}
            >
              {removing === t.source ? "确认移除" : <Trash2 size={15} />}
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}
