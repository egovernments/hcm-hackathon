// The files of the shared health check in one folder: health.mjs, and its list of words where that health.mjs loads one. Older versions are a single file.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const NAMES = ["health.mjs", "health-words.mjs"];
const read = (...path) => { try { return readFileSync(join(...path), "utf8"); } catch { return null; } };
/** The files the check in this folder needs and doesn't have. */
export const missing = (share) => (read(share, NAMES[0])?.includes('"./health-words.mjs"') ? NAMES : [NAMES[0]]).filter((f) => read(share, f) === null);
/** Does the other folder hold a different version? A file it doesn't have says nothing. */
export const differs = (share, other) => NAMES.some((f) => { const theirs = read(other, f); return theirs !== null && theirs !== read(share, f); });
