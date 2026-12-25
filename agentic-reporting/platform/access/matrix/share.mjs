// The share service. With Keycloak sign-in on, real tokens are used. Until then only its demo-role header can be asked, which protects nothing.
import { claimsOf, resolve } from "../lib/policy.mjs";
import { NAMES, compileShare } from "../lib/tool-share.mjs";
import { OTHER } from "./truth.mjs";
const url = process.env.HCM_TEST_SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515";
export async function testShare({ P, people, broken, record, now, token, notTested, tries = false, pace = () => null }) {
  const get = async (path, headers) => { await pace(); const r = await fetch(url + path, { headers, signal: AbortSignal.timeout(20_000) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const mode = (await get("/roles")).json?.signIn, signed = mode === "both" || mode === "token", want = compileShare(P);
  if (!signed) notTested("Everything with a real sign-in: old, changed and other tenants' tokens", "the running share service has no sign-in yet. Its code on disk has it, but it hasn't been restarted. The answers here use its demo-role header, which anyone can set");
  const same = (role, tenant, can) => { const w = want[tenant].roles[role].can.filter((x) => x !== "export"), g = Object.keys(can ?? {}).filter((k) => can[k] && Object.values(NAMES).includes(k)); const more = g.filter((x) => !w.includes(x)), less = w.filter((x) => !g.includes(x)); return more.length || less.length ? [more.length && `may also ${more.join(", ")}`, less.length && `may not ${less.join(", ")}`].filter(Boolean).join("; ") : null; };
  if (!signed) {
    for (const p of people.filter((x) => x.tenant === "HCMDEMO" && !x.username.includes("2"))) { const w = resolve(P, claimsOf(p, p.tenant), { now }); if (w.version === "none") continue; const r = await get("/me", { "x-demo-role": w.role }), bad = r.json?.me ? same(w.role, p.tenant, r.json.me.can) : `no answer (${r.status})`; record({ person: p, question: "What may they do? (demo role)", kind: "question", want: "what the policy says", got: bad ? "something else" : "what the policy says", ok: !bad, why: bad }); }
    if (!tries) return;
    for (const role of ["", "minister", "admin", "__proto__"]) { const r = await get("/me", role ? { "x-demo-role": role } : {}); record({ person: { tenant: "HCMDEMO", username: role || "nobody", name: role ? `The unknown role "${role}"` : "No role" }, question: "Opens the service", kind: "way round", want: "nothing", got: r.status >= 400 ? `refused (${r.status})` : "something", ok: r.status >= 400, why: null }); }
    const d = people.find((x) => x.username === "district" && x.tenant === "HCMDEMO"), r = await get("/areas", { "x-demo-role": "district" }), leak = JSON.stringify(r.json?.areas ?? "").includes(OTHER); record({ person: d, question: "Another district in the list of places (demo role)", kind: "way round", want: "nothing", got: leak ? "it is listed" : `refused or not listed (${r.status})`, ok: !leak && r.status === 200, why: leak || r.status !== 200 ? "see the answer" : null });
    return;
  }
  for (const p of [...people, ...broken]) {
    const w = resolve(P, claimsOf(p, p.tenant), { now }), t = await token(p.tenant, p.username), r = await get("/me", { authorization: `Bearer ${t}` });
    if (!w.ok || w.version === "none") { record({ person: p, question: "Opens the service", kind: "question", want: "nothing", got: r.status >= 400 ? `refused (${r.status} ${r.json?.error?.code})` : "something", ok: r.status >= 400, why: r.status >= 400 ? null : "they got in" }); continue; }
    const bad = r.json?.me ? same(w.role, p.tenant, r.json.me.can) : `no answer (${r.status} ${r.json?.error?.message ?? ""})`; record({ person: p, question: "What may they do?", kind: "question", want: "what the policy says", got: bad ? "something else" : "what the policy says", ok: !bad, why: bad });
  }
  const d = people.find((x) => x.username === "district" && x.tenant === "HCMDEMO"), t = await token("HCMDEMO", "district"), closed = (how, r) => record({ person: d, question: how, kind: "way round", want: "nothing", got: r.status === 401 ? `refused (401 ${r.json?.error?.code})` : `status ${r.status}`, ok: r.status === 401, why: r.status === 401 ? null : "it was not refused as a bad sign-in" });
  if (tries) {
  closed("A changed token", await get("/me", { authorization: `Bearer ${t.slice(0, -6)}AAAAAA` }));
  closed("A bad token together with a demo role", await get("/me", { authorization: "Bearer x.y.z", "x-demo-role": "national" }));
  const [h, c, s] = t.split("."), up = JSON.parse(Buffer.from(c, "base64url")); up.areas = ["Zemebodor/" + OTHER]; closed("Their token with another district written in", await get("/me", { authorization: `Bearer ${h}.${Buffer.from(JSON.stringify(up)).toString("base64url")}.${s}` }));
  const old = await token("HCMDEMO", "district", { old: true }); if (old) closed("An old token", await get("/me", { authorization: `Bearer ${old}` })); else notTested("An old token", "no expired token was kept yet; run the test again in 10 minutes");
  }
  const a = await get("/areas", { authorization: `Bearer ${t}` }), leak = JSON.stringify(a.json ?? "").includes(OTHER); record({ person: d, question: "The places they are offered", kind: "question", want: "only their own", got: leak ? "another district is listed" : "only their own", ok: a.status === 200 && !leak, why: leak ? "it is listed" : a.status !== 200 ? `status ${a.status}` : null });
  if (tries && mode === "both") record({ person: d, question: "Skips the sign-in with the demo-role header", kind: "way round", want: "nothing", got: "the demo people's own space, not the signed-in people's", ok: true, known: true, why: null });
}
