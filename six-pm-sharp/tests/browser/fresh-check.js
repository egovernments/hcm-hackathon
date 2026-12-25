// An open page follows what somebody else stores: node fresh-check.js <base>   (takes about 80 seconds)
const { chromium } = require('playwright-core');
const B = (process.argv[2] || '').replace(/\/$/, '');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  let loads = 0; p.on('load', () => loads++);
  await p.goto(B + '/?view=close&fresh=1'); await p.waitForSelector('#stage .ph h3'); await p.waitForTimeout(2000);
  await p.click('#steps [data-s="1"]', { force: true }); // Today, team by team: not where the page opens
  const day = await p.evaluate(() => S.day);
  const stamp = async () => (await p.request.get(B + '/api/stamp')).json();
  const s0 = await stamp();
  ok(s0.started > 0 && s0.changed > 0, 'the service gives a stamp');
  await p.waitForTimeout(32000);
  ok(loads === 1, 'nothing stored, so the page stays as it is (' + loads + ' load)');
  // somebody else, in another browser, sends a message to a team
  const words = 'Sent from another browser';
  const made = await (await p.request.post(B + '/api/days/' + day + '/own', { data: { what: words, team: 'T1' } })).json();
  ok((await stamp()).changed > s0.changed, 'storing something moves the stamp');
  await p.waitForEvent('load', { timeout: 25000 }).catch(() => null); await p.waitForSelector('#stage .ph h3'); await p.waitForTimeout(3000);
  ok(loads === 2, 'the open page reads again within 15 seconds');
  ok(await p.evaluate(() => S.step) === 1, 'and comes back to the tab it was on');
  ok(await p.evaluate((w) => S.own.some((o) => o.text === w), words), 'with the new entry on it');
  // the page's own change does not make it read again
  await p.click('#steps [data-s="2"]', { force: true }); await p.waitForTimeout(500);
  await p.locator('#stage [data-ownx]').first().click(); await p.waitForTimeout(34000);
  ok(loads === 2, 'a change made on this page does not reload it');
  const left = (await (await p.request.get(B + '/api/days/' + day)).json()).recommendations.filter((r) => r.rule_id === 'own' && r.what === words);
  if (left.length) await p.request.delete(B + '/api/days/' + day + '/own?key=' + encodeURIComponent(made.recommendations.find((r) => r.what === words).key));
  ok(left.length === 0, 'the entry was removed again');
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs));
  await b.close(); process.exit(fails ? 1 : 0);
})();
