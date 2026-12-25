// The frame of the Supervisor Next Best Action pages: a left menu with the campaign's days (Day 0, each day, the moments
// of the open day) and one headline on top of the supervisor screen. The screen's own parts keep working as they are:
// the day buttons and the view buttons are moved into the menu, not replaced.
/* global S, T, R, RX, LIVE, TODAY, DAYS, PT, done, syncOf, RO, fmt */
(() => {
  const q = new URLSearchParams(location.search), EMBED = q.has('embed');
  const ROOT = location.pathname.replace(/[^/]*$/, ''), CAMP = (q.get('c') || '').replace(/[^a-z0-9-]/g, '');
  const here = location.pathname.slice(ROOT.length) || 'index.html';
  const href = (page, extra) => {
    const p = new URLSearchParams();
    if (EMBED) p.set('embed', '1');
    if (CAMP) p.set('c', CAMP);
    Object.entries(extra || {}).forEach(([k, v]) => p.set(k, v));
    const s = p.toString();
    return page + (s ? '?' + s : '');
  };
  const el = (tag, props, ...kids) => { const x = Object.assign(document.createElement(tag), props || {}); kids.forEach((k) => x.append(k)); return x; };
  const two = (name, state) => [el('b', {textContent: name}), el('span', {textContent: state})];
  const screen = typeof window.draw === 'function' && document.getElementById('views') && document.querySelector('.main');
  const host = screen || document.querySelector('.wrap');
  if (!host) return;

  const rail = el('aside', {id: 'sps-rail'}), sheet = el('div', {id: 'sps-sheet'});
  rail.setAttribute('aria-label', 'Campaign days and pages');
  if (screen) {
    sheet.append(...host.childNodes);
    host.append(rail, sheet);
    host.classList.add('sps-shell');
  } else {
    const frame = el('div', {className: 'sps-shell sps-page'});
    host.before(frame);
    frame.append(rail, sheet);
    sheet.append(host);
  }
  const camp = el('p', {id: 'sps-camp', textContent: 'Campaign'}), tree = el('div', {id: 'sps-tree'}), more = el('div', {id: 'sps-more'});
  // On a phone the menu is shut, so the headline and the work come first; one button opens it.
  const fold = el('button', {type: 'button', id: 'sps-menu', textContent: 'Days and pages'});
  fold.setAttribute('aria-expanded', 'false');
  fold.onclick = () => fold.setAttribute('aria-expanded', String(!rail.classList.toggle('shut')));
  rail.classList.add('shut');
  rail.append(camp, fold, tree, more);
  // A demonstration on a campaign that is over: today can be moved to the next campaign day and back. The service says when this is allowed.
  if (location.protocol.startsWith('http')) {
    const at = ROOT + (CAMP ? 'api/c/' + CAMP + '/' : 'api/') + 'campaign/clock';
    fetch(at).then((r) => r.ok ? r.json() : null).then((k) => {
      if (!k || !k.can_move) return;
      const last = Math.max(...k.days), note = el('span', {id: 'sps-clocknote'}), box = el('div', {id: 'sps-clock'});
      note.setAttribute('role', 'status');
      const move = (day) => fetch(at, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(day == null ? {} : {day})})
        .then((r) => r.json().then((d) => { if (r.ok) location.href = href('./'); else note.textContent = d.error || 'The day was not moved.'; }))
        .catch(() => { note.textContent = 'The day was not moved.'; });
      const next = el('button', {type: 'button', id: 'sps-nextday', textContent: 'Go to Day ' + (k.today + 1), hidden: k.today >= last});
      const back = el('button', {type: 'button', id: 'sps-backday', className: 'link', textContent: 'Back to Day ' + k.starts_at, hidden: !k.moved});
      next.onclick = () => move(k.today + 1);
      back.onclick = () => move(null);
      box.append(el('b', {textContent: 'Demonstration'}), el('span', {textContent: 'Today is Day ' + k.today + ' of ' + last + (k.today >= last ? ', the last day.' : '.') + ' The campaign is over, so the day is moved by hand.'}), next, back, note);
      more.after(box);
    }).catch(() => {});
  }
  // A campaign that runs in more than one health facility area: one list under the campaign's name to switch between them.
  // The data names an area by its boundary code, not by the facility, so the code is what is shown.
  if (location.protocol.startsWith('http')) fetch(ROOT + 'api/areas').then((r) => r.ok ? r.json() : null).then((d) => { // the areas of this campaign: everyone signed in may see and switch them
    const all = (d && d.campaigns) || [], key = (c) => (c.main ? '' : c.slug), root = (c) => String(c.name).split(' \u00b7 ')[0];
    const mine = all.find((c) => key(c) === CAMP), list = mine ? all.filter((c) => root(c) === root(mine)) : [];
    if (list.length < 2) return;
    const pick = el('select', {id: 'sps-pick'});
    list.forEach((c) => pick.append(el('option', {value: key(c), textContent: 'Area ' + String(c.area || '').split('_').slice(-2).join('_'), selected: key(c) === CAMP})));
    pick.onchange = () => { const p = new URLSearchParams(); if (EMBED) p.set('embed', '1'); if (pick.value) p.set('c', pick.value); const t = p.toString(); location.href = (screen ? './' : here) + (t ? '?' + t : ''); };
    const bar = screen && document.querySelector('.topbar .crumb');
    if (bar) { bar.after(el('label', {id: 'sps-picklabel', htmlFor: 'sps-pick', textContent: 'Health facility area'}), pick); bar.classList.remove('grow'); pick.after(el('span', {className: 'grow'})); }
    else { camp.textContent = root(mine); camp.after(el('label', {id: 'sps-picklabel', htmlFor: 'sps-pick', textContent: 'Health facility area'}), pick); }
  }).catch(() => {});
  const teamsLink = el('a', {id: 'sps-teams', href: href('team-plans.html'), textContent: 'Team plans', className: here === 'team-plans.html' && !q.has('day') ? 'on' : ''});
  more.append(teamsLink);
  if (!EMBED) more.append(el('a', {href: href('campaigns.html'), textContent: 'Campaigns', className: 'wide'}), el('a', {href: href('rule-sets.html'), textContent: 'Rule sets by campaign type', className: 'wide'}),
    el('a', {href: href('rules.html'), textContent: 'Rules for this campaign', className: here === 'rules.html' ? 'on' : ''}));
  // inside the console the pages' own navigation bar becomes the list at the foot of the menu
  document.addEventListener('DOMContentLoaded', () => { const nav = document.getElementById('sps-nav'); if (nav) more.append(nav); });
  const narrow = (who) => { if (who && who.role === 'viewer' && !(who.roles || []).includes('SYSTEM_ADMINISTRATOR')) more.querySelectorAll('a.wide').forEach((a) => a.remove()); };

  if (!screen) { // a page beside the screen: the days are links back to it
    tree.append(el('a', {id: 'sps-day0', className: 'sps-node sq' + (here === 'plan.html' ? ' on' : ''), href: href('plan.html')}, ...two('Day 0', 'Preparation')));
    let tries = 0; // the page writes the campaign's name once it has read it
    const named = setInterval(() => { const c = document.getElementById('cname'); if (c && c.textContent.trim().length > 1) { camp.textContent = c.textContent; clearInterval(named); } else if (++tries > 60) clearInterval(named); }, 250);
    if (location.protocol.startsWith('http')) {
      const get = (path) => fetch(ROOT + path).then((r) => r.ok ? r.json() : Promise.reject(new Error(r.status)));
      get('api/session').then(narrow).catch(() => {});
      (CAMP ? get('api/c/' + CAMP + '/days/1') : get('health')).then((h) => {
        const want = Number(q.get('day'));
        for (let d = 1; d <= h.today; d++) {
          tree.append(el('a', {className: 'sps-node' + (here === 'team-plans.html' && want === d - 1 && d === h.today ? ' open' : ''), href: href('./', {day: d})}, ...two('Day ' + d, d < h.today ? 'Closed' : 'Today')));
          if (d === h.today && (d > 1 || (here === 'team-plans.html' && q.get('day') === '0'))) tree.append(el('a', {className: 'sps-moment' + (here === 'team-plans.html' && want === d - 1 ? ' on' : ''), href: href('team-plans.html', {day: d - 1})}, ...two('Morning meeting', 'Before the teams leave')));
        }
        if (h.campaign) camp.textContent = h.campaign;
      }).catch(() => { tree.append(el('a', {className: 'sps-node', href: href('./')}, ...two('Supervisor screen', 'The days of the campaign'))); });
    }
    return;
  }

  // ---- the supervisor screen ----
  const days = document.getElementById('days'), views = document.getElementById('views');
  const row = views.closest('.row.between');
  tree.append(days, views);
  if (row) row.classList.add('sps-gone');
  const morning = el('a', {id: 'sps-morning', className: 'sps-moment', hidden: true}, ...two('Morning meeting', 'Before the teams leave'));
  const later = el('span', {id: 'sps-later', className: 'sps-node sps-later', hidden: true});
  tree.append(morning, later);
  const lead = el('div', {id: 'sps-lead'}), flag = el('div', {id: 'sps-flag', hidden: true});
  const sync = el('div', {id: 'sps-sync', hidden: true}), stand = el('div', {id: 'sps-stand', className: 'panel', hidden: true});
  sheet.prepend(lead, sync, flag);
  const side = document.getElementById('plan') && document.getElementById('plan').closest('.panel');
  if (side) side.before(stand);
  sync.onclick = (e) => { if (e.target.closest('button')) { S.view = 'close'; S.step = 0; window.draw(); document.getElementById('closecols').scrollIntoView({block: 'nearest'}); } };
  flag.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.do === 'refresh') document.getElementById('refresh').click();
    if (b.dataset.do === 'plan') { S.view = 'close'; S.step = 3; window.draw(); document.getElementById('closecols').scrollIntoView({block: 'nearest'}); }
  };
  views.addEventListener('click', (e) => { const b = e.target.closest('[data-v="close"]'); if (b && S.view !== 'close') S.step = 2; }, true); // End of day opens on the decisions
  const MOMENT = {live: ['During the day', 'Records received so far'], close: ['End of day', 'Decide and plan tomorrow'], sum: ['Day summary', 'What went well and badly'], end: ['Campaign summary', '']};
  views.querySelectorAll('button').forEach((b) => { const m = MOMENT[b.dataset.v]; if (m) b.replaceChildren(...two(m[0], m[1])); });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  let seen = null, sig = '';

  function menu() {
    const tab = document.getElementById('sps-plantab');
    if (tab && !tab.dataset.sps) { tab.dataset.sps = '1'; tab.removeAttribute('style'); tab.replaceChildren(...two('Day 0', 'Preparation')); tab.style.order = 0; }
    const waiting = !S.confirmed || R.some((r) => S.dec[r.id] === undefined);
    days.querySelectorAll('button').forEach((b) => {
      const d = Number(b.dataset.d);
      if (b.dataset.sps !== String(TODAY)) { b.dataset.sps = TODAY; b.replaceChildren(...two('Day ' + d, d < TODAY ? 'Closed' : 'Today')); }
      b.style.order = d * 10;
      b.classList.toggle('closed', d < TODAY);
      b.classList.toggle('wait', d === TODAY && waiting && !(RX && RX.viewer));
    });
    const end = S.view === 'end';
    views.querySelectorAll('button').forEach((b, i) => { if (b.dataset.v !== 'end') { b.style.order = S.day * 10 + 5 + i; b.hidden = false; } });
    const prep = TODAY === 1 && RX && ((RX.missing && RX.missing()) || (RX.told && RX.told() && RX.told().day === 0)); // Day 1 is briefed from the preparation
    morning.hidden = !(RX && S.day === TODAY && (TODAY > 1 || prep) && location.protocol.startsWith('http'));
    morning.href = href('team-plans.html', {day: TODAY - 1});
    morning.style.order = S.day * 10 + 4;
    later.hidden = TODAY >= DAYS;
    later.replaceChildren(...two('Day ' + (TODAY + 1) + (DAYS - TODAY > 1 ? ' to ' + DAYS : ''), 'Not started'));
    later.style.order = 9990;
    teamsLink.textContent = 'Team plans for Day ' + (TODAY + 1);
    const crumb = document.querySelector('.crumb');
    const name = crumb ? crumb.textContent.split('›').map((x) => x.trim()).filter(Boolean).slice(1, -1).join(' › ') : '';
    if (name && !end && !(RX && RX.viewer && camp.querySelector('span'))) camp.textContent = name; // on the screen the name is shown on top, not here
    if (RX && RX.viewer && !camp.querySelector('span')) camp.append(el('span', {textContent: 'View only'}));
  }

  function headline() {
    const tot = T.reduce((s, t) => s + done(t), 0), plan = PT(), miss = T.filter((t) => syncOf(t) === 'none').length;
    const open = R.filter((r) => S.dec[r.id] === undefined).length, viewer = !!(RX && RX.viewer), closed = S.day < TODAY;
    const when = {live: 'During the day', close: 'End of day', sum: 'Day summary', end: 'Campaign summary'}[S.view] + (S.view === 'end' ? '.' : ', Day ' + S.day + ' of ' + DAYS + '.');
    let h = '', sub = '', bar = '';
    if (S.view === 'end') {
      h = 'The campaign so far, day by day and team by team.';
    } else if (S.view === 'live') {
      const L = LIVE[S.day] || {off: []}, off = L.off.length;
      h = off ? (off === 1 ? 'One team has' : off + ' teams have') + ' sent nothing today. <em>Call ' + (off === 1 ? 'it' : 'them') + '.</em>' : 'Nothing to decide right now. Every team is sending.';
      sub = 'The verdict, the decisions and tomorrow\u2019s plan come at the end of the day, when the figures are final.';
    } else {
      const finish = RX && RX.finish ? RX.finish(tot) : null;
      if (miss) {
        h = 'Day ' + S.day + ' is not complete: <em>' + (T.length - miss) + ' of ' + T.length + ' teams</em> have synced, and they reached ' + fmt(tot) + '.';
        sub = closed ? 'The teams that did not sync kept their planned day.' : viewer ? 'The district supervisor decides on what is known.'
          : 'You do not have to wait. Decide and confirm the plan on what is known; a team with no data keeps its planned day, and you can run again when it syncs.';
      } else {
        h = 'Day ' + S.day + (closed ? ' closed at ' : ' stands at ') + fmt(tot) + ' of ' + fmt(plan) + '.' +
          (typeof finish === 'number' ? (finish > DAYS ? ' At this pace the work runs to <em>Day ' + finish + '</em>; the plan ends on Day ' + DAYS + '.' : ' At this pace the campaign finishes by Day ' + DAYS + '.') : '');
        sub = closed ? 'This day is closed: it can be read, not changed.' : viewer ? (S.confirmed ? 'The plan for Day ' + (S.day + 1) + ' is confirmed.' : 'The district supervisor is deciding. You see the plan once it is confirmed.')
          : S.confirmed ? 'All done for today. The plan for Day ' + (S.day + 1) + ' is confirmed.'
            : open ? (open === 1 ? '1 decision is waiting.' : open + ' decisions are waiting.') : R.length ? 'Every risk has a next action. Check tomorrow\u2019s targets and confirm.' : 'No rule raised a risk today. Check tomorrow\u2019s targets and confirm.';
      }
      const target = RX && RX.target ? RX.target() || plan * DAYS : 0, before = RX && RX.before ? RX.before() : null;
      if (target && before !== null && S.view !== 'close') { // at the end of the day the same figures sit beside the plan
        const pct = Math.round((before + tot) / target * 100), due = Math.round(S.day / DAYS * 100);
        bar = '<div id="sps-bar" title="' + fmt(before + tot) + ' of ' + fmt(target) + ' children reached"><span><i style="width:' + Math.min(100, pct) + '%"></i><u style="left:' + Math.min(100, due) + '%"></u></span>' +
          '<em><b>' + pct + '%</b> of the campaign reached. The plan expected ' + due + '% by the end of Day ' + S.day + '.</em></div>';
      }
    }
    const html = '<p class="when">' + esc(when) + '</p><h1>' + h + '</h1>' + bar + (sub ? '<p class="sub">' + esc(sub) + '</p>' : '');
    if (lead.dataset.html !== html) { lead.dataset.html = html; lead.innerHTML = html; }
  }

  function news() { // late data: the plan is flagged and compared, never changed on its own
    const viewer = !!(RX && RX.viewer), moved = RX && RX.news ? RX.news() : null, sent = RX && RX.sent ? RX.sent() : null;
    const late = T.filter((t) => syncOf(t) === 'late'), names = (ids) => ids.map((id) => (T.find((t) => t.id === id) || {n: id}).n).join(', ');
    let html = '';
    if (S.view === 'end' || S.view === 'live' || S.day !== TODAY) html = ''; // late data belongs to the evening: during the day the run has not happened yet
    else if (moved) {
      html = '<span class="sps-tag">New data available</span><b>Data that arrived after version ' + moved.version + ' was confirmed changes ' + (moved.teams.length === 1 ? 'one target' : moved.teams.length + ' targets') + '</b>' +
        '<p>Version ' + moved.version + ' is not changed and is still what the teams have.</p>' +
        '<table><thead><tr><th>Team</th><th>Version ' + moved.version + '</th><th>With the new data</th><th>Difference</th></tr></thead><tbody>' +
        moved.teams.map((t) => '<tr><td><b>' + esc(t.name) + '</b></td><td>' + fmt(t.was) + '</td><td><b>' + fmt(t.now) + '</b></td><td>' + (t.now > t.was ? '+' : '\u2212') + fmt(Math.abs(t.now - t.was)) + '</td></tr>').join('') + '</tbody></table>' +
        (viewer ? '<p>The district supervisor decides whether a new version is sent.</p>'
          : '<div class="sps-act"><button class="btn brand" data-do="plan">Check the plan and confirm version ' + (moved.version + 1) + '</button><span>If you leave it, the teams keep version ' + moved.version + '.</span></div>');
    } else if (late.length && !S.refreshed && !viewer) {
      html = '<span class="sps-tag">New data available</span><b>' + (late.length === 1 ? late[0].n + ' synced' : late.length + ' teams synced') + ' after the evening run</b>' +
        '<p>The records are counted under the day the work was done, so today\u2019s figures will change.' + (sent && S.confirmed ? ' Version ' + sent.version + ' of the plan was confirmed before this data; it stays as it is until you confirm a new one.' : '') + '</p>' +
        '<div class="sps-act"><button class="btn brand" data-do="refresh">Run again with the latest data</button><span>Your decisions are kept.</span></div>';
    } else if (sent && S.confirmed && (sent.not_synced || []).length) {
      html = '<b>Version ' + sent.version + ' was confirmed without data from ' + esc(names(sent.not_synced)) + '</b><p>' + (sent.not_synced.length === 1 ? 'That team keeps' : 'Those teams keep') +
        ' the planned day. When the data arrives, the plan is flagged here and you choose whether to send a new version.</p>';
    }
    if (flag.dataset.html !== html) { flag.dataset.html = html; flag.innerHTML = html; if (html && seen) flag.classList.add('sps-in'); }
    flag.hidden = !html;
  }

  const liveBox = document.getElementById('live'), what = el('button', {id: 'sps-whatif', className: 'btn', hidden: true});
  if (liveBox) (document.getElementById('lside') || liveBox).before(what);
  what.onclick = () => { sheet.classList.toggle('sps-whatif'); window.draw(); };

  function received() { // one line on which teams' data is in; the table is one step away
    const show = S.view === 'close';
    let html = '';
    sheet.dataset.view = S.view;
    what.hidden = S.view !== 'live';
    what.textContent = sheet.classList.contains('sps-whatif') ? 'Hide the estimate' : 'If the day continues like this: the estimate and the ways to finish';
    if (S.view === 'live') {
      const L = LIVE[S.day] || {off: []}, off = T.filter((t) => L.off.includes(t.id)), n = T.length;
      html = '<span class="dots">' + T.map((t) => '<i class="' + (L.off.includes(t.id) ? 'none' : 'ok') + '"></i>').join('') + '</span><span class="grow">' +
        (off.length ? '<b>' + (n - off.length) + ' of ' + n + ' teams sending.</b> ' + esc(off.map((t) => t.n).join(', ')) + (off.length === 1 ? ' has' : ' have') + ' sent nothing today: unknown, not zero.'
          : '<b>All ' + n + ' teams sending.</b>') + ' Records received before ' + esc(L.at || '14:00') + '.</span>';
      sync.className = off.length ? 'part' : '';
      if (sync.dataset.html !== html) { sync.dataset.html = html; sync.innerHTML = html; }
      sync.hidden = false;
      return;
    }
    if (show) {
      const st = T.map((t) => syncOf(t)), none = T.filter((t, i) => st[i] === 'none'), late = st.filter((x) => x === 'late').length, n = T.length;
      const words = ['', 'one', 'two', 'three', 'four', 'five', 'six'], w = (k) => words[k] || String(k);
      html = '<span class="dots">' + st.map((x) => '<i class="' + x + '"></i>').join('') + '</span><span class="grow">' +
        (none.length ? '<b>' + (n - none.length) + ' of ' + n + ' teams received.</b> ' + esc(none.map((t) => t.n).join(', ')) + (none.length === 1 ? ' has' : ' have') + ' sent nothing: ' + (none.length === 1 ? 'its' : 'their') + ' gap is unknown, not zero.'
          : '<b>All ' + n + ' teams received</b>' + (late ? ', ' + w(late) + ' of them late.' : '.')) + '</span><button class="btn">Team by team</button>';
    }
    sync.className = show && T.some((t) => syncOf(t) === 'none') ? 'part' : '';
    if (sync.dataset.html !== html) { sync.dataset.html = html; sync.innerHTML = html; }
    sync.hidden = !html;
  }

  function outcomeRow(row) { // visits of the day that ended without a delivery, shown also when every count is zero
    const o = RX && RX.outcomes ? RX.outcomes() : null;
    if (!o) return '';
    const n = o.refused + o.closed + o.visited + o.ineligible + o.other;
    return row(fmt(n), 'visits on Day ' + S.day + ' without a delivery: ' + fmt(o.refused) + ' refused, ' + fmt(o.closed) + ' door closed, ' + fmt(o.visited) +
      ' visited only, ' + fmt(o.ineligible) + ' not eligible' + (o.other ? ', ' + fmt(o.other) + ' other' : '') + '.');
  }
  function standing() { // where the campaign stands, beside tomorrow's plan
    const tot = T.reduce((a, t) => a + done(t), 0), plan = PT();
    const target = RX && RX.target ? RX.target() || plan * DAYS : 0, before = RX && RX.before ? RX.before() : null;
    let html = '';
    if (S.view === 'close' && target && before !== null) {
      const sofar = before + tot, left = Math.max(0, target - sofar), days = DAYS - S.day, due = Math.round(S.day / DAYS * 100);
      const row = (big, text) => '<div><b>' + big + '</b><span>' + text + '</span></div>';
      const owed = RX.arrears ? T.reduce((a, t) => a + RX.arrears(t), 0) : 0;
      html = '<div class="ph"><h3 class="grow">Where the campaign stands</h3></div><div id="sps-stats">' +
        row(fmt(tot), 'reached on Day ' + S.day + ', ' + Math.round(tot / plan * 100) + '% of the ' + fmt(plan) + ' planned') +
        row(Math.round(sofar / target * 100) + '%', 'of the campaign: ' + fmt(sofar) + ' of ' + fmt(target) + '. The plan expected ' + due + '% by now.') +
        (owed ? row(fmt(owed), 'in arrears: planned on the days before Day ' + S.day + ' and not reached') : '') +
        outcomeRow(row) +
        row(fmt(sofar / S.day), 'a day so far.' + (days > 0 ? ' Finishing on Day ' + DAYS + ' needs ' + fmt(left / days) + ' a day.' : ' ' + fmt(left) + ' are still to reach.')) + '</div>';
    }
    if (stand.dataset.html !== html) { stand.dataset.html = html; stand.innerHTML = html; }
    stand.hidden = !html;
  }

  // ---- notices: each can be closed, the ones that only inform leave after your next action, and all stay behind the bell ----
  const top = document.querySelector('.topbar'), bell = el('button', {id: 'sps-bell', className: 'btn', type: 'button'}), inbox = el('div', {id: 'sps-inbox', hidden: true});
  bell.setAttribute('aria-expanded', 'false');
  if (top) { (document.getElementById('refresh') || top.lastElementChild).before(bell); top.after(inbox); }
  const NKEY = 'sps-notes:' + (CAMP || 'main');
  let put = {}; try { put = JSON.parse(sessionStorage.getItem(NKEY) || '{}'); } catch (e) { put = {}; }
  const keep = () => { try { sessionStorage.setItem(NKEY, JSON.stringify(put)); } catch (e) { /* private mode: the notices just come back */ } };
  const noteKey = (x) => S.day + ':' + (x.querySelector('b') || x).textContent.trim().slice(0, 70);
  const notes = () => [...document.querySelectorAll('#sps-flow > div, #sps-flag, #daynote')].filter((x) => !x.hidden && x.textContent.trim());
  function tidy() {
    const list = S.view === 'end' ? [] : notes();
    list.forEach((x) => {
      const k = noteKey(x);
      if (!x.querySelector('.sps-x')) { const b = el('button', {className: 'sps-x', type: 'button', textContent: '\u00d7', title: 'Close. It stays in the notices list on top.'}); b.setAttribute('aria-label', 'Close this notice'); x.append(b); }
      x.dataset.note = k;
      x.classList.toggle('sps-away', !!put[k]);
    });
    const away = list.filter((x) => put[noteKey(x)]).length;
    const label = 'Notices' + (list.length ? ' \u00b7 ' + list.length : '');
    const html = '<svg class="ic" viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1112 0v5l2 2H4zM10 21h4"/></svg><span>' + label + '</span>' + (away ? '<i>' + away + '</i>' : '');
    if (bell.dataset.html !== html) { bell.dataset.html = html; bell.innerHTML = html; bell.title = away ? away + ' put away. Open to read them again.' : 'All notices for this day'; }
    if (!inbox.hidden) {
      const rows = list.map((x) => { const k = noteKey(x), c = x.cloneNode(true); c.querySelectorAll('button, form, table').forEach((b) => b.remove());
        return '<div class="row"><span class="grow">' + c.innerHTML + '</span><span class="st">' + (put[k] === 'closed' ? 'Closed by you' : put[k] ? 'Put away after your action' : 'Showing') + '</span>' +
          (put[k] ? '<button class="btn" data-show="' + esc(k) + '">Show again</button>' : '') + '</div>'; }).join('');
      const h = '<div class="ph"><h3 class="grow">Notices for Day ' + S.day + '</h3><button class="btn" data-shut="1">Close</button></div>' + (rows || '<p class="small" style="padding:12px 16px">Nothing to read for this day.</p>');
      if (inbox.dataset.html !== h) { inbox.dataset.html = h; inbox.innerHTML = h; }
    }
  }
  bell.onclick = () => { inbox.hidden = !inbox.hidden; bell.setAttribute('aria-expanded', String(!inbox.hidden)); tidy(); };
  inbox.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.shut) inbox.hidden = true; if (b.dataset.show) { put[b.dataset.show] = 0; delete put[b.dataset.show]; put['pin:' + b.dataset.show] = 1; keep(); } tidy(); };
  sheet.addEventListener('click', (e) => {
    const x = e.target.closest('.sps-x');
    if (x) { put[x.parentElement.dataset.note] = 'closed'; keep(); tidy(); e.stopPropagation(); return; }
    if (!e.target.closest('button, a') || e.target.closest('#sps-inbox')) return;
    // an action was taken: what only informed has been read. A notice that asks for something (it has its own button) stays until it is closed.
    notes().forEach((n) => { const k = n.dataset.note; if (k && !put[k] && !put['pin:' + k] && !n.querySelector('button:not(.sps-x), form')) put[k] = 'done'; });
    keep(); setTimeout(tidy, 60);
  }, true);
  setInterval(tidy, 900); // the service writes its notices after the screen is drawn

  function highlight() { // mark what appeared or changed since the last draw of the same view
    const now = {}, same = sig === [S.view, S.day, S.step].join();
    document.querySelectorAll('#stage .ddone [data-undo], #stage .dcard .btn.go, #plan [data-tgt], #stage [data-tgt]').forEach((x) => {
      const card = x.closest('.ddone, .dcard'), k = card ? (x.dataset.undo ? 'done:' + x.dataset.undo : 'open:' + x.dataset.r) : 'tgt:' + x.dataset.tgt, v = card ? '' : x.value;
      now[k] = v;
      if (!same || !seen) return;
      if (!(k in seen)) (card || x).classList.add('sps-in');
      else if (seen[k] !== v) x.classList.add('sps-chg');
    });
    seen = now;
    sig = [S.view, S.day, S.step].join();
  }

  function after() { try { menu(); headline(); received(); standing(); news(); highlight(); tidy(); } catch (e) { console.warn('frame:', e.message); } }
  const plain = window.draw;
  window.draw = function () { plain.apply(this, arguments); after(); };
  window.spsFrame = after;
  after();
})();
