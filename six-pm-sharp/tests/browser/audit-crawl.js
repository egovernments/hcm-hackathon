// node audit-crawl.js <base> <out.json>: read-only walk of every page, framed and unframed. Records links, their status,
// buttons, script errors, failed requests and which pages link to which. Changes nothing on the service.
const {chromium} = require('playwright-core');
const fs = require('fs');
(async () => {
  const [base, out] = process.argv.slice(2);
  const pages = ['', 'plan.html', 'team-plans.html', 'team-plans.html?day=1', 'rules.html', 'campaigns.html', 'rule-sets.html', 'practice.html'];
  const b = await chromium.launch({channel: 'chrome'});
  const report = [];
  for (const embed of [true, false]) {
    for (const pg of pages) {
      const url = base + '/' + pg + (embed ? (pg.includes('?') ? '&' : '?') + 'embed=1' : '');
      const p = await b.newPage({viewport: {width: 1440, height: 900}});
      const errs = [], failed = [];
      p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
      p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
      p.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url().replace(base, '').slice(0, 90)); });
      let status = 0;
      try { const r = await p.goto(url, {waitUntil: 'load', timeout: 60000}); status = r.status(); } catch (e) { errs.push('load: ' + e.message.slice(0, 100)); }
      await p.waitForTimeout(pg === '' ? 9000 : 5000);
      const info = await p.evaluate(() => {
        const vis = (x) => { const r = x.getBoundingClientRect(), s = getComputedStyle(x); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
        const links = [...document.querySelectorAll('a[href]')].filter(vis).map((a) => ({text: a.textContent.trim().replace(/\s+/g, ' ').slice(0, 50), href: a.getAttribute('href')}));
        const buttons = [...document.querySelectorAll('button')].filter(vis).map((x) => (x.textContent.trim().replace(/\s+/g, ' ') || x.getAttribute('aria-label') || x.id || '?').slice(0, 44) + (x.disabled ? ' [off]' : ''));
        return {title: document.title, h1: (document.querySelector('h1') || {}).textContent || '', links, buttons, selects: [...document.querySelectorAll('select')].filter(vis).map((s) => s.id || s.getAttribute('aria-label') || '?'),
          hasMenu: !!document.querySelector('#sps-rail'), hasNav: !!document.querySelector('#sps-nav') && vis(document.querySelector('#sps-nav')), wide: document.documentElement.scrollWidth > window.innerWidth + 4};
      }).catch((e) => ({error: e.message}));
      // each distinct same-site link: does it answer?
      const seen = {};
      for (const l of info.links || []) {
        let u; try { u = new URL(l.href, url); } catch (e) { continue; }
        if (u.origin !== new URL(base).origin || seen[u.href]) continue;
        const r = await p.request.get(u.href).catch(() => null); seen[u.href] = r ? r.status() : 0; l.status = seen[u.href]; l.keepsFrame = !embed || u.searchParams.has('embed');
      }
      // narrow screen: does the page overflow sideways?
      await p.setViewportSize({width: 390, height: 800}); await p.waitForTimeout(500);
      const narrow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4).catch(() => null);
      report.push({page: pg || 'index', embed, status, errs: [...new Set(errs)], failed: [...new Set(failed)], overflow390: narrow, ...info});
      await p.close();
    }
  }
  fs.writeFileSync(out, JSON.stringify(report, null, 1));
  for (const r of report) console.log((r.embed ? 'framed   ' : 'unframed ') + r.page.padEnd(22), r.status, '| links', (r.links || []).length, 'bad', (r.links || []).filter((l) => l.status && l.status >= 400).length,
    '| buttons', (r.buttons || []).length, '| errs', r.errs.length, '| failed', r.failed.length, '| menu', r.hasMenu, 'nav', r.hasNav, '| overflow@390', r.overflow390);
  await b.close();
})();
