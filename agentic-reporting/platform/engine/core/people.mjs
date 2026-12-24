// Who is asking, and which places are theirs. What a role may do and see comes only from the access policy.
//   who = { id, role, role_label, place: "Zemebodor/Belepim" or null for the whole country, tenant, claims, access }
//   access is the policy's own answer (platform/access/lib/policy.mjs), for canDo() and covers().
process.env.SHARE_SIGN_IN ??= "header"; // only the made-up people are used from there; without this it warns about its own sign-in
const { everyone } = await import("../../../services/share/policy.mjs");
const { learnName, namesReady } = await import("../../../services/share/names.mjs");
const { PolicyDown, current, resolveClaims, useFiles } = await import("../../../services/share/rules.mjs");
useFiles({ applied: "" }); // the rights come from policy.yaml alone. The file compiled from it could be older, newer or wider than the rules in force
const { canDo, covers } = await import("../../access/lib/policy.mjs");

export const TENANT = "HCMDEMO"; // the only organisation whose campaign the engine follows
/** Without the list of names nothing that somebody wrote goes to a model (contract 67). The list is tried again at each question, so this ends by itself. */
export const namesMissing = () => (namesReady() ? null : "The list of names can't be read, so nothing that somebody wrote goes to an AI model. The messages still arrive.");
export class NoAccess extends Error { constructor(status, code, text) { super(text); this.name = "NoAccess"; Object.assign(this, { status, code }); } }

function policy() {
  try { return current(); } catch (e) { if (e instanceof PolicyDown) throw new NoAccess(503, "no_policy", "The access rules can't be read right now, so nobody has access."); throw e; }
}
/** A person with their rights as the policy gives them at this moment. */
export const withRights = ({ id, role, areas, campaigns, tenant = TENANT }) => fromClaims(id, { tenant, preferred_username: id, realm_access: { roles: [role] }, areas, campaigns }, role);
function fromClaims(id, claims, role) {
  policy();
  const access = resolveClaims(claims, new Date()), place = access.ok && access.places !== "all" && access.places.length === 1 ? Object.values(access.places[0]).join("/") : null;
  return { id, role, role_label: access.label ?? policy().data.roles[role]?.label ?? role, place, tenant: claims.tenant, claims, access };
}
/** Somebody Keycloak has signed in. p: what platform/identity made of a checked token. Role and area come from there and from nowhere else; what they allow, the policy says. */
export function signedIn(p) {
  if (p.tenant !== TENANT) throw new NoAccess(403, "tenant", "This campaign belongs to another organisation.");
  if (/^engine\./i.test(p.username)) throw new NoAccess(403, "role", "This account belongs to a part of the engine. People sign in with their own."); // the gate lets those only propose
  learnName(p.name); // so that it is taken out of what goes to an AI model; in memory only, until an hour after the last request
  const who = fromClaims(`${p.tenant}:${p.sub}`, { tenant: p.tenant, sub: p.sub, preferred_username: p.username, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns }, null); // tenant and sub: a user name can be given to somebody else later
  if (!who.access.ok) return { ...who, role_label: "somebody without a role here", name: p.name };
  if (who.access.places !== "all" && who.access.places.length > 1) throw new NoAccess(403, "two_areas", "Your sign-in names more than one place. The engine can only handle one.");
  return { ...who, role: who.access.role, name: p.name };
}
// Made-up people that only the engine has. The last three are there to show that they get nothing they mustn't see.
const MORE = [
  { id: "supervisor-3", role: "supervisor", area: "Zemebodor|Belepim|Belozu" },
  { id: "partner-2", role: "partner", area: "Kelerizu" },
  { id: "analyst-2", role: "analyst", area: "Kelerizu" },
  { id: "admin", role: "admin", area: null },
];
const all = () => { const theirs = everyone(); return [...theirs, ...MORE.filter((m) => !theirs.some((p) => p.id === m.id))]; };
const demo = (p) => withRights({ id: p.id, role: p.role, areas: p.area === null ? [] : [p.area === "*" ? "*" : p.area.replaceAll("|", "/")], campaigns: ["*"] });
export const demoPeople = () => { policy(); return all().map(demo); };
export const demoPerson = (id) => { policy(); const p = all().find((x) => x.id === id); return p ? demo(p) : null; };

/** The engine shows internal figures and texts: partners get only their own versions elsewhere, and administrators see no numbers. */
export const maySee = (who) => who.access.ok && who.access.version === "internal" && canDo(policy(), who.access, "view").ok;
export const mayRun = (who) => maySee(who) && ["national", "state"].includes(who.role); // mode and clock
export const coversPlace = (who, place) => maySee(who) && covers(who.access, place);
export const wholeCountry = (who) => maySee(who) && who.access.places === "all";
