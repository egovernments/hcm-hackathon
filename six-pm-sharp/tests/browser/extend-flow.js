// Extension and handover on the supervisor screen.
// node extend-flow.js <base> <outdir> [logins.env planner-login viewer-login]
// Passwords are read from the file inside this script and never printed.
const {chromium} = require('playwright-core');
const fs = require('fs');
const [base, out, loginsFile, plannerName, viewerName] = process.argv.slice(2);
let bad = 0;
const ok = (cond, text, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + text + (extra ? ' | ' + extra : '')); if (!cond) bad++; };
const logins = loginsFile ? Object.fromEntries(fs.readFileSync(loginsFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })) : {};

async function api(page, method, path, body) {
  return page.evaluate(async ([m, p, b]) => {
    const r = await fetch(p, {method: m, headers: b ? {'Content-Type': 'application/json'} : {}, body: b ? JSON.stringify(b) : undefined});
    return {status: r.status, body: await r.json().catch(() => ({}))};
  }, [method, path, body]);
}
async function open(ctx, name, errors) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base + '/', {waitUntil: 'domcontentloaded'});
  if (name) {
    const r = await api(page, 'POST', '/api/session', {username: name, password: logins[name]});
    ok(r.status === 200, 'sign-in as ' + name, 'status ' + r.status);
    await page.goto(base + '/', {waitUntil: 'domcontentloaded'});
  }
  await page.waitForFunction(() => /Connected to the service/.test((document.getElementById('sps-chip') || {}).textContent || ''), null, {timeout: 120000});
  await page.waitForSelector('#sps-flow > *', {state: 'attached', timeout: 120000}).then(() => page.click('#views [data-v="close"]'));
  return page;
}
const flowText = (page) => page.evaluate(() => document.getElementById('sps-flow').innerText);
const planTargets = (page) => page.evaluate(() => [...document.querySelectorAll('#plan .tgt')].map((e) => Number(e.textContent.replace(/\D/g, ''))));

