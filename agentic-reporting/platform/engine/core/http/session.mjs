// Who sent this request. Two kinds of entrance, and neither knows the other's sign-in:
//   demo   a made-up person chosen on the page: a simulation that protects nothing, for the private address only
//   token  a Keycloak sign-in through platform/identity, the same as in the other tools. Nothing else counts here: no header, no made-up person, no cookie of the other entrance
import { cookie, HttpError } from "./answer.mjs";
import { TENANT, demoPeople, demoPerson, maySee, mayRun, coversPlace, signedIn } from "../people.mjs";

const NAME = "engine_person", HOURS = 12;
const informer = (places) => (who) => { const see = maySee(who), run = mayRun(who); return { person: { id: who.id, role: who.role, role_label: who.role_label, place: who.place, ...(who.name && { name: who.name }) }, may: { see, mode: run, clock: run, capture: see }, places: see ? places().filter((p) => coversPlace(who, p)) : [] }; };

export async function makeSession({ mode = "demo", ...rest }) {
  if (!["demo", "token"].includes(mode)) throw new Error("SIGN_IN is demo or token.");
  return mode === "token" ? withKeycloak(rest) : madeUp(rest);
}
function madeUp({ seal, places = () => [] }) {
  const inform = informer(places);
  return {
    simulated: true, inform: (who) => ({ ...inform(who), simulated: true }),
    async who(req) {
      const [id, until] = (seal.open("person", cookie(req, NAME)) ?? "").split("\n"), p = Number(until) > Date.now() ? demoPerson(id) : null;
      if (!p) throw new HttpError(401, "sign_in", "Choose who you are first.");
      return p;
    },
    people: () => ({ simulated: true, people: demoPeople().map((w) => inform(w).person) }),
    /** -> [answer, cookie] */
    signIn(id) {
      const p = demoPerson(id); if (!p) throw new HttpError(404, "person", "There is nobody like that in the demo.");
      return [{ ...inform(p), simulated: true }, `${NAME}=${seal.seal("person", `${p.id}\n${Date.now() + HOURS * 3600_000}`)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}`];
    },
  };
}
/** A name anybody could open: not an IP address, and with a dot. `host` as in a request's Host header. */
export const isPublic = (host) => { const name = String(host).toLowerCase().replace(/:\d+$/, ""); return name.includes(".") && !/^[\d.]+$|^\[/.test(name); };
/** Under a public name only our Keycloak's public address counts, and nothing else beside it: live.<ours> goes with signin.<ours>. -> the issuers to use, or an error that says what is wrong.
 *  A private address (an IP address, or a name without a dot) takes whatever the client's file says. */
export function issuersFor(url, issuers) {
  const { protocol, hostname, port } = new URL(url); if (!isPublic(hostname)) return issuers;
  const refuse = (why) => { throw new Error(`The Keycloak entrance stays closed under the name ${hostname}: ${why}`); };
  if (protocol !== "https:" || port || !hostname.startsWith("live.")) refuse("a public address looks like https://live.<name>, without a port.");
  const right = `https://signin.${hostname.slice(5)}/realms/${TENANT}`, wrong = issuers.map((i) => i.issuer).filter((i) => i !== right);
  if (wrong.length || issuers.length !== 1) refuse(`the trusted sign-in has to be exactly ${right}, but it is ${wrong.join(", ") || `there ${issuers.length} times`}.`);
  return issuers.map(({ alsoIssuer: _, ...i }) => i);
}
async function withKeycloak({ url, client, places = () => [] }) {
  if (!url) throw new Error("ENGINE_SIGNIN_URL is missing: the address where people open the engine and Keycloak sends them back to.");
  const { createSignIn, load, SignInError } = await import("../../../identity/lib/node/index.mjs");
  const file = client ?? load("engine"), mine = file.issuers.filter((i) => i.tenant === TENANT); if (!mine.length) throw new Error(`The client "engine" has no sign-in for ${TENANT}.`);
  const issuers = issuersFor(url, mine);
  const door = createSignIn({ client: { ...file, issuers }, baseUrl: url }), inform = informer(places); // only our own organisation: a token of any other comes from an unknown place
  return {
    simulated: false, handle: (req, res) => door.handle(req, res), inform: (who) => ({ ...inform(who), simulated: false, sign_out: "/auth/logout" }),
    async who(req) {
      let a; try { a = await door.access(req); } catch (e) { if (e instanceof SignInError) throw new HttpError(e.status, e.status === 401 ? "sign_in" : e.code.toLowerCase(), e.message); throw e; }
      if (!a) throw new HttpError(401, "sign_in", "Sign in first.");
      return signedIn(a.person);
    },
    people: () => ({ simulated: false, people: [], sign_in: "/auth/login" }),
    signIn() { throw new HttpError(403, "person", "Sign in through the sign-in page."); },
  };
}
