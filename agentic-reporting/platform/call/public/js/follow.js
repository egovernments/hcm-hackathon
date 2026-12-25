// What is new on the server, by one question after the other. Each answer is complete, so it gets through proxies that hold an event stream back.
// The server keeps a question until there is something new. So nothing here depends on the browser's clocks, which run slowly in a covered tab.
/** data(now): something new, or the same after a break. lost(): no answer, it is asked again. gone(status): refused for good, for example 401 when the sign-in has ended. -> { close() } */
export function follow(path, { data, lost = () => {}, gone = () => {} }) {
  let over = false, known = "", asking = null, wake = () => {};
  const back = () => { if (!document.hidden) wake(); }; document.addEventListener("visibilitychange", back); addEventListener("online", back);
  const close = () => { over = true; asking?.abort(); wake(); document.removeEventListener("visibilitychange", back); removeEventListener("online", back); };
  (async () => {
    while (!over) {
      let r = null, got = null; asking = new AbortController(); const late = setTimeout(() => asking.abort(), 20_000);
      try { r = await fetch(`${path}?known=${known}`, { cache: "no-store", signal: asking.signal }); if (r.ok) got = await r.json(); } catch { r = null; } finally { clearTimeout(late); }
      if (over) return;
      if (r && [401, 403, 404].includes(r.status)) { close(); return gone(r.status); }
      if (got?.seen) { known = got.seen; try { data(got.now); } catch (e) { reportError(e); } continue; }
      known = ""; lost(); await new Promise((go) => { wake = go; setTimeout(go, 1000); });
    }
  })();
  return { close };
}
