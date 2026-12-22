// Signs a person in, one of three ways, and never prints a password or a cookie:
//   SIGNED_IN=/folder       <person>.json for each person: Playwright's storageState, saved after signing in. Keep the files at mode 600.
//   ENTER=/path/enter.mjs   it exports async enter(page, url, person), which leaves the page signed in to Superset. No password is read here.
//   neither                 the password form, with PEOPLE_FILE ({"hcm_hcmdemo_<person>": "…"}), as on 8533.
// SUPERSET_URL may have a path, such as http://host:8517/superset.
// People: national, state, state-2, district, district-2, supervisor, partner, analyst.
import { existsSync, readFileSync } from "node:fs"; import { join, resolve } from "node:path"; import { pathToFileURL } from "node:url";
import { HERE } from "../lib.mjs";
const { SIGNED_IN, ENTER, PEOPLE_FILE } = process.env;
async function form(g, url, p) {
  const user = `hcm_hcmdemo_${p}`, pw = JSON.parse(readFileSync(PEOPLE_FILE ?? join(HERE, ".local/people.json"), "utf8"))[user];
  if (!pw) throw new Error(`no password for ${user} in PEOPLE_FILE`);
  await g.goto(`${url}/login/`); await g.locator("#username, input[name=username]").first().fill(user); await g.locator("input[type=password]").first().fill(pw); await g.locator("button[type=submit], button:has-text('Sign in')").first().click(); await g.waitForURL((u) => !/login/.test(u.pathname));
}
export async function signedIn(browser, url, person, viewport) {
  const state = SIGNED_IN && join(resolve(SIGNED_IN), `${person}.json`);
  if (state && !existsSync(state)) throw new Error(`there is no ${state}`);
  const x = await browser.newContext({ viewport, ...(state ? { storageState: state } : {}) }), g = await x.newPage();
  try {
    if (!state) await (ENTER ? (await import(pathToFileURL(resolve(ENTER)).href)).enter : form)(g, url, person);
    await g.goto(`${url}/superset/welcome/`);
    const me = await g.evaluate(async (at) => { const r = await fetch(`${at}/api/v1/me/`); return r.ok ? (await r.json()).result?.username ?? null : null; }, new URL(url).pathname.replace(/\/$/, "")).catch(() => null);
    if (!me) throw new Error("not signed in to Superset (a saved sign-in may have run out)");
    console.log(`${person}: signed in as ${me}`); return { x, g };
  } catch (e) { await x.close(); throw e; }
}
