// Keeps an open page in step with the service. The service gives a stamp that changes whenever something is stored
// (a decision, a plan, a rule, a notice, a reset) or the service is started again. The page asks for it every 15 seconds
// and when its tab is looked at again; when the stamp is no longer the one it knows, it reads everything again and
// comes back to the same day, view and place. It waits while you are typing or while your own change is being stored.
(() => {
  if (!location.protocol.startsWith('http')) return;
  const q = new URLSearchParams(location.search);
  if (navigator.webdriver && q.get('fresh') !== '1') return; // a scripted browser keeps the page still unless it asks
  const ROOT = location.pathname.replace(/[^/]*$/, ''), KEEP = 'sps-keep';
  let known = null, hiddenAt = 0, writing = 0;
  const read = () => fetch(ROOT + 'api/stamp', {cache: 'no-store'}).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? j.started + ':' + j.changed : null)).catch(() => null);
  const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/checkbox|radio|button|submit/.test(a.type) && !!a.value; };
  const refresh = () => {
    try { // the supervisor screen comes back to where it was
      const at = typeof S === 'undefined' ? {} : {view: S.view, step: S.step, day: S.day}; // eslint-disable-line no-undef
      sessionStorage.setItem(KEEP, JSON.stringify(Object.assign(at, {at: Date.now(), path: location.pathname + location.search, y: window.scrollY})));
    } catch (e) { /* storage switched off: the page opens at its start */ }
    location.reload();
  };
  window.spsRefresh = refresh;
  // The page's own changes move the stamp too: take the new one as known, so only somebody else's change reloads.
  const raw = window.fetch;
  window.fetch = function (url, opts) {
    const write = opts && opts.method && opts.method !== 'GET';
    const p = raw.apply(this, arguments);
    if (write) { writing++; p.catch(() => null).then(() => new Promise((r) => setTimeout(r, 400))).then(read).then((s) => { if (s) known = s; writing--; }); }
    return p;
  };
  const tick = async () => {
    if (document.hidden) return;
    const s = await read();
    if (!s) return;
    if (known === null) { known = s; return; }
    if (s !== known && !writing && !typing()) refresh();
  };
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    // away for a minute or more: records may have arrived that no stamp knows about, so read again in any case
    if (hiddenAt && Date.now() - hiddenAt > 60000 && !typing() && !writing) return refresh();
    tick();
  });
})();
