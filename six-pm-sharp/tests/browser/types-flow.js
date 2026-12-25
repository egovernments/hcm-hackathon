// The three rule-set screens end to end. Usage: node types-flow.js <base> <out-dir> <type> <other-campaign-key or ''>
// <type> is the campaign type of the main campaign. Leaves everything as it was found.
const { chromium } = require('playwright-core');
const fs = require('fs');
const [B, out, TYPE, OTHER, envFile, SUP, ADM] = process.argv.slice(2);
const pw = u => fs.readFileSync(envFile, 'utf8').split('\n').find(l => l.startsWith(u + '='))?.slice(u.length + 1).trim();
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  p.on('dialog', d => { if (process.env.DBG) console.log('dialog', d.type(), d.message().slice(0, 50)); d.accept(); });
  if (process.env.DBG) p.on('framenavigated', f => { if (f === p.mainFrame()) console.log('nav', f.url().slice(0, 90)); });
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const api = (path, method, body) => p.evaluate(async ([u, m, bd]) => { const r = await fetch(u, { method: m || 'GET', headers: bd ? { 'Content-Type': 'application/json' } : {}, body: bd ? JSON.stringify(bd) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; }, [B + path, method, body]);
  const ids = v => v.body.recommendations.map(r => r.rule_id);

  // 0. Who may change a type: nobody signed out, not a supervisor, an administrator yes
  if (envFile) {
    await p.goto(B + '/rule-sets.html#' + TYPE, { waitUntil: 'networkidle' }); await p.waitForSelector('#rules .rule');
    ok((await api('/api/rules/types/' + TYPE, 'PUT', { rules: {} })).status === 403, 'signed out: a change to a type is refused (403)');
    ok(await p.isVisible('#lock') && await p.isDisabled('input[data-inc="refusals"]'), 'signed out: the page is read-only and says why');
    await p.fill('#u', SUP); await p.fill('#p', pw(SUP)); await p.click('#signin button'); await p.waitForFunction(() => /not an administrator|for the district supervisor/.test(document.getElementById('msg').textContent), null, { timeout: 30000 });
    ok((await api('/api/rules/types/' + TYPE, 'PUT', { rules: {} })).status === 403, 'supervisor signed in: a change to a type is still refused (403)');
    ok(/district supervisor|not an administrator/.test(await p.textContent('#msg')), 'the health facility supervisor is told the page is not for them');
    await p.screenshot({ path: out + '/0-supervisor-read-only.png', fullPage: false });
    await p.fill('#u', ADM); await p.fill('#p', pw(ADM)); await p.click('#signin button'); await p.waitForFunction(() => document.getElementById('lock').hidden, null, { timeout: 30000 });
    ok(!(await p.isDisabled('input[data-inc="refusals"]')), 'administrator signed in: the set can be changed');
  }

  // 1. Campaigns
  await p.goto(B + '/campaigns.html', { waitUntil: 'networkidle' }); await p.waitForSelector('#camps tr td b', { timeout: 90000 });
  const listed = (await api('/api/campaigns')).body.campaigns;
  ok(await p.locator('#camps tr').count() === listed.length, 'campaigns page lists every campaign of the service: ' + listed.length);
  ok((await p.textContent('#camps')).includes(listed[0].name), 'the main campaign is listed by name: ' + listed[0].name);
  ok(await p.locator('#types a').count() >= 5, 'the rule sets by type are linked: ' + await p.locator('#types a').count());
  await p.screenshot({ path: out + '/1-campaigns.png', fullPage: true });

  // 2. Rule set of the main campaign's type: leave one rule out and change one threshold, save
  const before = (await api('/api/days/2')).body, cfg0 = (await api('/api/rules/config')).body;
  ok(cfg0.campaign_type === TYPE, 'the main campaign is of type ' + TYPE);
  await p.goto(B + '/rule-sets.html#' + TYPE, { waitUntil: 'networkidle' }); await p.waitForSelector('#rules .rule');
  ok((await p.textContent('#tname')).includes('(' + TYPE + ')'), 'rule set page opens on the type: ' + await p.textContent('#tname'));
  ok(await p.isDisabled('#save'), 'nothing to save before a change');
  await p.uncheck('input[data-inc="will_not_finish"]', { force: true });
  await p.fill('input[data-rule="coverage_below_plan"][data-th="low_share"]', '10'); await p.dispatchEvent('input[data-rule="coverage_below_plan"][data-th="low_share"]', 'change');
  ok((await p.textContent('#changes')).includes('Will not finish on time is not in this set'), 'the change is listed in words before saving');
  ok((await p.textContent('#save')).startsWith('Save'), 'save button: ' + await p.textContent('#save'));
  ok(ids(await api('/api/days/2/runs', 'POST', {})).includes('will_not_finish'), 'not saved yet: a run still raises the rule');
  await p.screenshot({ path: out + '/2-rule-set-draft.png', fullPage: true });
  await p.click('#save'); await p.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  const cfg1 = (await api('/api/rules/config')).body;
  ok(cfg1.on === cfg0.on - 1, 'after saving, the campaign has one rule fewer: ' + cfg0.on + ' -> ' + cfg1.on);
  const run1 = await api('/api/days/2/runs', 'POST', {});
  ok(!ids(run1).includes('will_not_finish'), 'the next run of the campaign no longer raises the rule left out');
  const low = cfg1.rules.find(r => r.id === 'coverage_below_plan').thresholds.find(t => t.name === 'low_share');
  ok(low.value === 0.1 && low.default === 0.1, 'the type threshold reached the campaign as its starting value: ' + low.value);
  await p.screenshot({ path: out + '/2-rule-set-saved.png', fullPage: true });

  // other campaigns: same type follows, another type does not
  for (const c of listed.filter(c => !c.main)) {
    const cc = (await api('/api/c/' + c.slug + '/rules/config')).body, r = ids(await api('/api/c/' + c.slug + '/days/' + c.today + '/runs', 'POST', {}));
    if (cc.campaign_type === TYPE) ok(!cc.rules.some(x => x.id === 'will_not_finish'), 'campaign ' + c.slug + ' is of the same type and lost the rule too');
    else ok(cc.rules.some(x => x.id === 'will_not_finish'), 'campaign ' + c.slug + ' is of type ' + cc.campaign_type + ' and keeps the rule (' + r.length + ' risks)');
  }

  // 3. Rules for one campaign: the supervisor's own change on top
  await p.goto(B + '/rules.html', { waitUntil: 'networkidle' }); await p.waitForSelector('#rules .rule');
  ok(!(await p.textContent('#rules')).includes('Will not finish on time'), 'the supervisor does not see the rule the type leaves out');
  ok((await p.textContent('#rules')).includes('from the ' + TYPE + ' set'), 'each value says it comes from the ' + TYPE + ' set');
  await p.fill('input[data-rule="person_no_data"][data-th="days_silent"]', '5'); await p.dispatchEvent('input[data-rule="person_no_data"][data-th="days_silent"]', 'change');
  await p.waitForFunction(() => !document.getElementById('nchanged').hidden);
  ok((await p.textContent('#nchanged')).startsWith('1 changed'), 'supervisor change counted: ' + await p.textContent('#nchanged'));
  ok((await p.textContent('#mine')).includes('days silent is 5'), 'supervisor change listed in words: ' + (await p.textContent('#mine')).slice(0, 90));
  await p.screenshot({ path: out + '/3-campaign-rules.png', fullPage: true });
  // the administrator changes the type again: the supervisor's own value stays
  const t = (await api('/api/rules/types')).body.types.find(x => x.key === TYPE);
  ok(t.campaigns.includes(cfg0.campaign), 'the type lists the campaigns that use it: ' + t.campaigns.join(', '));
  const mine = (await api('/api/rules/config')).body.rules.find(r => r.id === 'person_no_data').thresholds[0];
  ok(mine.value === 5 && mine.default === 3, 'supervisor value 5 on top of the type value 3');

  // 4. The supervisor screen of the main campaign shows the new list
  await p.goto(B + '/', { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  ok(errs.length === 0, 'supervisor screen loads with no script errors ' + JSON.stringify(errs));
  if (OTHER && OTHER !== '-') {
    await p.goto(B + '/?c=' + OTHER, { waitUntil: 'networkidle' }); await p.waitForTimeout(3000);
    const chip = await p.textContent('#runinfo').catch(() => '');
    ok(errs.length === 0, 'supervisor screen of campaign ' + OTHER + ' loads with no script errors ' + JSON.stringify(errs) + ' | ' + chip.slice(0, 80));
    await p.screenshot({ path: out + '/4-other-campaign.png', fullPage: false });
  }

  // put everything back
  await api('/api/rules/config/reset', 'POST', {});
  const back = await api('/api/rules/types/' + TYPE + '/reset', 'POST', {});
  ok(back.status === 200, 'type set back to the prepared set');
  const cfg2 = (await api('/api/rules/config')).body;
  ok(cfg2.on === cfg0.on && cfg2.changed === 0, 'campaign rules as before: ' + cfg2.on + ' on, ' + cfg2.changed + ' changed');
  const again = await api('/api/days/2/runs', 'POST', {});
  ok(JSON.stringify(ids(again).sort()) === JSON.stringify(before.recommendations.map(r => r.rule_id).sort()), 'the run raises the same risks as before the test: ' + ids(again).length);
  ok(errs.length === 0, 'no script errors ' + JSON.stringify(errs));
  await b.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR', e.message.slice(0, 400)); process.exit(2); });





