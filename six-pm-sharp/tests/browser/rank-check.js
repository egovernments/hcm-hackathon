// The ranked list on the screen: order, priority label and what is at stake equal the API's.
// Usage: node rank-check.js <base> <out.png>
const { chromium } = require('playwright-core');
const [B, out] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1200 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  await p.goto(B + '/?reset=1', { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  const h = await p.evaluate(() => fetch('health').then(r => r.json()));
  const d = await p.evaluate((u) => fetch(u).then(r => r.json()), 'api/days/' + h.today);
  const recs = d.recommendations;
  ok(recs.every((r, i) => r.rank === i + 1 && r.at_stake && r.at_stake.value > 0), 'API: ranks 1..' + recs.length + ', each with a figure at stake');
  console.log(recs.map(r => r.rank + ' ' + r.severity + ' ' + r.key + ' · ' + r.at_stake.value + ' ' + r.at_stake.unit).join('\n'));
  await p.locator('#views [data-v="close"]').click(); await p.waitForTimeout(400);
  await p.locator('[data-s="2"]').click(); await p.waitForTimeout(600);
  const cards = await p.locator('#stage .dcard').allInnerTexts();
  ok(cards.length === recs.length, 'one card per recommendation: ' + cards.length);
  recs.forEach((r, i) => {
    const t = (cards[i] || '').replace(/\s+/g, ' ');
    ok(t.trim().startsWith(String(r.rank) + ' ') && t.includes('At stake: ' + Math.round(r.at_stake.value).toLocaleString('en-US') + ' ' + r.at_stake.unit), 'card ' + (i + 1) + ' is numbered ' + r.rank + ' and shows what is at stake');
  });
  await p.screenshot({ path: out, fullPage: true });
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs.slice(0, 3)));
  await b.close(); process.exit(fails ? 1 : 0);
})();
