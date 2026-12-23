// Campaign summary on real data: the tab is on, and the screen's figures equal the API's.
// Usage: node camp-flow.js <base> <out.png>
const { chromium } = require('playwright-core');
const [B, out] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1100 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  await p.goto(B + '/?embed=1', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  const api = await p.evaluate(() => fetch('api/campaign/summary').then(r => r.json()));
  const tab = p.locator('#views button[data-v=end]');
  ok(!(await tab.isDisabled()), 'Campaign summary tab is on');
  await tab.click(); await p.waitForTimeout(1500);
  const text = (await p.locator('#sumv').innerText()).replace(/\s+/g, ' ');
  const f = n => Math.round(n).toLocaleString('en-US');
  ok(text.includes(api.percent + '%') && text.includes(f(api.done) + ' of ' + f(api.target)), 'reached: ' + api.percent + '% · ' + f(api.done) + ' of ' + f(api.target));
  ok(text.includes(f(api.left)), 'still to reach: ' + f(api.left));
  ok(text.includes('Day ' + api.finish_day), 'finish at this pace: Day ' + api.finish_day);
  for (const d of api.days) ok(text.includes(f(d.done)), 'Day ' + d.day + ' bar: ' + f(d.done));
  for (const t of api.teams) ok(text.includes(f(t.done) + ' of ' + f(t.planned)), t.name + ': ' + f(t.done) + ' of ' + f(t.planned));
  ok((await p.locator('#sumv .c1').count()) === api.total_days, 'one column per campaign day: ' + api.total_days);
  ok(!/SMC campaign|Sample result|invented/.test(text + (await p.locator('#statusline').innerText())), 'no sample wording');
  console.log('well/badly:', text.slice(text.indexOf('What went well')).slice(0, 700));
  await p.screenshot({ path: out, fullPage: true });
  // decide one risk on Close the day, then the summary's count follows
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs.slice(0, 3)));
  await b.close(); process.exit(fails ? 1 : 0);
})();
