/* The way back to Report setup, from a report that was made there. Report setup has the last word: a report it can't open, it says so in plain words. */
import type { Saved } from "./store";
/** The address of this report in Report setup, or "" when it can't be set up there: only a saved report of one's own that was made from a template. */
export const setupUrl = (s: Saved | null): string => s && s.where === "service" && !s.template && s.right === "own" && s.fromTemplate ? `#/setup/${encodeURIComponent(s.id)}` : "";
