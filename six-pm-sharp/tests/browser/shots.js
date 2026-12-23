// Screenshots of every page at desktop and phone width, framed and unframed, and what styles each page uses.
//   node shots.js take <base> <out-dir>          takes the set and writes styles.json
//   node shots.js compare <dir-a> <dir-b> [max]  counts the pixels that differ per picture; fails above max percent (default 0.5)
// Changes nothing on the service.
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const [mode, a, b, c] = process.argv.slice(2);
const PAGES = [
  ['during-the-day', '/'], ['end-of-day', '/?view=close'], ['day-1-closed', '/?day=1'], ['day-0-plan', '/plan.html'],
  ['team-plans', '/team-plans.html?day=2'], ['morning-meeting', '/team-plans.html?day=1'], ['rules', '/rules.html'],
  ['rule-sets', '/rule-sets.html'], ['campaigns', '/campaigns.html'],
];
const SIZES = [['desktop', 1400, 1000], ['phone', 390, 844]];
const withEmbed = (u) => u + (u.includes('?') ? '&' : '?') + 'embed=1';

const styles = () => {
  const count = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
  const out = { colour: {}, background: {}, size: {}, weight: {}, radius: {}, family: {}, button: {}, pill: {}, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(e), own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own) { count(out.colour, s.color); count(out.size, s.fontSize); count(out.weight, s.fontWeight); count(out.family, s.fontFamily.split(',')[0].replace(/"/g, '')); }
    if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') count(out.background, s.backgroundColor);
    if (s.borderTopLeftRadius !== '0px') count(out.radius, s.borderTopLeftRadius);
    if (e.tagName === 'BUTTON' || e.classList.contains('btn')) count(out.button, [s.height, s.fontSize, s.borderTopLeftRadius, s.backgroundColor].join(' | '));
    if (e.classList.contains('pill')) count(out.pill, [s.fontSize, s.borderTopLeftRadius, s.paddingLeft].join(' | '));
  }
  return out;
};

const take = async () => {
  const B = a.replace(/\/$/, ''), dir = b;
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' }), found = {};
  for (const [size, w, h] of SIZES) {
    const p = await browser.newPage({ viewport: { width: w, height: h }, ignoreHTTPSErrors: true });
    for (const [name, url] of PAGES) for (const frame of ['', 'framed']) {
      if (frame && size === 'phone') continue; // the console is a desktop application
      await p.goto(B + (frame ? withEmbed(url) : url), { waitUntil: 'networkidle' });
      await p.waitForTimeout(1800);
      await p.addStyleTag({ content: '*{animation:none!important;transition:none!important;caret-color:transparent!important}' });
      const id = [name, size, frame].filter(Boolean).join('.');
      await p.screenshot({ path: path.join(dir, id + '.png'), fullPage: true });
      found[id] = await p.evaluate(styles);
      console.log('took ' + id + (found[id].overflow ? '  (wider than the window)' : ''));
    }
    await p.close();
  }
  fs.writeFileSync(path.join(dir, 'styles.json'), JSON.stringify(found, null, 1));
  await browser.close();
};

const compare = async () => {
  const max = Number(c || 0.5), names = fs.readdirSync(a).filter((f) => f.endsWith('.png'));
  const browser = await chromium.launch({ channel: 'chrome' }), p = await browser.newPage();
  let fails = 0;
  for (const f of names) {
    if (!fs.existsSync(path.join(b, f))) { console.log('FAIL ' + f + ': missing in the second set'); fails++; continue; }
    const src = [a, b].map((d) => 'data:image/png;base64,' + fs.readFileSync(path.join(d, f)).toString('base64'));
    const r = await p.evaluate(async ([x, y]) => {
      const load = (s) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = s; });
      const [i, j] = [await load(x), await load(y)], w = Math.max(i.width, j.width), h = Math.max(i.height, j.height);
      const data = (im) => { const cv = new OffscreenCanvas(w, h), g = cv.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, w, h).data; };
      const d1 = data(i), d2 = data(j); let n = 0;
      for (let k = 0; k < d1.length; k += 4) if (Math.abs(d1[k] - d2[k]) + Math.abs(d1[k + 1] - d2[k + 1]) + Math.abs(d1[k + 2] - d2[k + 2]) > 24) n++;
      return { pct: n / (w * h) * 100, grew: j.height - i.height };
    }, src);
    const bad = r.pct > max;
    if (bad) fails++;
    console.log((bad ? 'FAIL ' : 'PASS ') + f + ': ' + r.pct.toFixed(2) + '% of the picture differs' + (r.grew ? ', height ' + (r.grew > 0 ? '+' : '') + r.grew + ' px' : ''));
  }
  await browser.close();
  process.exit(fails ? 1 : 0);
};

(mode === 'take' ? take : mode === 'compare' ? compare : async () => { console.error('take or compare'); process.exit(2); })();
