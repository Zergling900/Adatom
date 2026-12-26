import { Trash2 } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from "react";

const width = 84;
const clamp = (v: number) => Math.max(0, Math.min(width, v));

// A completed gesture only reveals the action. The second, explicit click
// uses the library's reversible trash operation, even on a long swipe.
export function SwipeRow({
  children,
  open,
  setOpen,
  disabled,
  remove,
  title,
}: {
  children: ReactNode;
  open: boolean;
  setOpen: (next: boolean) => void;
  disabled?: boolean;
  remove: () => void;
  title: string;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    id: number;
    start: number;
    active: boolean;
  } | null>(null);
  const [offset, move] = useState<number>();
  const suppress = useRef(false);
  const live = useRef({ open, disabled, setOpen });
  live.current = { open, disabled, setOpen };
  useEffect(() => {
    const el = outer.current!;
    let distance = 0,
      last = 0;
    const wheel = (event: WheelEvent) => {
      const { open, disabled, setOpen } = live.current;
      if (
        disabled ||
        event.ctrlKey ||
        Math.abs(event.deltaX) < Math.abs(event.deltaY) * 1.4 ||
        event.deltaX === 0
      )
        return;
      if (event.cancelable) event.preventDefault();
      if (
        event.timeStamp - last > 220 ||
        Math.sign(event.deltaX) !== Math.sign(distance)
      )
        distance = 0;
      last = event.timeStamp;
      distance +=
        event.deltaX *
        (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? width : 1);
      if (!open && distance > 30) setOpen(true);
      if (open && distance < -25) setOpen(false);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: globalThis.PointerEvent) => {
      if (!outer.current?.contains(e.target as Node))
        live.current.setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") live.current.setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (d.active) {
      setOpen(d.start + d.x - e.clientX > width * 0.42);
      suppress.current = true;
    }
    drag.current = null;
    move(undefined);
  };
  return (
    <div
      ref={outer}
      className="swipeRow"
      role="listitem"
      onKeyDown={(e) => {
        if (!disabled && e.key === "ArrowLeft" && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setOpen(true);
        }
        if (e.key === "ArrowRight" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      {!disabled && (
        <button
          type="button"
          className="trashAction"
          aria-label={"删除 " + title + "，移到回收站"}
          aria-hidden={!open}
          tabIndex={open ? 0 : -1}
          disabled={!open}
          onClick={() => {
            setOpen(false);
            remove();
          }}
        >
          <Trash2 />
          删除
        </button>
      )}
      <div
        className={"swipeFace" + (offset === undefined ? "" : " dragging")}
        style={{
          transform: "translateX(-" + (offset ?? (open ? width : 0)) + "px)",
        }}
        onPointerDown={(e) => {
          suppress.current = false;
          if (
            disabled ||
            e.button !== 0 ||
            !e.isPrimary ||
            (e.target as HTMLElement).closest(
              "input, a, summary, button:not(.rowTitle)",
            )
          )
            return;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            id: e.pointerId,
            start: open ? width : 0,
            active: false,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          const dx = d.x - e.clientX,
            dy = Math.abs(d.y - e.clientY);
          if (!d.active) {
            if (dy > 6 && dy > Math.abs(dx)) {
              drag.current = null;
              return;
            }
            if (Math.abs(dx) < 7 || Math.abs(dx) < dy * 1.25) return;
            if (dx < 0 && !d.start) {
              drag.current = null;
              return;
            }
            d.active = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          e.preventDefault();
          move(clamp(d.start + dx));
        }}
        onPointerUp={finish}
        onPointerCancel={() => {
          drag.current = null;
          move(undefined);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          move(undefined);
        }}
        onClickCapture={(e) => {
          if (suppress.current || open) {
            e.preventDefault();
            e.stopPropagation();
            if (!suppress.current) setOpen(false);
            suppress.current = false;
          }
        }}
        onDoubleClickCapture={(e) => {
          if (open || suppress.current) e.stopPropagation();
        }}
      >
        {children}
      </div>
    </div>
  );
}
