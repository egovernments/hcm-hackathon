// Saves campaigns from any source in one common shape and writes down what changed.
import { isDay } from './dates.js';
import { placeKey } from './places.js';

const now = () => new Date().toISOString();
export const campaignId = (source, externalId) => `${source}:${externalId}`;
export const listVerdicts = (store) => new Map(store.all('SELECT pair, says FROM verdict').map((v) => [v.pair, v.says]));

export const listDecided = (store) => new Set(store.all('SELECT pair FROM decided').map((d) => d.pair));
// The overlaps the calendar itself flags, with its score, reason and state. A line without an id marks that the list was read,
// so "no overlaps" is never mistaken for "not read yet" (null).
const READ = '';
export function listFlags(store) {
  const lines = store.all('SELECT id, data FROM flag');
  return lines.some((l) => l.id === READ) ? lines.filter((l) => l.id !== READ).map((l) => JSON.parse(l.data)) : null;
}
export function saveFlags(store, flags) {
  store.run('DELETE FROM flag');
  for (const f of [{ id: READ }, ...flags]) store.run('INSERT OR REPLACE INTO flag (id, data) VALUES (?, ?)', f.id, JSON.stringify(f));
}

export function checkCampaign(c) {
  const problems = [];
  for (const field of ['source', 'externalId', 'name', 'type']) {
    if (typeof c?.[field] !== 'string' || !c[field].trim() || c[field].length > 300) problems.push(`${field} is missing or too long`);
  }
  if (!isDay(c?.start) || !isDay(c?.end)) problems.push('start and end must be real dates (YYYY-MM-DD)');
  else if (c.end < c.start) problems.push('end is before start');
  if (!Array.isArray(c?.areas) || !c.areas.length) problems.push('at least one district is needed');
  else if (c.areas.length > 2000) problems.push('too many districts');
  else if (c.areas.some((a) => typeof a?.district !== 'string' || !a.district.trim())) problems.push('every area needs a district name');
  else if (c.areas.some((a) => (a.start != null && !isDay(a.start)) || (a.end != null && !isDay(a.end)) || (a.start ?? c.start) > (a.end ?? c.end))) problems.push('an area has wrong dates');
  return problems;
}

export function saveCampaign(store, c, cause) {
  const problems = checkCampaign(c);
  if (problems.length) throw Object.assign(new Error(problems.join('; ')), { code: 'BAD_CAMPAIGN' });
  const id = campaignId(c.source, c.externalId);
  return store.transaction(() => {
    const before = store.get('SELECT * FROM campaign WHERE id = ?', id);
    const areasOf = () => JSON.stringify(store.all('SELECT place_key, start_day, end_day FROM area WHERE campaign_id = ? ORDER BY place_key', id));
    const areasBefore = before ? areasOf() : null;
    const datesMoved = before && (before.start_day !== c.start || before.end_day !== c.end);
    store.run(`INSERT INTO campaign (id, source, external_id, project_id, name, type, organisation, country, start_day, end_day, target_group, rounds, active, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?)
      ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, name=excluded.name, type=excluded.type, organisation=excluded.organisation,
        country=excluded.country, start_day=excluded.start_day, end_day=excluded.end_day, target_group=excluded.target_group, rounds=excluded.rounds, active=1, updated_at=excluded.updated_at`,
    id, c.source, c.externalId, c.projectId ?? null, c.name.trim(), c.type.trim(), c.organisation ?? null, c.country ?? null, c.start, c.end, c.targetGroup ?? null, c.rounds?.length ? JSON.stringify(c.rounds.slice(0, 24)) : null, now());
    if (datesMoved) note(store, id, 'dates', `${before.start_day} to ${before.end_day}`, `${c.start} to ${c.end}`, cause);
    store.run('DELETE FROM area WHERE campaign_id = ?', id);
    for (const area of c.areas) {
      const country = area.country ?? c.country ?? null;
      store.run('INSERT OR REPLACE INTO area (campaign_id, place_key, code, district, region, country, start_day, end_day) VALUES (?,?,?,?,?,?,?,?)',
        id, placeKey({ country, region: area.region, district: area.district }), area.code ?? null, area.district.trim(), area.region ?? null, country, area.start ?? c.start, area.end ?? c.end);
    }
    const areasMoved = before && !datesMoved && areasOf() !== areasBefore;
    if (!before || !before.active) note(store, id, 'added', null, `${c.start} to ${c.end}`, cause);
    if (areasMoved) note(store, id, 'districts', null, null, cause);
    return { id, outcome: !before ? 'added' : datesMoved || areasMoved || !before.active ? 'changed' : 'same' };
  });
}

export function note(store, id, what, oldValue, newValue, cause) {
  store.run('INSERT INTO change (campaign_id, what, old_value, new_value, cause, at) VALUES (?,?,?,?,?,?)', id, what, oldValue, newValue, cause, now());
}

// What changed since a day. The very first reading fills an empty calendar, so nothing in it counts as new.
const FIRST_READING_MS = 600000;
export function listChanges(store, since) {
  const first = store.get('SELECT min(at) AS at FROM change')?.at;
  if (!first) return { since: null, items: [] };
  const from = new Date(Date.parse(first) + FIRST_READING_MS).toISOString();
  const split = (v) => { const [start, end] = v.split(' to '); return { start, end }; };
  const items = store.all(`SELECT c.campaign_id AS id, c.what, c.old_value, c.new_value, c.at, k.name FROM change c JOIN campaign k ON k.id = c.campaign_id
    WHERE c.at >= ? AND (c.what <> 'added' OR c.at > ?) ORDER BY c.at DESC, c.id DESC LIMIT 500`, since, from)
    .map((x) => ({ id: x.id, name: x.name, what: { dates: 'moved', districts: 'districts changed' }[x.what] ?? x.what, on: x.at.slice(0, 10), ...(x.what === 'dates' ? { before: split(x.old_value), after: split(x.new_value) } : {}) }));
  return { since: first.slice(0, 10), items };
}

const shape = (row, areas) => ({
  id: row.id, source: row.source, externalId: row.external_id, name: row.name, type: row.type, organisation: row.organisation, country: row.country,
  ref: row.project_id, start: row.start_day, end: row.end_day, targetGroup: row.target_group, rounds: row.rounds ? JSON.parse(row.rounds) : [],
  areas: areas.map((a) => ({
    placeKey: a.place_key, district: a.district, region: a.region, country: a.country, code: a.code,
    start: a.start_day, end: a.end_day,
  })),
});

export function listCampaigns(store) {
  const areas = Map.groupBy(store.all('SELECT * FROM area ORDER BY region, district'), (a) => a.campaign_id);
  return store.all('SELECT * FROM campaign WHERE active = 1 ORDER BY start_day, name').map((row) => shape(row, areas.get(row.id) ?? []));
}
export function getCampaign(store, id) {
  const row = store.get('SELECT * FROM campaign WHERE id = ? AND active = 1', id);
  return row ? shape(row, store.all('SELECT * FROM area WHERE campaign_id = ? ORDER BY region, district', id)) : null;
}
