// node frame-check.js <base> <out-dir> [embed]: the new frame (menu, headline, team plans) and the late-data versions, on real data.
// Leaves the day as it found it: the day is reset at the start and at the end (needs DEMO_RESET=1 on the service).
const {chromium} = require('playwright-core');
(async () => {
  const [base, out, embed] = process.argv.slice(2), E = embed ? 'embed=1' : '';
  const b = await chromium.launch({channel: 'chrome'}); const p = await b.newPage({viewport: {width: 1440, height: 900}});
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (/frame:/.test(m.text())) errs.push(m.text()); });
  let pass = 0, fail = 0;
  const ok = (c, name, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : '')); c ? pass++ : fail++; };
  const shot = (n) => p.screenshot({path: out + '/' + n + '.png', fullPage: true});
  const ready = () => p.waitForFunction(() => /Connected to the service/.test((document.getElementById('sps-chip') || {}).textContent || ''), null, {timeout: 180000});
  const text = (sel) => p.locator(sel).innerText();
  const health = await (await p.request.get(base + '/health')).json(), day = health.today;
  const reset = () => p.request.post(base + '/api/days/' + day + '/reset', {data: {}});
  ok((await reset()).ok(), 'day ' + day + ' started again');

  await p.goto(base + '/?' + E); await ready(); await p.waitForTimeout(600);
  // the menu
  const nodes = await p.locator('#sps-tree #sps-plantab, #sps-tree #days button').allInnerTexts();
  ok(/Day 0/.test(nodes[0]) && /Preparation/.test(nodes[0]) && nodes.length === day + 1, 'menu: Day 0 Preparation, then each day', nodes.map((x) => x.replace(/\s+/g, ' ')).join(' | '));
  const moments = await p.locator('#sps-tree #views button').allInnerTexts();
  ok(/During the day/.test(moments[0]) && /End of day/.test(moments[1]) && /Day summary/.test(moments[2]) && /Campaign summary/.test(moments[3]), 'menu: the moments of the day and the campaign summary');
  ok(await p.locator('#sps-morning').isVisible() === (day > 1), 'menu: Morning meeting under today');
  ok(await p.locator('.sps-gone #views').count() === 0 && await p.locator('#sps-rail #views').count() === 1, 'the view buttons live in the menu, not in a second row');
  // headline per moment
  await p.click('#views [data-v="live"]'); await p.waitForTimeout(300);
  ok(/During the day, Day/.test(await text('#sps-lead .when')) && (await text('#sps-lead h1')).length > 20, 'During the day: headline', await text('#sps-lead h1'));
  await p.click('#views [data-v="close"]'); await p.waitForTimeout(300);
  const h = await text('#sps-lead h1');
  ok(/End of day, Day/.test(await text('#sps-lead .when')) && /Day \d+ (stands at|is not complete)/.test(h), 'End of day: headline', h);
  ok(await p.locator('#sps-stats > div').count() >= 3 && /of the campaign/.test(await text('#sps-stand')), 'where the campaign stands, beside the plan', (await text('#sps-stats')).replace(/\s+/g, ' '));
  ok(/teams received/.test(await text('#sps-sync')) && await p.locator('#sps-sync .dots i').count() > 0, 'one line on the data received', await text('#sps-sync .grow'));
  ok(/Decide before you leave/.test(await text('#stage h3')), 'End of day opens on the decisions');
  ok(await p.locator('#plan [data-adj]').count() > 0, 'targets can be changed beside the decisions');
  ok(await p.locator('#steps .step').count() === 4 && await p.locator('#stage').isVisible(), 'the four steps of the evening are still there');
  await p.click('#steps [data-s="2"]'); await p.waitForTimeout(300);
  const cards = await p.locator('#stage .dcard').count();
  ok(cards > 0 && await p.locator('#stage .dcard .btn.go').count() === cards && await p.locator('#own-to').count() === 1, cards + ' recommendations with a suggested action, and "add your own" is there'); await shot('f1-end-of-day');
  if (day > 1) { await p.click('#days [data-d="1"]'); await p.waitForTimeout(400);
    ok(/Day 1 (closed at|is not complete)/.test(await text('#sps-lead h1')) && await p.locator('#days [data-d="1"].closed').count() === 1, 'a closed day: headline and tick in the menu', await text('#sps-lead h1'));
    await p.click('#days [data-d="' + day + '"]'); await p.waitForTimeout(400); }

  // versions: confirm, late data, flag, compare, version 2
  await p.click('#views [data-v="close"]'); await p.click('#steps [data-s="3"]'); await p.waitForTimeout(300);
  const blocked = await p.locator('#confirm').isDisabled();
  if (blocked) { // a target above what is possible: lower it as the supervisor would
    for (let i = 0; i < 12 && await p.locator('#confirm').isDisabled(); i++) { const not = p.locator('#stage tr:has(.p-crit) [data-adj$=":-10"]').first(); if (!await not.count()) break; await not.click(); await p.waitForTimeout(150); }
  }
  ok(!(await p.locator('#confirm').isDisabled()), 'the plan can be confirmed' + (blocked ? ' after lowering the target that was not possible' : ''));
  await p.click('#confirm'); await p.waitForFunction(() => /version 1/.test(document.getElementById('sps-chip').textContent), null, {timeout: 60000}); await p.waitForTimeout(1200);
  let v = await (await p.request.get(base + '/api/days/' + day)).json();
  ok(v.plan.confirmed && v.plan.published.version === 1, 'version 1 confirmed', 'not synced then: ' + JSON.stringify(v.plan.published.not_synced));
  const late = v.teams.filter((t) => t.sync === 'late').length;
  if (late) {
    ok(/New data available/.test(await text('#sps-flag')) && /Version 1 of the plan was confirmed before this data/.test(await text('#sps-flag')), late + ' teams synced late: the plan is flagged, not changed'); await shot('f2-flag');
    await p.click('#sps-flag [data-do="refresh"]'); await p.waitForFunction(() => /Run 2/.test(document.getElementById('sps-chip').textContent), null, {timeout: 90000}); await p.waitForTimeout(1500);
    v = await (await p.request.get(base + '/api/days/' + day)).json();
    if (v.plan.new_data) {
      ok(/changes/.test(await text('#sps-flag > b')) && await p.locator('#sps-flag tbody tr').count() === v.plan.new_data.teams.length, 'after the run: version 1 against the new figures, ' + v.plan.new_data.teams.length + ' targets differ', v.plan.new_data.teams.map((t) => t.name + ' ' + t.was + '→' + t.now).join(', ')); await shot('f3-compare');
      ok(v.plan.published.version === 1 && !v.plan.confirmed, 'version 1 is still the published one; the plan reads as a draft again');
      const seen = await (await p.request.get(base + '/api/days/' + day + '?as=viewer')).json().catch(() => null);
      await p.click('#sps-flag [data-do="plan"]'); await p.waitForTimeout(400);
      for (let i = 0; i < 12 && await p.locator('#confirm').isDisabled(); i++) { const not = p.locator('#stage tr:has(.p-crit) [data-adj$=":-10"]').first(); if (!await not.count()) break; await not.click(); await p.waitForTimeout(150); }
      await p.click('#confirm'); await p.waitForFunction(() => /version 2/.test(document.getElementById('sps-chip').textContent), null, {timeout: 60000}); await p.waitForTimeout(1200);
      v = await (await p.request.get(base + '/api/days/' + day)).json();
      ok(v.plan.published.version === 2 && v.plan.confirmed && !v.plan.new_data && !/New data available/.test(await p.locator('#sps-flag').innerText().catch(() => '')), 'version 2 confirmed, the flag is gone'); await shot('f4-version-2');
    } else ok(true, 'the late data moved no target, so the plan stays confirmed');
  } else ok(true, 'no team synced late on this day: nothing to flag');

  // team plans
  await p.click('#sps-teams'); await p.waitForSelector('.tplan', {timeout: 30000});
  ok(await p.locator('.tplan').count() === v.plan.teams.length && /team plans are with the teams/.test(await text('#lead')), 'team plans: one card a team, as sent', await text('#lead'));
  ok(await p.locator('.tplan ol li').count() >= v.plan.teams.length * 2, 'each team has a ranked list of what to do'); await shot('f5-team-plans');
  ok(await p.locator('#sps-tree .sps-node').count() >= day + 1, 'team plans page has the same menu');
  if (day > 1) { await p.click('#sps-tree a.sps-moment'); await p.waitForSelector('.tplan', {timeout: 30000}); ok(/Morning meeting, Day/.test(await text('#when')), 'Morning meeting opens the plan made the day before', await text('#when')); await shot('f6-morning'); }
  await p.click('#sps-day0'); await p.waitForSelector('#teams tbody tr', {timeout: 30000});
  ok(/plan\.html/.test(p.url()) && await p.locator('#sps-day0.on').count() === 1 && !(await p.locator('nav.days').isVisible()), 'Day 0 opens the plan page with the menu; its own day row is gone'); await shot('f7-day0');
  await p.locator('#sps-tree a.sps-node', {hasText: 'Day ' + day}).click(); await ready();
  ok(new URL(p.url()).searchParams.get('day') === String(day), 'a day in the menu opens that day on the screen');

  ok((await reset()).ok(), 'day ' + day + ' put back');
  ok(errs.length === 0, 'no script errors', JSON.stringify(errs));
  console.log(pass + ' pass, ' + fail + ' fail'); await b.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CHECK FAILED', e.message); process.exit(1); });
