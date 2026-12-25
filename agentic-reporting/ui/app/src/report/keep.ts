/* Saving never overwrites what somebody else saved, and never loses one's own work. The sharing service refuses a version that is no longer the newest;
   then this one is kept as a report of its own, and the page says so. */
import type { Spec } from "../types";
import type { Kept } from "./state.ts";

export type Store = {
  /** Saves over the version it started from. Refuses with the code CHANGED_SINCE when that is no longer the newest. */
  put: (id: string, spec: Spec, base: number) => Promise<Kept>;
  /** Makes a new report. */
  post: (spec: Spec) => Promise<Kept>;
};
export type Outcome = { saved: Kept; /** Kept beside the other one, because somebody saved in between. */ beside: boolean; title: string };
export const BESIDE = "Someone saved this report after you opened it. Theirs is unchanged, and yours is kept as a report of its own.";

/** "Title (2)", "Title (3)" and so on: the first that isn't taken. */
export function freeTitle(title: string, taken: Iterable<string>): string {
  const all = new Set(taken), stem = title.replace(/ \(\d+\)$/, ""); if (!all.has(title)) return title;
  for (let n = 2; ; n++) if (!all.has(`${stem} (${n})`)) return `${stem} (${n})`;
}
export async function keep(store: Store, spec: Spec, saved: Kept | null, titles: Iterable<string> = []): Promise<Outcome> {
  const anew = async (beside: boolean): Promise<Outcome> => { const title = freeTitle(spec.title, beside ? [spec.title, ...titles] : titles); return { saved: await store.post(title === spec.title ? spec : { ...spec, title }), beside, title }; };
  if (!saved) return anew(false);
  try { return { saved: await store.put(saved.id, spec, saved.version), beside: false, title: spec.title }; }
  catch (e) { if ((e as { code?: string }).code !== "CHANGED_SINCE") throw e; return anew(true); }
}
