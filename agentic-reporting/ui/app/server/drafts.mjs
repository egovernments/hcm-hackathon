// A person's unfinished reports: as many as they like, each kept by itself, so that starting one never touches another.
// drafts: { <id>: { spec, saved, at, rev } }. saved: the report it changes ({ id, version }), or null. rev goes up with every change; whoever writes says which
// one they had, so a second tab can't undo the first one's work without knowing.
// Before there was room for one only, under "draft". That one moves in here and also stays where it was: the version of the app before this one still reads it.
import { createHash } from "node:crypto";

export const ID = /^[a-z0-9]{2,20}-[\w-]{1,40}$/i; // always with a hyphen, so it is never the name of something every object has
const hash = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const parts = (s) => new Set((s?.sections ?? []).map((x) => x.id).filter(Boolean));
/** Is this the same report, further on? Its parts keep their ids while somebody works on it. */
const further = (a, b) => { const x = parts(a); return [...parts(b)].some((id) => x.has(id)); };

/** Everything this person keeps, with the one from before in the list. The same object when there is nothing to move. A page left open from before may still write there: the same report goes on, another one gets its own place. */
export function moved(all, now = new Date().toISOString()) {
  const one = all.draft; if (!one?.sections?.length) return all; const seen = hash(one); if (all.moved?.hash === seen) return all;
  const drafts = all.drafts ?? {}, was = all.moved && drafts[all.moved.id], id = was && further(was.spec, one) ? all.moved.id : `moved-${seen}`;
  return { ...all, moved: { hash: seen, id }, drafts: { ...drafts, [id]: { spec: one, saved: drafts[id]?.saved ?? null, at: now, rev: (drafts[id]?.rev ?? 0) + 1 } } };
}
/** One change to one draft. value null throws it away. Gives everything back with that change, or says why not. */
export function changed(all, id, { value, rev }, now = new Date().toISOString()) {
  const had = all.drafts?.[id]; if (!ID.test(id)) throw Object.assign(new Error("no such draft"), { status: 404 });
  if ((had?.rev ?? 0) !== (rev ?? 0)) throw Object.assign(new Error("changed elsewhere"), { status: 409, rev: had?.rev ?? 0 });
  const { [id]: _, ...rest } = all.drafts ?? {}; if (value === null) return { ...all, drafts: rest };
  if (!Array.isArray(value?.spec?.sections)) throw Object.assign(new Error("not a report"), { status: 400 });
  const saved = value.saved && typeof value.saved.id === "string" && Number.isInteger(value.saved.version) ? { id: value.saved.id, version: value.saved.version } : null;
  return { ...all, drafts: { ...rest, [id]: { spec: value.spec, saved, at: now, rev: (had?.rev ?? 0) + 1 } } };
}
