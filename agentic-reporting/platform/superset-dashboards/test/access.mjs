// Puts the access owner's own roles, datasets, row rules and test sign-ins on the throwaway Superset, with the access owner's own code.
// People come from the demo file, not from Keycloak. No password of another part is read.
import { mkdirSync, readFileSync } from "node:fs"; import { join } from "node:path";
import { loadPolicy } from "../../access/lib/policy.mjs"; import { openData } from "../../access/lib/source.mjs"; import { loadPeople } from "../../access/lib/people.mjs"; import { supersetTool } from "../../access/lib/tool-superset.mjs";
import { all, signIn } from "../lib.mjs";
const L = join(import.meta.dirname, "../.local"), url = process.env.SUPERSET_URL ?? process.env.TRIAL_SUPERSET_URL ?? "http://127.0.0.1:8533", password = readFileSync(`${L}/secrets/superset_admin`, "utf8").trim(); if (/:8517/.test(url)) throw new Error("Not on 8517: use ./access apply there.");
const { call } = await signIn(url, "admin", password);
if (!(await all(call, "/api/v1/database/")).some((d) => d.database_name === "campaign data")) await call("/api/v1/database/", { method: "POST", body: { database_name: "campaign data", sqlalchemy_uri: "duckdb:////data/reporting.duckdb?access_mode=read_only", expose_in_sqllab: false } });
const P = loadPolicy(), d = await openData(join(L, "data/reporting.duckdb")), who = await loadPeople(P, { live: false });
const tool = await supersetTool(P, { url, user: "admin", password, tables: Object.fromEntries(Object.entries(d.columns).map(([k, v]) => [k, v.map((x) => x.name)])), partnerAll: d.all, secretsFile: `${L}/people.json` });
const plan = await tool.plan(who.people), todo = plan.changes.filter((c) => c.do !== "report"); await tool.apply(todo);
const left = (await tool.plan(who.people)).changes.filter((c) => c.do !== "report"); d.close(); console.log(`${todo.length} changes, ${left.length} still differ`); process.exit(left.length ? 1 : 0);
