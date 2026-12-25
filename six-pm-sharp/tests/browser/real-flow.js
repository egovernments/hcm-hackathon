const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 }, ignoreHTTPSErrors: true });
  const U = process.argv[2], o = process.argv[3]; const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const api = () => p.evaluate(() => fetch('/api/days/' + TODAY).then(r => r.json()));
  const chip = () => p.locator('#sps-chip').innerText();
  const txt = s => p.locator(s).innerText();
  await p.goto(U + '/'); await p.waitForFunction(() => typeof RX !== 'undefined' && RX, null, { timeout: 300000 }); await p.waitForTimeout(500);
  let d = await api();
  console.log('1 chip:', await chip(), '| view', await p.evaluate(() => S.view), '| crumb:', (await txt('.crumb')).replace(/\s+/g, ' '), '| run:', await txt('#runinfo'));
  console.log('  days:', await p.locator('#days button').allInnerTexts(), '| live disabled', await p.locator('[data-v="live"]').isDisabled(), 'end disabled', await p.locator('[data-v="end"]').isDisabled());
  const scr = await p.evaluate(() => T.map(t => [t.id, t.plan, t.done, t.sync]));
  console.log('2 screen teams == api teams:', JSON.stringify(scr) === JSON.stringify(d.teams.map(t => [t.id, t.planned, t.done, t.sync])), JSON.stringify(scr));
  await p.screenshot({ path: o + '/real-step1.png' });
  await p.click('#views [data-v="close"]'); await p.waitForTimeout(300);
  await p.click('[data-s="1"]'); await p.waitForTimeout(200); await p.screenshot({ path: o + '/real-step2.png' });
  console.log('3 step 2 headline:', (await txt('#stage .kp')).replace(/\s+/g, ' ').slice(0, 160));
  await p.click('[data-s="2"]'); await p.waitForTimeout(200); await p.screenshot({ path: o + '/real-step3.png' });
  console.log('4 risks on screen', await p.locator('#stage .dcard').count(), 'api', d.recommendations.length);
  // plan parity before any decision
  await p.click('[data-s="3"]'); await p.waitForTimeout(200);
  const targets = () => p.evaluate(() => T.map(t => target(t).v));
  console.log('5 targets screen', JSON.stringify(await targets()), 'api', JSON.stringify(d.plan.teams.map(t => t.target)));
  await p.click('[data-s="2"]');
  const first = d.recommendations[0].key;
  await p.locator('#stage .dcard button[data-act="0"]').first().click(); await p.waitForTimeout(1200);
  d = await api();
  console.log('6 decided', JSON.stringify(d.recommendations.filter(r => r.decision).map(r => [r.key, r.decision.action])), '| chip:', await chip());
  console.log('  targets screen', JSON.stringify(await targets()), 'api', JSON.stringify(d.plan.teams.map(t => t.target)));
  await p.click('[data-s="3"]'); await p.click('[data-val]'); await p.waitForTimeout(600);
  const V = await p.evaluate(() => { const v = check(); return [v.tot, v.mx, v.nb, v.nw]; });
  console.log('7 plan check screen [total,most,problems,warnings]', JSON.stringify(V), 'api', JSON.stringify([d.plan.check.total, d.plan.check.most_possible, d.plan.check.problems, d.plan.check.warnings]));
  await p.screenshot({ path: o + '/real-step4.png' });
  await p.click('#refresh'); await p.waitForTimeout(8000); d = await api();
  console.log('8 second run: run', d.run.number, 'late', d.run.include_late, '| chip:', await chip(), '| screen done', JSON.stringify(await p.evaluate(() => T.map(t => t.done))), 'api', JSON.stringify(d.teams.map(t => t.done)), '| risks', await p.evaluate(() => R.length), d.recommendations.length, '| resolved', d.resolved.length);
  console.log('  targets screen', JSON.stringify(await targets()), 'api', JSON.stringify(d.plan.teams.map(t => t.target)));
  await p.click('[data-v="sum"]'); await p.waitForTimeout(300); await p.screenshot({ path: o + '/real-summary.png', fullPage: false });
  console.log('9 summary:', (await txt('#sumv .gb')).replace(/\s+/g, ' ').slice(0, 300));
  await p.click('[data-v="close"]'); await p.click('[data-d="1"]'); await p.waitForTimeout(300);
  console.log('10 day 1: view only note shown', await p.locator('#daynote').isVisible(), '| teams', JSON.stringify(await p.evaluate(() => T.map(t => t.done))), '| confirm disabled', await p.locator('#confirm').isDisabled());
  await p.click('[data-d="2"]'); await p.click('[data-s="3"]'); await p.waitForTimeout(200);
  if (!(await p.locator('#confirm').isDisabled())) { await p.click('#confirm'); await p.waitForTimeout(1200); }
  d = await api(); console.log('11 confirm: versions', JSON.stringify(d.plan.versions.map(v => v.version)), 'confirmed', d.plan.confirmed, '| chip:', await chip());
  await p.goto(U + '/'); await p.waitForFunction(() => typeof RX !== 'undefined' && RX, null, { timeout: 300000 }); await p.waitForTimeout(500);
  console.log('12 reload: dec', JSON.stringify(await p.evaluate(() => S.dec)), 'confirmed', await p.evaluate(() => S.confirmed), 'refreshed', await p.evaluate(() => S.refreshed), '| chip:', await chip());
  console.log('errors:', errs.length, errs.join(' | ')); await b.close();
})();


