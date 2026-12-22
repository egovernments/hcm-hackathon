/* Has v1 been replaced since this page was opened? Looked at every five minutes and when the person comes back to the tab. The page only offers a reload. */
import { signal } from "@preact/signals";
import * as g from "./guide/store.ts";
import { settled } from "./mine.ts";
import { openReport } from "./openReport.ts";

const ours = /\/assets\/index-[\w-]+\.js/, now = [...document.scripts].map((s) => ours.exec(s.src)?.[0]).find(Boolean);
export const newer = signal(false); let last = Date.now();
async function look() {
  if (!now || newer.peek() || document.hidden || Date.now() - last < 60_000) return; last = Date.now();
  try { const r = await fetch("/index.html", { cache: "no-cache", redirect: "manual" }); if (!r.ok) return; const there = ours.exec(await r.text())?.[0]; if (there && there !== now) newer.value = true; } catch { /* another time */ }
}
setInterval(look, 300_000); addEventListener("focus", look); document.addEventListener("visibilitychange", look);
/** Reloads when nothing would be lost. Otherwise gives back why not. */
export async function reload(): Promise<"box" | "dialog" | "unsaved" | null> {
  if (document.querySelector("dialog[open]")) return "dialog";
  if ([...document.querySelectorAll<HTMLTextAreaElement>(".ch-panel textarea")].some((t) => t.value.trim())) return "box";
  if (!await settled()) return "unsaved";
  // A saved report with changes nobody has saved yet comes back as the draft, not as it was last saved.
  const r = openReport.peek(), d = g.draft.peek(); if (r && d && JSON.stringify(r.spec) === JSON.stringify(d)) history.replaceState(null, "", "#/edit");
  location.reload(); return null;
}
