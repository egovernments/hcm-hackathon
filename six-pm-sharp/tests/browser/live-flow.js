const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage({ viewport: { width: 1400, height: 1100 }, ignoreHTTPSErrors: true });
  const U = process.argv[2], o = process.argv[3], tag = process.argv[4] || 'real'; const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const ready = () => p.waitForFunction(() => typeof RX !== 'undefined' && RX, null, { timeout: 300000 });
  const chip = () => p.locator('#sps-chip').innerText();
  const flat = async s => (await p.locator(s).innerText()).replace(/\s+/g, ' ');
  await p.goto(U + '/'); await ready(); await p.waitForTimeout(500);
  console.log('1 chip:', await chip(), '| live disabled', await p.locator('[data-v="live"]').isDisabled());
  await p.click('[data-v="live"]'); await p.waitForTimeout(300);
  const api = await p.evaluate(() => fetch('/api/days/' + TODAY + '/live').then(r => r.json()));
  const scr = await p.evaluate(() => T.map(t => [t.id, LIVE[S.day].so[t.id]]));
  console.log('2 live teams screen == api:', JSON.stringify(scr) === JSON.stringify(api.teams.map(t => [t.id, t.so_far])), JSON.stringify(scr));
  console.log('3 headline:', (await flat('#lmain .kp')).slice(0, 330));
  console.log('  strip:', (await flat('#lmain .strip')).slice(0, 200), '| run:', await flat('#runinfo'), '| status:', await flat('#statusline'));
  if (!(await p.locator('#lmain tr.usr').count())) { await p.locator('#lmain tr.team').nth(3).click(); await p.waitForTimeout(200); }
  const ppl = await p.locator('#lmain tr.usr').count();
  console.log('4 people rows for team 4:', ppl, 'api', api.teams[3].people.length, '| first:', (await p.locator('#lmain tr.usr').first().innerText()).replace(/\s+/g, ' ').slice(0, 90));
  console.log('5 side:', (await flat('#lside')).slice(0, 900));
  await p.screenshot({ path: o + '/' + tag + '-live.png', fullPage: false });
  // reset: decide one risk, then start the day again
  await p.click('[data-v="close"]'); await p.click('[data-s="2"]'); await p.locator('#stage .dcard button[data-act="0"]').first().click(); await p.waitForTimeout(1200);
  let d = await p.evaluate(() => fetch('/api/days/' + TODAY).then(r => r.json()));
  console.log('6 decided before reset:', d.recommendations.filter(r => r.decision).length);
  await p.goto(U + '/?reset=1'); await ready(); await p.waitForTimeout(500);
  d = await p.evaluate(() => fetch('/api/days/' + TODAY).then(r => r.json()));
  console.log('7 after /?reset=1: decided', d.recommendations.filter(r => r.decision).length, 'run', d.run.number, '| chip:', await chip());
  console.log('errors:', errs.length, errs.join(' | ')); await b.close();
})();
