// Connects the Close-the-day screen to the service. Loaded only when the page is served by the service;
// opened as a plain file the screen stays a mock.
// On sample data: today's decisions, plan changes, the second run and the plan confirmation are written through
// the API and restored on reload; the figures on screen are the mock's, which the sample data matches.
// On real data: the teams, figures, risks, actions and summaries of Close the day and Day summary come from the API.
// Today so far reads the API where the data source has it. Campaign summary is not on the API yet and is switched off.
// /?reset=1 starts today again: always on sample data, on real data only when the service was started with DEMO_RESET=1.
/* global S, T, R, TD, RD, TO, LIVE, fmt, TODAY:writable, DAYS:writable, RX:writable, draw, log, esc, gbl, ic */
(() => {
  let DAY = 2, base = '/api/days/2', real = false;
  let KEY = {r1: 'nothing_received:T6', r2: 'missed_children:Village 12', r3: 'coverage_below_plan:T4', r4: 'outside_assigned_area:Village 9',
    r5: 'refusals:Village 7', r6: 'stock_count_gap:Sub-centre North', r7: 'another_team_here:Village 3', r8: 'will_not_finish:Campaign', r9: 'person_no_data:D-21'};
  let SENSITIVE = {r4: 2}; // an action that affects a person's pay: the supervisor must confirm
  let connected = false, last = null, queue = Promise.resolve(), failed = '';
  const views = {}, sums = {};
  let liveOn = false, resetNote = '';

  const chip = document.createElement('div');
  chip.id = 'sps-chip';
  chip.setAttribute('role', 'status');
  chip.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:50;font:500 12px/1.3 "DM Sans",system-ui,sans-serif;padding:5px 10px;border-radius:999px;' +
    'background:#fff;border:1px solid #c9cfe3;color:#1A2550;box-shadow:0 1px 4px rgba(26,37,80,.15);max-width:70vw';
  const say = (text, bad) => { chip.textContent = text; chip.style.borderColor = bad ? '#b3261e' : '#c9cfe3'; chip.style.color = bad ? '#b3261e' : '#1A2550'; };

  // The screen may be served under a prefix (behind the HCM Console's address), so every call is made relative to the page.
  const ROOT = location.pathname.replace(/[^/]*$/, ''), EMBED = new URLSearchParams(location.search).has('embed');
  async function call(method, path, body) {
    const r = await fetch(ROOT + path.replace(/^\//, ''), {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('The service answered ' + r.status));
    return data;
  }
  const snap = () => JSON.parse(JSON.stringify({dec: S.dec, rm: S.rm, adj: S.adj, mv: S.mv, refreshed: !!S.refreshed, confirmed: !!S.confirmed}));
  const planOf = (s) => JSON.stringify([s.adj, s.mv]);
  const clock = (iso) => new Date(iso).toTimeString().slice(0, 5);

  // ---- real data: the API's day view becomes the screen's teams, risks and state ----
  const SEV = {critical: 'crit', high: 'high', medium: 'med'};
  const UP = {district_supervisor: 'District supervisor', campaign_manager: 'Campaign manager'};
  const signed = (n) => (n > 0 ? '+' : '−') + Math.abs(n);
  const toTeam = (t) => ({id: t.id, n: esc(t.name), done: t.done, late: t.late_done, sync: t.sync, last: esc(t.last || 'no data'), plan: t.planned, cap: t.capacity});

  function toRec(r, names) {
    const acts = r.actions.map((a) => {
      const x = {l: esc(a.label)};
      if (a.check_by) x.wait = esc(a.check_by);
      if (a.fx) x.fx = a.fx;
      if (a.cap) x.cap = a.cap;
      if (a.effect === 'request_extra_day') x.extra = 1;
      if (a.tell_team && a.team) x.tell = {[a.team]: esc(a.tell_team)};
      if (a.up) { x.up = esc(r.name + ' · ' + r.place); x.upTo = UP[a.up] || 'District supervisor'; }
      if (r.rule_id === 'nothing_received' && a.tell_team && a.team) x.notify = a.team;
      if (a.sensitive) x.sensitive = true;
      x.note = a.sensitive ? 'needs your confirmation'
        : a.fx ? Object.entries(a.fx).map(([k, n]) => (names[k] || k) + ' ' + signed(n)).join(', ')
          : a.cap ? Object.entries(a.cap).map(([k, n]) => (names[k] || k) + ' capacity +' + n + ' a day').join(', ')
            : x.extra ? 'needs campaign manager approval' : 'no change to targets';
      return x;
    });
    return {id: r.key, key: r.key, rule: r.rule_id, sev: SEV[r.severity] || 'med', place: esc(r.place), issue: esc(r.name),
      tag: esc(r.history ? r.history.label : 'New today'), what: esc(r.what), ev: r.evidence.map((e) => [esc(e.value), esc(e.label)]),
      risk: esc(r.risk), rec: 'Suggested first step: ' + acts[0].l.charAt(0).toLowerCase() + acts[0].l.slice(1) + '.', acts};
  }

  function stateOf(v, recs) {
    const dec = {}, rm = {};
    v.recommendations.forEach((r) => { if (r.decision && r.rule_id !== 'own') { dec[r.key] = r.decision.action; if (r.decision.note) rm[r.key] = r.decision.note; } });
    const n = v.plan.versions.length;
    return {own: [], ownTo: 'up1', ownText: '', step: v.editable ? 0 : 1, open: null, dec, rm, refreshed: v.run.include_late, notified: [],
      confirmed: v.plan.confirmed, adj: v.plan.changes.adjust, mv: v.plan.changes.moves, ver: n + (v.plan.confirmed ? 0 : 1), tried: {},
      log: [[clock(v.run.at), 'Daily run ' + v.run.number + ' · ' + recs.length + ' risks generated · rules v' + v.run.rules_version]]};
  }

  function take(d, v) { // one day's view into the screen's per-day tables
    views[d] = v;
    const names = Object.fromEntries(v.teams.map((t) => [t.id, esc(t.name)]));
    Object.assign(TO, names);
    TD[d] = v.teams.map(toTeam);
    RD[d] = v.recommendations.filter((r) => r.rule_id !== 'own').map((r) => toRec(r, names));
    return stateOf(v, RD[d]);
  }

  function takeLive(d, v) { // Today so far: one day's figures in the shape the screen draws
    const by = (f) => Object.fromEntries(v.teams.map((t) => [t.id, f(t)]));
    LIVE[d] = {before: v.done_before, so: by((t) => t.so_far), last: by((t) => esc(t.last)), off: v.teams.filter((t) => t.silent).map((t) => t.id),
      offU: v.teams.filter((t) => !t.silent).flatMap((t) => t.people.filter((p) => p.silent).map((p) => p.code)),
      people: by((t) => t.people.map((p) => ({c: esc(p.code), so: p.so_far, off: p.silent, days: p.days_silent}))),
      at: esc(v.as_of), share: v.day_share, hp: v.hours_passed, hl: v.hours_left};
  }

  function show(d) { // put a day's tables and state on screen
    T.splice(0, T.length, ...TD[d]);
    R.splice(0, R.length, ...RD[d]);
    Object.assign(S, S.days[d]);
    S.day = d;
  }

  function keysOf() {
    KEY = Object.fromEntries(RD[DAY].map((r) => [r.id, r.key]));
    SENSITIVE = {};
    RD[DAY].forEach((r) => r.acts.forEach((a, i) => { if (a.sensitive) SENSITIVE[r.id] = i; }));
  }

  async function loadReal(health) {
    DAY = health.today;
    base = '/api/days/' + DAY;
    const days = health.days.filter((d) => d <= DAY);
    S.days = {};
    if (new URLSearchParams(location.search).get('reset') === '1') {
      try { await call('POST', base + '/reset', {}); resetNote = ' · day started again'; } catch (e) { resetNote = ' · not reset: ' + e.message; }
    }
    liveOn = true;
    for (const d of days) {
      say('Reading Day ' + d + ' from the service…');
      S.days[d] = take(d, await call('GET', '/api/days/' + d));
      sums[d] = await call('GET', '/api/days/' + d + '/summary');
      try { if (liveOn) takeLive(d, await call('GET', '/api/days/' + d + '/live')); } catch (e) { liveOn = false; }
    }
    const v = views[DAY];
    TODAY = DAY;
    DAYS = v.total_days || health.days.length;
    RX = {
      get runinfo() { const w = views[S.day]; return 'Run ' + w.run.number + ' · ' + clock(w.run.at) + ' · Rules v' + w.run.rules_version; },
      versus(pct) { // today's share of the target against the day before
        const w = views[S.day - 1];
        if (!w) return '<span class="small">First day, nothing to compare with</span>';
        const was = Math.round(w.teams.reduce((a, t) => a + t.done, 0) / w.teams.reduce((a, t) => a + t.planned, 0) * 100), diff = pct - was;
        return '<span class="' + (diff >= 0 ? 'kd' : 'small') + '">' + (diff ? Math.abs(diff) + ' points ' + (diff > 0 ? 'up' : 'down') + ' on' : 'Same as') + ' Day ' + (S.day - 1) + '</span>';
      },
      finish(tot) { // the same sum as the service's will-not-finish rule
        const pace = ((views[S.day].done_before || 0) + tot) / S.day;
        return pace > 0 ? Math.ceil(T.reduce((a, t) => a + t.plan, 0) * DAYS / pace) : '?';
      },
      liveStrip(L, day, camp) {
        const n = T.reduce((a, t) => a + (L.people[t.id] || []).length, 0), head = fmt(camp) + ' children · ' + DAYS + ' days · ' + T.length + ' teams · ' + n + ' people seen so far';
        return S.day === 1 ? '<b>Starting plan.</b> ' + head + '. First day: there is nothing earlier to compare with.'
          : '<b>Before today.</b> ' + fmt(L.before) + ' of ' + fmt(day * (S.day - 1)) + ' children planned (' + Math.round(L.before / (day * (S.day - 1)) * 100) + '%). ' +
            fmt(Math.max(0, day * (S.day - 1) - L.before)) + ' were not reached and sit in the remaining days.';
      },
      targetNote: 'Each team\'s campaign target, spread evenly over ' + DAYS + ' days',
      quiet() {
        const q = R.filter((r) => r.rule === 'person_no_data'), miss = views[S.day].not_read || [];
        return (q.length ? '<div class="pb"><div class="warn" style="background:var(--serious-soft);border-left-color:var(--serious)">' + ic('alert') +
          '<span class="grow"><b>' + (q.length === 1 ? '1 person has' : q.length + ' people have') + ' sent no data while the team synced.</b> ' +
          q.map((r) => r.place).join(', ') + '</span><button class="btn" data-go="2">' + ic('phone') + 'Contact options</button></div></div>' : '') +
          (miss.length ? '<div class="pb"><span class="small">Not checked on this data: ' + miss.map(esc).join(' ') + '</span></div>' : '');
      },
      wellBadly(d) {
        const s = sums[d], rows = (a) => (a.length ? a : ['Nothing to list.']).map((x) => [esc(x), '']);
        return gbl('g', 'What went well', rows(s.went_well)) + gbl('b', 'What went badly', rows(s.went_badly));
      },
    };
    keysOf();
    show(DAY);
    if (S.view === 'end' || (S.view === 'live' && !liveOn)) S.view = 'close';
    document.getElementById('days').innerHTML = days.map((d) => '<button data-d="' + d + '">Day ' + d + '</button>').join('');
    const label = document.querySelector('#daywrap .small');
    if (label) label.textContent = 'Day';
    document.querySelectorAll('#views button').forEach((b) => {
      if ((b.dataset.v === 'live' && !liveOn) || b.dataset.v === 'end') { b.disabled = true; b.style.opacity = '.45'; b.title = 'Not on real data yet'; }
    });
    const note = document.querySelector('.note'), lede = document.querySelector('.lede');
    if (note) note.textContent = 'Web console: real campaign data, counts only · the phone screens below are still a mock';
    if (lede) lede.textContent = (liveOn ? 'Today so far, Close the day and Day summary read the service.' : 'Close the day and Day summary read the service. Today so far is not on this data source.') + ' Campaign summary is not on real data yet.';
    const crumb = document.querySelector('.crumb');
    if (crumb) crumb.innerHTML = 'HCM Console › ' + esc(v.campaign || 'Campaign') + ' › <b id="crumbday"></b>';
    last = snap();
    connected = true;
    draw();
    say('Connected to the service · ' + v.source + ' data · Day ' + DAY + ' · run ' + v.run.number + resetNote);
  }

  async function push(prev, cur) {
    if (cur.refreshed && !prev.refreshed) {
      const v = await call('POST', base + '/runs', {include_late: true});
      if (real) { // a new run can change the figures and the risks: take the service's result as it is
        const was = {step: S.step, view: S.view, log: S.log, notified: S.notified};
        S.days[DAY] = Object.assign(take(DAY, v), was);
        sums[DAY] = await call('GET', base + '/summary');
        keysOf();
        show(DAY);
        last = snap();
        draw();
        return 'Run ' + v.run.number + ' stored · ' + R.length + ' risks';
      }
    }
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
    let text = 'Saved to the service';
    if (cur.confirmed && !prev.confirmed) {
      const d = await call('POST', base + '/plan/confirm', {});
      text = 'Plan stored by the service as version ' + d.plan.versions[d.plan.versions.length - 1].version;
    }
    if (real) sums[DAY] = await call('GET', base + '/summary');
    return text;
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

  async function loadSample() {
    if (new URLSearchParams(location.search).get('reset') === '1') await call('POST', base + '/reset', {});
    const d = await call('GET', base);
    if (S.day !== DAY) return;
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

  // ---- sign-in with an HCM account: the service asks HCM to check the login and keeps neither name nor password ----
  const el = (tag, props, ...kids) => { const x = Object.assign(document.createElement(tag), props); kids.forEach((k) => x.append(k)); return x; };
  let session = null;

  function showWho() {
    const avatar = document.querySelector('.avatar');
    let box = document.getElementById('sps-who');
    if (!box) { box = el('span', {id: 'sps-who'}); box.style.cssText = 'display:inline-flex;gap:8px;align-items:center;font-size:12.5px'; if (avatar) avatar.before(box); }
    box.textContent = '';
    if (!session || !session.available) return;
    if (EMBED) return; // inside the HCM Console the console shows who is signed in
    if (session.signed_in) {
      if (avatar) { avatar.textContent = session.name.charAt(0).toUpperCase(); avatar.title = session.name; }
      box.append(el('span', {textContent: session.name}), el('button', {className: 'btn', textContent: 'Sign out', onclick: async () => { await call('DELETE', '/api/session'); location.reload(); }}));
    } else {
      box.append(el('button', {className: 'btn', textContent: 'Sign in with HCM', onclick: () => askSignIn().then(() => location.reload(), () => {})}));
    }
  }

  function askSignIn() { // resolves once signed in; rejects if the box is closed
    return new Promise((resolve, reject) => {
      const name = el('input', {type: 'text', autocomplete: 'username', required: true}), pass = el('input', {type: 'password', autocomplete: 'current-password', required: true});
      const msg = el('div', {role: 'alert'}), go = el('button', {className: 'btn pri', type: 'submit', textContent: 'Sign in'});
      const lab = (text, input) => { const l = el('label', {}, el('span', {textContent: text}), input); l.style.cssText = 'display:grid;gap:4px;font-size:13px;font-weight:500'; input.style.cssText = 'padding:9px 10px;border:1px solid #c9cfe3;border-radius:8px;font:inherit'; return l; };
      const close = el('button', {className: 'btn', type: 'button', textContent: session.required ? 'Back to HCM Console' : 'Cancel'});
      const form = el('form', {}, el('h3', {textContent: 'Sign in with your HCM account'}),
        el('span', {className: 'small', textContent: 'Use the same user name and password as in the HCM Console. They are sent to HCM to be checked and are not kept here.'}),
        lab('HCM user name', name), lab('Password', pass), msg, el('div', {className: 'row'}, go, close));
      form.style.cssText = 'display:grid;gap:12px;background:#fff;color:#1A2550;padding:24px;border-radius:14px;width:min(380px,92vw);box-shadow:0 12px 40px rgba(26,37,80,.3)';
      msg.style.cssText = 'color:#b3261e;font-size:13px;min-height:18px';
      const shade = el('div', {id: 'sps-signin'}, form);
      shade.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(26,37,80,.55);display:grid;place-items:center';
      shade.setAttribute('role', 'dialog'); shade.setAttribute('aria-modal', 'true'); shade.setAttribute('aria-label', 'Sign in with your HCM account');
      close.onclick = () => { if (session.required && session.hcm_console) { location.href = session.hcm_console; return; } shade.remove(); reject(new Error('closed')); };
      form.onsubmit = async (e) => {
        e.preventDefault(); go.disabled = true; msg.textContent = '';
        try { session = await call('POST', '/api/session', {username: name.value, password: pass.value}); pass.value = ''; shade.remove(); resolve(); }
        catch (err) { pass.value = ''; msg.textContent = err.message; go.disabled = false; pass.focus(); }
      };
      document.body.append(shade); name.focus();
    });
  }

  function linkToHcm() {
    const crumb = document.querySelector('.crumb');
    if (!crumb || !session || !session.hcm_console || crumb.querySelector('a')) return;
    const node = [...crumb.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes('HCM Console'));
    if (!node) return;
    const rest = node.textContent.split('HCM Console');
    const a = el('a', {href: session.hcm_console, textContent: 'HCM Console', title: 'Back to the HCM Console'}); a.style.cssText = 'color:inherit;text-decoration:underline';
    node.replaceWith(rest[0], a, rest.slice(1).join('HCM Console'));
  }

  async function load() {
    let health;
    try {
      health = await call('GET', '/health');
      session = await call('GET', '/api/session').catch(() => null);
    } catch (e) {
      return say('Mock only: the service is not reachable');
    }
    if (session && session.available && !session.signed_in) { // same address as the HCM Console: use the login it already has
      const held = (localStorage.getItem('Employee.token') || localStorage.getItem('token') || '').replace(/^"|"$/g, '');
      let who = '';
      try { const info = JSON.parse(localStorage.getItem('Employee.user-info') || '{}'); who = (info.value || info).uuid || ''; } catch (e) { who = ''; }
      if (held && who) session = await call('POST', '/api/session', {token: held, user: who}).catch(() => session);
    }
    if (session && session.required && !session.signed_in) {
      say('Sign in with your HCM account to see the campaign');
      if (EMBED) return say('Sign in to the HCM Console first, then open this page again', true);
      await askSignIn();
    }
    showWho();
    real = health.data_source !== 'sample';
    try {
      await (real ? loadReal(health) : loadSample());
    } catch (e) {
      say(real ? 'The service could not read the data: ' + e.message : 'Mock only: the service is not reachable', real);
    }
    linkToHcm();
  }

  document.body.appendChild(chip);
  window.SPS = {sync};
  load();
})();
