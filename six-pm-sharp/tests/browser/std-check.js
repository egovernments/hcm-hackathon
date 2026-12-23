// The Standard set tab and the three level boxes on the rule sets page. node std-check.js <base> <out.png>
const {chromium} = require('playwright-core');
const [base, out] = process.argv.slice(2);
let bad = 0; const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) bad++; };
(async () => {
  const b = await chromium.launch({channel: 'chrome'});
  const p = await (await b.newContext({ignoreHTTPSErrors: true, viewport: {width: 1440, height: 1200}})).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(base + '/rule-sets.html?embed=1#AZT', {waitUntil: 'networkidle'}); await p.waitForSelector('#rules .rule');
  ok((await p.textContent('#tname')).includes('(AZT)'), 'opens on the AZT type');
  for (const k of ['SMC', 'BEDNET', 'IRS', 'DEFAULT', 'AZT']) {
    await p.click('#tabs button[data-k="' + k + '"]');
    ok((await p.textContent('#tname')).includes('(' + k + ')') && await p.getAttribute('#tabs button[data-k="' + k + '"]', 'aria-selected') === 'true', 'tab ' + k + ' opens its set: ' + await p.locator('#rules .rule').count() + ' rules listed');
  }
  await p.click('#lv1');
  ok(await p.textContent('#tname') === 'Standard set', 'box 1 opens the standard set');
  ok(await p.locator('#rules .rule').count() === 9 && await p.locator('#rules input:not([disabled])').count() === 0, 'standard set: 9 rules, nothing can be changed');
  ok(await p.isHidden('#save') && await p.isHidden('#reset'), 'standard set: no save or reset');
  const vals = await p.evaluate(() => [...document.querySelectorAll('#rules .th label')].every((l) => { const i = l.querySelector('input'), s = l.querySelector('.std').textContent.replace(/[^\d.]/g, ''); return Number(i.value) === Number(s); }));
  ok(vals, 'every value shown equals the standard value');
  await p.screenshot({path: out, fullPage: true});
  await p.click('#tabs button[data-k="STANDARD"]'); ok(await p.textContent('#tname') === 'Standard set', 'the Standard set tab opens it too');
  await p.click('#lv2');
  ok(/\(/.test(await p.textContent('#tname')) && await p.isVisible('#save'), 'box 2 goes back to the campaign types: ' + await p.textContent('#tname'));
  await Promise.all([p.waitForNavigation(), p.click('#lv3')]);
  ok(/campaigns\.html\?embed=1/.test(p.url()), 'box 3 opens the campaigns list, still in the console form');
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs));
  await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL script: ' + e.message.split('\n')[0]); process.exit(2); });
