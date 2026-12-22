// The same library against the running Keycloak: a person signs in through the real pages.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { createSignIn, createVerifier, load, trusted } from "../index.mjs";
import { Browser, identity } from "./browser.mjs";

// Uses the bridge's client and address if nothing listens there yet; otherwise pretends to, by rewriting the address in the test browser.
const PUBLIC = process.env.BRIDGE_URL ?? "http://127.0.0.1:8521";
let server, local, signIn;
class Here extends Browser { go(url, ...a) { return super.go(String(url).replace(PUBLIC, local), ...a); } }
before(async () => {
  signIn = createSignIn({ client: load("bridge"), baseUrl: PUBLIC });
  server = http.createServer(async (q, r) => {
    try { if (await signIn.handle(q, r)) return; const p = await signIn.person(q); r.writeHead(p ? 200 : 401).end(JSON.stringify(p)); } catch (e) { r.writeHead(e.status ?? 500).end(e.code ?? String(e)); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  local = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("sign in, stay signed in, sign out", async () => {
  const b = new Here();
  assert.equal((await b.go(`${PUBLIC}/`)).status, 401);
  const choose = await b.go(`${PUBLIC}/auth/login`); assert.match(choose.text, /Demo country.*Second demo country/s);
  const r = await b.signIn(`${PUBLIC}/auth/login?tenant=HCMDEMO&next=/x`, "HCMDEMO", "district");
  const p = JSON.parse(r.text);
  assert.equal(r.url, `${local}/x`); assert.deepEqual([p.id, p.dataTenant, p.roles, p.areas], ["HCMDEMO.district", "ng.state", ["district"], ["Zemebodor/Belepim"]]);
  assert.equal((await b.go(`${PUBLIC}/`, { method: "POST" })).status, 403, "a change without our own Origin");
  assert.equal((await b.go(`${PUBLIC}/`, { method: "POST", headers: { origin: PUBLIC } })).status, 200);
  await b.go(`${PUBLIC}/auth/logout`);
  assert.equal((await b.go(`${PUBLIC}/`)).status, 401);
  assert.match((await b.go(`${PUBLIC}/auth/login?tenant=HCMDEMO`)).text, /password/, "Keycloak has signed them out too");
});
test("the same username in the other tenant is someone else", async () => {
  const p = JSON.parse((await new Here().signIn(`${PUBLIC}/auth/login?tenant=HCMOTHER`, "HCMOTHER", "district")).text);
  assert.deepEqual([p.id, p.dataTenant], ["HCMOTHER.district", "xx.other"]);
});
test("one tenant's password does not work in the other", async () => {
  const r = await new Here().signIn(`${PUBLIC}/auth/login?tenant=HCMOTHER`, "HCMOTHER", "district", identity("password", "HCMDEMO", "district"));
  assert.match(r.url, /realms\/HCMOTHER/); assert.match(r.text, /Invalid username or password/);
});
test("a prepared link cannot sign someone in as another person", async () => {
  const [a, b] = [new Here(), new Here()];
  let last; const go = a.go.bind(a); a.go = (u, ...x) => { if (String(u).includes("/auth/callback")) { last = String(u); return { status: 0, text: "" }; } return go(u, ...x); };
  await a.signIn(`${PUBLIC}/auth/login?tenant=HCMDEMO`, "HCMDEMO", "district");
  assert.equal((await b.go(last)).status, 400);
});
test("a next address on another site is ignored", async () => {
  assert.equal((await new Here().signIn(`${PUBLIC}/auth/login?tenant=HCMDEMO&next=//evil.example/`, "HCMDEMO", "state")).url, `${local}/`);
});
test("real tokens: right tool yes, wrong tool no", async () => {
  const t = identity("token", "HCMDEMO", "partner");
  assert.deepEqual((await createVerifier({ issuers: trusted(), audience: "storage" })(t)).roles, ["partner"]);
  await assert.rejects(createVerifier({ issuers: trusted(), audience: "payroll" })(t), { code: "WRONG_AUDIENCE" });
  await assert.rejects(createVerifier({ issuers: trusted().filter((i) => i.tenant !== "HCMDEMO"), audience: "storage" })(t), { code: "UNKNOWN_ISSUER" });
});
test("people whose sign-in is incomplete carry nothing", async () => {
  const v = createVerifier({ issuers: trusted(), audience: "share" }), who = async (u) => v(identity("token", "HCMDEMO", u));
  assert.deepEqual((await who("no-area")).areas, []); assert.deepEqual((await who("no-role")).roles, []); assert.deepEqual((await who("no-campaign")).campaigns, []);
});
