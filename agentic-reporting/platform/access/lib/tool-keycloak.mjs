// Keycloak: does every tenant's realm have the policy's roles, one group for each, and nothing that quietly adds a role?
// People and passwords belong to platform/identity. This adds a missing role or group; it never removes anything or changes a person.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { envFile } from "./env.mjs";
import { ROOT, resolve } from "./policy.mjs";

/** Admin calls go to the container's private address, because the master realm refuses plain http from anywhere else. */
export async function admin() {
  const e = envFile(join(ROOT, "../identity/.env"));
  const ip = execFileSync("docker", ["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}", process.env.HCM_KEYCLOAK_CONTAINER ?? "hack-identity-keycloak-1"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split(" ")[0], base = `http://${ip}:8080`;
  let token, until = 0;
  const call = async (path, { method = "GET", body } = {}) => {
    if (Date.now() > until) {
      const r = await fetch(`${base}/realms/master/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: e.ADMIN_USER, password: e.ADMIN_PASSWORD }), signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`Keycloak refused the administrator (${r.status})`);
      const j = await r.json(); token = j.access_token; until = Date.now() + (j.expires_in - 10) * 1000;
    }
    const r = await fetch(`${base}/admin/realms/${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw Object.assign(new Error(`Keycloak: ${method} ${path.split("?")[0]} gave ${r.status}`), { status: r.status });
    const t = await r.text(); return t ? JSON.parse(t) : null;
  };
  return call;
}
/** Everyone in every tenant of the policy, as Keycloak would put them in a token. */
export async function livePeople(P) {
  const call = await admin(), out = [];
  for (const tenant of Object.keys(P.data.tenants)) for (const u of await call(`${tenant}/users?max=500&briefRepresentation=false`)) {
    if (!u.enabled) continue;
    const roles = (await call(`${tenant}/users/${u.id}/role-mappings/realm/composite`)).map((r) => r.name).filter((r) => !/^(offline_access|uma_authorization|default-roles-.*)$/.test(r));
    out.push({ tenant, username: u.username, name: u.firstName ?? u.username, roles, areas: u.attributes?.areas ?? [], campaigns: u.attributes?.campaigns ?? [] });
  }
  return out;
}
export function keycloakTool(P) {
  async function plan(people) {
    const call = await admin(), changes = [], notes = [], roles = Object.entries(P.data.roles);
    let total = 0;
    for (const tenant of Object.keys(P.data.tenants)) {
      const have = new Map((await call(`${tenant}/roles?briefRepresentation=false&max=500`)).map((r) => [r.name, r])), groups = new Map((await call(`${tenant}/groups?max=500`)).map((g) => [g.name, g]));
      for (const [r, x] of roles) {
        total += 2;
        if (!have.has(r)) changes.push({ do: "add", kind: "role", id: `role:${tenant}:${r}`, tenant, name: r, text: x.label, plain: `${tenant} gets the role "${x.label}"` });
        else if (have.get(r).composite) changes.push({ do: "report", kind: "composite", id: `composite:${tenant}:${r}`, tenant, plain: `In ${tenant}, the role "${r}" now brings other roles with it. Someone changed that by hand; take it out in Keycloak.` });
        if (!groups.has(r)) changes.push({ do: "add", kind: "group", id: `group:${tenant}:${r}`, tenant, name: r, plain: `${tenant} gets a group for ${x.label.toLowerCase()}s` });
        else {
          const g = await call(`${tenant}/groups/${groups.get(r).id}`), extra = (g.realmRoles ?? []).filter((y) => y !== r);
          if (extra.length || !(g.realmRoles ?? []).includes(r)) changes.push({ do: "report", kind: "group", id: `group-roles:${tenant}:${r}`, tenant, plain: `In ${tenant}, the group "${r}" gives ${(g.realmRoles ?? []).join(", ") || "no role"} instead of just "${r}". Put it right in Keycloak.` });
        }
      }
      const unknown = [...have.keys()].filter((r) => !P.data.roles[r] && !/^(offline_access|uma_authorization|default-roles-.*)$/.test(r));
      if (unknown.length) notes.push(`${tenant} has ${unknown.length === 1 ? "a role" : "roles"} the policy doesn't know: ${unknown.join(", ")}. It gives nothing anywhere.`);
    }
    for (const p of people) { const w = resolve(P, { tenant: p.tenant, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns }); if (!w.ok) notes.push(`${p.name} (${p.username}, ${p.tenant}) gets nothing: ${w.text}`); }
    return { tool: `Keycloak (${envFile(join(ROOT, "../identity/.env")).PORT ?? 8520})`, changes, notes, total };
  }
  async function apply(changes) {
    const call = await admin();
    for (const c of changes.filter((x) => x.do === "add" && x.kind === "role")) await call(`${c.tenant}/roles`, { method: "POST", body: { name: c.name, description: c.text } });
    for (const c of changes.filter((x) => x.do === "add" && x.kind === "group")) {
      await call(`${c.tenant}/groups`, { method: "POST", body: { name: c.name } });
      const g = (await call(`${c.tenant}/groups?max=500`)).find((x) => x.name === c.name), r = await call(`${c.tenant}/roles/${c.name}`);
      await call(`${c.tenant}/groups/${g.id}/role-mappings/realm`, { method: "POST", body: [{ id: r.id, name: r.name }] });
    }
  }
  return { key: "keycloak", label: `Keycloak (${envFile(join(ROOT, "../identity/.env")).PORT ?? 8520})`, plan, apply };
}
