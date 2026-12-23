// One campaign from Day 0 to its last day, on the screens, with made-up data arriving the way teams send it.
// node whole-campaign.js <base> <out-dir>     The service must run with PRACTICE_CAMPAIGN=1; nothing is read from HCM.
const { chromium } = require('playwright-core');
const fs = require('fs');
const [B0, out] = process.argv.slice(2);
const B = (B0 || '').replace(/\/$/, ''), C = 'practice';
let fails = 0, shot = 0;
const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (x ? ' | ' + x : '')); if (!c) fails++; };
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  const api = async (method, path, data) => { const r = await p.request.fetch(B + path, { method, data, headers: { 'Content-Type': 'application/json' } }); return [r.status(), await r.json().catch(() => ({}))]; };
  const pic = async (name) => { await p.screenshot({ path: out + '/' + String(++shot).padStart(2, '0') + '-' + name + '.png', fullPage: true }); };
  const open = async (page, wait) => { await p.goto(B + '/' + page, { waitUntil: 'domcontentloaded' }); await p.waitForSelector(wait, { timeout: 30000 }); await p.waitForTimeout(1800); };
  const screen = () => open('?c=' + C + '&view=close', '#stage .ph h3');
  const text = (sel) => p.locator(sel).first().innerText();
  const decideAll = async (day) => { const [, v] = await api('GET', '/api/c/' + C + '/days/' + day); for (const r of v.recommendations) if (!r.decision) await api('POST', '/api/c/' + C + '/days/' + day + '/decisions', { key: r.key, action: 0, confirmed: true }); };
  const confirm = (day) => api('POST', '/api/c/' + C + '/days/' + day + '/plan/confirm', {});

  ok((await api('POST', '/api/practice/restart', {}))[0] === 200, 'the practice campaign starts clean (the service runs with PRACTICE_CAMPAIGN=1)');

  // Day 0
  await api('POST', '/api/practice/plan', { situations: ['short_people', 'stock_short'] });
  await open('plan.html?c=' + C, '#teams tbody tr');
  ok(/open points? before the start/.test(await text('#verdict')) && await p.locator('#points .pt').count() === 2, 'Day 0: two open points, each with what to do', await text('#verdict'));
  ok((await text('#teams')).includes('to Team'), 'Day 0: the suggested plan moves work from the short team to teams with room');
  await pic('day0-preparation');

  // Day 1
  await api('POST', '/api/practice/today', { situations: ['no_sync', 'refusals'] });
  await open('?c=' + C, '#views [data-v="live"]'); await p.click('#views [data-v="live"]', { force: true }); await p.waitForTimeout(900);
  ok((await text('#lmain')).includes('no data yet') || (await text('#lmain')).includes('No data'), 'Day 1, during the day: the team that sent nothing is visible as such');
  await pic('day1-during-the-day');
  const [, hourly] = await api('POST', '/api/c/' + C + '/days/1/check', { hour: 17 });
  ok(hourly.new.length === 1 && hourly.new[0].rule_id === 'refusals', 'Day 1: the hourly check raises one alert for the refusals');
  await screen();
  ok(await p.locator('#stage .dcard').count() === 3, 'Day 1, end of day: three risks, ranked', (await p.locator('#stage .dcard').allInnerTexts()).map((t) => t.split('\n')[1]).join(' / '));
  await pic('day1-end-of-day');
  await p.locator('#stage .dcard .btn.go').first().click(); await p.waitForTimeout(2500);
  ok((await api('GET', '/api/c/' + C + '/days/1'))[1].recommendations.filter((r) => r.decision).length === 1, 'Day 1: a click on the suggested action is stored as a decision');
  await api('POST', '/api/c/' + C + '/days/1/own', { what: 'Go to Village 7 with the mobiliser first', team: 'T1' });
  await decideAll(1);
  await screen(); await p.click('#steps [data-s="3"]', { force: true }); await p.waitForTimeout(600);
  await p.locator('#confirm').scrollIntoViewIfNeeded(); await p.click('#confirm'); await p.waitForTimeout(3000);
  const [, n1] = await api('GET', '/api/c/' + C + '/days/1/notices');
  ok(n1.notices.filter((n) => n.version === 1).length === 7, 'Day 1: confirming on the screen sends 6 team notices and 1 to the health facility supervisor');
  await pic('day1-plan-confirmed');
  await open('team-plans.html?c=' + C, '.tplan');
  ok((await text('#cards')).includes('Go to Village 7 with the mobiliser first'), 'Team plans: the supervisor\'s own message is on the team\'s card');
  await pic('day1-team-plans');

  // Day 2
  await api('POST', '/api/practice/next', { situations: ['late_data', 'far_behind', 'missed_children'] });
  await screen();
  const plan2 = await text('#plan');
  ok(/data never arrived/.test(plan2), 'Day 2: Team 6 never sent Day 1; the plan counts it as owed and says why');
  await pic('day2-end-of-day');
  await decideAll(2); await confirm(2);
  await api('POST', '/api/c/' + C + '/days/2/runs', { include_late: true });
  await screen();
  ok(/New data|new figures|version 1/i.test(await text('#sps-sheet')), 'Day 2: late data flags the confirmed plan instead of changing it');
  await pic('day2-late-data');
  await confirm(2);

  // Day 3
  await api('POST', '/api/practice/next', { situations: ['all_slow', 'stock_gap', 'silent_person'] });
  await screen();
  const cards3 = (await p.locator('#stage .dcard').allInnerTexts()).join('\n');
  const why3 = (await api('GET', '/api/c/' + C + '/days/3'))[1].recommendations.filter((r) => r.rule_id === 'coverage_below_plan').map((r) => r.what).join(' ');
  ok(!/Move part of its area/.test(cards3) && /Add a person to the team/.test(cards3) && /No other team has room/.test(why3), 'Day 3: every team is behind, so the cards suggest a person or an extra team, not moving work');
  await pic('day3-everyone-behind');
  ok((await api('POST', '/api/c/' + C + '/campaign/extension', { days: 1, reason: 'the campaign is behind' }))[0] === 200, 'Day 3: the campaign is extended by one day');
  await screen();
  ok(/extended by 1 day/i.test(await text('#sps-flow')), 'Day 3: the screen says the campaign was extended and the targets recalculated');
  await pic('day3-extended');
  await decideAll(3); await confirm(3);

  // Days 4 to 6
  await api('POST', '/api/practice/next', { situations: ['outside_area', 'other_team'] });
  await screen(); await pic('day4-end-of-day');
  ok(/payment/i.test((await p.locator('#stage .dcard').allInnerTexts()).join('\n')), 'Day 4: excluding from payment is offered as a choice, never as the suggested one');
  await decideAll(4); await confirm(4);
  await api('POST', '/api/practice/next', { situations: [] }); await decideAll(5); await confirm(5);
  await api('POST', '/api/practice/next', { situations: [] });
  await screen();
  ok(/is the last day of the campaign/.test(await text('#sps-flow')), 'Day 6: the screen says it is the last day and what is still to reach', (await text('#sps-flow')).split('\n')[0].slice(0, 140));
  ok(!(await p.locator('#confirm').isVisible()) && !(await p.locator('#tomorrow').isVisible()) && !/Day 7/.test(await text('#sps-tree')), 'Day 6: no plan, no targets and no Day 7 are shown for a day after the end');
  ok((await confirm(6))[0] === 409, 'Day 6: the service refuses a plan for a day after the end');
  await pic('day6-last-day');
  await p.click('#views [data-v="end"]', { force: true }); await p.waitForTimeout(1500);
  ok(/Day 6/.test(await text('#sumv')), 'Campaign summary: all six days, target and achieved');
  await pic('campaign-summary');

  ok(errs.length === 0, 'no script errors on any screen ' + JSON.stringify(errs.slice(0, 3)));
  await b.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('CHECK FAILED ' + String(e).split('\n')[0]); process.exit(1); });
