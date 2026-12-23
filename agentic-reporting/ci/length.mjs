// Keeps files of code from growing, by ci/QUALITY.md. ci/longer-files.json names today's longer ones; they may only get shorter.
// node ci/length.mjs            says what is wrong
// node ci/length.mjs --write    lowers the numbers in the list and takes out what is short enough; it never raises or adds one
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MOST = 400, WIDE = 120, LIST = "ci/longer-files.json";
/** Code only. Data, texts, lock files and what our tools write have other endings. */
const CODE = /\.(m?js|cjs|jsx|tsx?|py|sh|sql|css|html)$/;

/** Lines that aren't empty. A long line counts once for every 120 characters it begins, so that joining lines doesn't make a file shorter. */
export const length = (text) => text.split("\n").reduce((n, l) => n + (l.trim() ? Math.ceil(l.length / WIDE) : 0), 0);

/** What is wrong, in plain sentences. `now` and `list`: length by file. */
export function problems(now, list) {
  const out = [];
  for (const [file, n] of Object.entries(now)) {
    if (!Object.hasOwn(list, file)) { if (n > MOST) out.push(`${file} has ${n} lines; ${MOST} is the most.`); }
    else if (n > list[file]) out.push(`${file} grew from ${list[file]} to ${n} lines. It may only get shorter.`);
    else if (n < list[file]) out.push(`${file} is shorter now, ${n} lines instead of ${list[file]}. Run: node ci/length.mjs --write`);
  }
  for (const file of Object.keys(list)) if (!Object.hasOwn(now, file)) out.push(`${file} is in the list but not here any more. Run: node ci/length.mjs --write`);
  return out;
}
/** The list after files got shorter. */
export const lowered = (now, list) => Object.fromEntries(Object.entries(list).filter(([f]) => now[f] > MOST).map(([f, n]) => [f, Math.min(n, now[f])]));

const script = (f) => !/\.[^/]*$/.test(f) && readFileSync(f, "utf8").startsWith("#!");
/** Length of every file of code that git knows here. */
export const measure = () => Object.fromEntries(execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter((f) => f && existsSync(f) && (CODE.test(f) || script(f))).map((f) => [f, length(readFileSync(f, "utf8"))]));

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const now = measure(), list = JSON.parse(readFileSync(LIST, "utf8"));
  if (process.argv.includes("--write")) writeFileSync(LIST, JSON.stringify(lowered(now, list), null, 1) + "\n");
  const found = problems(now, process.argv.includes("--write") ? lowered(now, list) : list);
  for (const f of found) console.error(f);
  process.exit(found.length ? 1 : 0);
}
