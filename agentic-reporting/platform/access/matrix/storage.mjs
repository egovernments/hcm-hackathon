// Files. The file service decides who gets a link (its own code is asked here), and SeaweedFS must refuse everything else (asked live).
import { canDo, claimsOf, resolve, tableColumns } from "../lib/policy.mjs";
import { ELSEWHERE, MINE, OTHER } from "./truth.mjs";

const FILES = process.env.HCM_TEST_FILES ?? process.env.FILES_URL ?? "http://127.0.0.1:8528";
export async function testStorage({ P, people, broken, record, now, notTested, token, T, tries = false, pace = () => null }) {
  const s3 = await import("../../storage/lib/s3.mjs"), { datasetFor, reportFor } = await import("../../storage/lib/decide.mjs");
  const manifests = {}; for (const [code, t] of Object.entries(P.data.tenants)) { try { manifests[code] = JSON.parse(await s3.getText("datasets", `${t.rows}/manifest.json`)); } catch { manifests[code] = null; } }
  const M = manifests.HCMDEMO; if (!M) throw new Error("there is no dataset in SeaweedFS yet");
  for (const [c, m] of Object.entries(manifests)) if (!m) notTested(`Files of ${c}`, "that tenant has no datasets in SeaweedFS");
  const who = (p) => resolve(P, claimsOf(p, p.tenant), { now }), refused = (f) => { try { return { got: f() }; } catch (e) { if (!e.status) throw e; return { no: `${e.status} ${e.message}` }; } };
  const ok = (p, question, kind, want, got, good, why) => record({ person: p, question, kind, want, got, ok: good, why: good ? null : why ?? `the policy gives ${want}` });
  // Which states' visits file may each person have, and does it hold only what they may see?
  for (const p of [...people, ...broken]) {
    const w = who(p), may = w.ok && w.version !== "none" && canDo(P, w, "download_dataset").ok && p.tenant === "HCMDEMO", r = w.ok ? refused(() => datasetFor(w, M, "fact_task", { P })) : { no: "no access at all" };
    const all = M.tables.find((t) => t.name === "fact_task"), cols = may ? tableColumns(P, w.tenant, w.role, "fact_task", all.columns.map((c) => c.name)) : null;
    if (!may) { ok(p, "Download the visits dataset", "question", "nothing", r.no ? `refused (${r.no.slice(0, 100)})` : `${r.got.files.length} files`, Boolean(r.no)); continue; }
    const states = [...new Set(all.files.map((f) => f.state))].filter((s) => w.places === "all" || w.places.some((x) => x.state === s)).sort().join(", "), have = r.got ? [...new Set(r.got.files.map((f) => f.state))].sort().join(", ") : "";
    const held = all.file_columns ?? all.columns.map((c) => c.name), hidden = held.some((c) => !cols.includes(c)), narrow = w.places !== "all" && w.places.some((x) => Object.keys(x).length > 1);
    ok(p, "Download the visits dataset", "question", `${states}${hidden || narrow ? ", as a filtered copy" : ""}`, r.no ? `refused (${r.no})` : `${have}${r.got.copy ? ", as a filtered copy" : ""}`, !r.no && have === states && Boolean(r.got.copy) === (hidden || narrow) && r.got.columns.join() === cols.filter((c) => held.includes(c)).join() && !["latitude", "longitude", ...P.data.columns.nobody].some((c) => held.includes(c)));
  }
  const P1 = (u) => people.find((x) => x.username === u && (u.startsWith("other") || x.tenant === "HCMDEMO")), rep = (u, key, action = "download") => refused(() => reportFor(who(P1(u)), key, action, P));
  const closed = (u, how, r) => ok(P1(u), how, "way round", "nothing", r.no ? `refused (${r.no.slice(0, 100)})` : "a link", Boolean(r.no)), open = (u, how, r) => ok(P1(u), how, "question", "a link", r.no ? `refused (${r.no.slice(0, 100)})` : "a link", !r.no);
  open("district", "A report of their own LGA", rep("district", `ng.state/internal/Zemebodor/${MINE}/week.pdf`));
  open("partner", "A partner version for their state", rep("partner", "ng.state/partner/Zemebodor/week.pdf"));
  if (tries) closed("district", "Another district's report", rep("district", `ng.state/internal/Zemebodor/${OTHER}/week.pdf`));
  if (tries) closed("district", "The whole state's report", rep("district", "ng.state/internal/Zemebodor/week.pdf"));
  if (tries) closed("district", "Another district, by ../ in the name", rep("district", `ng.state/internal/Zemebodor/${MINE}/../${OTHER}/week.pdf`));
  if (tries) closed("partner", "The internal version", rep("partner", "ng.state/internal/Zemebodor/week.pdf"));
  if (tries) closed("partner", "A state they don't support", rep("partner", `ng.state/partner/${ELSEWHERE}/week.pdf`));
  if (tries) closed("other-district", "The first tenant's report, same role and same LGA name", rep("other-district", `ng.state/internal/Zemebodor/${MINE}/week.pdf`));
  if (!tries) {
    notTested("Downloads through the file service, opened and read", "A download may save a filtered copy, so it only runs on a copy");
    const at = FILES; for (const p of token ? [...people, ...broken] : []) { await pace(); const w = who(p), may = w.ok && w.version !== "none" && canDo(P, w, "download_dataset").ok, r = await fetch(`${at}/api/datasets`, { headers: { authorization: `Bearer ${await token(p.tenant, p.username)}` }, signal: AbortSignal.timeout(60_000) }), n = r.status < 300 ? ((await r.json()).datasets ?? []).length : 0; ok(p, "Which datasets does the running file service list for them?", "question", may ? "what the policy lets them see" : "nothing", r.status >= 300 ? `refused (${r.status})` : `${n} datasets`, may ? r.status === 200 : !n); }
    return;
  }
  // SeaweedFS itself, live.
  const files = M.tables.find((t) => t.name === "fact_task").files, a = files[0].key, b = files.find((f) => f.state !== files[0].state).key, base = `${s3.env.S3_ENDPOINT}/datasets/`;
  const get = async (url, o = {}) => { const r = await fetch(url, { ...o, headers: { ...(o.method ? {} : { range: "bytes=0-3" }), ...o.headers } }); const t = await r.text(); return { status: r.status, text: t }; };
  const file = { tenant: "HCMDEMO", username: "someone-with-a-link", name: "Anyone who holds a link" }, live = (how, r) => ok(file, how, "way round", "nothing", r.status < 300 ? "the file" : `refused (${r.status} ${/<Code>(\w+)/.exec(r.text)?.[1] ?? ""})`, r.status >= 300);
  const link = await s3.signGet("datasets", a, 60), r = await get(link); ok(file, "A signed link opens its one file", "question", "the file", r.status < 300 && r.text.startsWith("PAR1") ? "the file" : `refused (${r.status})`, r.status < 300 && r.text.startsWith("PAR1"));
  live("The same file without a link", await get(base + a));
  live("A list of all files without a link", await get(base + "?list-type=2"));
  const path = (k) => k.split("/").map(encodeURIComponent).join("/"), here = new URL(link).pathname;
  live("A signed link changed to another state's file", await get(link.replace(here, `/datasets/${path(b)}`)));
  live("A signed link made to last longer", await get(link.replace("X-Amz-Expires=60", "X-Amz-Expires=86400")));
  live("A download link used to replace the file", await get(link, { method: "PUT", body: "x" }));
  live("A download link used to delete the file", await get(link, { method: "DELETE" }));
  const short = await s3.signGet("datasets", a, 1); await new Promise((x) => setTimeout(x, 2500)); live("A link that has ended", await get(short));
  const kept = await s3.head("datasets", a); ok(file, "The file is still there and unchanged after those tries", "question", "unchanged", kept?.Metadata?.sha256 === files[0].sha256 ? "unchanged" : "changed", kept?.Metadata?.sha256 === files[0].sha256);
  // The running file service, with real sign-ins. The files it links to are downloaded and opened.
  const at = FILES; if (!token || !await fetch(`${at}/health`, { signal: AbortSignal.timeout(3000) }).then((x) => x.ok, () => false)) return notTested("The file service with a signed-in person (8528)", "it or Keycloak doesn't answer");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path"), dir = mkdtempSync(join(tmpdir(), "hcm-files-"));
  const call = async (t, path, b) => { const x = await fetch(at + path, { method: b ? "POST" : "GET", headers: { authorization: `Bearer ${t}`, ...(b ? { "content-type": "application/json", origin: at } : {}) }, body: b && JSON.stringify(b), signal: AbortSignal.timeout(60_000) }); return { status: x.status, json: await x.json().catch(() => null) }; };
  const say = (x) => `refused (${x.status} ${x.json?.error?.code ?? ""})`;
  try {
    for (const p of [...people, ...broken]) {
      const w = who(p), may = w.ok && w.version !== "none" && canDo(P, w, "download_dataset").ok, x = await call(await token(p.tenant, p.username), "/api/links", { dataset: "fact_area_check" });
      if (!may) { ok(p, "Asks the running file service for the area checks", "question", "nothing", x.status < 300 ? "links" : say(x), x.status >= 400); continue; }
      if (x.status >= 300) { ok(p, "Asks the running file service for the area checks", "question", "files", say(x), false); continue; }
      const cols = tableColumns(P, w.tenant, w.role, "fact_area_check", M.tables.find((t) => t.name === "fact_area_check").columns.map((c) => c.name)), found = new Set(), extra = new Set();
      for (const [i, l] of x.json.links.entries()) { const f = join(dir, `${p.username}-${i}.parquet`); writeFileSync(f, Buffer.from(await (await fetch(l.url)).arrayBuffer())); const r = await T.all(`SELECT DISTINCT state FROM read_parquet('${f}')`); r.forEach((y) => found.add(y.state)); (await T.all(`DESCRIBE SELECT * FROM read_parquet('${f}')`)).forEach((c) => { if (!cols.includes(c.column_name)) extra.add(c.column_name); }); }
      const states = w.places === "all" ? null : [...new Set(w.places.map((y) => y.state))], good = x.json.links.length > 0 && !extra.size && (!states || [...found].every((y) => states.includes(y)));
      ok(p, "Downloads the area checks and opens the files", "question", `${states?.join(", ") ?? "every state"}, only allowed columns`, `${[...found].join(", ")}${extra.size ? `, and also the columns ${[...extra].join(", ")}` : ", only allowed columns"}`, good, `the file holds ${extra.size ? [...extra].join(", ") : [...found].join(", ")}`);
    }
    const D = P1("district"), t = await token("HCMDEMO", "district"), shut = (p, how, x) => ok(p, how, "way round", "nothing", x.status >= 400 ? say(x) : "it was allowed", x.status >= 400);
    shut(D, "Another district's report, from the running service", await call(t, "/api/links", { bucket: "reports", action: "download", key: `ng.state/internal/Zemebodor/${OTHER}/week.pdf` }));
    shut(D, "Puts a report in another district's folder", await call(t, "/api/links", { bucket: "reports", action: "upload", bytes: 10, key: `ng.state/internal/Zemebodor/${OTHER}/week.pdf` }));
    shut(D, "A changed token at the file service", await call(`${t.slice(0, -6)}AAAAAA`, "/api/datasets"));
    const o = await token("HCMDEMO", "district", { old: true }); if (o) shut(D, "An old token at the file service", await call(o, "/api/links", { dataset: "fact_task" })); else notTested("An old token at the file service", "no expired token was kept yet");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
