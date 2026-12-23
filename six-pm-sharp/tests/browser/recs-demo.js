// The district supervisor chooses actions and adds recommendations; the health facility supervisor sees them after confirmation.
// node recs-demo.js <base> <logins.env> <planner> <viewer> [show|check]   (check = no window, short waits, prints PASS/FAIL)
const {chromium} = require('playwright-core');
const fs = require('fs');
const [base, loginsFile, planner, viewer, mode] = process.argv.slice(2);
const SHOW = mode !== 'check';
const logins = Object.fromEntries(fs.readFileSync(loginsFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const FAST = mode === 'fast' ? 2 : 1;
const wait = (ms) => new Promise((r) => setTimeout(r, SHOW ? ms / FAST : 300));
let bad = 0;
const ok = (c, t, x) => { console.log((c ? 'PASS ' : 'FAIL ') + t + (x ? ' | ' + x : '')); if (!c) bad++; };

async function caption(page, who, text) {
  if (!SHOW) return;
  await page.evaluate(([w, t]) => {
    let c = document.getElementById('demo-cap');
    if (!c) { c = document.createElement('div'); c.id = 'demo-cap'; document.body.append(c);
      c.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:99;background:#1A2550;color:#fff;font:600 18px/1.35 "DM Sans",system-ui,sans-serif;padding:14px 22px;border-radius:14px;max-width:80vw;box-shadow:0 8px 30px rgba(0,0,0,.35)'; }
    c.innerHTML = '';
    const b = document.createElement('span'); b.textContent = w + '  '; b.style.cssText = 'color:#F9B67C';
    c.append(b, t);
  }, [who, text]);
}
const api = (page, m, path, body) => page.evaluate(async ([m, q, x]) => { const r = await fetch(q, {method: m, headers: x ? {'Content-Type': 'application/json'} : {}, body: x ? JSON.stringify(x) : undefined}); return {status: r.status, body: await r.json().catch(() => ({}))}; }, [m, path, body]);
async function ready(page) {
  await page.waitForFunction(() => /Connected to the service/.test((document.getElementById('sps-chip') || {}).textContent || ''), null, {timeout: 120000});
  await page.waitForSelector('#sps-flow > *', {state: 'attached', timeout: 120000}).then(() => page.click('#views [data-v="close"]'));
}
async function open(browser, name) {
  const ctx = await browser.newContext({ignoreHTTPSErrors: true, viewport: SHOW ? null : {width: 1440, height: 1000}});
  const page = await ctx.newPage();
  page.on('pageerror', (e) => ok(false, 'script error', String(e)));
  await page.goto(base + '/', {waitUntil: 'domcontentloaded'});
  await api(page, 'POST', '/api/session', {username: name, password: logins[name]});
  await page.goto(base + '/', {waitUntil: 'domcontentloaded'});
  await ready(page);
  return page;
}
const view = (page, v) => page.evaluate((v) => document.querySelector('#views button[data-v="' + v + '"]').click(), v);
const step = (page, n) => page.evaluate((n) => document.querySelector('#steps button[data-s="' + n + '"]').click(), n);
const to = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({block: 'center', behavior: 'smooth'}); }, sel);
const saved = (page) => page.waitForFunction(() => /Saved to the service|Plan stored/.test(document.getElementById('sps-chip').textContent), null, {timeout: 30000});
async function addOwn(page, toValue, text) {
  await to(page, '#own-text');
  await page.selectOption('#own-to', toValue);
  await page.click('#own-text');
  await page.type('#own-text', text, {delay: SHOW ? 35 / FAST : 0});
  await wait(1500);
  await page.click('[data-own]');
  await wait(1500);
}

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: !SHOW, slowMo: SHOW ? 120 / FAST : 0, args: ['--start-maximized']});
  const DS = 'District supervisor:', HF = 'Health facility supervisor:';
  const forTeam = 'Start at the market area before 08:00, families leave early', forUp = 'Two more vaccine carriers are needed for Day 3';

  const p = await open(browser, planner);
  await api(p, 'POST', '/api/days/2/reset', {});
  await p.reload(); await ready(p);
  const v0 = (await api(p, 'GET', '/api/days/2')).body, team = v0.teams[3];
  await view(p, 'close'); await step(p, 2); await to(p, '#stage');
  await caption(p, DS, 'Step 3: the risks the rules raised from today\'s data, most urgent first. Each comes with a suggested next action.'); await wait(8000);

  // choose the suggested action on the first risk, another action on the second
  await to(p, '#stage .dcard .btn.go');
  await caption(p, DS, 'Risk 1: take the suggested action with one click.'); await wait(4000);
  await p.click('#stage .dcard .btn.go'); await wait(2500);
  const other = await p.$('#stage .dcard .opt:not(.go)');
  if (other) { await other.scrollIntoViewIfNeeded(); await caption(p, DS, 'Next risk: choose another action than the suggested one.'); await wait(4000); await other.click(); await wait(2500); }
  await saved(p);
  const v1 = (await api(p, 'GET', '/api/days/2')).body;
  ok(v1.recommendations.filter((r) => r.decision).length === 2, 'two decisions stored by the service');

  // add own recommendations: one to a team, one upward
  await caption(p, DS, 'Now add a recommendation of your own, to a team: ' + team.name + '.'); await wait(3500);
  await addOwn(p, team.id, forTeam);
  await caption(p, DS, 'And one upward, to the campaign manager.'); await wait(3000);
  await addOwn(p, 'up2', forUp);
  await saved(p); await wait(1500);
  const v2 = (await api(p, 'GET', '/api/days/2')).body, own = v2.recommendations.filter((r) => r.rule_id === 'own');
  ok(own.length === 2 && own.every((r) => r.decision), 'both own recommendations stored by the service', own.map((r) => r.place + ': ' + r.what).join(' / '));
  ok(v2.plan.teams.find((t) => t.id === team.id).next.includes(forTeam), team.name + '\'s list for tomorrow carries the recommendation');
  await to(p, '#stage .own');
  await caption(p, DS, 'Both are saved with the plan. The team one is added to what ' + team.name + ' is told for tomorrow.'); await wait(7000);

  // the facility supervisor before confirmation
  let q = await open(browser, viewer);
  const w0 = (await api(q, 'GET', '/api/days/2')).body;
  ok(w0.plan.waiting && !w0.recommendations.some((r) => r.decision), 'facility supervisor sees none of it before confirmation');
  await view(q, 'close'); await step(q, 2); await to(q, '#stage');
  await caption(q, HF, 'Health facility supervisor, before confirmation: the risks are visible, the decisions and added recommendations are not.'); await wait(8000);
  await q.context().close();

  // confirm
  await p.bringToFront(); await step(p, 3); await to(p, '#confirm');
  await caption(p, DS, 'Confirm the plan and notify.'); await wait(4000);
  await p.click('#confirm');
  await p.waitForFunction(() => /confirmed at/.test(document.getElementById('sps-flow').innerText), null, {timeout: 30000});
  await to(p, '#sps-flow');
  await p.evaluate(() => { const d = document.getElementById('sps-teamnotices'); if (d) d.open = true; });
  await caption(p, DS, 'Confirmed. The notice for ' + team.name + ' includes the recommendation that was added.'); await wait(9000);
  const tn = (await api(p, 'GET', '/api/days/2/notices?to=team:' + team.id)).body;
  ok(tn.notices[0].lines.includes(forTeam), 'the team notice carries the added recommendation', tn.notices[0].lines.join(' | '));

  // the facility supervisor after confirmation
  q = await open(browser, viewer);
  const w1 = (await api(q, 'GET', '/api/days/2')).body, fn = (await api(q, 'GET', '/api/days/2/notices?to=facility')).body;
  ok(!w1.plan.waiting && w1.recommendations.filter((r) => r.decision).length === 4, 'facility supervisor now sees the 2 decisions and the 2 added recommendations');
  ok(fn.notices[0].lines.some((l) => l.includes(forTeam)) && fn.notices[0].lines.some((l) => l.includes(forUp)), 'the facility supervisor\'s notice lists both added recommendations');
  await view(q, 'close'); await to(q, '#sps-flow');
  await caption(q, HF, 'After confirmation: a notice that lists what the district supervisor decided and added.'); await wait(9000);
  await step(q, 2); await to(q, '#stage .own');
  const shown = await q.evaluate(() => document.getElementById('stage').innerText);
  ok(/added by the district supervisor \(2\)/i.test(shown) && shown.includes(forTeam) && shown.includes(forUp), 'facility screen lists both under "Added by the district supervisor"');
  await caption(q, HF, 'The chosen actions and the two added recommendations are shown, view only.'); await wait(9000);
  await q.context().close();

  await p.bringToFront();
  await caption(p, DS, 'End of the demo. Putting the demo day back as it was.'); await wait(3000);
  const r = await api(p, 'POST', '/api/days/2/reset', {});
  ok(r.status === 200 && !r.body.recommendations.some((x) => x.rule_id === 'own' || x.decision), 'demo day reset');
  await browser.close();
  console.log(bad ? 'FAILED: ' + bad : 'all passed');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('stopped: ' + e.message); process.exit(2); });
