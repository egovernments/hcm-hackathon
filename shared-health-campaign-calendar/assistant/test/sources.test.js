import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarSync, mapRows } from '../src/calendar-source.js';
import { createAssistant } from '../src/assistant/service.js';
import { typeName } from '../src/assistant/tools.js';
import { dayPicked } from '../src/dates.js';
import { mapCampaign } from '../src/hcm/map.js';
import { createSync } from '../src/sync.js';
import { createHcmClient } from '../src/hcm/client.js';
import { listCampaigns } from '../src/campaigns.js';
import { openStore } from '../src/store.js';
import { startFakeHcm } from '../demo/fake-hcm.js';
import { readConfig } from '../src/config.js';

test('midnight saved in India, Nigeria, Mozambique or UTC is the same day in any setting', () => {
  for (const zone of ['Africa/Lagos', 'Asia/Kolkata', 'UTC']) {
    for (const [start, end] of [['2026-12-02T18:30:00.000Z', '2026-12-24T18:29:59.000Z'], ['2026-12-02T23:00:00.000Z', '2026-12-24T22:59:59.000Z'], ['2026-12-02T22:00:00.000Z', '2026-12-24T21:59:59.999Z'], ['2026-12-03T00:00:00.000Z', '2026-12-24T00:00:00.000Z'], ['2026-12-03', '2026-12-24']]) {
      assert.equal(dayPicked(start, zone), '2026-12-03', `${start} ${zone}`);
      assert.equal(dayPicked(end, zone, 'end'), '2026-12-24', `${end} ${zone}`);
      if (start.includes('T')) assert.equal(dayPicked(Date.parse(start), zone), '2026-12-03');
    }
  }
  assert.equal(dayPicked('soon', 'UTC'), null);
  assert.equal(dayPicked(Date.parse('2026-12-02T23:10:07Z'), 'Africa/Lagos'), '2026-12-03');
});
test('a campaign in the shape the console sends, with its round', () => {
  const at = (s) => Date.parse(s);
  const row = { id: 'x', campaignNumber: 'CMP-1', campaignName: 'POLIO_test', projectType: 'POLIO', status: 'created', startDate: at('2026-12-02T18:30:00Z'), endDate: at('2026-12-24T18:29:59Z'), hierarchyType: 'NIGERIA', additionalDetails: { cycleData: { cycleData: [{ key: 1, fromDate: '2026-12-03T00:00:00.000Z', toDate: '2026-12-10T00:00:00.000Z' }] } } };
  const p = (id, boundaryType, boundary, parent, descendants) => ({ id, parent, descendants, address: { boundaryType, boundary }, startDate: row.startDate, endDate: row.endDate });
  const project = p('p', 'COUNTRY', 'NG', null, [p('s', 'STATE', 'NG_PL', 'p'), p('d', 'LGA', 'NG_PL_KANAM', 's')]);
  const c = mapCampaign(row, project, new Map([['NG', 'Nigeria'], ['NG_PL', 'Plateau'], ['NG_PL_KANAM', 'Kanam']]), { districtLevels: ['DISTRICT', 'LGA'], timeZone: 'Africa/Lagos', country: '' });
  assert.deepEqual([c.start, c.end, c.areas[0].district, c.areas[0].start, c.rounds], ['2026-12-03', '2026-12-24', 'Kanam', '2026-12-03', [{ start: '2026-12-03', end: '2026-12-10' }]]);
});
test('rows of the shared calendar: waiting for approval stays out, one campaign over many rows', () => {
  const base = { name: 'Measles', category: 'vaccination', intervention: 'measles-rubella', country: 'Tanzania', region: 'Dodoma', start_date: '2027-01-10', end_date: '2027-01-20', source_system: 'hcm', external_id: 'H1', status: 'planned', target_group: 'children under 5', cycles: [{ start: '2027-01-10', end: '2027-01-12' }] };
  const got = mapRows([{ ...base, district: 'Kondoa' }, { ...base, district: 'Chemba', end_date: '2027-01-25' }, { ...base, external_id: 'H2', status: 'pending_approval', district: 'Kondoa' }, { ...base, external_id: 'H3', status: 'cancelled', district: 'Kondoa' }]);
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].areas.length, got[0].end, got[0].targetGroup, got[0].rounds.length], [2, '2027-01-25', 'children under 5', 1]);
});
test('reading HCM: a second reading, HCM down, a removed campaign', async () => {
  const hcm = await startFakeHcm();
  const store = openStore(':memory:');
  const config = readConfig({ HCM_URL: hcm.url, HCM_TENANT_ID: 'demo', HCM_TOKEN: 'sample-token', HCM_TIME_ZONE: 'Africa/Lagos' });
  const sync = createSync({ store, client: createHcmClient(config.hcm), config });
  assert.equal((await sync.now()).added, 8);
  assert.equal((await sync.now()).same, 8);
  hcm.state.down = true;
  assert.equal(await sync.now(), null);
  assert.equal(listCampaigns(store).length, 8);
  hcm.state.down = false;
  hcm.state.campaigns.pop();
  assert.equal((await sync.now()).removed, 1);
  assert.equal(listCampaigns(store).length, 7);
  hcm.close();
});
test('the calendar service: the disease comes from intervention, the organisation from its own list', async () => {
  const store = openStore(':memory:');
  const row = { id: 'u1', name: 'Measles drive', category: 'vaccination', intervention: 'measles-rubella', country: 'Nigeria', region: 'Plateau', district: 'Kanam', start_date: '2027-01-10', end_date: '2027-01-20', source_system: 'manual', status: 'planned', org_id: 'o1' };
  const answers = { '/api/campaigns': [row], '/api/organisations': [{ id: 'o1', name: 'Ministry of Health' }] };
  let down = false;
  const fetcher = async (url) => { const path = new URL(url).pathname; return down && path.endsWith('organisations') ? { ok: false, status: 500 } : { ok: true, json: async () => answers[path] }; };
  const sync = createCalendarSync({ store, config: { calendar: { url: 'http://calendar.test/api/campaigns' }, timeZone: 'UTC' }, fetcher });
  assert.equal((await sync.now()).added, 1);
  const [c] = listCampaigns(store);
  assert.deepEqual([typeName(c.type), c.organisation], ['Measles', 'Ministry of Health']);
  down = true;
  assert.equal((await sync.now()).found, 1);
});
test('old questions are deleted', () => {
  const store = openStore(':memory:');
  const add = (id, days) => store.run("INSERT INTO question (id, talk, at, mode, words, outcome) VALUES (?, 't', ?, 'ai', 'x', 'answered')", id, new Date(Date.now() - days * 86400000).toISOString());
  add('old', 91);
  add('new', 89);
  createAssistant({ claude: null, tools: () => ({}), store, config: { keepDays: 90 } });
  assert.deepEqual(store.all('SELECT id FROM question').map((r) => r.id), ['new']);
});
