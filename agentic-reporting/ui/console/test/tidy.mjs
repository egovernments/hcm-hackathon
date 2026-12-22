// What the tests leave behind, found by its title: every report, type and schedule a test makes has a title that starts with "Console test".
// Run before a test (for what a killed run left), after it, and when it is stopped. Alone: node test/tidy.mjs
import { SHARE, as, idOf } from "./who.mjs";
const PEOPLE = ["national", "state", "district", "supervisor", "partner", "analyst"];
export const NAME = "Console test";
export async function tidy(people = PEOPLE) {
  const gone = [];
  for (const who of people) {
    const id = await idOf(who), ask = async (path, method = "GET") => { const r = await fetch(SHARE + path, { method, headers: as(who) }), j = await r.json().catch(() => ({})); if (!r.ok && r.status !== 404) throw new Error(`tidy, ${who} ${method} ${path}: ${r.status}`); return j; };
    // Schedules first: a deleted report leaves its schedule behind, switched off.
    const s = ((await ask("/schedules")).schedules ?? []).filter((x) => x.owner?.id === id || x.owner === id), own = (l) => (l ?? []).filter((x) => x.right === "own");
    for (const [path, l] of [["/schedules/", s], ["/reports/", own((await ask("/reports")).reports)], ["/templates/", own((await ask("/templates")).templates)]])
      for (const x of l) if ((x.title ?? x.name ?? "").startsWith(NAME)) { await ask(path + x.id, "DELETE"); gone.push(x.id); }
  }
  return gone;
}
/** Runs a test and tidies up whatever happens, Ctrl-C included. */
export async function tidied(people, test) {
  const old = await tidy(people); if (old.length) console.log("left by an earlier run, removed:", old.join(" "));
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(s, () => tidy(people).finally(() => process.exit(1)));
  try { await test(); } finally { console.log("tidied:", (await tidy(people)).length, "removed"); }
}
if (import.meta.filename === process.argv[1]) console.log("removed:", (await tidy()).join(" ") || "nothing");
