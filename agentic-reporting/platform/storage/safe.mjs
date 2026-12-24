// A safe copy of every object in the file store, in a folder outside git, and back.   node safe.mjs save FOLDER | check FOLDER | restore FOLDER
// save only reads. restore puts back what is missing or different and removes nothing, so files that came later stay.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { client, env, list, put } from "./lib/s3.mjs";

const [what, folder] = process.argv.slice(2), BUCKETS = ["datasets", "reports"], sha = (b) => createHash("sha256").update(b).digest("hex");
if (!["save", "check", "restore"].includes(what) || !folder) { console.error("node safe.mjs save FOLDER | check FOLDER | restore FOLDER"); process.exit(2); }
const file = join(folder, "files.json"), get = async (bucket, key) => { const r = await client().send(new GetObjectCommand({ Bucket: bucket, Key: key })); return { body: Buffer.from(await r.Body.transformToByteArray()), type: r.ContentType, meta: r.Metadata }; };

if (what === "save") {
  if (existsSync(file)) throw new Error("There is a safe copy in this folder already."); mkdirSync(join(folder, "files"), { recursive: true, mode: 0o700 }); const out = [];
  for (const bucket of BUCKETS) for await (const o of list(bucket, "")) { const x = await get(bucket, o.Key), sum = sha(x.body); writeFileSync(join(folder, "files", sum), x.body, { mode: 0o600 }); out.push({ bucket, key: o.Key, sha256: sum, type: x.type, meta: x.meta }); }
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), from: env.S3_ENDPOINT, files: out }, null, 1), { mode: 0o600 }); console.log(BUCKETS.map((b) => `${b}: ${out.filter((x) => x.bucket === b).length} files`).join(", ") + ` are safe in ${folder}`);
} else {
  const { files } = JSON.parse(readFileSync(file, "utf8")), bodies = files.map((f) => { const b = readFileSync(join(folder, "files", f.sha256)); if (sha(b) !== f.sha256) throw new Error("A file of the safe copy is damaged. Nothing was changed."); return b; }); let back = 0, bad = 0;
  for (const [i, f] of files.entries()) {
    const same = async () => { try { return sha((await get(f.bucket, f.key)).body) === f.sha256; } catch (e) { if (e.$metadata?.httpStatusCode === 404) return false; throw e; } };
    if (await same()) continue; if (what === "restore") { await put(f.bucket, f.key, bodies[i], f.type, f.meta); back++; if (await same()) continue; } bad++;
  }
  console.log(`${files.length} files in the safe copy${what === "restore" ? `, ${back} put back` : ""}, ${bad ? `${bad} missing or different` : "all there"}`); process.exit(bad ? 1 : 0);
}
