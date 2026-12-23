// In the deployed console: sign in, open our page, and reach the campaigns, rule sets and rules pages from inside it.
// node console-nav.js <logins.env> <user> <out-dir> [show]    The password is read here and never printed.
const {chromium} = require('playwright-core');
const fs = require('fs'), path = require('path');
const [envFile, user, outDir, mode] = process.argv.slice(2);
const SHOW = mode === 'show';
const pass = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith(user + '='))?.slice(user.length + 1).trim();
const B = (process.env.CONSOLE_URL || '').replace(/\/$/, '');
if (!B) { console.error('Set CONSOLE_URL to the address of the console.'); process.exit(2); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  fs.mkdirSync(outDir, {recursive: true});
  const browser = await chromium.launch({channel: 'chrome', headless: !SHOW, slowMo: SHOW ? 80 : 0, args: ['--start-maximized']});
  const ctx = await browser.newContext({ignoreHTTPSErrors: true, viewport: SHOW ? null : {width: 1440, height: 900}});
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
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
  await page.getByText('Supervisor Next Best Action', {exact: true}).first().click(); await wait(SHOW ? 12000 : 10000);
  const frame = () => page.frames().find((x) => /six-pm-sharp/.test(x.url()));
  let f = frame();
  ok(!!f && /embed=1/.test(f.url()), 'our screen is inside the console page');
  ok(await f.locator('#sps-nav a').count() === 5, 'navigation bar with 5 pages is shown in the console');
  await page.screenshot({path: path.join(outDir, 'nav-1-screen.png')}); if (SHOW) await wait(5000);
  ok(await f.locator('#sps-plantab').count() === 1, 'the Plan tab sits before the day buttons in the console');
  await f.locator('#sps-plantab').click(); await wait(2500); f = frame();
  await f.waitForSelector('#teams tbody tr', {timeout: 120000});
  ok(/plan\.html\?embed=1/.test(f.url()) && /console\/employee\/dss\/next-best-action/.test(page.url()), 'the plan opens inside the console: ' + await f.locator('#teams tbody tr').count() + ' teams, ' + await f.locator('#points .pt').count() + ' open points');
  await page.screenshot({path: path.join(outDir, 'nav-1b-plan.png')}); if (SHOW) await wait(7000);
  await f.locator('#sps-tree a.sps-node', {hasText: 'Day 2'}).click(); await wait(2500); f = frame();
  await f.waitForSelector('#sps-nav', {timeout: 120000});
  ok(/embed=1/.test(f.url()) && /day=2/.test(f.url()), 'Day 2 on the plan goes back to the supervisor screen, still in the console');

  await f.locator('#sps-nav a', {hasText: 'Campaigns'}).click();
  await page.waitForFunction(() => true); await wait(1500); f = frame();
  await f.waitForSelector('#camps tr td b', {timeout: 120000});
  ok(/campaigns\.html\?embed=1/.test(f.url()) && /console\/employee\/dss\/next-best-action/.test(page.url()), 'Campaigns opens inside the console: ' + await f.locator('#camps tr td b').count() + ' campaigns');
  await page.screenshot({path: path.join(outDir, 'nav-2-campaigns.png')}); if (SHOW) await wait(7000);

  await f.locator('#sps-nav a', {hasText: 'Rule sets'}).click(); await wait(1500); f = frame();
  await f.waitForSelector('#rules .rule', {timeout: 60000}); await wait(2500);
  const can = await f.evaluate(() => fetch('api/rules/types', {credentials: 'same-origin'}).then((r) => r.json()).then((j) => j.can_edit));
  ok(/rule-sets\.html\?embed=1/.test(f.url()), 'Rule sets opens inside the console');
  ok(can === /admin/.test(user), 'the console login decides who can change a rule set: can_edit ' + can);
  ok(await f.evaluate(() => document.getElementById('lock').hidden) === can, 'no second sign-in asked from the one who may change it');
  await page.screenshot({path: path.join(outDir, 'nav-3-rule-sets.png')}); if (SHOW) await wait(7000);

  ok(await f.locator('#sps-nav a').count() === 3 && !(await f.locator('#sps-nav a', {hasText: 'Day 0, Preparation'}).count()), 'the administrator page lists its own two pages and one way back');
  await f.locator('#sps-nav a', {hasText: 'Back to the supervisor screen'}).click(); await wait(4000); f = frame();
  await f.locator('#sps-nav a, #sps-more a', {hasText: 'Rules for this campaign'}).first().click(); await wait(1500); f = frame();
  await f.waitForSelector('#rules .rule', {timeout: 60000});
  ok(/rules\.html\?embed=1/.test(f.url()), 'Rules for this campaign opens inside the console');
  await page.screenshot({path: path.join(outDir, 'nav-4-rules.png')}); if (SHOW) await wait(6000);

  await f.locator('#sps-nav a', {hasText: 'Campaigns'}).click(); await wait(1500); f = frame();
  await f.waitForSelector('#camps tr td b', {timeout: 120000});
  const open = f.locator('#camps a', {hasText: /^Open/}).nth(1);
  await open.click(); await wait(SHOW ? 12000 : 9000); f = frame();
  ok(/embed=1/.test(f.url()) && /c=/.test(f.url()), 'opening another campaign stays inside the console: ' + f.url().split('/').pop());
  ok(await f.evaluate(() => getComputedStyle(document.querySelector('.rail')).display === 'none'), 'the mock frame and phone screens stay hidden');
  await page.screenshot({path: path.join(outDir, 'nav-5-other-campaign.png')}); if (SHOW) await wait(6000);
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs.slice(0, 3)));
  await browser.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL script: ' + e.message.split('\n')[0]); process.exit(2); });
