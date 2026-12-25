// In the deployed console as the health facility supervisor: what is shown and what is not.
// node viewer-console.js <logins.env> <user> <out-dir> [show]   The password is read here and never printed.
const {chromium} = require('playwright-core');
const fs = require('fs'), path = require('path');
const [envFile, user, outDir, mode] = process.argv.slice(2);
const SHOW = mode === 'show';
const pass = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith(user + '='))?.slice(user.length + 1).trim();
const B = (process.env.CONSOLE_URL || '').replace(/\/$/, '');
if (!B) { console.error('Set CONSOLE_URL to the address of the console.'); process.exit(2); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  fs.mkdirSync(outDir, {recursive: true});
  const browser = await chromium.launch({channel: 'chrome', headless: !SHOW, slowMo: SHOW ? 100 : 0, args: ['--start-maximized']});
  const page = await (await browser.newContext({ignoreHTTPSErrors: true, viewport: SHOW ? null : {width: 1440, height: 900}})).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const say = async (t) => { if (!SHOW) return; await page.evaluate((t) => { let c = document.getElementById('demo-cap'); if (!c) { c = document.createElement('div'); c.id = 'demo-cap';
    c.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#0B4B66;color:#fff;font:600 20px/1.4 system-ui,sans-serif;padding:16px 28px'; document.body.appendChild(c); } c.textContent = t; }, t).catch(() => {}); await wait(6000); };
  await page.goto(B + '/console/employee/user/login', {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('input[type=password]', {timeout: 90000}); await wait(1500);
  await page.locator('input:not([type=password]):not([type=checkbox]):not([type=hidden])').first().fill(user);
  await page.locator('input[type=password]').fill(pass);
  try { await page.locator('.digit-dropdown-select, .select, [class*=dropdown]').first().click({timeout: 5000}); await wait(800);
    await page.locator('.digit-dropdown-item, .options-card .profile-dropdown--item, [class*=dropdown-item], .options-card > div').first().click({timeout: 5000}); } catch (e) { /* no city box */ }
  try { await page.locator('input[type=checkbox]').first().check({timeout: 5000}); } catch (e) { /* no checkbox */ }
  await page.getByRole('button', {name: /continue/i}).click();
  await page.waitForURL((u) => !/user\/login/.test(u.toString()), {timeout: 60000}).catch(() => {});
  await wait(7000);
  ok(!/user\/login/.test(page.url()), 'signed in to the console as ' + user);
  await page.getByText('Supervisor Next Best Action', {exact: true}).first().click(); await wait(10000);
  const frame = () => page.frames().find((x) => /six-pm-sharp/.test(x.url()));
  let f = frame();
  await f.waitForSelector('#sps-nav', {timeout: 120000}); await wait(2500);
  const nav = await f.locator('#sps-nav a').allInnerTexts();
  ok(nav.join('|') === 'Supervisor screen|Day 0, Preparation|Rules for this campaign', 'navigation shows only: ' + nav.join(' | '));
  await page.screenshot({path: path.join(outDir, 'viewer-1-screen.png')});
  await say('Health facility supervisor: only their own campaign. No Campaigns list, no Rule sets, no Practice campaign.');
  const api = async (p) => f.evaluate((p) => fetch(p).then((r) => r.status), p);
  ok(await api('api/campaigns?figures=0') === 403 && await api('api/rules/types') === 403 && await api('api/practice') === 404 && await api('api/c/gujarat-azt-2026/days/1') === 403,
    'the service refuses the campaigns list, rule sets, practice campaign and another campaign (403)');
  ok(await api('api/days/2') === 200 && await api('api/plan') === 200, 'their own campaign and its plan are served');

  await f.locator('#sps-nav a', {hasText: 'Rules for this campaign'}).click(); await wait(2500); f = frame();
  await f.waitForSelector('#rules .rule', {timeout: 120000}); await wait(800);
  ok(await f.locator('#rules .sw').count() === 0 && await f.locator('#rules .rule').count() >= 8, 'rules page: ' + await f.locator('#rules .rule').count() + ' rules listed, no on/off switch');
  ok(await f.locator('#rules input:not([disabled])').count() === 0, 'no threshold can be typed in');
  ok(!(await f.locator('#runnow').isVisible()) && !(await f.locator('#resetall').isVisible()) && !(await f.locator('#check').isVisible()), 'Run the day again, Reset all and Run the hourly check are not shown');
  ok(/district supervisor sets them/i.test(await f.locator('#intro').innerText()), 'the page says who sets the rules');
  ok(await f.locator('#alerts').count() === 1 && await f.locator('h2', {hasText: 'Alerts to the supervisor'}).count() === 1, 'the alerts list stays, to read');
  ok(await f.evaluate(() => fetch('api/rules/config/refusals', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: '{"enabled":false}'}).then((r) => r.status)) === 403, 'a change sent directly is refused (403)');
  await page.screenshot({path: path.join(outDir, 'viewer-2-rules.png')});
  await say('Rules for this campaign: read only. On or Off is shown, no switch, no thresholds to change, no buttons.');
  await f.evaluate(() => document.querySelector('#alerts').scrollIntoView({block: 'center'}));
  await say('Alerts to the supervisor: the list stays to read. Running the hourly check is for the district supervisor.');
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs));
  await browser.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL script: ' + e.message.split('\n')[0]); process.exit(2); });
