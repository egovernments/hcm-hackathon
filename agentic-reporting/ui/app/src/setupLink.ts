/* The way back to Report setup, from a report that was made there. Report setup has the last word: a report it can't open, it says so in plain words. */
import type { Saved } from "./store";
/** The address of this report in Report setup, or "" when it can't be set up there: only a saved report of one's own that was made from a template. */
export const setupUrl = (base: string, s: Saved | null): string => base && s && s.where === "service" && !s.template && s.right === "own" && s.fromTemplate ? `${base.replace(/\/+$/, "")}/#/reports/${encodeURIComponent(s.id)}` : "";
