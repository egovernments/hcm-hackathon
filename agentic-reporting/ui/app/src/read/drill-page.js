// Look closer: a click on the main figure, a place's bar or a map area opens <drill-down> (ui/shared/drill.js) beside the report.
// Without this script, and with Ctrl, Cmd or the middle button, those are ordinary links to the place's own page. Partners have no panel.
(() => {
  const at0 = document.querySelector("[data-drill]"); if (!at0) return; const base = at0.dataset.drill, start = JSON.parse(at0.dataset.at); let el, from;
  const page = (at) => base + (at.length ? "?place=" + at.map(encodeURIComponent).join("/") : ""), plus = (at, k) => page(at) + (at.length ? "&" : "?") + k;
  async function open(at, b) {
    from = b;
    try { await import("/shared/drill.js"); } catch { location.href = page(at); return; }
    if (!el) {
      el = document.createElement("drill-down"); if (document.querySelector("[data-ask]")) el.setAttribute("asks", ""); document.body.append(el); el.link = page;
      el.ask = async ({ view, at }) => { let r, d; try { r = await fetch(plus(at, "drill=" + view), { headers: { accept: "application/json" } }); d = await r.json(); } catch { throw new Error("We could not reach the server. Check the connection, then try again."); } if (!r.ok) throw new Error(d.error || "This could not be read."); return d; };
      el.addEventListener("drill-close", () => { document.documentElement.classList.remove("rd-drilling"); from?.focus({ preventScroll: true }); });
      el.addEventListener("drill-ask", ask);
    }
    document.documentElement.classList.add("rd-drilling"); el.open(at);
  }
  // The app's own chat, about this place, with the question filled in. It loads only now.
  async function ask(e) {
    const box = document.querySelector("[data-ask]"); if (!box) return;
    try { const [r] = await Promise.all([fetch(plus(e.detail.at, "ask"), { headers: { accept: "application/json" } }), import(box.dataset.script)]); if (!r.ok) throw 0; const d = await r.json(); el.close(); dispatchEvent(new CustomEvent("cr-ask", { detail: { ...d, from, ask: e.detail.question } })); }
    catch { const s = box.querySelector("[role=status]"); if (s) s.textContent = "The chat could not be opened. The report is complete without it."; el.close(); }
  }
  const b = document.createElement("button"); b.type = "button"; b.className = "rd-button rd-closer"; b.onclick = () => open(start, b);
  const figure = document.querySelector(".rb-answer .rd-lead, .rd-verdict"); b.textContent = figure ? "Look closer at this figure" : "Look closer"; (figure ?? document.querySelector("[data-closer]"))?.after(b);
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest(".rd-bars a[href], .rd-area a"); if (!a) return; const u = new URL(a.getAttribute("href") ?? a.href?.baseVal ?? "", location.href); if (u.pathname !== base || !u.searchParams.get("place")) return;
    e.preventDefault(); open(u.searchParams.get("place").split("/"), a);
  });
})();
