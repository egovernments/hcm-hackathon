// The proxy sends a browser here once before Superset on the shared address, because a script in Superset could read what v1 left in this
// browser before drafts moved to the server. The mark says only that nothing is left. `to` comes last and is not encoded.
(() => {
  const OLD = ["cr.draft", "cr.saved", "cr.turns", "cr.chat.talks", "cr.chat.draft", "ss.waiting"], MARK = "hcm_app_moved", $ = (i) => document.getElementById(i), i = location.href.indexOf("?to="), to = i < 0 ? "" : location.href.slice(i + 4), path = to.split(/[?#]/)[0];
  let plain = path; try { plain = decodeURIComponent(path); } catch { plain = "\\"; }
  if (!path.startsWith("/superset/") || /\\|\/\/|\/\.\.?(\/|$)|[\u0000-\u001f]/.test(path + " " + plain)) return location.replace("/");
  const act = (text, does, first) => { const a = document.createElement(typeof does === "string" ? "a" : "button"); a.textContent = text; if (first) a.className = "first"; if (typeof does === "string") a.href = does; else a.onclick = does; $("acts").append(a); };
  const has = () => OLD.some((k) => { try { const v = localStorage.getItem(k); return !!v && !["null", "[]", "{}"].includes(v) && !(k === "cr.turns" && JSON.parse(v).length < 2); } catch { return false; } });
  const clear = () => { for (const k of OLD) try { localStorage.removeItem(k); } catch { /* none kept */ } };
  // Signed in here: name the organisation, so that Superset doesn't ask for it again. Superset keeps `next` and refuses foreign addresses.
  const go = async () => {
    let who = null; try { const r = await fetch("/auth/me", { redirect: "manual", signal: AbortSignal.timeout(4000) }); who = r.ok ? (await r.json()).person : null; } catch { /* then Superset asks */ }
    location.replace(who && /^[A-Za-z0-9_-]+$/.test(who.tenant ?? "") && !/^\/superset\/(login|logout|oauth-authorized)(\/|$)/.test(path) ? "/superset/login/" + who.tenant + "?next=" + encodeURIComponent(to) : to);
  };
  const on = () => {
    clear(); document.cookie = `${MARK}=1; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; $("acts").replaceChildren();
    if (document.cookie.split(/;\s*/).includes(MARK + "=1")) return go();
    $("head").textContent = "This browser refuses cookies"; $("say").textContent = "Superset needs them to know who you are. Allow cookies for this site, then try again."; act("Try again", () => location.reload(), true); act("Go to Campaign reports", "/");
  };
  if (!has()) return on();
  $("head").textContent = "Unfinished work in this browser"; $("say").textContent = "Campaign reports kept unfinished work here from before. Decide about it first, because Superset shares this address and must not see it.";
  act("Look at it in Campaign reports", "/", true); act("Delete it and go on to Superset", on);
})();
