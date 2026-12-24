// The evening was not finished: no plan was confirmed for today. The screen says so, and the Morning meeting page makes
// and confirms the plan from the day before; on Day 1, from the Day 0 preparation.
// Run against a service started with PRACTICE_CAMPAIGN=1 (made-up data; the campaign is started again):
//   node late-plan-check.js http://127.0.0.1:8080/
const {chromium} = require('playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8080/';
const C = 'c=practice';
let failed = 0;
const ok = (what, pass) => { console.log((pass ? 'ok   ' : 'FAIL ') + what); if (!pass) failed++; };
(async () => {
  const b = await chromium.launch({channel: 'chrome'});
  const p = await b.newPage({viewport: {width: 1440, height: 900}});
  const post = (path, data) => p.request.post(base + path, {data: data || {}});
  const day = async (d) => (await p.request.get(base + 'api/c/practice/days/' + d)).json();
  await post('api/practice/restart'); await post('api/practice/plan', {situations: []}); await post('api/practice/today', {situations: ['no_sync']});

  // Day 1: nobody confirmed the preparation
  ok('Day 1 says its plan is missing, to be taken from Day 0', ((await day(1)).plan_missing || {}).from_day === 0);
  await p.goto(base + '?' + C + '&view=live');
  await p.waitForSelector('#sps-makeplan');
  ok('the screen of Day 1 says no plan was confirmed', (await p.textContent('#sps-flow')).includes('No plan for Day 1 was confirmed'));
  await Promise.all([p.waitForNavigation(), p.click('#sps-makeplan')]);
  await p.waitForSelector('#late #confirm');
  ok('the Morning meeting page shows the plan of the preparation', (await p.textContent('#sub')).includes('Day 0 preparation'));
  await p.click('#confirm');
  await p.waitForFunction(() => /are confirmed/.test(document.getElementById('lead').textContent));
  ok('confirmed: the notices are written and the strip is gone', (await p.textContent('#sub')).includes('taken from the Day 0 preparation') && await p.locator('#late').count() === 0);
  const one = await day(1);
  ok('Day 1 now has the plan of Day 0', one.plan_missing === null && one.told && one.told.day === 0);

  // The evening of Day 1 is skipped: Day 2 starts with no plan
  await post('api/practice/next', {situations: ['late_data']});
  const two = await day(2), before = await day(1);
  ok('Day 2 says its plan is missing, to be made from Day 1', (two.plan_missing || {}).from_day === 1);
  ok('Day 1 stays open for its plan', before.late === true && before.editable === true);
  ok('starting Day 1 again stays refused', (await post('api/c/practice/days/1/reset')).status() === 409);
  await p.goto(base + '?' + C + '&view=live');
  await p.waitForSelector('#sps-makeplan');
  ok('the banner is shown during the day', await p.isVisible('#sps-makeplan'));
  await Promise.all([p.waitForNavigation(), p.click('#sps-makeplan')]);
  await p.waitForSelector('#late #confirm');
  ok('the page says the plan was not confirmed on the evening of Day 1', (await p.textContent('#late')).includes('No plan for Day 2 was confirmed on the evening of Day 1'));
  if (await p.locator('#recount').count()) {
    await p.click('#recount');
    await p.waitForFunction(() => !document.getElementById('recount') && /synced since/.test(document.getElementById('late').textContent));
    ok('what synced overnight is counted on request', (await day(1)).run.include_late === true);
  }
  await p.click('#confirm');
  await p.waitForFunction(() => /are confirmed/.test(document.getElementById('lead').textContent));
  ok('the confirmed line says it was confirmed on Day 2', (await p.textContent('#sub')).includes('on Day 2, from the figures of Day 1'));
  const after = await day(2), closed = await day(1);
  ok('Day 2 has the confirmed plan, marked as late', after.plan_missing === null && after.told && after.told.late === true);
  ok('Day 1 is closed again', closed.late === false && closed.editable === false && (await post('api/c/practice/days/1/plan/confirm')).status() === 409);
  const notice = (await (await p.request.get(base + 'api/c/practice/days/1/notices?to=facility')).json()).notices[0];
  ok('the notice says it was confirmed a day late', notice.lines[0].includes('Confirmed on Day 2, from the figures of Day 1.'));
  await p.goto(base + '?' + C + '&view=live');
  await p.waitForSelector('.told-strip', {state: 'attached'});
  ok('the banner is gone', await p.locator('#sps-makeplan').count() === 0);
  ok('each team shows its target from the confirmed plan', await p.getByText(/plan v1: \d+/).first().isVisible());

  const m = await b.newPage({viewport: {width: 360, height: 740}});
  await m.goto(base + 'team-plans.html?' + C + '&day=1');
  await m.waitForSelector('.tplan');
  ok('the page does not scroll sideways at 360 wide', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
