import { useState, useEffect, useRef } from "react";
import { api, err, type Snapshot, type Editor } from "./model";
import { rememberChats } from "./chatHistory";
import {
  exchange,
  sizeLabel,
  TermChoices,
  type TermConflict,
  type Channel,
  type Usage,
} from "./personalSync";

const channels = { chats: "手动选中的对话", terms: "个人词典" };
const kinds: Channel[] = ["chats", "terms"];
export function usePersonalSync(
  snap: Snapshot,
  editor: Editor,
  running: boolean,
) {
  const [issues, fail] = useState<Partial<Record<Channel, string>>>({});
  const [usage, measure] = useState<Partial<Record<Channel, Usage>>>({});
  const [conflicts, show] = useState<TermConflict[]>([]);
  const [decisions, choose] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(rememberChats);
  const [setting, working] = useState(false);
  const [exchanging, busy] = useState(false);
  const inProgress = useRef(false);
  const latest = useRef({ snap, decisions });
  latest.current = { snap, decisions };
  const flags = snap.personalSync ?? { chats: false, terms: false };
  useEffect(() => {
    fail({});
    measure({});
    choose({});
    show([]);
  }, [snap.device, snap.folder, snap.library]);
  useEffect(() => {
    const changed = () => setSaving(rememberChats());
    window.addEventListener("adatom-chat-preference", changed);
    return () => window.removeEventListener("adatom-chat-preference", changed);
  }, []);
  async function change(kind: Channel, on: boolean) {
    working(true);
    try {
      await api("setPersonalSync", { flags: { ...flags, [kind]: on } });
      await editor.refresh();
      fail((x) => ({ ...x, [kind]: undefined }));
      measure((x) => ({ ...x, [kind]: undefined }));
      if (kind === "terms") {
        choose({});
        show([]);
      }
    } catch (e) {
      fail((x) => ({ ...x, [kind]: err(e) }));
    } finally {
      working(false);
    }
  }
  // Called only following a completed library pass. An optional failure never
  // rolls back a note, blocks the other channel, or schedules another pass.
  async function afterPass() {
    const initial = latest.current.snap;
    if (
      inProgress.current ||
      !initial.folder ||
      !kinds.some((k) => initial.personalSync?.[k])
    )
      return;
    inProgress.current = true;
    busy(true);
    try {
      for (const kind of kinds) {
        const active = () => {
          const s = latest.current.snap;
          return (
            s.device === initial.device &&
            s.folder === initial.folder &&
            s.library === initial.library &&
            !!s.personalSync?.[kind]
          );
        };
        if (
          !active() ||
          !initial.personalSync?.[kind] ||
          (kind === "chats" && !rememberChats())
        )
          continue;
        try {
          const result = await exchange(
            kind,
            initial.library,
            active,
            latest.current.decisions,
          );
          measure((prev) => ({ ...prev, [kind]: result }));
          fail((prev) => ({ ...prev, [kind]: undefined }));
          if (kind === "terms") {
            choose({});
            show([]);
          }
        } catch (e) {
          if (!active()) continue;
          fail((prev) => ({ ...prev, [kind]: err(e) }));
          if (e instanceof TermChoices) show(e.choices);
          editor.notice(channels[kind] + "暂未同步 · " + err(e), true);
        }
      }
    } finally {
      inProgress.current = false;
      busy(false);
    }
  }
  const controls = (
    <div className="personalSync">
      <b>可选同步</b>
      <small>
        每台设备单独开启。点聊天栏的时钟，勾选需要同步的对话。只传已选问答和来源标识，可能包含原文。临时对话和附件原件不参与。
      </small>
      {kinds.map((kind) => {
        const info = usage[kind];
        return (
          <div key={kind}>
            <label className="check">
              <input
                type="checkbox"
                aria-label={"同步" + channels[kind]}
                disabled={running || setting || exchanging}
                checked={!!flags[kind]}
                onChange={(e) => void change(kind, e.target.checked)}
              />
              {channels[kind]}
              {info && (
                <small>
                  {info.count} {kind === "chats" ? "个" : "条"} · 目录{" "}
                  {sizeLabel(info.bytes)}
                </small>
              )}
            </label>
            {kind === "chats" && flags.chats && !saving && (
              <small>本机对话保存已关闭，对话同步暂停。</small>
            )}
            {issues[kind] && (
              <small role="alert" className="dangerText">
                {issues[kind]}
              </small>
            )}
          </div>
        );
      })}
      {!!conflicts.length && (
        <div className="termConflicts">
          {conflicts.map((c) => (
            <label key={c.key}>
              {c.source}
              <select
                value={decisions[c.key] || ""}
                onChange={(e) =>
                  choose({ ...decisions, [c.key]: e.target.value })
                }
              >
                <option value="">选择保留的译法</option>
                {c.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.translation}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <small>全部选好后点“立即同步”。</small>
        </div>
      )}
      <small>
        下次同步生效。每台设备的对话上限 1 MiB，词典 256
        KiB。关闭只暂停本机同步，保留已有副本。
      </small>
    </div>
  );
  return {
    afterPass,
    controls,
    issue:
      Object.values(issues).some(Boolean) ||
      conflicts.length > 0 ||
      (flags.chats && !saving),
    conflicts: conflicts.length,
    status: (kind: Channel) =>
      !flags[kind]
        ? "未开启"
        : kind === "chats" && !saving
          ? "已暂停"
          : kind === "terms" && conflicts.length
            ? conflicts.length + " 个冲突"
            : issues[kind]
              ? "需检查"
              : usage[kind]
                ? usage[kind]!.count + (kind === "chats" ? " 个" : " 条")
                : "已开启",
    locked: setting || exchanging,
  };
}
