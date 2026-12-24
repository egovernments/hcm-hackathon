// The chat's turn number (x-turn) on the data service: the answers are the same with it, without it and with a wrong one, for everybody.
//   TRIAL_ID=…/identity node matrix/turn-number.mjs http://127.0.0.1:PORT      only a copy, asked one question after the other. Prints counts, never a figure.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { loadPolicy } from "../lib/policy.mjs";
import { QUESTIONS, compare, truth } from "./truth.mjs";
import { loadPeople } from "../lib/people.mjs";

const AT = process.argv[2], ID = process.env.TRIAL_ID; if (!/^http:\/\/127\.0\.0\.1:18\d{3}$/.test(AT ?? "") || !ID) { console.error("Say a copy's address and TRIAL_ID."); process.exit(2); }
let right = 0, bad = 0; const say = (ok, who, what, why = "") => { if (ok) right++; else { bad++; console.log(`WRONG  ${who}: ${what}${why ? ` (${why})` : ""}`); } };
const P = loadPolicy(), T = await truth(P), { people } = await loadPeople(P), WHO = ["national", "state", "district", "supervisor", "analyst", "partner", "partner-2", "admin"], who = WHO.map((u) => people.find((p) => p.tenant === "HCMDEMO" && p.username === u)).filter(Boolean);
const TURNS = { "a right number": () => `t_${randomUUID()}`, "a number in capitals": () => `t_${randomUUID().toUpperCase()}`, "words": () => "Bintu asked this", "a rule to be broken": () => "t_x', readonly=0, max_rows_to_read='1", "another role": () => "role=national", "very long": () => "t_" + "a".repeat(4000), "two numbers": () => `t_${randomUUID()}, t_${randomUUID()}` };
const ask = async (token, q, turn, more = {}) => { const r = await fetch(`${AT}/api/campaign/query`, { method: "POST", headers: { ...(token && { authorization: `Bearer ${token}` }), "content-type": "application/json", ...(turn !== undefined && { "x-turn": turn }), ...more }, body: JSON.stringify({ queries: { a: q }, now: "2026-09-01T00:00:00Z" }) }), t = await r.text(); let a; try { a = JSON.parse(t).results?.a; } catch { /* no answer */ } return { status: r.status, rows: a?.data?.rows ?? a?.rows ?? null, same: `${r.status} ${a ? JSON.stringify({ ok: a.ok, code: a.error?.code ?? a.code, rows: a.data?.rows ?? null }) : t.slice(0, 200)}` }; };
const dim = (q) => q.by.length > 1 ? q.by.at(-1) : { finding: "issue_finding" }[q.by[0]] ?? q.by[0], last = (m) => { const o = new Map(); for (const [k, v] of m) { const x = k.split("|").at(-1); o.set(x, (o.get(x) ?? 0) + v); } return o; };
let given = 0; for (const p of who) {
  const token = execFileSync(ID, ["token", p.tenant, p.username], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  for (const [i, q] of QUESTIONS.entries()) {
    const body = { kind: "breakdown", dimension: dim(q), measure: q.measure, limit: 500, filters: [{ dimension: "campaign", op: "eq", value: q.campaign }] }, plain = await ask(token, body), want = await T.expected(p, q);
    const got = new Map((plain.rows ?? []).filter((x) => x.value !== null).map((x) => [String(x.group ?? "").replace(/^\(none\)$/, ""), Number(x.value)])), wrong = want.open ? (plain.rows ? compare(last(want.rows), got) : "no rows") : got.size ? `${got.size} rows` : null; say(!wrong, p.username, `${q.id}: what the access policy says`, wrong ?? ""); if (got.size) given++;
    for (const [what, turn] of Object.entries(TURNS)) if (i < 2 || what === "a right number") { const r = await ask(token, body, turn()); say(r.same === plain.same, p.username, `${q.id}: the same answer with ${what}`, `${plain.status} and ${r.status}`); }
  }
}
for (const [what, turn] of Object.entries(TURNS)) { const r = await ask(null, { kind: "breakdown", dimension: "lga", measure: "treated" }, turn()); say(r.status === 401, "nobody signed in", `gets nothing with ${what}`, `answer ${r.status}`); }
console.log(`\n${right} right, ${bad} wrong; ${who.length} people, ${given} answers with figures`); process.exit(bad || !given ? 1 : 0);
