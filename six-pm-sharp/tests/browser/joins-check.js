// The small joins between the pages: no step numbers, one name for the late-data run, links that land where they say.
// Usage: node joins-check.js <base>
const { chromium } = require('playwright-core');
const B = (process.argv[2] || '').replace(/\/$/, '');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(B + '/?view=close'); await p.waitForSelector('#stage .ph h3'); await p.waitForTimeout(1500);
  ok((await p.textContent('#stage .ph h3')).includes('Decide before you leave'), 'a link that asks for End of day opens on Decide');
  ok(await p.locator('#own-to option', { hasText: 'District supervisor' }).count() === 0, 'the district supervisor is not offered themselves as the level above');
  const seen = [];
  for (const i of [0, 1, 2, 3]) { await p.click('#steps [data-s="' + i + '"]'); await p.waitForTimeout(300); seen.push(await p.innerText('#stage')); }
  const all = seen.join('\n') + await p.textContent('#refresh');
  ok(!/Step \d/.test(all), 'no step numbers in the End of day headings');
  ok(!/Next:/.test(all), 'no "Next:" buttons in the old order');
  ok(!/Refresh with late data|Refresh to include/.test(all), 'the late-data run has one name');
  ok(!/marts\.|has no rows/.test(all), 'no table names on the screen');
  await p.goto(B + '/team-plans.html?day=2'); await p.waitForTimeout(2000);
  const go = p.locator('#note a', { hasText: 'End of day' });
  if (await go.count()) ok((await go.getAttribute('href')).includes('view=close'), 'Team plans: the End of day link asks for End of day');
  const cards = await p.locator('#cards').innerText();
  ok(!/(\d[\d,]*) not reached on Day \d[\s\S]{0,200}\1 children were not reached/.test(cards), 'a team card does not say the same figure twice');
  await p.goto(B + '/?c=gujarat-azt-2026'); await p.waitForTimeout(1200);
  await p.goto(B + '/rule-sets.html'); await p.waitForSelector('#sps-back'); await p.waitForTimeout(300);
  ok((await p.getAttribute('#sps-back', 'href')).includes('c=gujarat-azt-2026'), 'Rule sets: the way back returns to the campaign you were in');
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs));
  await b.close(); process.exit(fails ? 1 : 0);
})();
