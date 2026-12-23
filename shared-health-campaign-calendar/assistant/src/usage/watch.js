// Compares the calendar with what was last written down, and writes the difference: campaigns added, moved or removed,
// clashes found, changed or settled. So the calendar itself has to send nothing for this.
import { findClashes } from '../clash.js';

const campaignData = (c) => ({ name: c.name, type: c.type, source: c.source, start: c.start, end: c.end, places: c.areas.map((a) => ({ name: a.district, region: a.region, country: a.country, start: a.start, end: a.end })) });
const side = ({ id, name, organisation, source, start, end }) => ({ id, name, organisation, source, start, end });
export const clashData = (k) => ({ a: side(k.campaigns[0]), b: side(k.campaigns[1]), first: k.start, last: k.end, districts: k.districts.map((d) => ({ name: d.district, region: d.region, country: d.country, start: d.start, end: d.end })), districtDays: k.districts.reduce((n, d) => n + d.days, 0) });

export function createWatch({ log, campaigns, today, decided = () => new Set() }) {
  let known = null;
  function remember() {
    known = { campaigns: new Map(), clashes: new Map(), agreed: new Set() };
    for (const e of log.list()) {
      if (['campaign_added', 'campaign_changed'].includes(e.kind)) known.campaigns.set(e.campaign, { data: JSON.stringify(e.data), organisation: e.organisation });
      if (e.kind === 'campaign_removed') known.campaigns.delete(e.campaign);
      if (['clash_found', 'clash_changed'].includes(e.kind)) known.clashes.set(e.clash, e.data);
      if (['clash_settled', 'clash_ended'].includes(e.kind)) known.clashes.delete(e.clash);
      if (e.kind === 'clash_ended') known.agreed.delete(e.clash);
      // They still overlap, but the teams agreed to it. That is not a new clash.
      if (e.kind === 'clash_settled' && e.data.how === 'together') known.agreed.add(e.clash);
    }
  }
  function compare() {
    if (!known) remember();
    const day = today();
    const now = campaigns();
    const present = new Map(now.map((c) => [c.id, c]));
    for (const c of now) {
      const data = JSON.stringify(campaignData(c));
      const old = known.campaigns.get(c.id);
      if (old?.data === data) continue;
      log.add(old ? 'campaign_changed' : 'campaign_added', { organisation: c.organisation, campaign: c.id, data: JSON.parse(data) });
      known.campaigns.set(c.id, { data, organisation: c.organisation });
    }
    for (const [id, old] of known.campaigns) if (!present.has(id)) { log.add('campaign_removed', { organisation: old.organisation, campaign: id }); known.campaigns.delete(id); }

    const found = new Map(findClashes(now, day).map((k) => [k.id, clashData(k)]));
    const settled = decided();
    for (const [id, data] of found) {
      if (known.agreed.has(id)) continue;
      const old = known.clashes.get(id);
      if (!old) log.add('clash_found', { clash: id, data });
      // Its name or owner may change too; only other days or districts are a change of the clash.
      else if (['first', 'last', 'districtDays'].some((f) => old[f] !== data[f])) log.add('clash_changed', { clash: id, data });
      known.clashes.set(id, data);
      if (settled.has(id) && data.first > day) { log.add('clash_settled', { clash: id, data: { how: 'together' } }); known.agreed.add(id); known.clashes.delete(id); }
    }
    for (const id of known.agreed) if (!found.has(id)) { log.add('clash_ended', { clash: id }); known.agreed.delete(id); }
    for (const [id, old] of known.clashes) {
      if (found.has(id)) continue;
      // Gone before its first shared day: settled. Gone later: it simply passed.
      if (old.first > day) log.add('clash_settled', { clash: id, data: { how: present.has(old.a.id) && present.has(old.b.id) ? 'moved' : 'removed' } });
      else log.add('clash_ended', { clash: id });
      known.clashes.delete(id);
    }
  }
  // After a fault the lines are taken back, so what was remembered is read again from the list.
  return () => { try { compare(); } catch (error) { known = null; throw error; } };
}
