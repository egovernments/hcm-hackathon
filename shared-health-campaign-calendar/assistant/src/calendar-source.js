// Reads campaigns from the calendar's own search address, when the calendar already holds HCM and outside campaigns together.
// It understands the calendar's table: one row per campaign, or one row per campaign and district.
import { createCalendarService } from './calendar-service.js';
import { dayPicked } from './dates.js';
import { typeEntry } from './assistant/tools.js';
import { pairOf } from './clash.js';
import { note, saveCampaign, campaignId, saveFlags } from './campaigns.js';

const HIDDEN = ['pending_approval', 'cancelled', 'canceled', 'draft', 'rejected', 'deleted'];
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

const roundsOf = (r, zone) => [r.cycles ?? []].flat().map((c) => ({ start: dayPicked(c?.start_date ?? c?.startDate ?? c?.start, zone), end: dayPicked(c?.end_date ?? c?.endDate ?? c?.end, zone, 'end') })).filter((c) => c.start && c.end && c.start <= c.end);

// The list inside an answer: bare, or under a name such as campaigns, data or content.
const listIn = (body, name) => (Array.isArray(body) ? body : [body?.[name], body?.data, body?.content].find(Array.isArray));
const orgIdOf = (r) => r.org_id ?? r.orgId ?? r.organisation?.id ?? null;
const orgNameOf = (r) => text(r.organisation?.name ?? r.organisation ?? r.org_name ?? r.orgName);

// "intervention" is the closer word (measles-rubella), "category" the wider one (vaccination).
const typeOf = (r) => {
  const said = [r.intervention, r.type, r.category].map(text).filter(Boolean);
  return said.find((x) => typeEntry(x)) ?? said[0] ?? 'unknown';
};

// Numbers from spreadsheets and forms are only unique inside one organisation, so two partners' "1" stay apart.
function keyOf(r) {
  const said = text(r.source_system ?? r.sourceSystem ?? r.source) ?? 'calendar';
  const source = said.toLowerCase() === 'hcm' ? 'hcm' : said;
  const number = text(String(r.external_id ?? r.externalId ?? r.id ?? ''));
  const org = ['csv', 'manual'].includes(source.toLowerCase()) && (r.external_id ?? r.externalId) ? orgIdOf(r) : null;
  return number && { source, externalId: org ? `${number}@${org}` : number };
}

export function mapRows(rows, zone = 'UTC', organisations = new Map()) {
  const byCampaign = new Map();
  for (const r of rows) {
    if (HIDDEN.includes(String(r.status ?? '').toLowerCase())) continue;
    const who = keyOf(r);
    if (!who) continue;
    const { source, externalId } = who;
    const key = campaignId(source, externalId);
    const start = dayPicked(r.start_date ?? r.startDate ?? r.start, zone);
    const end = dayPicked(r.end_date ?? r.endDate ?? r.end, zone, 'end');
    const districts = [r.districts ?? r.district].flat().map((d) => text(typeof d === 'string' ? d : d?.name)).filter(Boolean);
    const areas = districts.map((district) => ({ district, region: text(r.region), country: text(r.country), code: text(r.code), start, end }));
    const old = byCampaign.get(key);
    if (old) {
      old.areas.push(...areas);
      if (start < old.start) old.start = start;
      if (end > old.end) old.end = end;
    } else byCampaign.set(key, { source, externalId, projectId: text(r.ref), name: text(r.name) ?? externalId, type: typeOf(r), organisation: orgNameOf(r) ?? organisations.get(orgIdOf(r)) ?? null, country: text(r.country), start, end, areas, targetGroup: text(r.target_group ?? r.targetGroup), rounds: roundsOf(r, zone) });
  }
  return [...byCampaign.values()];
}

const WAIT_MS = 3000;

