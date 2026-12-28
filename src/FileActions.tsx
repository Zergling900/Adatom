import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Copy, SquarePen, Trash2 } from "lucide-react";
import { ContextMenu, menuAnchor, type Anchor } from "./ContextMenu";
import { Modal } from "./Forms";
import { copyText, err, type Notice } from "./model";
import { fileName, parent, type Entry } from "./project";
import type { ProjectState } from "./useProject";

type Target = {
  key: string;
  item: Entry;
  anchor: Anchor;
  action: "menu" | "rename" | "trash";
};
const mutable = (item: Entry, disk: boolean) =>
  item.kind !== "dir" && (disk || item.path !== "main.tex");

export function useFileActions(
  project: ProjectState,
  visible: boolean,
  blocked: string,
  notice: Notice,
  changed: (path: string, newPath?: string) => void,
) {
  const [target, set] = useState<Target>();
  const mac = /Mac/i.test(navigator.platform);
  const renameKey = mac ? "Enter" : "F2";
  const disk = !!project.folder;
  const close = () => set(undefined);
  useEffect(() => {
    // Dismiss only the stale target. A delayed cleanup after confirmation
    // must not close a second rename opened by the next key press.
    if (target && (!visible || target.key !== project.key))
      set((latest) => (latest === target ? undefined : latest));
  }, [visible, project.key, target]);
  function context(e: MouseEvent | KeyboardEvent, item: Entry) {
    set({ key: project.key, item, anchor: menuAnchor(e), action: "menu" });
  }
  function shortcut(e: KeyboardEvent, item: Entry) {
    if (
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey
    )
      return;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      context(e, item);
    } else if (e.key === renameKey && !e.shiftKey && mutable(item, disk)) {
      e.preventDefault();
      if (!e.repeat)
        set({
          key: project.key,
          item,
          anchor: menuAnchor(e),
          action: "rename",
        });
    }
  }
  async function copy({ item, anchor }: Target) {
    close();
    anchor.focus.focus({ preventScroll: true });
    try {
      const address = await project.copyPath(item);
      if (address !== null) await copyText(address);
      notice(disk ? "已复制完整路径" : "已复制项目相对路径");
    } catch (e) {
      notice(err(e), true);
    }
  }
  const current = visible && target?.key === project.key ? target : undefined;
  const canEdit = current && mutable(current.item, disk);
  const controls =
    current &&
    (current.action === "menu" ? (
      <ContextMenu
        title={fileName(current.item.path)}
        anchor={current.anchor}
        close={close}
      >
        {canEdit && (
          <button
            role="menuitem"
            aria-label="重命名"
            onClick={() => set({ ...current, action: "rename" })}
          >
            <SquarePen />
            重命名<kbd>{mac ? "↩" : "F2"}</kbd>
          </button>
        )}
        <button role="menuitem" onClick={() => void copy(current)}>
          <Copy />
          {!disk
            ? "复制相对路径"
            : current.item.kind === "dir"
              ? "复制文件夹路径"
              : "复制文件路径"}
        </button>
        {canEdit && (
          <>
            <div role="separator" />
            <button
              className="dangerText"
              role="menuitem"
              onClick={() => set({ ...current, action: "trash" })}
            >
              <Trash2 />
              删除…
            </button>
          </>
        )}
      </ContextMenu>
    ) : (
      <FileDialog
        target={current}
        project={project}
        blocked={blocked}
        close={close}
        changed={(name) => {
          const { path } = current.item;
          changed(path, name ? parent(path) + name : undefined);
          notice(
            name
              ? "已重命名为 " + name
              : disk
                ? "文件已移入系统回收站"
                : "已从稿件移除该文件",
          );
          close();
        }}
      />
    ));
  return { context, shortcut, renameKey, controls };
}
export type FileActions = ReturnType<typeof useFileActions>;

function FileDialog({
  target,
  project,
  blocked,
  close,
  changed,
}: {
  target: Target;
  project: ProjectState;
  blocked: string;
  close: () => void;
  changed: (name: string | null) => void;
}) {
  const { item, anchor } = target;
  const rename = target.action === "rename";
  const original = fileName(item.path);
  const [name, edit] = useState(original);
  const [busy, wait] = useState(false);
  const [problem, fail] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const bin = /Mac/i.test(navigator.platform) ? "废纸篓" : "回收站";
  const disk = project.folder;
  const reason =
    blocked ||
    (disk && project.dirty.includes(item.path)
      ? "这个文件有未保存的修改，请先保存再操作。"
      : disk?.changed.includes(item.path)
        ? "文件已在外部更改，请先比较磁盘版本。"
        : "");
  useEffect(() => {
    if (!rename) {
      cancelButton.current?.focus();
      return;
    }
    field.current?.focus();
    const dot = original.lastIndexOf(".");
    field.current?.setSelectionRange(0, dot > 0 ? dot : original.length);
  }, [original, rename]);
  function cancel() {
    if (busy) return;
    close();
    requestAnimationFrame(() => anchor.focus.focus({ preventScroll: true }));
  }
  const disabled = busy || !!reason || (rename && (!name || name === original));
  async function submit() {
    if (disabled) return;
    wait(true);
    fail("");
    const next = rename ? name : null;
    try {
      await project.changeFile(item, next);
    } catch (error) {
      fail(err(error));
      wait(false);
      return;
    }
    changed(next);
  }
  return (
    <Modal title={rename ? "重命名文件" : "删除文件？"} close={cancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="formBody fileActionBody">
          <div className="targetFile" dir="auto">
            {item.path}
          </div>
          {rename ? (
            <label>
              新文件名
              <input
                ref={field}
                value={name}
                required
                spellCheck={false}
                readOnly={busy}
                autoComplete="off"
                onChange={(e) => {
                  edit(e.target.value);
                  fail("");
                }}
              />
            </label>
          ) : disk ? (
            <p>
              将项目中的这个文件移到系统{bin}
              。如果项目位于云盘，删除也可能同步到其他设备。
            </p>
          ) : (
            <p>将从库内稿件移除此文件。保存前请确认已有需要保留的版本。</p>
          )}
          {project.entry === item.path && !rename && (
            <strong>这是当前编译主文件。</strong>
          )}
          <small>
            {rename && disk ? "会直接修改项目中的文件名。" : ""}
            其他文件中的引用路径需要手动更新。
          </small>
          {(problem || reason) && (
            <div className="dangerText" role="alert">
              {problem || reason}
            </div>
          )}
        </div>
        <footer>
          <button
            type="button"
            ref={cancelButton}
            disabled={busy}
            onClick={cancel}
          >
            取消
          </button>
          <button
            type="submit"
            className={rename ? "primary" : "confirmTrash"}
            disabled={disabled}
          >
            {busy
              ? "正在处理…"
              : rename
                ? "重命名"
                : disk
                  ? "移到" + bin
                  : "移除文件"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
