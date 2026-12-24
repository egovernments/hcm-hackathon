// The demonstration day control in the left menu: today moves to the next campaign day and back, and the screen follows.
// Run against a service started with DEMO_RESET=1 on a campaign with more than one day left: node clock-check.js http://127.0.0.1:8080/
const {chromium} = require('playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8080/';
const shot = process.argv[3];
let failed = 0;
const ok = (what, pass) => { console.log((pass ? 'ok   ' : 'FAIL ') + what); if (!pass) failed++; };
(async () => {
  const b = await chromium.launch({channel: 'chrome'});
  const p = await b.newPage({viewport: {width: 1440, height: 900}});
  const clock = async () => (await p.request.get(base + 'api/campaign/clock')).json();
  await p.request.post(base + 'api/campaign/clock', {data: {}});
  const start = (await clock()).today;
  await p.goto(base);
  await p.waitForSelector('#sps-nextday');
  ok('the menu says which day is today', (await p.textContent('#sps-clock')).includes('Today is Day ' + start));
  ok('no way back is offered before the day is moved', await p.isHidden('#sps-backday'));
  await Promise.all([p.waitForNavigation(), p.click('#sps-nextday')]);
  await p.waitForSelector('#sps-backday:not([hidden])');
  ok('today moved to the next day', (await clock()).today === start + 1);
  const menu = await p.waitForFunction((d) => { const t = document.getElementById('sps-rail').innerText.replace(/\s+/g, ' '); return t.includes('Day ' + d + ' Today') && t; }, start + 1, {timeout: 90000}).then((h) => h.jsonValue()).catch(() => '');
  ok('the menu lists the new day as today and the day before as closed', menu.includes('Day ' + start + ' Closed'));
  // the day before stays open for its decisions and its plan only while no plan for today was confirmed on it (late-plan-check.js)
  ok('starting the day before again is refused', (await p.request.post(base + 'api/days/' + start + '/reset', {data: {}})).status() === 409);
  if (shot) await p.screenshot({path: shot});
  await Promise.all([p.waitForNavigation(), p.click('#sps-backday')]);
  await p.waitForSelector('#sps-nextday');
  ok('back to the day the service started on', (await clock()).today === start);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
