// The access rules and the code that reads them are published together, while the engine runs. It rereads the rules at once, but keeps the
// old reader in memory, and Node can't exchange loaded code. So the engine notices a new reader and asks to be restarted; both are then loaded together.
// Nobody gets in by rules the engine can't read. It restarts only when a fresh process can read them, so a bad publication never makes it restart again and again.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadPolicy } from "../../access/lib/policy.mjs";

const SHARE = join(ROOT, "../../services/share"), RULES = ["policy.yaml", "compiled/share-rights.json"].map((f) => join(ROOT, f));
const READER = [...["policy.schema.json", "lib/policy.mjs", "lib/tool-share.mjs"].map((f) => join(ROOT, f)), ...["rules.mjs", "policy.mjs"].map((f) => join(SHARE, f))];
const print = (files) => { const h = createHash("sha256"); for (const f of files) { try { h.update(readFileSync(f)); } catch { h.update("missing"); } h.update("\0"); } return h.digest("hex"); };
/** Can a process that starts now read the rules? */
const readable = () => new Promise((r) => execFile(process.execPath, ["-e", `import(${JSON.stringify(join(SHARE, "rules.mjs"))}).then((m) => { m.current(); process.exit(0); }).catch(() => process.exit(1))`], { timeout: 20_000 }, (e) => r(!e)));
const STARTED_WITH = print(READER); // when this file is loaded, beside the reader itself

/** look() again and again; restart() is called once, when a restart would help. Without restart the engine only says that it needs one. */
export function watchRules({ restart = null, say = console.log, canRead = readable, reader = () => print(READER), rules = () => print(RULES), startedWith = STARTED_WITH, load = loadPolicy } = {}) {
  let before = null, asked = null, again = 0, answer = false, problem = null, stale = false, called = false;
  return {
    async look() {
      const now = reader(), all = `${now} ${rules()}`; stale = now !== startedWith;
      const settled = all === before; before = all;
      if (!settled) try { load(); problem = null; } catch (e) { problem = e.message; }
      if (!stale || !settled || called) return; // not in the middle of a publication
      if (asked !== all || (!answer && Date.now() > again)) { answer = await canRead(); asked = all; again = Date.now() + 30_000; // on a busy machine the fresh process may just have been too slow
        if (!answer) say("New access rules were published, but a fresh engine couldn't read them either. No restart."); }
      if (answer && restart && !called) { called = true; say("The access rules have a new reader, so the engine restarts to load both together."); restart(); }
    },
    /** null, or why nobody gets in */
    problem: () => !problem ? null : stale && answer ? `The access rules have changed, and everything is refused until the engine has restarted.${restart ? " It does that by itself in a moment." : " Somebody has to restart it."}` : "The access policy can't be used, so everything is refused.",
    stale: () => stale,
  };
}
