// The supervisor's evening on a phone (360 by 740): End of day does not scroll sideways and every button in the working area is big enough to tap.
// Run against a service on sample data: node phone-check.js http://127.0.0.1:8080/ [screenshot.png]
const {chromium} = require('playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8080/';
const shot = process.argv[3];
let failed = 0;
const ok = (what, pass) => { console.log((pass ? 'ok   ' : 'FAIL ') + what); if (!pass) failed++; };
(async () => {
  const b = await chromium.launch({channel: 'chrome'});
  const p = await b.newPage({viewport: {width: 360, height: 740}, deviceScaleFactor: 2, isMobile: true, hasTouch: true});
  // the width of the page, and the visible buttons of the working area that are under 40px high
  const measure = () => p.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    small: [...document.querySelectorAll('#sps-sheet button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && r.height < 40; })
      .map((e) => (e.textContent.trim() || e.getAttribute('aria-label') || e.className).slice(0, 30) + ' (' + Math.round(e.getBoundingClientRect().height) + 'px)'),
  }));
  const check = async (where) => {
    const m = await measure();
    ok(where + ': no sideways scrolling (page is ' + m.width + 'px wide)', m.width <= 360);
    ok(where + ': every button is at least 40px high' + (m.small.length ? ': ' + m.small.join(', ') : ''), !m.small.length);
  };
  await p.goto(base + '?reset=1');
  await p.waitForSelector('#sps-menu');
  await check('During the day');
  await p.click('#sps-menu');
  await p.click('#views [data-v="close"]');
  await p.waitForSelector('#stage .dcard');
  ok('End of day is open', (await p.textContent('#sps-lead')).includes('End of day'));
  await check('End of day, the decisions');
  const card = await p.evaluate(() => { const r = document.querySelector('#stage .dcard').getBoundingClientRect(); return r.width; });
  ok('a risk card uses the width of the phone (' + Math.round(card) + 'px)', card >= 280);
  await p.click('#stage .dcard .opt.go');
  await p.waitForSelector('#stage .ddone');
  await check('End of day, after one decision');
  const steps = await p.evaluate(() => document.querySelectorAll('#steps .step').length);
  for (let i = 0; i < steps; i++) {
    const name = await p.evaluate((n) => { const s = document.querySelectorAll('#steps .step')[n]; s.click(); return (s.querySelector('.q') || s).textContent.trim(); }, i);
    await p.waitForTimeout(400);
    await check('End of day, step "' + name + '"');
  }
  ok('the button to confirm the plan is on the page', await p.isVisible('#confirm'));
  if (shot) await p.screenshot({path: shot, fullPage: true});
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
