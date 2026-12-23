// Stands in for the calendar's own service, with the addresses and fields of the team's architecture document.
import express from 'express';
import { addDays, today } from '../src/dates.js';

const orgs = [{ id: 'o-hcm', name: 'Ministry of Health', type: 'government' }, { id: 'o-ngo', name: 'Partner NGO', type: 'ngo' }, { id: 'o-un', name: 'UN agency', type: 'multilateral' }];
// Each line: number, name, category, intervention, days from today, length, organisation, source, number there, status, target group, districts.
const LINES = [
  ['Measles drive', 'vaccination', 'measles-rubella', 19, 10, 'o-hcm', 'hcm', 'HCM-2027-001', 'planned', 'children under 5', ['Kondoa', 'Chemba']],
  ['Vitamin A week', 'nutrition', 'vitamin A', 24, 6, 'o-un', 'dhis2', 'dhis2-abc123', 'planned', 'children under 5', ['Kondoa']],
  ['Bednets for families', 'malaria', 'bednets', 27, 12, 'o-ngo', 'csv', '1', 'planned', 'households', ['Kondoa']],
  ['Deworming in schools', 'ntd', 'deworming', 27, 5, 'o-un', 'csv', '1', 'planned', 'school children', ['Bahi']],
  ['Polio house to house', 'vaccination', 'polio', -2, 6, 'o-hcm', 'hcm', 'HCM-2026-014', 'active', 'children under 5', ['Bahi']],
  ['Not approved yet', 'vaccination', 'polio', 20, 6, 'o-ngo', 'manual', null, 'pending_approval', 'children under 5', ['Kondoa']],
  ['Called off', 'vaccination', 'polio', 20, 6, 'o-hcm', 'hcm', 'HCM-2027-009', 'cancelled', 'children under 5', ['Kondoa']],
];

export function sampleCalendar(now = today('Africa/Dar_es_Salaam')) {
  const campaigns = LINES.flatMap(([name, category, intervention, from, days, org_id, source_system, external_id, status, target_group, districts], i) => districts.map((district, j) => ({
    id: `c${i}-${j}`, name, category, intervention, country: 'Tanzania', region: 'Dodoma', district, start_date: addDays(now, from), end_date: addDays(now, from + days - 1), target_group, status, org_id, source_system, external_id,
  })));
  const clashes = [{ id: 'k1', campaign_a_id: 'c0-0', campaign_b_id: 'c1-0', district: 'Kondoa', clash_type: 'combine_opportunity', ai_suggestion: 'Both reach children under 5', resolved: false }, { id: 'k2', campaign_a_id: 'c0-0', campaign_b_id: 'c2-0', district: 'Kondoa', clash_type: 'clash', ai_suggestion: null, resolved: false }];
  return { campaigns, organisations: orgs, clashes };
}

export function startTeamCalendar(data = sampleCalendar(), port = 0) {
  const state = { ...data, down: [], waitMs: 0, reads: 0 };
  const app = express();
  for (const name of ['campaigns', 'organisations', 'clashes']) app.get(`/api/${name}`, async (req, res) => {
    if (name === 'campaigns') state.reads += 1;
    if (state.waitMs) await new Promise((r) => { setTimeout(r, state.waitMs); });
    return state.down.includes(name) ? res.sendStatus(503) : res.json(state[name]);
  });
  return new Promise((done) => { const server = app.listen(port, '127.0.0.1', () => done({ url: `http://127.0.0.1:${server.address().port}/api/campaigns`, state, stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) })); });
}
