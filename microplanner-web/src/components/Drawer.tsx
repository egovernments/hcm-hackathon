import { useEffect, useRef, type ReactNode } from "react";

/** A panel on the right, over the page. Closes with Escape or a click beside it. */
export function Drawer({
  label,
  heading,
  onClose,
  children,
}: {
  /** For people who hear the page. */
  label: string;
  heading: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const before = document.activeElement;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (before instanceof HTMLElement) before.focus(); // back to where the user was
    };
  }, []);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside ref={panel} tabIndex={-1} className="drawer rise" role="dialog" aria-modal="true" aria-label={label}>
        <div className="row">
          <span className="muted grow" style={{ fontWeight: 600 }}>
            {heading}
          </span>
          <button className="q" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}
