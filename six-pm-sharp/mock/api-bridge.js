// Connects the Close-the-day screen to the service. Loaded only when the page is served by the service;
// opened as a plain file the screen stays a mock.
// On sample data: today's decisions, plan changes, the second run and the plan confirmation are written through
// the API and restored on reload; the figures on screen are the mock's, which the sample data matches.
// On real data: the teams, figures, risks, actions and summaries of Close the day and Day summary come from the API.
// Today so far reads the API where the data source has it. Campaign summary shows the campaign so far from the service's stored runs.
// /?reset=1 starts today again: always on sample data, on real data only when the service was started with DEMO_RESET=1.
/* global S, T, R, TD, RD, TO, LIVE, fmt, TODAY:writable, DAYS:writable, RX:writable, draw, log, esc, gbl, ic */
(() => {
  let DAY = 2, base = '/api/days/2', real = false;
  let KEY = {r1: 'nothing_received:T6', r2: 'missed_children:Village 12', r3: 'coverage_below_plan:T4', r4: 'outside_assigned_area:Village 9',
    r5: 'refusals:Village 7', r6: 'stock_count_gap:Sub-centre North', r7: 'another_team_here:Village 3', r8: 'will_not_finish:Campaign', r9: 'person_no_data:D-21'};
  let SENSITIVE = {r4: 2}; // an action that affects a person's pay: the supervisor must confirm
  let connected = false, last = null, queue = Promise.resolve(), failed = '';
  const views = {}, sums = {};
  let liveOn = false, resetNote = '', camp = null, campAt = 0;

  const chip = document.createElement('div');
  chip.id = 'sps-chip';
  chip.setAttribute('role', 'status');
  chip.title = 'Click to read the figures again';
  chip.onclick = () => { if (window.spsRefresh) window.spsRefresh(); };
  chip.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:50;font:500 12px/1.3 "DM Sans",system-ui,sans-serif;padding:5px 10px;border-radius:999px;' +
    'background:#fff;border:1px solid #c9cfe3;color:#1A2550;box-shadow:0 1px 4px rgba(26,37,80,.15);max-width:70vw;cursor:pointer';
  const say = (text, bad) => { chip.textContent = text; chip.style.borderColor = bad ? '#b3261e' : '#c9cfe3'; chip.style.color = bad ? '#b3261e' : '#1A2550'; };

  // The screen may be served under a prefix (behind the HCM Console's address), so every call is made relative to the page.
  const ROOT = location.pathname.replace(/[^/]*$/, ''), EMBED = new URLSearchParams(location.search).has('embed');
  // ?c=<key> opens another campaign than the main one: its days, summaries and rules are under /api/c/<key>/.
  const CAMP = (new URLSearchParams(location.search).get('c') || '').replace(/[^a-z0-9-]/g, '');
  const of = (path) => CAMP ? path.replace(/^\/api\/(days|campaign\/|rules\/config)/, '/api/c/' + CAMP + '/$1') : path;
  document.addEventListener('DOMContentLoaded', () => { const a = document.getElementById('ruleslink'); if (a && CAMP) a.href = 'rules.html?c=' + CAMP; });
  async function call(method, path, body) {
    const r = await fetch(ROOT + of(path).replace(/^\//, ''), {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('The service answered ' + r.status));
    return data;
  }
  const snap = () => JSON.parse(JSON.stringify({own: S.own, dec: S.dec, rm: S.rm, adj: S.adj, mv: S.mv, refreshed: !!S.refreshed, confirmed: !!S.confirmed}));
  const planOf = (s) => JSON.stringify([s.adj, s.mv]);
  function dropReset() { // the reset is asked for once: left in the address, every later reload would clear the day again
    const u = new URL(location.href);
    u.searchParams.delete('reset');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  }
  const clock = (iso) => new Date(iso).toTimeString().slice(0, 5);

  // ---- real data: the API's day view becomes the screen's teams, risks and state ----
  const SEV = {critical: 'crit', high: 'high', medium: 'med'};
  const UP = {district_supervisor: 'District supervisor', campaign_manager: 'Campaign manager'};
  const signed = (n) => (n > 0 ? '+' : '−') + Math.abs(n);
  const toTeam = (t) => ({id: t.id, n: esc(t.name), done: t.done, late: t.late_done, sync: t.sync, last: esc(t.last || 'no data'), plan: t.planned, cap: t.capacity});

  function toRec(r, names, arrears) {
    const tid = Object.keys(names).find((k) => names[k] === r.place), owes = tid && arrears ? arrears[tid] || 0 : 0; // a team's card also says what it owes from earlier days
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
    const fu = r.follow_up && r.follow_up.status === 'no_reply' ? r.follow_up : null; // a later run still raises it: the action did not work
    return {nr: fu ? esc(fu.next_label || '') : undefined, id: r.key, key: r.key, rule: r.rule_id, sev: SEV[r.severity] || 'med', place: esc(r.place), issue: esc(r.name),
      tag: (r.rank ? 'Priority ' + r.rank + ' · ' : '') + esc(r.history ? r.history.label : 'New today'), what: esc(r.what), ev: r.evidence.map((e) => [esc(e.value), esc(e.label)]).concat(owes ? [[fmt(owes), 'owed from earlier days']] : []),
      risk: (r.at_stake && r.at_stake.value ? 'At stake: ' + fmt(r.at_stake.value) + ' ' + esc(r.at_stake.unit) + '. ' : '') + esc(r.risk), rec: 'Suggested first step: ' + acts[0].l.charAt(0).toLowerCase() + acts[0].l.slice(1) + '.', acts};
  }

  function stateOf(v, recs) {
    const dec = {}, rm = {};
    v.recommendations.forEach((r) => { if (r.decision && r.rule_id !== 'own') { dec[r.key] = r.decision.action; if (r.decision.note) rm[r.key] = r.decision.note; } });
    const n = v.plan.versions.length;
    // the supervisor's own recommendations, as the service keeps them; a viewer sees them once the plan is confirmed
    const own = v.recommendations.filter((r) => r.rule_id === 'own' && r.decision).map((r) => { const a = r.actions[0] || {}; return {to: a.team || (a.up === 'campaign_manager' ? 'up2' : 'up1'), text: r.what, key: r.key}; });
    return {own, ownTo: 'up2', ownText: '', step: v.editable ? 0 : v.role === 'viewer' && v.day === v.today && !v.plan.waiting ? 3 : 1, open: null, dec, rm, refreshed: v.run.include_late, notified: [],
      confirmed: v.plan.confirmed, adj: v.plan.changes.adjust, mv: v.plan.changes.moves, ver: n + (v.plan.confirmed ? 0 : 1), tried: {},
      log: [[clock(v.run.at), 'Daily run ' + v.run.number + ' · ' + recs.length + ' risks generated · rules v' + v.run.rules_version]]};
  }

  function take(d, v) { // one day's view into the screen's per-day tables
    views[d] = v;
    const names = Object.fromEntries(v.teams.map((t) => [t.id, esc(t.name)]));
    Object.assign(TO, names);
    TD[d] = v.teams.map(toTeam);
    RD[d] = v.recommendations.filter((r) => r.rule_id !== 'own').map((r) => toRec(r, names, v.arrears));
    return stateOf(v, RD[d]);
  }

  function takeLive(d, v) { // Today so far: one day's figures in the shape the screen draws
    const by = (f) => Object.fromEntries(v.teams.map((t) => [t.id, f(t)]));
    LIVE[d] = {before: v.done_before, so: by((t) => t.so_far), last: by((t) => esc(t.last)), off: v.teams.filter((t) => t.silent).map((t) => t.id),
      offU: v.teams.filter((t) => !t.silent).flatMap((t) => t.people.filter((p) => p.silent).map((p) => p.code)),
      people: by((t) => t.people.map((p) => ({c: esc(p.code), so: p.so_far, off: p.silent, days: p.days_silent, sm: p.small, hid: p.hidden}))),
      small: v.small_below, at: esc(v.as_of), share: v.day_share, hp: v.hours_passed, hl: v.hours_left};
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
    if (CAMP) { // another campaign than the main one has its own "today" and its own days
      const first = await call('GET', '/api/days/1');
      health = Object.assign({}, health, {today: first.today, days: Array.from({length: first.today}, (_, i) => i + 1)});
    }
    DAY = health.today;
    base = '/api/days/' + DAY;
    const days = health.days.filter((d) => d <= DAY);
    S.days = {};
    if (new URLSearchParams(location.search).get('reset') === '1') {
      try { await call('POST', base + '/reset', {}); resetNote = ' · day started again'; } catch (e) { resetNote = ' · not reset: ' + e.message; }
      dropReset();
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
      viewer: v.role === 'viewer', // the health facility supervisor: sees the confirmed plan, changes nothing
      target() { return views[S.day].campaign_target || 0; }, // after an extension the target stays what it was; only the days grow
      outcomes() { // what happened at the day's visits besides a delivery; null when the run did not read it
        return views[S.day].outcomes || null;
      },
      owed(t) { // the share of earlier arrears the service put into tomorrow for this team
        return (((views[S.day].plan || {}).teams || []).find((x) => x.id === t.id) || {}).owed || null;
      },
      spread(t) { // after an extension the service gives each team its share of what is left
        const sp = ((views[S.day].plan || {}).spread || {})[t.id];
        return sp ? {target: sp.target, part: fmt(sp.pending) + ' left over ' + sp.days + (sp.days === 1 ? ' day' : ' days')} : null;
      },
      get runinfo() { const w = views[S.day]; return 'Run ' + w.run.number + ' · ' + clock(w.run.at) + ' · Rules v' + w.run.rules_version; },
      versus(pct) { // today's share of the target against the day before
        const w = views[S.day - 1];
        if (!w) return '<span class="small">First day, nothing to compare with</span>';
        const was = Math.round(w.teams.reduce((a, t) => a + t.done, 0) / w.teams.reduce((a, t) => a + t.planned, 0) * 100), diff = pct - was;
        return '<span class="' + (diff >= 0 ? 'kd' : 'small') + '">' + (diff ? Math.abs(diff) + ' points ' + (diff > 0 ? 'up' : 'down') + ' on' : 'Same as') + ' Day ' + (S.day - 1) + '</span>';
      },
      before() { return views[S.day].done_before || 0; },
      told() { return views[S.day].told || null; },
      missing() { return views[DAY].plan_missing || null; }, // no plan was confirmed for today: it can still be made today, from this day // the targets the plan confirmed the evening before gave the teams
      arrears(t) { return (views[S.day].arrears || {})[t.id] || 0; }, // planned on earlier days and not reached
      news() { return (views[S.day].plan || {}).new_data || null; }, // targets that late data moved after the plan was confirmed
      sent() { return (views[S.day].plan || {}).published || null; }, // children reached on the days before this one
      finish(tot) { // the same sum as the service's will-not-finish rule
        const pace = ((views[S.day].done_before || 0) + tot) / S.day;
        return pace > 0 ? Math.ceil((views[S.day].campaign_target || T.reduce((a, t) => a + t.plan, 0) * DAYS) / pace) : '?';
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
      campaign() { // the campaign so far, from the service's stored runs
        if (Date.now() - campAt > 3000) {
          campAt = Date.now();
          call('GET', '/api/campaign/summary').then((c) => { const was = JSON.stringify(camp); camp = c; if (S.view === 'end' && was !== JSON.stringify(c)) draw(); }).catch(() => {});
        }
        const c = camp, pct = (a, b) => (b ? Math.round(a / b * 100) : 0), dayPlan = c.days.length ? c.days[0].planned : 0;
        const late = c.finish_day && c.finish_day > c.total_days ? c.finish_day - c.total_days : 0, left = c.total_days - c.today;
        const risks = c.days.reduce((a, d) => a + d.risks, 0), decided = c.days.reduce((a, d) => a + d.decided, 0);
        const all = Array.from({length: c.total_days}, (_, i) => c.days.find((d) => d.day === i + 1) || {day: i + 1}), mx = Math.max(dayPlan, ...c.days.map((d) => d.done)) * 1.15 || 1;
        const kind = (p) => (p >= 95 ? ['p-ok', 'On plan', 'var(--ok)'] : p >= 85 ? ['p-med', 'Short', 'var(--med)'] : ['p-high', 'Well short', 'var(--high)']);
        const well = [], badly = [];
        c.days.filter((d) => d.percent >= 90).forEach((d) => well.push(['Day ' + d.day + ' met the plan.', fmt(d.done) + ' of ' + fmt(d.planned) + ' (' + d.percent + '%).']));
        if (c.days.length > 1 && c.days[c.days.length - 1].percent > c.days[0].percent) well.push(['The pace rose.', 'From ' + c.days[0].percent + '% of the day\'s plan on Day 1 to ' + c.days[c.days.length - 1].percent + '% on Day ' + c.today + '.']);
        c.teams.filter((t) => pct(t.done, t.planned) >= 95).forEach((t) => well.push([esc(t.name) + ' is on plan.', fmt(t.done) + ' of ' + fmt(t.planned) + '.']));
        if (decided) well.push([decided + ' of ' + risks + ' risks have a decision.', '']);
        badly.push([fmt(c.left) + ' children are still to reach.', left + (left === 1 ? ' day is' : ' days are') + ' left after today.']);
        if (late) badly.push(['The campaign is behind.', 'At this pace the work runs to Day ' + c.finish_day + ', ' + late + (late === 1 ? ' day' : ' days') + ' past the planned end.']);
        const short = c.teams.filter((t) => pct(t.done, t.planned) < 85).sort((a, b) => pct(a.done, a.planned) - pct(b.done, b.planned));
        if (short.length > 3) badly.push([short.length + ' of ' + c.teams.length + ' teams are well short of their plan.', 'Lowest: ' + esc(short[0].name) + ', ' + fmt(short[0].done) + ' of ' + fmt(short[0].planned) + ' (' + pct(short[0].done, short[0].planned) + '%).']);
        else short.forEach((t) => badly.push([esc(t.name) + ' is well short.', fmt(t.done) + ' of ' + fmt(t.planned) + ' (' + pct(t.done, t.planned) + '%).']));
        if (risks - decided) badly.push([(risks - decided) + ' risks have no decision yet.', '']);
        const html = '<div class="panel"><div class="ph"><h3 class="grow">The campaign so far</h3><span class="small">' + esc(views[DAY].campaign || '') + ' · counts only</span></div><div class="pb"><div class="kp k4">' +
          '<div><span class="label">Children reached</span><span class="big">' + c.percent + '%</span><span class="small num">' + fmt(c.done) + ' of ' + fmt(c.target) + '</span></div>' +
          '<div><span class="label">Still to reach</span><span class="big">' + fmt(c.left) + '</span><span class="small">' + left + (left === 1 ? ' day' : ' days') + ' left after today</span></div>' +
          '<div><span class="label">Finish at this pace</span><span class="big">' + (c.finish_day ? 'Day ' + c.finish_day : '?') + '</span><span class="small">Planned end: Day ' + c.total_days + '</span></div>' +
          '<div><span class="label">Risks decided</span><span class="big">' + decided + ' of ' + risks + '</span><span class="small">' + (risks - decided) + ' still open</span></div></div></div></div>' +
          '<div class="panel"><div class="ph"><h3 class="grow">Target and achieved, day by day</h3><span class="small">' + (c.extension ? 'Extended by ' + c.extension.extra_days + (c.extension.extra_days === 1 ? ' day' : ' days') + ' on Day ' + c.extension.day + ': the days to come share what is left' : 'Saved together at each run') + '</span></div>' +
          '<table><thead><tr><th>Day</th><th>State</th><th class="c">Target</th><th class="c">Achieved</th><th class="c">Share</th><th>Where the target comes from</th></tr></thead><tbody>' + (c.schedule || []).map((d) =>
            '<tr><td class="strong">Day ' + d.day + '</td><td>' + ({closed: 'Closed', today: 'Today', added: 'Added by the extension'}[d.state] || 'To come') + '</td><td class="c num">' + fmt(d.target) + '</td><td class="c num">' +
            (d.achieved === null ? '–' : fmt(d.achieved)) + '</td><td class="c num">' + (d.achieved === null ? '–' : pct(d.achieved, d.target) + '%') + '</td><td class="small">' + esc(d.teams[0] ? d.teams[0].basis : '') + '</td></tr>').join('') +
          '</tbody></table></div>' +
          '<div class="sumgrid"><div class="panel"><div class="ph"><h3 class="grow">Children reached each day</h3><span class="small">Dashed line: the day\'s plan, ' + fmt(dayPlan) + '</span></div><div class="pb">' +
          '<div><div class="colc"><div class="tl" style="bottom:' + (dayPlan / mx * 100) + '%"></div>' + all.map((d) => (d.done === undefined
            ? '<div class="c1" title="Day ' + d.day + ': not started"><b class="small">not started</b><i style="height:0"></i></div>'
            : '<div class="c1" title="Day ' + d.day + ': ' + fmt(d.done) + ' children, plan ' + fmt(d.planned) + '"><b>' + fmt(d.done) + '</b><i style="height:' + (d.done / mx * 100) + '%"></i></div>')).join('') +
          '</div><div class="colx">' + all.map((d) => '<span>Day ' + d.day + '</span>').join('') + '</div></div>' +
          '<span class="small">Each column is the day as of its evening run.' + (c.arrived_later ? ' ' + fmt(c.arrived_later) + ' more children from earlier days arrived after their run. They are in the totals above, not in the columns or the team rows.' : '') + '</span></div></div>' +
          '<div class="panel"><div class="ph"><h3 class="grow">By team · Day 1 to Day ' + c.today + '</h3><span class="small">Against the plan for these days</span></div><div class="pb">' + c.teams.map((t) => {
            const p = pct(t.done, t.planned), k = kind(p);
            return '<div><div class="row between" style="margin-bottom:5px"><span class="strong">' + esc(t.name) + '</span><span class="row"><span class="small num">' + fmt(t.done) + ' of ' + fmt(t.planned) + ' · ' + p + '%</span><span class="pill ' + k[0] + '">' + k[1] + '</span></span></div>' +
              '<div class="track" title="' + esc(t.name) + ': ' + fmt(t.done) + ' of ' + fmt(t.planned) + '" style="--f:' + k[2] + '"><i style="width:' + Math.min(100, p) + '%"></i></div></div>';
          }).join('') + '</div></div></div>' +
          '<div class="gb">' + gbl('g', 'What went well', well.length ? well : [['Nothing to list yet.', '']]) + gbl('b', 'What went badly', badly) + '</div>';
        return {runinfo: 'Campaign so far · Day ' + c.today + ' of ' + c.total_days, html,
          status: '<span class="pill p-info">Day ' + c.today + ' of ' + c.total_days + '</span>' + (c.extension ? '<span class="pill p-ok">Extended from ' + c.planned_days + ' days</span>' : '') + (left ? '<span class="pill p-med">' + left + (left === 1 ? ' day' : ' days') + ' not started</span>' : '')};
      },
      next(t, g) { // what the team does tomorrow, from the service's plan; a plain line while a change is still being saved
        const pt = ((views[S.day].plan || {}).teams || []).find((x) => x.id === t.id);
        return pt && pt.next && pt.target === g.v ? pt.next.slice(0, pt.next.length - pt.tell.length).map(esc) : ['Reach ' + fmt(g.v) + ' children.'];
      },
      wellBadly(d) {
        const s = sums[d], rows = (a) => (a.length ? a : ['Nothing to list.']).map((x) => [esc(x), '']);
        return gbl('g', 'What went well', rows(s.went_well)) + gbl('b', 'What went badly', rows(s.went_badly));
      },
    };
    camp = await call('GET', '/api/campaign/summary');
    campAt = Date.now();
    keysOf();
    const want = Number(new URLSearchParams(location.search).get('day'));
    show(days.includes(want) ? want : DAY);
    if (S.view === 'live' && !liveOn) S.view = 'close';
    if (new URLSearchParams(location.search).get('view') === 'close') { S.view = 'close'; S.step = 2; } // a link that asks for End of day
    try { // read again by fresh.js: come back to the day, view and place the page was on
      const k = JSON.parse(sessionStorage.getItem('sps-keep') || 'null');
      sessionStorage.removeItem('sps-keep');
      if (k && Date.now() - k.at < 30000 && k.path === location.pathname + location.search) {
        if (days.includes(k.day) && k.day !== S.day) show(k.day);
        if (k.view && (k.view !== 'live' || liveOn)) S.view = k.view;
        if (Number.isInteger(k.step) && views[S.day] && views[S.day].role !== 'viewer') S.step = k.step;
        setTimeout(() => window.scrollTo(0, k.y || 0), 600);
      }
    } catch (e) { /* nothing kept */ }
    document.getElementById('days').innerHTML = days.map((d) => '<button data-d="' + d + '">Day ' + d + '</button>').join('');
    const label = document.querySelector('#daywrap .small');
    if (label) label.textContent = 'Day';
    document.querySelectorAll('#views button').forEach((b) => {
      if (b.dataset.v === 'live' && !liveOn) { b.disabled = true; b.style.opacity = '.45'; b.title = 'Not on real data yet'; }
    });
    const note = document.querySelector('.note'), lede = document.querySelector('.lede');
    if (note) note.textContent = 'Web console: real campaign data, counts only · the phone screens below are still a mock';
    if (lede) lede.textContent = (liveOn ? 'Today so far, Close the day and Day summary read the service.' : 'Close the day and Day summary read the service. Today so far is not on this data source.') + ' Campaign summary shows the campaign so far.';
    const crumb = document.querySelector('.crumb');
    if (crumb) crumb.innerHTML = 'HCM Console › ' + esc(v.campaign || 'Campaign') + ' › <b id="crumbday"></b>';
    last = snap();
    connected = true;
    const plain = window.draw;
    window.draw = () => { plain(); veil(); };
    draw();
    flow();
    say('Connected to the service · ' + v.source + ' data · Day ' + DAY + ' · run ' + v.run.number + resetNote);
  }

  // ---- who prepares the plan, the extension of the campaign, and the notices sent when the plan is confirmed ----
  const mk = (tag, props, ...kids) => { const x = Object.assign(document.createElement(tag), props); kids.forEach((k) => x.append(k)); return x; };
  function veil() { // the health facility supervisor sees no plan before the district supervisor has confirmed it
    const v = views[S.day];
    if (!v || v.role !== 'viewer' || S.day !== DAY || !v.plan.waiting) return;
    const msg = '<div class="pb"><div class="warn"><span>The district supervisor has not confirmed the plan for Day ' + (DAY + 1) + ' yet. It appears here when it is confirmed.</span></div></div>';
    const plan = document.getElementById('plan'), stage = document.getElementById('stage'), state = document.getElementById('planstate');
    if (plan) plan.innerHTML = msg;
    if (stage && S.step === 3) stage.innerHTML = '<div class="ph"><h3 class="grow">Change the plan for tomorrow (Day ' + (DAY + 1) + ')</h3></div>' + msg;
    if (state) { state.textContent = 'Not confirmed yet'; state.className = 'pill p-low'; }
  }
  const extend = (method, body) => call(method, '/api/campaign/extension', body).then(() => location.reload(), (e) => say('Not changed: ' + e.message, true));
  async function flow() {
    const at = document.getElementById('daynote'), v = views[DAY];
    if (!at || !v) return;
    let box = document.getElementById('sps-flow');
    if (!box) { box = mk('div', {id: 'sps-flow'}); box.style.cssText = 'display:grid;gap:8px;margin-bottom:12px'; at.before(box); }
    const got = await call('GET', base + '/notices').catch(() => ({notices: []}));
    const p = v.plan, viewer = v.role === 'viewer', pub = p.published, x = v.extension, next = DAY + 1;
    const row = (kind, bold, text, ...kids) => { const r = mk('div', {className: kind}, mk('span', {className: 'grow'}, mk('b', {textContent: bold + ' '}), text), ...kids); r.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap'; return r; };
    const rows = [];
    // The evening before was not finished: today has no confirmed plan. It can still be made, from the day before or from the preparation.
    if (v.plan_missing) {
      const f = v.plan_missing.from_day, q = new URLSearchParams(location.search), to = new URLSearchParams({day: f});
      ['c', 'embed'].forEach((k) => { if (q.get(k)) to.set(k, q.get(k)); });
      rows.push(row('warn', 'No plan for Day ' + DAY + ' was confirmed.', f ? 'The evening of Day ' + f + ' was not finished, so the teams have no confirmed targets for today.' + (viewer ? ' The district supervisor can still make the plan today.' : ' You can still make the plan now, from the figures of Day ' + f + '.')
        : 'The Day 0 preparation was not confirmed, so the teams have no confirmed targets for today.' + (viewer ? ' The district supervisor can still confirm it today.' : ' You can still confirm it now.'),
        ...(viewer ? [] : [mk('button', {className: 'btn pri', id: 'sps-makeplan', type: 'button', textContent: 'Make the plan for Day ' + DAY + ' now', onclick: () => { location.href = 'team-plans.html?' + to; }})])));
    }
    // The last day has no next day: say what is still to reach and that only more days can plan it.
    document.documentElement.classList.toggle('sps-last', !!p.last_day);
    if (p.last_day) {
      rows.push(row(p.left ? 'warn' : 'strip', 'Day ' + DAY + ' is the last day of the campaign.', p.left
        ? p.left.toLocaleString('en-US') + ' children are still to reach. There is no next day to plan them on: ' + (viewer ? 'the district supervisor can add days.' : 'add days below, or the campaign closes with them unreached.')
        : 'Every child of the target has been reached. There is nothing left to plan.'));
    }
    if (x) {
      rows.push(row('strip', 'Campaign extended by ' + x.extra_days + (x.extra_days === 1 ? ' day.' : ' days.'), 'It now ends on Day ' + x.total_days + ', not Day ' + x.planned_days +
        '. The target is the same. What is left is spread over the days left, so the targets for Day ' + next + ' changed.' + (x.reason ? ' Reason: ' + x.reason : ''),
        ...(!viewer && x.day === DAY ? [mk('button', {className: 'btn', id: 'sps-unextend', textContent: 'Take back the extension', onclick: () => extend('DELETE')})] : [])));
    }
    if (!viewer && v.editable) {
      const n = mk('input', {type: 'number', min: 1, max: 14, value: 1, id: 'sps-extdays'}), why = mk('input', {type: 'text', maxLength: 300, placeholder: 'Reason (optional)', id: 'sps-extwhy'});
      n.style.cssText = 'width:64px;padding:6px 8px;border:1px solid #c9cfe3;border-radius:8px'; why.style.cssText = 'min-width:180px;padding:6px 8px;border:1px solid #c9cfe3;border-radius:8px';
      n.setAttribute('aria-label', 'Days to add'); why.setAttribute('aria-label', 'Reason for the extension');
      const form = mk('form', {id: 'sps-extform', hidden: true}, mk('span', {className: 'small', textContent: 'Days to add'}), n, why, mk('button', {className: 'btn pri', type: 'submit', textContent: 'Extend and recalculate'}));
      form.style.cssText = 'gap:8px;align-items:center;flex-wrap:wrap';
      form.onsubmit = (e) => { e.preventDefault(); extend('POST', {days: Number(n.value), reason: why.value}); };
      const open = mk('button', {className: 'btn', id: 'sps-extend', textContent: x ? 'Add more days' : 'Extend the campaign', onclick: () => { form.hidden = false; form.style.display = 'flex'; open.hidden = true; n.focus(); }});
      rows.push(row('strip', 'The campaign ends on Day ' + v.total_days + '.', 'If the work does not fit into the days left, more days can be added. The targets are then worked out again from what is left.', open, form));
    }
    if (viewer) {
      rows.push(p.waiting
        ? row('warn', 'Plan for Day ' + next + ': not confirmed yet.', (p.outdated ? 'The earlier version was made before the campaign was extended. ' : '') + 'The district supervisor is preparing it. You get a notice here when it is confirmed.')
        : row('strip', 'Plan for Day ' + next + ': version ' + pub.version + ', confirmed at ' + clock(pub.at) + '.', 'Prepared by the district supervisor. You can view it; you cannot change it.'));
    } else if (p.outdated) {
      rows.push(row('warn', 'Version ' + pub.version + ' was confirmed before the extension.', 'Its targets no longer hold. Check the new targets and confirm the plan again.'));
    } else if (p.confirmed && pub) {
      rows.push(row('strip', 'Version ' + pub.version + ' confirmed at ' + clock(pub.at) + '.', 'The health facility supervisor now sees it. Notices kept: ' + p.sent.facility + ' to the health facility supervisor, ' + p.sent.teams + ' to the teams, ' + p.sent.read + ' read.'));
    } else if (!p.last_day) {
      rows.push(row('strip', 'You prepare the plan for Day ' + next + '.', 'The health facility supervisor sees it once you confirm it. A notice then goes to that supervisor and to every team.'));
    }
    // version 0: a message the district supervisor sent during the day, outside a confirmed plan
    const latest = got.notices.filter((m) => m.version === 0 || (pub && m.version === pub.version));
    const mine = latest.filter((m) => m.to_kind === 'facility'), teams = latest.filter((m) => m.to_kind === 'team').sort((a, b) => a.to_id.localeCompare(b.to_id));
    const card = (m) => mk('div', {className: 'tell'}, mk('span', {}, mk('b', {textContent: m.title + (m.seen ? '' : ' · new')}), mk('br', {}), m.lines.join(' ')));
    if (viewer && mine.length) {
      const list = mk('div', {id: 'sps-notices'}, mk('span', {className: 'label', textContent: 'Notices for you (' + mine.filter((m) => !m.seen).length + ' new)'}), ...mine.map(card));
      list.style.cssText = 'display:grid;gap:6px';
      if (mine.some((m) => !m.seen)) list.append(mk('button', {className: 'btn', id: 'sps-read', textContent: 'Mark as read', onclick: () => call('POST', base + '/notices/seen', {to: 'facility'}).then(flow)}));
      rows.push(list);
    }
    if (teams.length) {
      const d = mk('details', {id: 'sps-teamnotices'}, mk('summary', {textContent: 'What each team was told (' + teams.length + ' notices' + (pub ? ', version ' + pub.version : '') + ')'}), ...teams.map(card));
      d.style.cssText = 'display:grid;gap:6px;font-size:13px';
      rows.push(d);
    }
    box.replaceChildren(...rows);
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
    if (real) { // the supervisor's own recommendations: stored by the service, so the team and the facility supervisor get them
      const sig = (o) => o.to + '|' + o.text;
      for (const o of cur.own) {
        if (o.key || prev.own.some((x) => sig(x) === sig(o))) continue;
        const up = {up1: 'district_supervisor', up2: 'campaign_manager'}[o.to];
        const d = await call('POST', base + '/own', up ? {what: o.text, up} : {what: o.text, team: o.to});
        const key = d.recommendations.filter((r) => r.rule_id === 'own').pop().key;
        [S.own, last.own].forEach((list) => { const m = list.find((x) => !x.key && sig(x) === sig(o)); if (m) m.key = key; });
      }
      for (const o of prev.own) if (o.key && !cur.own.some((x) => x.key === o.key)) await call('DELETE', base + '/own?key=' + encodeURIComponent(o.key));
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
    if (real) {
      sums[DAY] = await call('GET', base + '/summary');
      const before = JSON.stringify(views[DAY].plan.teams.map((t) => t.next));
      views[DAY].plan = (await call('GET', base)).plan; // the service's plan after this change, for the "next" lines
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
      if (!typing && before !== JSON.stringify(views[DAY].plan.teams.map((t) => t.next))) draw();
      else if (window.spsFrame) window.spsFrame(); // the headline and the late-data flag follow the service's plan
      flow();
    }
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
    if (JSON.stringify(prev) === JSON.stringify(cur)) return; // nothing to store: typing in a box or moving between steps
    last = cur;
    queue = queue.then(() => push(prev, cur)).then((text) => { if (!failed) say(text); },
      (e) => { failed = e.message; say('Not stored by the service: ' + e.message, true); });
  }

  async function loadSample() {
    if (new URLSearchParams(location.search).get('reset') === '1') { await call('POST', base + '/reset', {}); dropReset(); }
    const d = await call('GET', base);
    if (S.day !== DAY) return;
    let n = 0;
    for (const [id, key] of Object.entries(KEY)) {
      const rec = d.recommendations.find((r) => r.key === key);
      if (rec && rec.decision) { S.dec[id] = rec.decision.action; if (rec.decision.note) S.rm[id] = rec.decision.note; n++; }
    }
    window.SPS_OWED = (t) => ((d.plan.teams || []).find((x) => x.id === t.id) || {}).owed || null; // so the plan panel and the team plans show the same targets
    window.SPS_TOLD = () => (S.day === DAY ? d.told || null : null);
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
    if (!box) { box = el('span', {id: 'sps-who'}); box.style.cssText = 'display:inline-flex;gap:8px;align-items:center;font-size:13px'; if (avatar) avatar.before(box); }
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

  // The plan before Day 1 comes first in the row of days. It is its own page.
  function planTab() {
    const days = document.getElementById('days');
    if (!days || document.getElementById('sps-plantab')) return;
    const a = el('a', {id: 'sps-plantab', href: 'plan.html' + (CAMP ? '?c=' + CAMP : ''), textContent: 'Plan', title: 'The plan before Day 1: how the campaign is meant to go and what is not ready'});
    a.style.cssText = 'display:inline-flex;align-items:center;padding:0 14px;height:36px;border-radius:10px;border:1px solid #D3DAE6;background:#fff;color:#1A2550;font:600 14px/1 "DM Sans",system-ui,sans-serif;text-decoration:none;margin-right:6px';
    days.before(a);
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
    if (window.spsRole) window.spsRole(session);
    if (session && session.role === 'viewer') document.querySelectorAll('a[href^="campaigns.html"]').forEach((a) => { a.style.display = 'none'; });
    planTab();
    real = health.data_source !== 'sample' || CAMP === 'practice'; // the practice campaign has its own days, so it is always read from the service
    try {
      await (real ? loadReal(health) : loadSample());
      if (!real && typeof S !== 'undefined' && typeof draw === 'function' && new URLSearchParams(location.search).get('view') === 'close' && S.view !== 'close') { S.view = 'close'; S.step = 2; draw(); } // a link that asks for End of day, on sample data too
    } catch (e) {
      say(real ? 'The service could not read the data: ' + e.message : 'Mock only: the service is not reachable', real);
    }
    linkToHcm();
  }

  document.body.appendChild(chip);
  window.SPS = {sync};
  load();
})();
