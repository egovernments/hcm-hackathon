// Connects the Close-the-day screen to the service. Loaded only when the page is served by the service;
// opened as a plain file the screen stays a mock. Today's decisions, plan changes, the second run and the
// plan confirmation are written through the API and restored on reload. Figures on screen are still the mock's.
/* global S, draw, log */
(() => {
  const DAY = 2, base = '/api/days/' + DAY;
  const KEY = {r1: 'nothing_received:T6', r2: 'missed_children:Village 12', r3: 'coverage_below_plan:T4', r4: 'outside_assigned_area:Village 9',
    r5: 'refusals:Village 7', r6: 'stock_count_gap:Sub-centre North', r7: 'another_team_here:Village 3', r8: 'will_not_finish:Campaign', r9: 'person_no_data:D-21'};
  const SENSITIVE = {r4: 2}; // suggest excluding from payment: the supervisor must confirm
  let connected = false, last = null, queue = Promise.resolve(), failed = '';

  const chip = document.createElement('div');
  chip.id = 'sps-chip';
  chip.setAttribute('role', 'status');
  chip.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:50;font:500 12px/1.3 "DM Sans",system-ui,sans-serif;padding:5px 10px;border-radius:999px;' +
    'background:#fff;border:1px solid #c9cfe3;color:#1A2550;box-shadow:0 1px 4px rgba(26,37,80,.15);max-width:70vw';
  const say = (text, bad) => { chip.textContent = text; chip.style.borderColor = bad ? '#b3261e' : '#c9cfe3'; chip.style.color = bad ? '#b3261e' : '#1A2550'; };

  async function call(method, path, body) {
    const r = await fetch(path, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('The service answered ' + r.status));
    return data;
  }
  const snap = () => JSON.parse(JSON.stringify({dec: S.dec, rm: S.rm, adj: S.adj, mv: S.mv, refreshed: !!S.refreshed, confirmed: !!S.confirmed}));
  const planOf = (s) => JSON.stringify([s.adj, s.mv]);

  async function push(prev, cur) {
    if (cur.refreshed && !prev.refreshed) await call('POST', base + '/runs', {include_late: true});
    for (const id of Object.keys(KEY)) {
      const a = cur.dec[id], b = prev.dec[id];
      if (a === b && (cur.rm[id] || '') === (prev.rm[id] || '')) continue;
      if (a === undefined) { if (b !== undefined) await call('DELETE', base + '/decisions?key=' + encodeURIComponent(KEY[id])); }
      else await call('POST', base + '/decisions', {key: KEY[id], action: a, note: cur.rm[id] || '', confirmed: SENSITIVE[id] === a});
    }
    if (planOf(cur) !== planOf(prev)) {
      const adjust = Object.fromEntries(Object.entries(cur.adj).filter(([, n]) => n));
      await call('PUT', base + '/plan', {adjust, moves: cur.mv});
    }
    if (cur.confirmed && !prev.confirmed) {
      const d = await call('POST', base + '/plan/confirm', {});
      return 'Plan stored by the service as version ' + d.plan.versions[d.plan.versions.length - 1].version;
    }
    return 'Saved to the service';
  }

  function sync() {
    if (!connected || S.day !== DAY) return;
    for (const [id, act] of Object.entries(SENSITIVE)) {
      if (S.dec[id] === act && last.dec[id] !== act &&
          !window.confirm('This suggests excluding records from payment. It affects a person\'s pay. Confirm?')) {
        delete S.dec[id];
        log('Payment exclusion not confirmed · left open');
      }
    }
    const prev = last, cur = snap();
    last = cur;
    queue = queue.then(() => push(prev, cur)).then((text) => { if (!failed) say(text); },
      (e) => { failed = e.message; say('Not stored by the service: ' + e.message, true); });
  }

  async function load() {
    try {
      if (new URLSearchParams(location.search).get('reset') === '1') await call('POST', base + '/reset', {});
      const d = await call('GET', base);
      if (S.day === DAY) {
        let n = 0;
        for (const [id, key] of Object.entries(KEY)) {
          const rec = d.recommendations.find((r) => r.key === key);
          if (rec && rec.decision) { S.dec[id] = rec.decision.action; if (rec.decision.note) S.rm[id] = rec.decision.note; n++; }
        }
        S.refreshed = S.refreshed || d.run.include_late;
        if (Object.keys(d.plan.changes.adjust).length || d.plan.changes.moves.length) { S.adj = d.plan.changes.adjust; S.mv = d.plan.changes.moves; }
        if (d.plan.confirmed) S.confirmed = true;
        if (n) log('Restored ' + n + ' decisions stored by the service');
        last = snap();
        connected = true;
        draw();
        say('Connected to the service · ' + d.source + ' data · run ' + d.run.number);
      }
    } catch (e) {
      say('Mock only: the service is not reachable');
    }
  }

  document.body.appendChild(chip);
  window.SPS = {sync};
  load();
})();
