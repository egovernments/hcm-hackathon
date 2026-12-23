// A stand-in for HCM with made-up campaigns, in the shape of HCM's own answers. For trying and testing only.
import { createServer } from 'node:http';

const DAY = 86400000;
const ZONE_MS = 3600000; // Nigeria is one hour ahead of UTC
const day0 = (offset) => { const d = new Date(Date.now() + ZONE_MS); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + offset * DAY - ZONE_MS; };

const PLACES = { NG: 'Nigeria', NG_PL: 'Plateau', NG_PL_KANAM: 'Kanam', NG_PL_WASE: 'Wase', NG_PL_JOS: 'Jos North', NG_BA: 'Bauchi', NG_BA_TORO: 'Toro' };
const LIST = [
  ['Malaria medicine, first cycle', 'MR-DN', -6, 2, ['NG_PL_KANAM', 'NG_PL_WASE']],
  ['Immunisation catch-up', 'IMMUNISATION', -2, 9, ['NG_PL_JOS']],
  ['Bednets before the rains', 'BEDNET', 20, 29, ['NG_PL_KANAM', 'NG_PL_WASE']],
  ['Measles catch-up round', 'MEASLES', 24, 30, ['NG_PL_KANAM', 'NG_BA_TORO']],
  ['Polio round 1', 'POLIO', 38, 42, ['NG_PL_KANAM', 'NG_PL_WASE', 'NG_PL_JOS']],
  ['River blindness medicine', 'ONCHO', 45, 52, ['NG_PL_WASE']],
  ['Malaria medicine for children', 'MR-DN', 60, 64, ['NG_BA_TORO', 'NG_PL_KANAM']],
  ['Bednets, Jos', 'BEDNET', 70, 80, ['NG_PL_JOS']],
];

export function sampleHcm() {
  const campaigns = [];
  const projects = new Map();
  LIST.forEach(([campaignName, projectType, from, to, districts], i) => {
    const n = String(i + 1).padStart(6, '0');
    const startDate = day0(from);
    const endDate = day0(to) + DAY - 1000;
    const make = (id, boundaryType, boundary, parent) => ({ id, tenantId: 'demo', projectType, referenceID: `CMP-SAMPLE-${n}`, address: { boundaryType, boundary }, startDate, endDate, parent, isDeleted: false, descendants: null });
    const root = make(`p${i}`, 'COUNTRY', 'NG', null);
    const below = [];
    for (const state of new Set(districts.map((d) => d.slice(0, 5)))) {
      below.push(make(`p${i}-${state}`, 'STATE', state, root.id));
      for (const d of districts.filter((x) => x.startsWith(state))) below.push(make(`p${i}-${d}`, 'LGA', d, `p${i}-${state}`));
    }
    root.descendants = below;
    projects.set(root.id, root);
    campaigns.push({ id: `c${i}`, tenantId: 'demo', campaignNumber: `CMP-SAMPLE-${n}`, campaignName, projectType, hierarchyType: 'SAMPLE', status: 'created', isActive: true, startDate, endDate, projectId: root.id, auditDetails: { createdTime: 1000 + i, lastModifiedTime: 1000 + i } });
  });
  return { campaigns, projects, names: PLACES };
}

export function startFakeHcm(data = sampleHcm(), port = 0) {
  const state = { ...data, down: false, calls: [], token: 'sample-token' };
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const url = new URL(req.url, 'http://x');
    state.calls.push(url.pathname);
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (state.down) return send(503, {});
    if (url.pathname === '/user/oauth/token') return send(200, { access_token: state.token });
    const body = JSON.parse(text || '{}');
    if (body.RequestInfo?.authToken !== state.token) return send(401, {});
    if (url.pathname === '/project-factory/v1/project-type/search') {
      const q = body.CampaignDetails;
      const all = state.campaigns.filter((c) => q.status.includes(c.status) && c.startDate <= q.startDate && c.endDate >= q.endDate);
      const { offset, limit } = q.pagination;
      return send(200, { CampaignDetails: all.slice(offset, offset + limit), totalCount: all.length });
    }
    if (url.pathname === '/health-project/v1/_search') {
      const found = state.projects.get(body.Projects[0].id);
      if (found === 'broken') return send(500, {});
      return send(200, { Project: found ? [found] : [], TotalCount: found ? 1 : 0 });
    }
    if (url.pathname === '/localization/messages/v1/_search') return send(200, { messages: Object.entries(state.names).map(([code, message]) => ({ code, message })) });
    return send(404, {});
  });
  return new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve({ state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } })); });
}
