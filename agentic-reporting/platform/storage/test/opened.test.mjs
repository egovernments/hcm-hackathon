// Who opened what: the form, no typed text, once an hour for each person and tool, refusals always, a file per day, 30 days.
import { test } from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { opened } from "../lib/opened.mjs";
test("one line in the agreed form, quiet for repeats, and old days go", () => {
  const dir = mkdtempSync(join(tmpdir(), "hack-opened-")); let t = Date.parse("2026-12-22T10:00:00Z"); const read = (d) => readFileSync(join(dir, `opened-${d}.jsonl`), "utf8").trim().split("\n").map((x) => JSON.parse(x));
  try {
    for (const d of ["2026-11-20", "2026-11-23"]) writeFileSync(join(dir, `opened-${d}.jsonl`), "{}\n"); writeFileSync(join(dir, "other.json"), "{}");
    const note = opened(dir, { quiet: 3600_000, now: () => t }); note("HCMDEMO.national", "tool", "hack-writer"); note("HCMDEMO.national", "tool", "hack-writer"); note("HCMDEMO.national", "tool", "hack-inbox"); note("HCMOTHER.district", "tool", "hack-writer", true); note("HCMOTHER.district", "tool", "hack-writer", true);
    assert.deepEqual(read("2026-12-22")[0], { at: "2026-12-22T10:00:00.000Z", tenant: "HCMDEMO", person: "HCMDEMO.national", what: "tool", thing: "hack-writer", refused: false });
    assert.deepEqual(read("2026-12-22").map((x) => [x.thing, x.refused]), [["hack-writer", false], ["hack-inbox", false], ["hack-writer", true], ["hack-writer", true]]);
    t += 3600_000; note("HCMDEMO.national", "tool", "hack-writer"); assert.equal(read("2026-12-22").length, 5); assert.equal(statSync(join(dir, "opened-2026-12-22.jsonl")).mode & 0o777, 0o600);
    note("HCMDEMO.x", "file", "a b\n{\"é\"}" + "z".repeat(200), true); const odd = read("2026-12-22").at(-1).thing; assert.match(odd, /^[\w.:/-]{1,80}$/);
    assert.deepEqual(readdirSync(dir).sort(), ["opened-2026-11-23.jsonl", "opened-2026-12-22.jsonl", "other.json"], "older than 30 days is gone, nothing else");
    t += 86400_000; note("HCMDEMO.national", "tool", "hack-writer"); assert.equal(read("2026-12-23").length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
