// The access rules count as soon as they are published: every release reads live's own policy.yaml. The code that reads them is a copy in the
// release, so a new reader comes with a new release and never by itself. Until then /health names what is behind. Rules in a
// form this reader doesn't know are refused as a whole: the schema allows no unknown field.
// Without such a copy (in the working folder, in tests) both can change while the engine runs. It rereads the rules at once, but keeps the
// old reader in memory, and Node can't exchange loaded code. So the engine notices a new reader and asks to be restarted; both are then loaded together.
// Nobody gets in by rules the engine can't read. It restarts only when a fresh process can read them, so a bad publication never makes it restart again and again.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { POLICY_FILE, ROOT, loadPolicy } from "../../access/lib/policy.mjs";
import { differs, missing } from "./health-files.mjs";

const SHARE = join(ROOT, "../../services/share"), RULES = [POLICY_FILE];
const readerIn = (access) => ["policy.schema.json", "lib/policy.mjs", "lib/tool-share.mjs", "../../services/share/rules.mjs", "../../services/share/policy.mjs"].map((f) => join(access, f)), READER = readerIn(ROOT);
/** Where the check lies that says whether somebody's words may go to a model (agents/keep.mjs). */
const shareOf = (access) => join(access, "../../services/share");
const signInOf = (access) => ["index.mjs", "page.mjs"].map((f) => join(access, "../identity/lib/node", f));
/** Where the rules really lie: beside them is the reader the other services use today. */
const LIVE = (() => { try { return dirname(realpathSync(POLICY_FILE)); } catch { return ROOT; } })();
const print = (files) => { const h = createHash("sha256"); for (const f of files) { try { h.update(readFileSync(f)); } catch { h.update("missing"); } h.update("\0"); } return h.digest("hex"); };
/** Can a process that starts now read the rules? */
const readable = () => new Promise((r) => execFile(process.execPath, ["-e", `import(${JSON.stringify(join(SHARE, "rules.mjs"))}).then((m) => { m.useFiles({ applied: "" }); m.current(); process.exit(0); }).catch(() => process.exit(1))`], { timeout: 20_000 }, (e) => r(!e)));
const STARTED_WITH = print(READER); // when this file is loaded, beside the reader itself
/** Could the health check be loaded when this process started? A file that is there can still be cut off. */
const LOADS = await import(pathToFileURL(join(shareOf(ROOT), "health.mjs")).href).then((m) => typeof m.healthOf === "function", () => false);
/** The shared parts of this release that are older than what lies beside the rules today, in words. A missing health check is always named: without it no report goes to a model, and nothing else would say why. */
const NO_CHECK = "the health check is missing or can't be loaded, so no report goes to an AI model", noCheck = () => !LOADS || missing(shareOf(ROOT)).length > 0;
const behindNow = () => [...(noCheck() ? [NO_CHECK] : []), ...(LIVE === ROOT ? [] : [["the reader of the access rules", readerIn], ["the sign-in", signInOf]]).filter(([, files]) => print(files(LIVE)) !== print(files(ROOT))).map(([name]) => name),
  ...(LIVE !== ROOT && !noCheck() && differs(shareOf(ROOT), shareOf(LIVE)) ? ["the health check"] : [])];

/** look() again and again; restart() is called once, when a restart would help. Without restart the engine only says that it needs one. */
export function watchRules({ restart = null, say = console.log, canRead = readable, reader = () => print(READER), rules = () => print(RULES), startedWith = STARTED_WITH, load = loadPolicy, older = behindNow } = {}) {
  let behind = [], told = "", before = null, asked = null, again = 0, answer = false, problem = null, stale = false, called = false;
  return {
    async look() {
      const now = reader(), all = `${now} ${rules()}`; stale = now !== startedWith;
      const settled = all === before; before = all;
      if (!settled) try { load(); problem = null; } catch (e) { problem = e.message; }
      if (settled) { behind = older(); if (told !== `${behind}`) { told = `${behind}`; if (told) say(`Missing or older in this release than on live today: ${behind.join(", ")}. That is put right with the next release of the engine.`); } }
      if (!stale || !settled || called) return; // not in the middle of a publication
      if (asked !== all || (!answer && Date.now() > again)) { answer = await canRead(); asked = all; again = Date.now() + 30_000; // on a busy machine the fresh process may just have been too slow
        if (!answer) say("New access rules were published, but a fresh engine couldn't read them either. No restart."); }
      if (answer && restart && !called) { called = true; say("The access rules have a new reader, so the engine restarts to load both together."); restart(); }
    },
    /** null, or why nobody gets in */
    problem: () => !problem ? null : stale && answer ? `The access rules have changed, and everything is refused until the engine has restarted.${restart ? " It does that by itself in a moment." : " Somebody has to restart it."}` : behind.length ? "The access policy can't be used, so everything is refused. This release may have a reader too old for it: then the engine needs a new release." : "The access policy can't be used, so everything is refused.",
    stale: () => stale,
    /** What this release has in an older version than live: a repair there hasn't reached the engine yet. */
    behind: () => behind,
  };
}
