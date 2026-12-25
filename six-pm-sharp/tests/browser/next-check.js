// Tomorrow's plan: every team shows what it does next, equal to the API's, before and after a decision.
// Usage: node next-check.js <base> <out.png>
const { chromium } = require('playwright-core');
const [B, out] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1300 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  await p.goto(B + '/?reset=1', { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  const day = (await p.evaluate(() => fetch('health').then(r => r.json()))).today;
  const api = () => p.evaluate((u) => fetch(u).then(r => r.json()), 'api/days/' + day);
  const rows = async () => (await p.locator('.tm').allInnerTexts()).map(t => t.replace(/\s+/g, ' '));
  const compare = async (label) => {
    const d = await api(), r = await rows();
    ok(d.plan.teams.every(t => t.next && t.next.length), label + ': API gives every team a next list');
    d.plan.teams.forEach((t, i) => ok((r[i] || '').includes(t.next[0]), label + ': ' + t.name + ' · ' + t.next[0]));
    return d;
  };
  await p.locator('#views [data-v="close"]').click(); await p.waitForTimeout(400);
  await p.locator('[data-s="3"]').click(); await p.waitForTimeout(600);
  await compare('before');
  await p.locator('[data-s="2"]').click(); await p.waitForTimeout(400);
  await p.locator('#stage .dcard button[data-act="0"]').last().click(); await p.waitForTimeout(2000);
  await p.locator('[data-s="3"]').click(); await p.waitForTimeout(800);
  const d = await compare('after one decision');
  console.log('decided:', d.recommendations.filter(r => r.decision).map(r => r.key).join(', '));
  await p.screenshot({ path: out, fullPage: true });
  await p.goto(B + '/?reset=1', { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
  ok((await api()).recommendations.every(r => !r.decision), 'demo day started again');
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs.slice(0, 3)));
  await b.close(); process.exit(fails ? 1 : 0);
})();
