// A real campaign day where one team sent nothing: where it shows and which actions are offered.
// node unsynced-demo.js <base> <logins.env> <planner> [fast|check]   The password is read here and never printed.
const {chromium} = require('playwright-core');
const fs = require('fs');
const [base, loginsFile, planner, mode] = process.argv.slice(2);
const SHOW = mode !== 'check', FAST = mode === 'fast' ? 2 : 1, C = 'gujarat-azt-2026';
const logins = Object.fromEntries(fs.readFileSync(loginsFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const wait = (ms) => new Promise((r) => setTimeout(r, SHOW ? ms / FAST : 300));
let bad = 0; const ok = (c, t, x) => { console.log((c ? 'PASS ' : 'FAIL ') + t + (x ? ' | ' + x : '')); if (!c) bad++; };
(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: !SHOW, slowMo: SHOW ? 120 / FAST : 0, args: ['--start-maximized']});
  const p = await (await browser.newContext({ignoreHTTPSErrors: true, viewport: SHOW ? null : {width: 1440, height: 1100}})).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  const api = (m, path, body) => p.evaluate(async ([m, q, x]) => { const r = await fetch(q, {method: m, headers: x ? {'Content-Type': 'application/json'} : {}, body: x ? JSON.stringify(x) : undefined}); return {status: r.status, body: await r.json().catch(() => ({}))}; }, [m, path, body]);
  const cap = (t) => SHOW && p.evaluate((t) => { let c = document.getElementById('demo-cap'); if (!c) { c = document.createElement('div'); c.id = 'demo-cap'; document.body.append(c);
    c.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:99;background:#1A2550;color:#fff;font:600 18px/1.35 "DM Sans",system-ui,sans-serif;padding:14px 22px;border-radius:14px;max-width:80vw;box-shadow:0 8px 30px rgba(0,0,0,.35)'; } c.textContent = t; }, t);
  const to = (sel) => p.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({block: 'center', behavior: 'smooth'}); }, sel);
  const mark = (sel) => p.evaluate((s) => document.querySelectorAll(s).forEach((e) => { e.style.outline = '4px solid #F47738'; e.style.outlineOffset = '3px'; }), sel);
  const ready = async () => { await p.waitForFunction(() => /Connected to the service/.test((document.getElementById('sps-chip') || {}).textContent || ''), null, {timeout: 120000}); await p.waitForSelector('#sps-flow > *', {state: 'attached', timeout: 120000}).then(() => p.click('#views [data-v="close"]')); };

  await p.goto(base + '/campaigns.html', {waitUntil: 'domcontentloaded'});
  await api('POST', '/api/session', {username: planner, password: logins[planner]});
  await api('POST', '/api/c/' + C + '/days/1/reset', {});
  await p.goto(base + '/campaigns.html', {waitUntil: 'networkidle'}); await p.waitForSelector('#camps tr td b', {timeout: 120000});
  await cap('Campaigns: open the Gujarat campaign. It is on Day 1 of 4.'); await wait(6000);
  await p.goto(base + '/?c=' + C, {waitUntil: 'domcontentloaded'}); await ready();
  const v = (await api('GET', '/api/c/' + C + '/days/1')).body, t3 = v.teams.find((t) => t.sync === 'none');
  ok(!!t3 && v.editable, 'real data: ' + (t3 ? t3.name : '?') + ' planned ' + (t3 ? t3.planned : '?') + ' and sent nothing on Day 1');
  await p.evaluate(() => document.querySelector('#views button[data-v="close"]').click()); await wait(800);
  await p.evaluate(() => document.querySelector('#steps button[data-s="0"]').click()); await to('#statusline');
  await mark('#statusline .p-high');
  ok(/1 team not synced/.test(await p.textContent('#statusline')), 'the status line says: 1 team not synced');
  await cap('Close the day. The status line already says: 1 team not synced.'); await wait(6000);
  await to('#stage table');
  const rowText = await p.evaluate((n) => [...document.querySelectorAll('#stage tbody tr')].find((r) => r.innerText.includes(n)).innerText.replace(/\s+/g, ' '), t3.name);
  ok(/Nothing received/.test(rowText), 'step 1 lists it: ' + rowText);
  await p.evaluate((n) => { const r = [...document.querySelectorAll('#stage tbody tr')].find((x) => x.innerText.includes(n)); r.style.outline = '4px solid #F47738'; }, t3.name);
  await cap('Step 1 · Is the data complete? ' + t3.name + ': nothing received. The other teams sent data, some of it late.'); await wait(8000);
  const btn = p.locator('#stage [data-notify="' + t3.id + '"]');
  ok(await btn.count() === 1, 'a "notify" button is offered for that team');
  await cap('The first action is right here: notify the team to sync.'); await wait(3500);
  await btn.click(); await wait(3000);

  await p.evaluate(() => document.querySelector('#steps button[data-s="2"]').click()); await to('#stage .dcard');
  const card = await p.evaluate(() => document.querySelector('#stage .dcard').innerText.replace(/\s+/g, ' '));
  ok(/Planned work, nothing received/i.test(card) && /Critical/i.test(card), 'step 3: the first card is the critical risk for that team');
  await mark('#stage .dcard:first-of-type');
  await cap('Decide before you leave. Top of the list, critical: planned work, nothing received.'); await wait(8000);
  const acts = await p.evaluate(() => [...document.querySelector('#stage .dcard').querySelectorAll('button[data-act]')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()));
  ok(acts.length === 4, 'four actions offered', acts.join(' / '));
  await cap('The set of actions: notify the team, call the team lead, stand the team down and share its work, or raise it to the district supervisor.'); await wait(9000);
  await p.click('#stage .dcard .btn.go'); await wait(2500);
  await to('#plan');
  await cap('The chosen action is saved, and the plan on the right says it is based on incomplete data.'); await wait(8000);
  const d = (await api('GET', '/api/c/' + C + '/days/1')).body.recommendations.find((r) => r.rule_id === 'nothing_received');
  ok(!!(d && d.decision), 'the decision is stored by the service');
  ok(/incomplete data/i.test(await p.textContent('#plan')), 'the plan panel warns about incomplete data');

  await cap('End of the demo. Putting this day back as it was.'); await wait(2500);
  const r = await api('POST', '/api/c/' + C + '/days/1/reset', {});
  ok(r.status === 200 && !r.body.recommendations.some((x) => x.decision), 'day reset');
  ok(errs.length === 0, 'no script errors', JSON.stringify(errs));
  await browser.close(); console.log(bad ? 'FAILED: ' + bad : 'all passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('stopped: ' + e.message.split('\n')[0]); process.exit(2); });
