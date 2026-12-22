import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { get, type Refused } from "./net.ts";

/** Reads something once, and again on request. */
export function useRead<T>(path: string) {
  const [v, set] = useState<{ d?: T; e?: Refused }>({}), [n, again] = useState(0);
  useEffect(() => { const c = new AbortController(); get<T>(path, c.signal).then((d) => set({ d }), (e) => e.name !== "AbortError" && set({ e })); return () => c.abort(); }, [path, n]);
  return { ...v, again: () => { set({}); again(n + 1); } };
}
const ACCOUNT = /^(NO_ROLE|NO_AREA|NO_CAMPAIGN|TWO_ROLES|NO_ACCESS)$/;
export const Problem = ({ e, again }: { e: Error; again?: () => void }) => <div class="dg-alert" data-kind="error" role="alert"><strong>{e.message}</strong>{ACCOUNT.test((e as Refused).code) ? <p>So there is nothing to show. Ask whoever manages accounts to add it, then sign in again.</p> : again && <button class="dg-btn dg-btn-small l" onClick={again}>Try Again</button>}</div>;
export const Crumbs = ({ at }: { at: [string, string?][] }) => <nav class="dg-crumbs" aria-label="Where you are"><ol>{at.map(([t, h]) => <li aria-current={h ? undefined : "page"}>{h ? <a href={h}>{t}</a> : t}</li>)}</ol></nav>;
export const Loading = ({ what }: { what: string }) => <p class="q" role="status">{what}</p>;
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const r = useRef<HTMLDialogElement>(null); useEffect(() => { r.current?.showModal(); }, []);
  return <dialog class="dg-popup" ref={r} aria-labelledby="dlg-t" onClose={onClose}><div class="dlg"><div class="dg-row"><h2 class="dg-h2" id="dlg-t">{title}</h2><button class="icon dg-push" aria-label="Close" onClick={() => r.current?.close()}><span class="dg-i" data-i="close" /></button></div>{children}</div></dialog>;
}
