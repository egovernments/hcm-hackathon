// Small comforts; the page reads fine without them.
(() => {
  const get = () => { try { return JSON.parse(localStorage.getItem("cr.person")); } catch { return null; } }, set = (v) => { try { localStorage.setItem("cr.person", JSON.stringify(v)); } catch {} };
  const u = new URL(location.href), as = u.searchParams.has("as");
  // The editor remembers who you are in this browser, the server in a cookie. Keep them the same person.
  if (ME && as) { set(ME); u.searchParams.delete("as"); history.replaceState(null, "", u); }
  else if (ME) { const was = get(); if (was && was !== ME && /^[\w-]{1,40}$/.test(was) && !sessionStorage.getItem("cr.tried." + was)) { sessionStorage.setItem("cr.tried." + was, "1"); document.cookie = "cr_as=" + was + ";path=/;max-age=31536000;samesite=lax"; location.reload(); return; } if (!was) set(ME); }
  // The app can be in French, these pages can't yet: say so.
  try { if (JSON.parse(localStorage.getItem("cr.lang")) === "fr") document.querySelector("[data-fr]").hidden = false; } catch {}
  addEventListener("beforeprint", () => document.querySelectorAll("main details:not(.rd-get)").forEach((d) => (d.open = true)));
  // A draft still in this browser: hand it to the server, which answers with its own reading page.
  const f = document.querySelector("[data-draft]");
  if (f) { let d; try { const all = JSON.parse(localStorage.getItem("cr.drafts")) || {}, id = new URLSearchParams(location.search).get("id") || Object.keys(all).sort((a, b) => all[b].at.localeCompare(all[a].at))[0]; d = all[id]; f.id_.value = id; } catch {} if (d) { f.spec.value = JSON.stringify(d.spec); f.submit(); } else document.querySelector("[data-none]").hidden = false; }
  // Ask about this report. Nothing of the chat is loaded before a tap.
  const ask = document.querySelector("[data-ask]");
  if (ask) { ask.hidden = false; const word = ask.querySelector("[role=status]"); let tries = 0, going = false;
    const chips = document.querySelector("[data-chips]"); if (chips) chips.hidden = false;
    const tap = async (e) => { const b = e.target.closest("button"); if (!b || going) return; going = true; word.textContent = "Opening the chat…";
      try { const src = ask.dataset.script + (tries ? "?again=" + tries : ""), [r] = await Promise.all([fetch(ask.dataset.ask, { headers: { accept: "application/json" } }), import(src)]); if (!r.ok) throw 0; const d = await r.json(); word.textContent = ""; dispatchEvent(new CustomEvent("cr-ask", { detail: { ...d, from: b, ask: b.dataset.q } })); }
      catch { tries++; word.textContent = "The chat could not be opened. The report is complete without it. Tap again to retry."; } going = false; };
    ask.onclick = tap; if (chips) chips.onclick = tap; }
  // A file is made on the server while the person reads, and found again if they open another place meanwhile.
  const box = document.querySelector("[data-file]"); if (!box) return; const [say, bar, end] = box.children, KEY = "cr.file";
  const mem = (v) => { try { if (v === undefined) return JSON.parse(sessionStorage.getItem(KEY)); v ? sessionStorage.setItem(KEY, JSON.stringify(v)) : sessionStorage.removeItem(KEY); } catch {} };
  const act = (t, f) => { const b = document.createElement("button"); b.type = "button"; b.className = "rd-button"; b.textContent = t; b.onclick = f; end.append(b); return b; };
  const show = (t, busy) => { box.hidden = false; if (say.textContent !== t) say.textContent = t; bar.hidden = !busy; end.replaceChildren(); };
  const hide = () => { mem(null); box.hidden = true; };
  let turn = 0;
  const fail = (j, t) => { mem(null); show(t || `The ${j.label} file could not be made. Your report is safe.`); act("Try again", () => start(j)); act("Close", hide); };
  async function start(j) {
    const me = ++turn; show(`Making the ${j.label} file. You can keep reading.`, true); act("Cancel", () => { turn++; hide(); });
    try { const r = await fetch(j.url, { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ format: j.format }) }), d = await r.json(); if (me !== turn) return; if (!r.ok) return fail(j, d.error); j = { ...j, job: d.job, at: Date.now() }; mem(j); follow(j, me); }
    catch { if (me === turn) fail(j, "We could not reach the server. Check the connection, then try again."); }
  }
  async function follow(j, me, missed = 0) {
    if (me !== turn) return; const secs = (Date.now() - j.at) / 1000, slow = secs > 40 ? " This one is slow, but it is still being made." : secs > 12 ? " This can take half a minute." : "";
    show(`Making the ${j.label} file. You can keep reading.${slow}`, true); act("Cancel", () => { turn++; hide(); });
    let d; try { const r = await fetch("/r/files/" + j.job); if (me !== turn) return; d = await r.json(); if (!r.ok) return fail(j, d.error); missed = 0; } catch { if (++missed > 8) return fail(j, "We lost the connection. Try again."); }
    if (d?.error) return fail(j, d.error);
    if (!d?.name) return setTimeout(follow, 1500, j, me, missed);
    mem(null); show(`Your ${j.label} file is ready: ${d.name}, ${d.size}.${d.left ? ` ${d.left} part${d.left > 1 ? "s are" : " is"} left out for your role.` : ""}`);
    const a = document.createElement("a"); a.href = "/r/files/" + j.job + "?save"; a.download = d.name; a.className = "rd-button"; a.textContent = "Save it again"; end.append(a); act("Close", hide); a.click();
  }
  const form = document.querySelector("[data-files]");
  if (form) form.onsubmit = (e) => { const b = e.submitter; if (!b) return; e.preventDefault(); form.parentElement.open = false; form.parentElement.firstElementChild.focus(); start({ url: form.getAttribute("action"), format: b.value, label: b.dataset.label }); };
  const was = mem(); if (was?.job) follow(was, ++turn);
})();
