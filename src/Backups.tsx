import { useRef, useState, type FormEvent } from "react";
import { FileCheck2, HardDriveDownload, LockKeyhole } from "lucide-react";
import { api, err } from "./model";

type Progress = { busy: boolean; work: (value: boolean) => void };
type BackupOp = "backupEncrypted" | "verifyEncrypted" | "backup" | "backupTo";
type Result = {
  path: string;
  available: number;
  missing: number;
  missingSources: number;
};

// Keep secrets out of component state, library data, and draft recovery.
// Forget both fields as soon as the request leaves the WebView.
export function PassphrasePrompt({
  creating = false,
  submitLabel,
  submit,
  cancel,
  disabled,
  busy,
}: {
  creating?: boolean;
  submitLabel: string;
  submit: (pass: string) => void;
  cancel: () => void;
  disabled?: boolean;
  busy: boolean;
}) {
  const first = useRef<HTMLInputElement>(null);
  const again = useRef<HTMLInputElement>(null);
  const [valid, enable] = useState(false);
  const [error, report] = useState("");
  function inspect() {
    const value = first.current?.value || "";
    const second = again.current?.value || "";
    const ok =
      !!value.trim() &&
      new TextEncoder().encode(value).length <= 1024 &&
      !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
    const enough = !creating || Array.from(value.trim()).length >= 12;
    const match = !creating || value === second;
    enable(ok && enough && match);
    report(
      !value
        ? ""
        : !ok
          ? "请输入有效的单行口令"
          : !enough
            ? "新口令至少需要 12 个字符"
            : second && !match
              ? "两次输入的口令不一致"
              : "",
    );
    return ok && enough && match;
  }
  function apply(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled || !inspect() || !first.current) return;
    const value = first.current.value;
    first.current.value = "";
    if (again.current) again.current.value = "";
    enable(false);
    report("");
    submit(value);
  }
  return (
    <form
      className="profilePrompt backupPass"
      autoComplete="off"
      onSubmit={apply}
    >
      <small>
        {creating
          ? "请使用独立长口令，并另行保存。Adatom 不保存口令，遗失后无法恢复。"
          : "请输入创建此 .tar.age 文件时使用的口令。不会保存在文献库中。"}
      </small>
      <label>
        {creating ? "设置备份口令" : "备份口令"}
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={creating ? "至少 12 个字符" : "输入口令"}
          ref={first}
          onChange={inspect}
          disabled={busy}
          autoFocus
        />
      </label>
      {creating && (
        <label>
          确认备份口令
          <input
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            ref={again}
            onChange={inspect}
            disabled={busy}
            placeholder="再次输入"
          />
        </label>
      )}
      {error && <small role="alert">{error}</small>}
      <div className="line">
        <button type="button" disabled={busy} onClick={cancel}>
          取消
        </button>
        <button
          className="primary"
          type="submit"
          disabled={busy || disabled || !valid}
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

export function Backups({ busy, work }: Progress) {
  const [mode, choose] = useState<"backupEncrypted" | "verifyEncrypted">();
  const [message, tell] = useState("");
  async function run(op: BackupOp, pass?: string) {
    if (busy) return;
    const verifying = op === "verifyEncrypted";
    work(true);
    tell(
      verifying
        ? "正在校验加密文件及附件指纹…"
        : op === "backupEncrypted"
          ? "正在创建加密备份并逐份回读校验…"
          : "正在创建一致性快照并校验附件…",
    );
    try {
      const res = await api<Result | null>(
        op,
        pass === undefined ? {} : { pass },
      );
      if (res) {
        choose(undefined);
        tell(
          (verifying
            ? "文件校验通过"
            : op === "backupEncrypted"
              ? "已加密并校验"
              : "已保存明文备份") +
            " · 本地附件 " +
            res.available +
            " 份，未下载 " +
            res.missing +
            " 份，来源缺件 " +
            res.missingSources +
            " 份。" +
            (verifying ? "未创建新库。" : "保存位置 " + res.path),
        );
      } else tell("已取消选择");
    } catch (e) {
      tell(err(e));
    } finally {
      work(false);
    }
  }
  return (
    <section className="backups">
      <h3>独立备份</h3>
      <p>
        加密为一个 .tar.age 文件，包含书目、笔记、稿件和本机已有的
        PDF。未下载的附件只保留记录。
      </p>
      {!mode ? (
        <div className="line">
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              tell("");
              choose("backupEncrypted");
            }}
          >
            <LockKeyhole />
            加密备份
          </button>
          <button
            className="plain"
            disabled={busy}
            onClick={() => {
              tell("");
              choose("verifyEncrypted");
            }}
          >
            <FileCheck2 />
            校验加密文件
          </button>
        </div>
      ) : (
        <PassphrasePrompt
          busy={busy}
          creating={mode === "backupEncrypted"}
          cancel={() => {
            choose(undefined);
            tell("");
          }}
          submitLabel={
            mode === "backupEncrypted" ? "选择位置并加密" : "选择文件并校验"
          }
          submit={(pass) => run(mode, pass)}
        />
      )}
      {message && <p role="status">{message}</p>}
      {!mode && (
        <details>
          <summary>普通备份 · 未加密的文件夹</summary>
          <p>
            请选择可信的本机目录或加密硬盘。恢复任一格式时，在上方点“从备份恢复”。
          </p>
          <div className="line">
            <button
              disabled={busy}
              className="plain"
              onClick={() => run("backup")}
            >
              <HardDriveDownload />
              本机备份
            </button>
            <button
              disabled={busy}
              className="plain"
              onClick={() => run("backupTo")}
            >
              备份到…
            </button>
          </div>
        </details>
      )}
    </section>
  );
}
