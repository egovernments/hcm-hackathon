// The Health facility area list is there for everyone signed in, also for the one who only sees the confirmed plan.
// node areas-check.js <base> <logins.env> <viewer-login>   The password is read here and never printed.
const { chromium } = require('playwright-core');
const fs = require('fs');
const [B, loginsFile, viewer] = process.argv.slice(2);
const pass = fs.readFileSync(loginsFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith(viewer + '='))?.slice(viewer.length + 1).trim();
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await (await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1400, height: 1000 } })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  const api = (path) => p.evaluate((u) => fetch(u).then(async (r) => [r.status, await r.json().catch(() => ({}))]), path);
  await p.goto(B + '/', { waitUntil: 'domcontentloaded' });
  const signed = await p.evaluate(([u, w]) => fetch('api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: w }) }).then((r) => r.status), [viewer, pass]);
  ok(signed === 200, 'signed in');
  const [, who] = await api('api/session');
  ok(who.role === 'viewer', 'the login only sees the confirmed plan');
  const [status, areas] = await api('api/areas');
  ok(status === 200 && areas.campaigns.length >= 1, 'the service gives the areas of the campaign: ' + (areas.campaigns || []).map((a) => a.area).join(', '));
  ok((await api('api/campaigns?figures=0'))[0] === 403, 'the list of all campaigns stays closed');
  await p.goto(B + '/?view=close', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#steps [data-s]', { timeout: 30000 }); await p.waitForTimeout(2500);
  let asks = 0;
  for (const i of [0, 1, 2, 3]) { await p.click('#steps [data-s="' + i + '"]', { force: true }); await p.waitForTimeout(300); asks += await p.locator('#stage [data-go="2"]:visible, #stage .own:visible').count(); }
  await p.click('#views [data-v="live"]', { force: true }); await p.waitForTimeout(500);
  const say = await p.locator('#lmain .say').count();
  ok(asks === 0 && say === 0, 'this login is not offered Decide or "add your own recommendation" (' + asks + ', ' + say + ')');
  await p.goto(B + '/', { waitUntil: 'domcontentloaded' });
  if ((areas.campaigns || []).length > 1) {
    await p.waitForSelector('#sps-pick', { timeout: 30000 });
    ok(await p.locator('#sps-pick option').count() === areas.campaigns.length, 'the list shows every area');
    const other = areas.campaigns.find((a) => !a.main);
    await Promise.all([p.waitForNavigation(), p.selectOption('#sps-pick', other.slug)]);
    await p.waitForSelector('#sps-pick', { timeout: 30000 }); await p.waitForTimeout(2500);
    ok(new URL(p.url()).searchParams.get('c') === other.slug, 'choosing an area opens it');
    const [st, view] = await api('api/c/' + other.slug + '/days/1');
    ok(st === 200 && view.role === 'viewer' && view.editable === false, 'the other area is read only for this login');
  }
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs.slice(0, 2)));
  await b.close(); process.exit(fails ? 1 : 0);
})();
