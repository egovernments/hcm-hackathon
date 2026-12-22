// SeaweedFS: people hold no storage keys. The file service asks this policy, then signs a short link. So what is compiled is
// (1) the few service keys allowed, and (2) a bucket policy per person for the day they sign in to S3 themselves.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, foldersOf } from "./policy.mjs";
import { low, reachOf } from "./compile.mjs";
const FILE = join(ROOT, "compiled/storage.json"), LIVE = join(ROOT, "../storage/secrets/s3.json");
/** The only standing keys. Anything wider than this in SeaweedFS is reported. */
export const SERVICES = { "files-service": ["List:datasets", "List:reports", "Read:datasets", "Read:reports", "Tagging:datasets", "Tagging:reports", "Write:datasets", "Write:reports"], "clickhouse-reader": ["List:datasets", "Read:datasets"], "superset-reader": ["Read:datasets/superset/*"], // only files somebody chose to send there; nothing uses it yet
  setup: ["Admin", "List", "Read", "Tagging", "Write"] };
export function compileStorage(P, people, now) {
  const { people: ok } = reachOf(P, people, now), roles = {};
  for (const p of ok) {
    const statements = Object.keys(P.data.files).flatMap((b) => foldersOf(P, p.who, b).flatMap(({ prefix }) => [
      { Effect: "Allow", Action: ["s3:GetObject"], Resource: [`arn:aws:s3:::${b}/${prefix}*`] },
      { Effect: "Allow", Action: ["s3:ListBucket"], Resource: [`arn:aws:s3:::${b}`], Condition: { StringLike: { "s3:prefix": [`${prefix}*`] } } },
    ]));
    roles[`hcm_${low(p.tenant)}_${p.username}`] = { who: `${p.name}, ${p.who.label.toLowerCase()}`, policy: { Version: "2012-10-17", Statement: statements } };
  }
  return { $note: "Made by ./access apply from policy.yaml. Don't edit.", linkSeconds: P.data.time_limits.signed_link_minutes * 60, services: SERVICES, people: roles };
}
export function storageTool(P, { now } = {}) {
  let last;
  return {
    key: "storage", label: "SeaweedFS (8522)",
    async plan(people) {
      const text = last = JSON.stringify(compileStorage(P, people, now), null, 1), changes = [], notes = ["Nobody but the file service signs links. SeaweedFS itself only knows the service keys, so the limit per person holds in the file service, not in the bucket."];
      let had = null; try { had = readFileSync(FILE, "utf8"); } catch { /* not made yet */ }
      if (had !== text) {
        const a = had ? JSON.parse(had).people : {}, b = JSON.parse(text).people;
        for (const [k, x] of Object.entries(b)) if (JSON.stringify(a[k]?.policy) !== JSON.stringify(x.policy)) changes.push({ do: a[k] ? "change" : "add", kind: "file", id: `files:${k}`, plain: `${x.who}: ${x.policy.Statement.length ? `may get files in ${x.policy.Statement.flatMap((s) => s.Action[0] === "s3:GetObject" ? s.Resource : []).map((r) => r.replace("arn:aws:s3:::", "").replace(/\*$/, "")).join(" and ")}` : "gets no files"}` });
        for (const k of Object.keys(a)) if (!b[k]) changes.push({ do: "remove", kind: "file", id: `files:${k}`, plain: `${a[k].who}: gets no more files` });
        if (!changes.length) changes.push({ do: "change", kind: "file", id: "files", plain: "The storage rules file is written again" });
      }
      try {
        for (const i of JSON.parse(readFileSync(LIVE, "utf8")).identities) {
          const allowed = SERVICES[i.name], extra = i.actions.filter((x) => !allowed?.includes(x));
          if (!allowed) changes.push({ do: "report", kind: "key", id: `key:${i.name}`, plain: `SeaweedFS has a key for "${i.name}" that the policy doesn't know` });
          else if (extra.length) changes.push({ do: "report", kind: "key", id: `key:${i.name}`, plain: `The key "${i.name}" may also do ${extra.join(", ")}` });
        }
      } catch { notes.push("The storage keys couldn't be read, so they weren't checked."); }
      return { tool: "SeaweedFS (8522)", changes, notes, total: Object.keys(JSON.parse(text).people).length + Object.keys(SERVICES).length };
    },
    async apply(changes) { if (changes.some((c) => c.kind === "file")) { mkdirSync(join(ROOT, "compiled"), { recursive: true }); writeFileSync(FILE, last); } },
  };
}
