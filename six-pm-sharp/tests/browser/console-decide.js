// In OUR deployed console build: sign in as the team's supervisor, click the home card, take one decision in the
// screen, check the service stored it with that HCM user's id, then start the demo day again.
// The password is read from a private file and never printed. Usage: node console-decide.js <logins.env> <user> <out-dir>
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const [envFile, user, outDir] = process.argv.slice(2);
const pass = fs.readFileSync(envFile, 'utf8').split('\n').find(l => l.startsWith(user + '='))?.slice(user.length + 1).trim();
if (!pass) { console.error('no password for', user); process.exit(1); }
const B = (process.env.CONSOLE_URL || '').replace(/\/$/, '');
if (!B) { console.error('Set CONSOLE_URL to the address of the console.'); process.exit(2); }
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [], bad = []; let fails = 0;
  const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  page.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace(B, '').split('?')[0].slice(0, 90)); });
  await page.goto(B + '/console/employee/user/login', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type=password]', { timeout: 90000 }); await wait(1500);
  await page.locator('input:not([type=password]):not([type=checkbox]):not([type=hidden])').first().fill(user);
  await page.locator('input[type=password]').fill(pass);
  try { await page.locator('.digit-dropdown-select, .select, [class*=dropdown]').first().click({ timeout: 5000 }); await wait(800);
        await page.locator('.digit-dropdown-item, .options-card .profile-dropdown--item, [class*=dropdown-item], .options-card > div').first().click({ timeout: 5000 }); } catch (e) { console.log('dropdown note:', e.message.split('\n')[0]); }
  try { await page.locator('input[type=checkbox]').first().check({ timeout: 5000 }); } catch (e) { console.log('checkbox note:', e.message.split('\n')[0]); }
  await page.getByRole('button', { name: /continue/i }).click();
  await page.waitForURL(u => !/user\/login/.test(u.toString()), { timeout: 60000 }).catch(() => {});
  await wait(7000);
  ok(!/user\/login/.test(page.url()), 'signed in to the console');
  const card = page.getByText('Supervisor Next Best Action', { exact: true }).first();
  ok(await card.count() > 0, 'home page shows the Next Best Action card');
  await page.screenshot({ path: path.join(outDir, 'home.png') });
  await card.click(); await wait(10000);
  ok(/\/console\/employee\/dss\/next-best-action/.test(page.url()), 'the card opens the page: ' + page.url().replace(B, ''));
  const f = page.frames().find(x => /six-pm-sharp/.test(x.url()));
  ok(!!f, 'the screen is inside the page');
  if (f) {
    const api = (m, p, b) => f.evaluate(([m, p, b]) => fetch(p, { method: m, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json()), [m, p, b]);
    const sess = await api('GET', 'api/session');
    ok(sess.signed_in === true, 'the service knows the console user (no second sign-in), roles ' + JSON.stringify(sess.roles));
    const health = await api('GET', 'health'), day = health.today;
    await api('POST', 'api/days/' + day + '/reset', {});
    await page.reload({ waitUntil: 'domcontentloaded' }); await wait(10000);
    const g = page.frames().find(x => /six-pm-sharp/.test(x.url()));
    await g.locator('#views [data-v="close"]').click(); await wait(500);
    await g.locator('[data-s="2"]').click(); await wait(500);
    await g.locator('#stage .dcard button[data-act="0"]').first().click(); await wait(2000);
    await page.screenshot({ path: path.join(outDir, 'decided.png') });
    const d = await g.evaluate((p) => fetch(p, { credentials: 'same-origin' }).then(r => r.json()), 'api/days/' + day);
    const decided = d.recommendations.filter(r => r.decision);
    const mine = await page.evaluate(() => { try { const j = JSON.parse(localStorage.getItem('Employee.user-info')); return (j.value || j).uuid; } catch (e) { return ''; } });
    ok(decided.length === 1, 'one decision stored: ' + decided.map(r => r.key));
    ok(decided.length === 1 && !!mine && decided[0].decision.by === mine, 'the decision is stored with the signed-in HCM user\'s id');
    const after = await g.evaluate((p) => fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.json()), 'api/days/' + day + '/reset');
    ok((after.recommendations || []).every(r => !r.decision), 'demo day started again (no decisions left)');
  }
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs.slice(0, 3)));
  ok(bad.length === 0, 'no failed requests ' + JSON.stringify([...new Set(bad)].slice(0, 6)));
  await browser.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERR', e.message.split('\n')[0]); process.exit(1); });
