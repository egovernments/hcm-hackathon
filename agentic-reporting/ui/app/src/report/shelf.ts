/* A person's unfinished reports as this page knows them: as many as they like, each written by itself, none ever in the place of another.
   Where they are kept (account, browser, page) is mine.ts's business; this file only says what to write and what an answer means. */
import { signal } from "@preact/signals";
import type { Spec } from "../types";

export type Of = { id: string; version: number };
export type Draft = { spec: Spec; /** The saved report it changes, if any. */ saved: Of | null; at: string; /** Goes up with every write; the place where it is kept refuses a write that doesn't know the newest one. */ rev: number };
export type Drafts = Record<string, Draft>;
export type Write = { value: { spec: Spec; saved: Of | null } | null; rev: number };
export const newDraftId = () => "draft-" + Math.random().toString(36).slice(2, 12);

export function shelf(due: (id: string) => void, now = () => new Date().toISOString()) {
  const all = signal<Drafts>({}), revs = new Map<string, number>(), went = new Map<string, string>(), sent = new Map<string, string>();
  /** The report an answer from Ask goes into. "" is none: the next one starts a new report. */
  const aim = signal("");
  const at = (id: string): string => (went.has(id) ? at(went.get(id)!) : id), text = (d: Draft | undefined) => (d ? JSON.stringify([d.spec, d.saved]) : "");
  const list = () => Object.entries(all.value).map(([id, d]) => ({ id, ...d })).sort((a, b) => b.at.localeCompare(a.at));
  const without = (id: string) => { const { [id]: _, ...rest } = all.peek(); return rest; };
  return {
    all, aim, list, at,
    get: (id: string) => all.peek()[at(id)] ?? null,
    /** The unfinished changes to one saved report, the newest if there are two. */
    ofSaved: (id: string) => list().find((d) => (d.saved?.id ?? d.spec.id) === id) ?? null,
    /** What is kept, read again. Whatever this page still has to write stays as it is here. */
    fill(given: Drafts | null | undefined, busy: (id: string) => boolean = () => false) {
      const next: Drafts = { ...given }; for (const id of new Set([...Object.keys(next), ...Object.keys(all.peek()), ...revs.keys()])) { if (busy(id)) { const mine = all.peek()[id]; if (mine) next[id] = mine; else delete next[id]; } else if (next[id]) { revs.set(id, next[id].rev); sent.set(id, text(next[id])); } else { revs.delete(id); sent.delete(id); } }
      all.value = next;
    },
    /** Keeps one report under its own id. True when there is something to write. */
    write(given: string, spec: Spec, saved: Of | null): boolean {
      const id = at(given), d: Draft = { spec, saved, at: now(), rev: revs.get(id) ?? 0 }; aim.value = id; if (all.peek()[id] && text(all.peek()[id]) === text(d)) return false;
      all.value = { ...all.peek(), [id]: d }; due(id); return true;
    },
    /** Takes one away and gives back how to undo that. The others stay. */
    drop(given: string): () => void {
      const id = at(given), was = all.peek()[id]; if (aim.peek() === id) aim.value = ""; if (!was) return () => {}; all.value = without(id); due(id);
      return () => { if (all.peek()[id]) return; all.value = { ...all.peek(), [id]: was }; due(id); };
    },
    /** What goes out for one report. `ahead`: another write of it is still on its way. */
    body: (id: string, ahead = false): Write => { const d = all.peek()[id]; return { value: d ? { spec: d.spec, saved: d.saved } : null, rev: (revs.get(id) ?? 0) + (ahead ? 1 : 0) }; },
    kept(id: string, rev: number) { if (rev) revs.set(id, rev); else revs.delete(id); },
    /** Somebody was there first, in another tab or on another device. Theirs stays under this id; what was typed here gets an id of its own, which comes back. Null: it was to be thrown away here, and now stays. */
    beside(id: string): string | null {
      const mine = all.peek()[id]; if (!mine) return null; const to = newDraftId(); went.set(id, to); if (aim.peek() === id) aim.value = to; all.value = { ...without(id), [to]: { ...mine, rev: 0 } }; due(to); return to;
    },
  };
}
