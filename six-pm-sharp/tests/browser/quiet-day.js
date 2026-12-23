// node quiet-day.js <base>: a day on which no rule raises a risk, on the practice campaign (PRACTICE_CAMPAIGN=1).
// The screen must say there is nothing to decide, show no "NaN" or "0 of 0", and the plan must still be confirmable.
const {chromium, request} = require('playwright-core');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:8099'; let failed = 0;
  const ok = (name, pass, got) => { console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass ? '' : ' :: ' + got)); if (!pass) failed++; };
  const rq = await request.newContext();
  const api = async (m, u, data) => { const r = await rq.fetch(base + u, {method: m, data, headers: {'Content-Type': 'application/json'}}); return [r.status(), await r.json().catch(() => ({}))]; };
  await api('POST', '/api/practice/restart', {}); await api('POST', '/api/practice/plan', {situations: []}); await api('POST', '/api/practice/today', {situations: []});
  const [, v] = await api('GET', '/api/c/practice/days/1');
  ok('the service raises no risk on a day that went to plan', v.recommendations.length === 0, JSON.stringify(v.recommendations.map((r) => r.rule_id)));
  const b = await chromium.launch({channel: 'chrome', headless: true}); const p = await b.newPage({viewport: {width: 1440, height: 1200}}); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base + '/?c=practice&view=close'); await p.waitForSelector('#stage .ph h3'); await p.waitForTimeout(1500);
  const text = await p.locator('body').innerText();
  ok('the screen says there is nothing to decide', /Nothing to decide today/.test(text), text.slice(0, 200));
  ok('no "NaN" and no "0 of 0" anywhere on the screen', !/NaN|0 of 0/.test(text), (text.match(/.{0,30}(NaN|0 of 0).{0,30}/) || [''])[0]);
  ok('tomorrow\u2019s targets are still shown', await p.locator('#plan').getByText('Team 1').count() > 0, 'no plan panel');
  ok('the plan can be confirmed', (await api('POST', '/api/c/practice/days/1/plan/confirm', {}))[0] === 200, 'not 200');
  ok('no script errors', errs.length === 0, errs.join(' | '));
  await b.close(); process.exit(failed ? 1 : 0);
})();