(async () => {
  const browser = await chromium.launch({channel: 'chrome'});
  const errors = [];
  const A = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 1440, height: 1100}});
  const B = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 1440, height: 1100}});

  // start clean
  let p = await open(A, plannerName, errors);
  let r = await api(p, 'POST', '/api/days/2/reset', {});
  ok(r.status === 200, 'day reset by the planner', 'status ' + r.status);
  await p.reload(); await p.waitForSelector('#sps-flow > *', {state: 'attached', timeout: 120000}).then(() => p.click('#views [data-v="close"]'));
  const v0 = (await api(p, 'GET', '/api/days/2')).body;
  const c0 = (await api(p, 'GET', '/api/campaign/summary')).body;
  ok(v0.role === 'planner' && !v0.extension, 'planner view, no extension', 'total days ' + v0.total_days + ', plan total ' + v0.plan.check.total + ', most possible ' + v0.plan.check.most_possible);
  ok(/You prepare the plan for Day 3/.test(await flowText(p)), 'screen says who prepares the plan');
  const before = await planTargets(p);
  ok(before.length === v0.teams.length && before.every((n, i) => n === v0.plan.teams[i].target), 'screen targets equal the service plan before the extension', JSON.stringify(before));

  // the viewer before confirmation
  if (viewerName) {
    const q = await open(B, viewerName, errors);
    const w = (await api(q, 'GET', '/api/days/2')).body;
    ok(w.role === 'viewer' && w.plan.waiting, 'facility supervisor: plan not visible before confirmation');
    ok(/not confirmed yet/.test(await flowText(q)), 'facility screen says the plan is not confirmed yet');
    ok(/has not confirmed the plan/.test(await q.evaluate(() => document.getElementById('plan').innerText)), 'facility screen shows no targets for tomorrow');
    const d = await api(q, 'POST', '/api/days/2/decisions', {key: w.recommendations[0].key, action: 0});
    ok(d.status === 403, 'facility supervisor cannot decide', 'status ' + d.status);
    const e = await api(q, 'POST', '/api/campaign/extension', {days: 1});
    ok(e.status === 403, 'facility supervisor cannot extend', 'status ' + e.status);
    ok(await q.evaluate(() => !document.getElementById('sps-extend')), 'facility screen has no extend button');
    await q.screenshot({path: out + '/ext-viewer-waiting.png', fullPage: true});
    await q.close();
  }

  // confirm, then extend: the confirmed plan becomes outdated
  r = await api(p, 'POST', '/api/days/2/plan/confirm', {});
  ok(r.status === 200 && r.body.plan.confirmed && r.body.plan.sent.facility === 1 && r.body.plan.sent.teams === v0.teams.length, 'confirm: 1 notice to the facility supervisor and one to each team', JSON.stringify(r.body.plan.sent));
  await p.reload(); await p.waitForSelector('#sps-flow > *', {state: 'attached', timeout: 120000}).then(() => p.click('#views [data-v="close"]'));
  await p.click('#sps-extend');
  await p.fill('#sps-extdays', '2');
  await p.fill('#sps-extwhy', 'Rain stopped the work on Day 2');
  await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('#sps-extform button[type=submit]')]);
  await p.waitForFunction(() => /Connected to the service/.test((document.getElementById('sps-chip') || {}).textContent || ''), null, {timeout: 120000});
  await p.waitForSelector('#sps-unextend', {timeout: 30000});
  const v1 = (await api(p, 'GET', '/api/days/2')).body, c1 = (await api(p, 'GET', '/api/campaign/summary')).body;
  ok(v1.total_days === v0.total_days + 2 && c1.target === c0.target, 'two days added, target unchanged', v0.total_days + ' -> ' + v1.total_days + ' days, target ' + c1.target);
  const left = v1.total_days - 2;
  ok(v1.plan.teams.every((t) => t.target === v1.plan.spread[t.id].target && v1.plan.spread[t.id].days === left), 'each team: what is left spread over ' + left + ' days', JSON.stringify(v1.plan.teams.map((t) => [t.id, t.target])));
  ok(v1.plan.check.total < v0.plan.check.total, 'tomorrow is lighter than before', v0.plan.check.total + ' -> ' + v1.plan.check.total + ' (most possible ' + v1.plan.check.most_possible + ')');
  ok(v1.plan.outdated && !v1.plan.confirmed, 'the plan confirmed before the extension must be confirmed again');
  const txt = await flowText(p);
  ok(/Campaign extended by 2 days/.test(txt) && /confirmed before the extension/.test(txt), 'screen shows the extension and asks to confirm again');
  const after = await planTargets(p);
  ok(after.every((n, i) => n === v1.plan.teams[i].target), 'screen targets equal the recalculated plan', JSON.stringify(after));
  const sch = c1.schedule;
  ok(sch.length === v1.total_days && sch[0].achieved !== null && sch[1].state === 'today' && sch[sch.length - 1].state === 'added', 'schedule: every day with target and achieved', JSON.stringify(sch.map((d) => [d.day, d.state, d.target, d.achieved])));
  const leftKids = c1.target - sch.filter((d) => d.achieved !== null).reduce((a, d) => a + d.achieved, 0), toCome = sch.filter((d) => d.achieved === null).reduce((a, d) => a + d.target, 0);
  ok(toCome >= leftKids && toCome < leftKids + left * v1.teams.length, 'targets of the days to come add up to what is left', leftKids + ' left, ' + toCome + ' planned');
  await p.screenshot({path: out + '/ext-planner-extended.png', fullPage: true});
  await p.evaluate(() => { document.querySelector('#views button[data-v="end"]').click(); });
  await p.waitForFunction(() => /Target and achieved, day by day/.test(document.getElementById('sumv').innerText), null, {timeout: 20000});
  ok(true, 'campaign summary shows the day-by-day table');
  await p.screenshot({path: out + '/ext-campaign-table.png', fullPage: true});

  if (viewerName) {
    let q = await open(B, viewerName, errors);
    ok((await api(q, 'GET', '/api/days/2')).body.plan.waiting, 'facility supervisor: the outdated plan is not shown as current');
    await q.close();
    r = await api(p, 'POST', '/api/days/2/plan/confirm', {});
    ok(r.status === 200 && r.body.plan.confirmed && !r.body.plan.outdated, 'planner confirms again: version ' + r.body.plan.published.version);
    q = await open(B, viewerName, errors);
    const w = (await api(q, 'GET', '/api/days/2')).body;
    ok(!w.plan.waiting && w.plan.teams.every((t, i) => t.target === r.body.plan.teams[i].target), 'facility supervisor now sees the confirmed plan', JSON.stringify(w.plan.teams.map((t) => t.target)));
    const seen = await planTargets(q);
    ok(seen.every((n, i) => n === w.plan.teams[i].target), 'facility screen shows the confirmed targets', JSON.stringify(seen));
    ok(await q.evaluate(() => !!document.getElementById('sps-notices')) && /is confirmed \(version 2\)/.test(await flowText(q)), 'facility screen shows the notice');
    ok(await q.evaluate(() => document.getElementById('confirm').disabled), 'facility screen: confirm is disabled');
    await q.screenshot({path: out + '/ext-viewer-confirmed.png', fullPage: true});
    const n0 = (await api(q, 'GET', '/api/days/2/notices?to=facility')).body;
    await q.click('#sps-read');
    await q.waitForFunction(() => !document.getElementById('sps-read'), null, {timeout: 15000});
    const n1 = (await api(q, 'GET', '/api/days/2/notices?to=facility')).body;
    ok(n0.unseen >= 1 && n1.unseen === 0, 'notice marked as read', n0.unseen + ' -> ' + n1.unseen);
    const t = (await api(q, 'GET', '/api/days/2/notices?to=team:' + w.teams[0].id)).body;
    ok(t.notices.length >= 1 && t.notices[0].lines.length >= 1, 'team notice carries what the team does tomorrow', t.notices[0].lines[0]);
    await q.close();
  }

  // put everything back
  r = await api(p, 'DELETE', '/api/campaign/extension');
  ok(r.status === 200 && r.body.total_days === v0.total_days, 'extension taken back', 'total days ' + r.body.total_days);
  r = await api(p, 'POST', '/api/days/2/reset', {});
  const v9 = r.body;
  ok(r.status === 200 && !v9.extension && v9.plan.check.total === v0.plan.check.total && v9.recommendations.length === v0.recommendations.length, 'day reset: same plan and risks as at the start', v9.plan.check.total + ', ' + v9.recommendations.length + ' risks');
  ok(errors.length === 0, 'no script errors', JSON.stringify(errors));
  await browser.close();
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL script: ' + e.message); process.exit(2); });
