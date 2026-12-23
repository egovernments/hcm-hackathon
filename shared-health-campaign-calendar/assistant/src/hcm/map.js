// Turns one HCM campaign and its project tree into the calendar's common shape.
import { dayPicked } from '../dates.js';

export function flatten(project) {
  const all = new Map();
  const queue = [project];
  while (queue.length) {
    const p = queue.pop();
    if (!p?.id || all.has(p.id) || p.isDeleted) continue;
    all.set(p.id, p);
    if (Array.isArray(p.descendants)) queue.push(...p.descendants);
  }
  return all;
}

const level = (p) => String(p.address?.boundaryType ?? '').toUpperCase();

// The rounds inside a campaign. They can be much shorter than the campaign itself.
function rounds(row, timeZone) {
  const list = row.additionalDetails?.cycleData?.cycleData;
  if (!Array.isArray(list)) return [];
  return list.map((r) => ({ start: dayPicked(r?.fromDate, timeZone), end: dayPicked(r?.toDate, timeZone, 'end') })).filter((r) => r.start && r.end && r.start <= r.end);
}

export function mapCampaign(row, project, names, { districtLevels, timeZone, country }) {
  const externalId = row.campaignNumber || row.id;
  const nameOf = (code) => names.get(code) ?? code;
  const projects = flatten(project);
  const parents = (p) => {
    const chain = [];
    const seen = new Set([p.id]);
    for (let up = projects.get(p.parent); up && !seen.has(up.id); up = projects.get(up.parent)) { seen.add(up.id); chain.push(up); }
    return chain;
  };
  const root = projects.get(project.id);
  const countryOf = (chain) => country || nameOf([...chain].find((p) => level(p) === 'COUNTRY')?.address?.boundary ?? (level(root) === 'COUNTRY' ? root.address.boundary : '')) || null;

  // The first level name in the setting that this campaign has is its district level.
  const wanted = districtLevels.find((name) => [...projects.values()].some((p) => level(p) === name));
  const areas = [];
  for (const p of projects.values()) {
    if (level(p) !== wanted || !p.address?.boundary) continue;
    const chain = parents(p);
    const above = chain[0];
    areas.push({
      code: p.address.boundary, district: nameOf(p.address.boundary),
      region: above && level(above) !== 'COUNTRY' ? nameOf(above.address?.boundary ?? '') || null : null,
      country: countryOf(chain),
      // Dates are edited on the project, district by district, so these are newer than the campaign's own.
      start: dayPicked(p.startDate, timeZone), end: dayPicked(p.endDate, timeZone, 'end'),
    });
  }
  const start = dayPicked(project.startDate, timeZone) ?? dayPicked(row.startDate, timeZone);
  const end = dayPicked(project.endDate, timeZone, 'end') ?? dayPicked(row.endDate, timeZone, 'end');
  const good = areas.map((a) => (a.start && a.end ? a : { ...a, start, end }));
  // After an edit on one district the top project can be too wide, so the districts decide.
  const starts = good.map((a) => a.start).filter(Boolean).sort();
  const ends = good.map((a) => a.end).filter(Boolean).sort();
  return {
    source: 'hcm', externalId, projectId: project.id, name: row.campaignName || externalId, type: row.projectType || 'unknown',
    organisation: null, country: good[0]?.country ?? country ?? null, start: starts[0] ?? start, end: ends.at(-1) ?? end, areas: good, rounds: rounds(row, timeZone),
  };
}
