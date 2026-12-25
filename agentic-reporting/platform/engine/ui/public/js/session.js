// What has to survive the way to the sign-in page and back: the page somebody wanted, and what they had typed. The part after # never reaches the server.
// It lies in this tab only, is taken out once, and goes only to the person who left it.
const SLOT = "campaign-live", WENT = "campaign-live-went";
const own = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };
/** An address on this server, or the fallback. The browser reads "/\\" like "//", so both would lead elsewhere. */
export const inside = (path, fallback) => (typeof path === "string" && /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : fallback);
export const signInLink = (path) => { const to = inside(path, "/auth/login"); return `${to}${to.includes("?") ? "&" : "?"}next=/`; };

const read = (store) => { try { return JSON.parse(store.getItem(SLOT)) ?? {}; } catch { return {}; } };
/** Going to sign in without being asked: at most once in five minutes, so that a sign-in that fails can never become a loop. */
export function mayGo(store = own(), now = Date.now()) {
  try { const last = Number(store.getItem(WENT)); if (last && now - last < 300000) return false; store.setItem(WENT, String(now)); return store.getItem(WENT) === String(now); } catch { return false; }
}
/** What a form hands over when the page has to leave: everything entered, with or without a text. null as long as it stands as it was opened. */
export const entered = (now, first) => (Object.keys(now).some((k) => k !== "key" && now[k] !== first?.[k]) ? now : null);
/** Which entry of a list stands chosen. A choice kept from before that isn't on offer any more leaves the field empty: the first entry would quietly turn the text to somebody else. */
export const offer = (ids, kept, value) => (kept ? (ids.includes(kept) ? kept : "") : ids.includes(value) ? value : ids[0] ?? "");
export const GONE = "Your earlier choice isn't available any more. Please choose again.";
/** Without a person (nobody is signed in) an earlier draft stays, only the page is new. */
export function leave({ hash, person, draft }, store = own()) {
  const next = person ? { hash, person, draft: draft ?? null } : { ...read(store), hash: hash || read(store).hash };
  try { store.setItem(SLOT, JSON.stringify(next)); return true; } catch { return false; }
}
export function comeBack(person, store = own()) {
  const r = read(store); forget(store);
  if (r.person && r.person !== person) return { hash: null, draft: null }; // somebody else: not even the page
  return { hash: typeof r.hash === "string" && r.hash.startsWith("#/") ? r.hash : null, draft: person && r.person === person ? r.draft ?? null : null };
}
export function forget(store = own()) { try { store.removeItem(SLOT); } catch { /* nothing was kept */ } }
