import {
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./contextMenu.css";

export function menuAnchor(event: MouseEvent | KeyboardEvent) {
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget as HTMLElement;
  const focus =
    target.querySelector<HTMLElement>(
      '[role="treeitem"], [role="tab"], .rowTitle',
    ) ?? target;
  const rect = focus.getBoundingClientRect();
  if ("clientX" in event && (event.clientX || event.clientY))
    return { x: event.clientX, y: event.clientY, focus };
  return { x: rect.left + 12, y: rect.bottom, focus };
}
export type Anchor = ReturnType<typeof menuAnchor>;

export function ContextMenu({
  anchor,
  title,
  close,
  children,
}: {
  anchor: Anchor;
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const el = box.current!;
    const fit = (v: number, limit: number) =>
      Math.max(6, Math.min(v, limit - 6)) + "px";
    el.style.left = fit(anchor.x, window.innerWidth - el.offsetWidth);
    el.style.top = fit(anchor.y, window.innerHeight - el.offsetHeight);
    el.querySelector<HTMLElement>("button:enabled")?.focus({
      preventScroll: true,
    });
    const outside = (e: Event) => {
      if (!(e.target instanceof Node && el.contains(e.target)))
        dismiss.current();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", outside);
    window.addEventListener("blur", outside);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", outside);
      window.removeEventListener("blur", outside);
    };
  }, [anchor]);
  return createPortal(
    <div
      ref={box}
      className="contextMenu"
      role="menu"
      aria-label={title}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          close();
          anchor.focus.focus({ preventScroll: true });
          return;
        }
        const options = [
          ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:enabled",
          ),
        ];
        const i = options.indexOf(e.target as HTMLButtonElement);
        const n = options.length;
        if (
          e.key === "ArrowDown" ||
          e.key === "ArrowUp" ||
          e.key === "Home" ||
          e.key === "End"
        ) {
          e.preventDefault();
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? n - 1
                : (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
          options[next]?.focus();
        }
      }}
    >
      <div className="contextTitle" title={title}>
        {title}
      </div>
      {children}
    </div>,
    document.body,
  );
}
