/* The chat panel. Mounted once, on every page, by Shell.tsx. The button sits in the top bar; the panel loads when first opened. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./chat.css";
import { person, signedOut, sure } from "../access.ts";
import { closed } from "../guide/store";
import { covers, isOpen, onPage, t } from "./talk.ts";
import { dropTyped, typedBy } from "./typed.ts";

const Panel = lazy(() => import("./Panel")), OnPage = lazy(() => import("./OnPage"));
/** Partners have no chat, and an account without reports needs none: then there is no button that only says so. */
export default function Chat() { return person.value?.role === "partner" ? null : <Open />; }
function Open() {
  const [bar, setBar] = useState<HTMLElement | null>(null), used = useRef(false), btn = useRef<HTMLButtonElement>(null), was = useRef(false), open = isOpen.value; if (open) used.current = true;
  useEffect(() => { const top = document.querySelector("header.top"); if (!top) return; const s = document.createElement("span"); s.className = "ch-slot"; top.append(s); setBar(s); return () => s.remove(); }, []);
  // The panel starts under the top bar, whatever height the theme gives it, and the page moves over on a wide screen.
  useEffect(() => { const top = document.querySelector<HTMLElement>("header.top"), root = document.documentElement; if (!top) return; const o = new ResizeObserver(() => root.style.setProperty("--ch-top", top.offsetHeight + "px")); o.observe(top); return () => o.disconnect(); }, []);
  // Sent here by “Open in the editor” on a reading page: the conversation goes on once the report is open.
  useEffect(() => { try { if (sessionStorage.getItem("cr.chat.open")) { sessionStorage.removeItem("cr.chat.open"); isOpen.value = true; } } catch { /* no such memory */ } }, []);
  // Back from the sign-in with a question half typed: the panel stands open again, with the question in it. A sign-out takes it away.
  useEffect(() => { if (sure.value && typedBy(person.value.id)?.open) isOpen.value = true; }, [sure.value]);
  useEffect(() => { if (signedOut.value) dropTyped(); }, [signedOut.value]);
  useEffect(() => { document.documentElement.classList.toggle("ch-open", open); if (was.current && !open) (btn.current?.offsetParent ? btn.current : document.querySelector<HTMLElement>(".ask-low"))?.focus({ preventScroll: true }); was.current = open; }, [open]);
  return <>
    {bar && !closed.value && createPortal(<button ref={btn} className="ch-launch" aria-expanded={open} aria-label={t().open} onClick={() => { isOpen.value = !open; }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v12H11l-5 4v-4H4z" /></svg><span>{t().open}</span></button>, bar)}
    {used.current && <Suspense fallback={null}><Panel /></Suspense>}
    {onPage.value && (open || covers()) && <Suspense fallback={null}><OnPage /></Suspense>}
  </>;
}