export function createCalendarSync({ store, config, log = () => {}, fetcher = fetch }) {
  const last = { lastGood: null, lastTry: null, problem: null, summary: null, withoutDistrict: 0 };
  let running = null;
  let tooSlow = null;
  let names = new Map();
  // The team's own service answers in its own shape; any other calendar gives plain rows.
  const service = config.calendar.serviceUrl ? createCalendarService({ url: config.calendar.serviceUrl, token: config.calendar.token, districtLevels: config.hcm.districtLevels, fetcher }) : null;
  async function read(url) {
    const res = await fetcher(url, { headers: { Accept: 'application/json', ...(config.calendar.token ? { Authorization: `Bearer ${config.calendar.token}` } : {}) }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`the calendar answered ${res.status}`);
    return res.json();
  }
  // A service that answers in pages is read to the last page. Half a list would look like campaigns that were removed.
  async function readAll(url, name) {
    const rows = [];
    for (let page = 0; page < 500; page += 1) {
      const next = new URL(url);
      if (page) next.searchParams.set('page', page);
      const body = await read(next);
      const list = listIn(body, name);
      if (!list) throw new Error(`the calendar sent no list of ${name}`);
      rows.push(...list);
      const pages = body.totalPages ?? body.page?.totalPages ?? 1;
      if (page + 1 >= pages) return rows;
    }
    throw new Error(`the calendar has more ${name} than this part can read`);
  }
  // The calendar keeps organisation names in a list of their own, next to the campaigns. Without it campaigns still show.
  async function organisations(rows) {
    if (!rows.some((r) => orgIdOf(r) && !orgNameOf(r))) return new Map();
    try {
      names = new Map(await readAll(new URL('organisations', config.calendar.url), 'organisations').then((l) => l.map((o) => [o.id, text(o.name)])));
    } catch (error) { log(`organisation names not read, the last ones are kept: ${error.message}`); }
    return names;
  }
  // Whether two campaigns clash or can be combined is the calendar's decision, so the chat repeats it and never argues with it.
  async function verdicts(rows) {
    try {
      const ids = new Map(rows.map((r) => [String(r.id), keyOf(r)]));
      const decided = new Set();
      const found = service ? await service.clashes() : await readAll(new URL('clashes', config.calendar.url), 'clashes');
      const details = [];
      const said = found.map((k) => {
        const [a, b] = [k.campaign_a_id ?? k.campaignAId ?? k.campaignA?.id, k.campaign_b_id ?? k.campaignBId ?? k.campaignB?.id].map((id) => ids.get(String(id)));
        const says = /combin/i.test(k.clash_type ?? k.clashType ?? '') ? 'combine' : /clash/i.test(k.clash_type ?? k.clashType ?? '') ? 'clash' : null;
        const pair = a && b && pairOf(campaignId(a.source, a.externalId), campaignId(b.source, b.externalId));
        if (k.detail) {
          const mine = new Map([[k.campaign_a_id, a], [k.campaign_b_id, b]].filter(([, x]) => x).map(([id, x]) => [id, campaignId(x.source, x.externalId)]));
          details.push({ ...k.detail, pair: pair || null, sides: [k.campaign_a_id, k.campaign_b_id].map((id) => mine.get(id) ?? null), easierToMove: mine.get(k.detail.easierToMove) ?? null });
        }
        if (k.closed) return null;
        if (pair && k.resolved === true) decided.add(pair);
        return pair && says && [pair, says];
      }).filter(Boolean);
      store.transaction(() => { store.run('DELETE FROM verdict'); for (const [pair, says] of new Map(said)) store.run('INSERT INTO verdict (pair, says) VALUES (?, ?)', pair, says); store.run('DELETE FROM decided'); for (const pair of decided) store.run('INSERT INTO decided (pair) VALUES (?)', pair); if (service) saveFlags(store, details); });
    } catch (error) { log(`clash decisions not read: ${error.message}`); }
  }
  async function run() {
    last.lastTry = new Date().toISOString();
    try {
      const { rows, withoutDistrict = 0 } = service ? await service.campaigns() : { rows: await readAll(config.calendar.url, 'campaigns') };
      const campaigns = mapRows(rows, config.timeZone, await organisations(rows));
      if (!campaigns.length && store.get('SELECT count(*) AS n FROM campaign WHERE active = 1').n) throw new Error('the calendar returned no campaigns, so the last good copy is kept');
      const summary = { found: campaigns.length, added: 0, changed: 0, same: 0, notRead: 0, removed: 0 };
      if (withoutDistrict) { summary.notRead = withoutDistrict; log(`${withoutDistrict} campaigns left out: the calendar gives no district for them`); }
      const present = new Set(campaigns.map((c) => campaignId(c.source, c.externalId)));
      for (const c of campaigns) {
        try { summary[saveCampaign(store, c, 'calendar').outcome] += 1; } catch (error) { summary.notRead += 1; log(`campaign ${c.externalId} left out: ${error.message}`); }
      }
      for (const { id } of store.all('SELECT id FROM campaign WHERE active = 1')) {
        if (present.has(id)) continue;
        store.run('UPDATE campaign SET active = 0 WHERE id = ?', id);
        note(store, id, 'removed', null, null, 'calendar');
        summary.removed += 1;
      }
      await verdicts(rows);
      Object.assign(last, { lastGood: new Date().toISOString(), problem: summary.notRead ? `${summary.notRead} campaigns could not be read this time` : null, summary, withoutDistrict });
      return summary;
    } catch (error) {
      last.problem = error.message;
      log(`calendar not read: ${error.message}`);
      return null;
    }
  }
  const now = () => (running ??= run().finally(() => { running = null; }));
  // Before an answer: read again when the copy is not fresh. A slow or stopped calendar holds a question up for 3 seconds at most,
  // once, and then the last good copy answers.
  async function fresh() {
    if (tooSlow && tooSlow === running) return;
    // A reading that is under way is waited for, or the answer would say that the calendar could not be read.
    if (!running && last.lastTry && Date.now() - Date.parse(last.lastTry) < config.sync.freshSeconds * 1000) return;
    let timer;
    await Promise.race([now(), new Promise((done) => { timer = setTimeout(() => { tooSlow = running; done(); }, WAIT_MS); })]);
    clearTimeout(timer);
  }
  return { now, fresh, service, state: () => ({ ...last }) };
}
