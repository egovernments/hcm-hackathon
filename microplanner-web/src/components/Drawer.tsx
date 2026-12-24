import { useEffect, useRef, useState, type ReactNode } from "react";

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), select, textarea, summary";

/**
 * A panel on the right, over the page. Closes with Escape or a click beside it. While it is open, the keyboard and
 * the scrolling stay in it.
 */
export function Drawer({
  label,
  heading,
  onClose,
  footer,
  children,
}: {
  /** For people who hear the page. */
  label: string;
  heading: string;
  onClose: () => void;
  /** Stays in view below the rest, which then scrolls by itself. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  const [before] = useState(() => document.activeElement); // before anything in the panel takes the focus
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key === "Tab" && panel.current) keepInside(panel.current, e);
    };
    window.addEventListener("keydown", onKey);
    const letPageScroll = stopPageScroll();
    return () => {
      window.removeEventListener("keydown", onKey);
      letPageScroll();
      if (before instanceof HTMLElement) before.focus(); // back to where the user was
    };
  }, [before]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside
        ref={panel}
        tabIndex={-1}
        className={`drawer rise ${footer ? "with-footer" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <div className="row">
          <span className="muted grow" style={{ fontWeight: 600 }}>
            {heading}
          </span>
          <button className="q" onClick={onClose}>
            Close
          </button>
        </div>
        {footer ? <div className="drawer-body">{children}</div> : children}
        {footer}
      </aside>
    </>
  );
}

/** From the last thing in the panel, Tab goes to the first one, and back with Shift. */
function keepInside(panel: HTMLElement, e: KeyboardEvent) {
  const all = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = all[0];
  const last = all.at(-1);
  if (!first || !last) return;
  const now = document.activeElement;
  const isOutside = !panel.contains(now) || now === panel;
  if (e.shiftKey ? now === first || isOutside : now === last || isOutside) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

/** Returns what lets it scroll again. The room of the scrollbar stays, so the page doesn't jump. */
function stopPageScroll(): () => void {
  const { style } = document.body;
  const { overflow, paddingRight } = style;
  const scrollbar = window.innerWidth - document.documentElement.clientWidth;
  style.overflow = "hidden";
  if (scrollbar > 0) style.paddingRight = `${scrollbar}px`;
  return () => {
    style.overflow = overflow;
    style.paddingRight = paddingRight;
  };
}
