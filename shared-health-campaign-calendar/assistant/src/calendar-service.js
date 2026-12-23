// Reads the team's calendar service (campaign-calendar-service). It only reads: campaigns, their districts, the overlaps it
// flags with their history, and its own check of planned dates, which saves nothing.
// Its answers are turned into the rows calendar-source.js already understands, so nothing else has to know this service.
const PAGE = 200;
const AT_ONCE = 6;
const MOST_PAGES = 100;
const MOST_AUDIT_PAGES = 10;
const clean = (v) => String(v ?? '').trim().toUpperCase();
const lower = (v) => (v ? String(v).toLowerCase() : null);
const NOON = 43200000;
const STATES = { OPEN: 'open', COMBINE_PROPOSED: 'proposed', COMBINED: 'agreed', CONFIRMED_CLASH: 'confirmed', RESOLVED: 'closed', ENDED: 'closed' };
// The history also holds notes and who wrote them. Those stay in the calendar.
const step = (h, ids) => ({ at: h.time ?? null, what: h.action, from: STATES[h.fromStatus] ?? null, to: STATES[h.toStatus] ?? null, side: ids.includes(h.actingCampaignId) ? ids.indexOf(h.actingCampaignId) : null });
// The calendar reads an overlap as ended once a campaign is over, and writes that step down only at the campaign's next save.
function stepsOf(k) {
  const steps = (k.history ?? []).map((h) => step(h, k.campaigns.map((c) => c.id)));
  const last = Math.min(...k.campaigns.map((c) => c.endDate ?? Infinity));
  if (k.status === 'ENDED' && !steps.some((s) => s.what === 'ENDED')) steps.push({ at: k.resolvedTime ?? (Number.isFinite(last) ? last : null), what: 'ENDED', from: null, to: 'closed', side: null });
  return steps;
}

async function eachOf(items, work) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => { while (next < items.length) { const i = next; next += 1; out[i] = await work(items[i]); } }));
  return out;
}

// A district code such as MZ_NAMPULA_ANGOCHE without its parent's part reads as "Angoche".
const nameFromCode = (code, above) => {
  const tail = above && code.startsWith(`${above}_`) ? code.slice(above.length + 1) : code;
  return /^[A-Z][A-Z_ -]*$/.test(tail) ? tail.toLowerCase().replace(/[_ -]+/g, ' ').replace(/\b\p{L}/gu, (l) => l.toUpperCase()) : tail;
};

export function createCalendarService({ url, token, districtLevels = ['DISTRICT', 'LGA'], fetcher = fetch }) {
  const base = url.replace(/\/+$/, '');
  const details = new Map();
  // What the shared list has no room for: when a campaign was added and last changed, its country key, stage and tags.
  let about = new Map();
  let filteredFile = false;
  const headers = { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  async function call(path, body, wait = 20000) {
    const res = await fetcher(`${base}${path}`, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) }, signal: AbortSignal.timeout(wait) });
    if (!res.ok) throw Object.assign(new Error(`the calendar answered ${res.status}`), { status: res.status });
    return res.json();
  }
  // Read to the last page. If the list grows or shrinks between two pages, a campaign could be missed, so the reading is refused.
  async function all(path, name, criteria) {
    const found = new Map();
    let total = null;
    for (let page = 0; page < MOST_PAGES; page += 1) {
      const body = await call(path, { SearchCriteria: { ...criteria, limit: PAGE, offset: page * PAGE } });
      if (!Array.isArray(body[name])) throw new Error(`the calendar sent no list of ${name}`);
      for (const x of body[name]) found.set(x.id, x);
      if (total !== null && body.totalCount !== total) throw new Error('the calendar changed while it was read');
      total = body.totalCount ?? found.size;
      if (body[name].length < PAGE || (page + 1) * PAGE >= total) {
        if (found.size !== total) throw new Error(`the calendar said ${total} ${name} and sent ${found.size}`);
        return [...found.values()];
      }
    }
    throw new Error(`the calendar has more ${name} than this part can read`);
  }

  // Area keys are lower case ("testland/north/d1"). The names people know come from the area list, one level at a time.
  const isDistrict = (a) => districtLevels.includes(clean(a.levelName));
  function areaReader() {
    const lists = new Map();
    const under = (key) => {
      if (!lists.has(key)) lists.set(key, call(`/v1/areas${key ? `?parent=${encodeURIComponent(key)}` : ''}`).then((b) => new Map((b.Areas ?? []).map((a) => [a.key, a]))));
      return lists.get(key);
    };
    async function chain(key) {
      const parts = key.split('/');
      const out = [];
      for (let i = 1; i <= parts.length; i += 1) {
        const own = parts.slice(0, i).join('/');
        let area = (await under(parts.slice(0, i - 1).join('/'))).get(own);
        // The list of countries can be set to show only some. The places of the others are still there.
        if (!area && i === 1 && (await under(own)).size) area = { key: own, name: own.replace(/(^|[\s-])(?!(?:of|and|the)\b)\p{L}/gu, (x) => x.toUpperCase()), levelName: 'Country' };
        if (!area) return out;
        out.push(area);
        if (isDistrict(area)) break;
      }
      return out;
    }
    async function below(path) {
      const last = path.at(-1);
      if (isDistrict(last)) return [path];
      const next = [...(await under(last.key)).values()];
      return (await Promise.all(next.map((a) => below([...path, a])))).flat();
    }
    return async (keys) => {
      const districts = new Map();
      // HCM lists a district together with its state and country. Only the finest places say where the campaign is.
      const finest = keys.filter((key) => !keys.some((other) => other.startsWith(`${key}/`)));
      for (const key of finest) {
        const path = await chain(key);
        // A whole state stands for each of its districts. A ward stands for its district.
        if (path.length) for (const p of await below(path)) districts.set(p.at(-1).key, { country: p[0].name, region: p.length > 2 ? p.at(-2).name : null, district: p.at(-1).name, code: p.at(-1).key });
      }
      return [...districts.values()];
    };
  }
  // An area of HCM that has no name in the area list is known by its code. The check needs the code, its level and its list.
  function fromCodes(boundaries = [], hierarchy = 'ADMIN') {
    const parent = (code) => boundaries.filter((b) => b.code !== code && code.startsWith(`${b.code}_`)).sort((a, b) => b.code.length - a.code.length)[0]?.code;
    return boundaries.filter((b) => districtLevels.includes(clean(b.type))).map(({ code, type }) => {
      const above = parent(code);
      const top = above && parent(above);
      // The places above it go along: the calendar needs them to know which country a district is in.
      const chain = boundaries.filter((b) => b.code !== code && code.startsWith(`${b.code}_`)).flatMap((b) => [b.type, b.code]);
      return { country: null, region: above && top ? nameFromCode(above, top) : null, district: nameFromCode(code, above), code: [hierarchy, type, code, ...chain].join('|') };
    });
  }

  return {
    async campaigns() {
      const list = await all('/v1/campaign/_search', 'Campaigns', {});
      const readAreas = areaReader();
      const rows = await eachOf(list, async (c) => {
        const known = details.get(c.id);
        // Areas come from a second call, made only for campaigns that are new or changed.
        if (known?.at !== c.lastModifiedTime || !known.areas.length) {
          const one = await call(`/v1/campaign/${encodeURIComponent(c.id)}`);
          const named = one.areas?.length ? await readAreas(one.areas) : [];
          details.set(c.id, { at: c.lastModifiedTime, areas: named.length ? named : fromCodes(one.Boundaries, c.hierarchyType) });
        }
        const { areas } = details.get(c.id);
        return areas.map((a) => ({
          id: c.id, ref: c.id, source_system: c.sourceSystem, external_id: c.externalId, name: c.campaignName, intervention: c.projectType, category: c.campaignType, organisation: c.organisationName,
          status: c.status, start_date: c.startDate, end_date: c.endDate, ...a,
        }));
      });
      about = new Map(list.map((c) => [c.id, { modified: c.lastModifiedTime ?? null, added: c.createdTime ?? null, country: c.country ?? null, stage: lower(c.stage), tags: c.tags ?? [], kind: lower(c.sourceKind),
        // Only a web address with https is ever shown as a link.
        plan: /^https:\/\/[^\s"<>]+$/.test(c.planUrl ?? '') ? c.planUrl : null, series: c.seriesId ?? null, selfReported: Boolean(c.selfReported), typeName: c.campaignTypeName ?? null, steps: (c.activities ?? []).filter((a) => a?.what).map((a) => ({ start: a.startDate, end: a.endDate, what: String(a.what).slice(0, 200) })),
      }]));
      // The calendar that sends a campaign's own steps is also the one with a file for any choice of filters.
      filteredFile = list.some((c) => Array.isArray(c.activities));
      const present = new Set(list.map((c) => c.id));
      for (const id of details.keys()) if (!present.has(id)) details.delete(id);
      const hidden = ['DRAFT', 'CANCELLED'];
      return { rows: rows.flat(), withoutDistrict: list.filter((c, i) => !rows[i].length && !hidden.includes(c.status)).length };
    },
    // Every overlap the calendar ever flagged, closed ones too, because the usage page counts what became of them.
    async clashes() {
      const flags = await all('/v1/clash/_search', 'Clashes', { includeHistory: true });
      return flags.filter((k) => k.campaigns?.length === 2).map((k) => {
        const state = STATES[k.status] ?? 'open';
        return {
          campaign_a_id: k.campaigns[0].id, campaign_b_id: k.campaigns[1].id,
          clash_type: k.status === 'CONFIRMED_CLASH' ? 'CLASH' : k.type, resolved: state === 'agreed', closed: state === 'closed',
          detail: {
            id: k.id, state, score: k.matchScore ?? null, strength: lower(k.strength), reason: k.reason ?? null, sameType: k.match?.sameType ?? null, gapDays: k.gapDays ?? 0,
            workedOut: k.match?.calculation ?? null, sharedDays: k.match?.sharedDays ?? k.overlap?.days ?? 0,
            // The first day of trouble: the first shared day, or the start of the later campaign when they share none.
            beginsAt: k.overlap?.startDate ?? Math.max(...k.campaigns.map((c) => c.startDate ?? 0)), advice: k.match?.suggestion ?? [], easierToMove: k.match?.moreRoomToChange ?? null, country: k.country === 'default' ? null : k.country ?? null,
            // How the score came together, and for each side how settled its dates are and where they are changed.
            parts: k.match ? { place: k.match.placePoints ?? null, dates: k.match.datesPoints ?? null, type: k.match.typePoints ?? null } : null, sharedAreas: k.match?.sharedAreas ?? k.sharedBoundaryCount ?? null, areasTogether: k.match?.areasTogether ?? null,
            exact: k.match?.exactScore ?? null, daysTogether: k.match?.daysTogether ?? null, areaLevel: k.match?.areaLevel ?? null, roughPlaces: k.match?.roughAreaMatch ?? false, meet: lower(k.match?.datesMeet),
            shares: k.campaigns.map((c) => { const s = k.match?.shares?.[c.id]; return s ? { days: s.daysOverlapPct ?? null, areas: s.areasSharedPct ?? null } : null; }), notes: k.match?.notes ?? [],
            canDecide: (k.allowedDecisions ?? []).map(lower), offeredBy: k.proposedByCampaignId ? k.campaigns.findIndex((c) => c.id === k.proposedByCampaignId) : null, changedAt: k.lastModifiedTime ?? null,
            stages: k.campaigns.map((c) => lower(k.match?.stages?.[c.id])), changedIn: k.campaigns.map((c) => k.match?.whereToChange?.[c.id] ?? null),
            names: k.campaigns.map((c) => c.campaignName), foundAt: k.createdTime ?? null, closedAt: k.resolvedTime ?? null, steps: stepsOf(k),
          },
        };
      });
    },
    // The calendar's own check for a campaign that is only planned. type is one of its type codes; places are the codes kept with each district.
    async check({ type, from, to, places }) {
      const at = (day) => Date.parse(`${day}T00:00:00Z`) + NOON; // noon in UTC is the same day in the calendar's own time zone
      const about = { campaignName: 'Planned dates', projectType: type, sourceSystem: 'ASSISTANT', stage: 'PLANNED', startDate: at(from), endDate: at(to) };
      const coded = places.filter((p) => p.includes('|')).map((p) => p.split('|'));
      const named = places.filter((p) => !p.includes('|'));
      const bodies = [
        ...(named.length ? [{ ...about, areas: named.map((p) => ({ path: p.split('/') })) }] : []),
        ...[...Map.groupBy(coded, (c) => c[0])].map(([hierarchyType, list]) => ({ ...about, hierarchyType, boundaries: [...new Map(list.flatMap(([, ...p]) => p.flatMap((x, i) => (i % 2 ? [] : [[p[i + 1], x]])))).entries()].map(([code, type]) => ({ code, type })) })),
      ];
      const answers = await Promise.all(bodies.map((CampaignDetails) => call('/v1/clash/_check', { CampaignDetails }, 6000)));
      const found = new Map();
      for (const r of answers.flatMap((a) => a.results ?? []).sort((a, b) => a.matchScore - b.matchScore)) {
        const o = r.otherCampaign;
        found.set(o.id, { ref: o.id, name: o.campaignName, type: o.projectType, organisation: o.organisationName ?? null, source: o.sourceSystem, start: o.startDate, end: o.endDate, score: r.matchScore, strength: lower(r.strength), reason: r.reason ?? null, gapDays: r.gapDays ?? r.match?.gapDays ?? 0, sameType: r.match?.sameType ?? null });
      }
      const [{ windowDays = 14, flagFromPct = 60 } = {}] = answers;
      // Places that get crowded in a month, and a campaign that looks like the very same one.
      const busy = answers.flatMap((a) => a.busyAreaNotices ?? []).map((b) => ({ place: String(b.areaName ?? b.area ?? '').split(/[/>|]/).at(-1).trim(), month: b.month, campaigns: b.campaigns, names: (b.campaignNames ?? []).slice(1, 9) }));
      const maybeSame = answers.flatMap((a) => a.warningDetails ?? []).filter((w) => w.code === 'POSSIBLE_DUPLICATE').map((w) => w.params?.otherCampaignName).filter(Boolean);
      return { windowDays, flagFrom: flagFromPct, results: [...found.values()].reverse(), busy, maybeSame: [...new Set(maybeSame)] };
    },
    // One campaign's own story: what was changed in it and what happened to its overlaps, newest first.
    async history(ref) {
      const { History = [] } = await call(`/v1/campaign/${encodeURIComponent(ref)}/history?limit=50`, undefined, 6000);
      return History.map((h) => ({ at: h.time, kind: lower(h.kind), what: h.action, by: lower(h.actorKind), changes: h.changes ?? null, other: h.otherCampaignId ?? null, to: STATES[h.toStatus] ?? null }));
    },
    about: () => about,
    hasFilteredFile: () => filteredFile,
    // Every district under a country or state in the calendar's own area list. Empty when no list is loaded.
    async districtsOf(key) {
      const read = areaReader();
      return read([key]);
    },
    // The countries it counts under: those of its campaigns and those it has an area list for.
    async countries() {
      const { Areas = [] } = await call('/v1/areas');
      return [...new Set([...[...about.values()].map((a) => a.country), ...Areas.map((a) => a.key)].filter(Boolean))];
    },
    // The rules a country's overlaps are found with.
    settings: async (country) => (await call('/v1/settings/_search', { country })).Settings ?? null,
    summary: (country, fromDate, toDate) => call('/v1/telemetry/_summary', { country, fromDate, toDate }),
    async audit(fromDate, toDate) {
      const entries = [];
      for (let page = 0; ; page += 1) {
        const { AuditEntries = [], totalCount = null } = await call('/v1/audit/_search', { SearchCriteria: { entityType: 'CAMPAIGN', fromDate, toDate, limit: PAGE, offset: page * PAGE } });
        entries.push(...AuditEntries);
        if (AuditEntries.length < PAGE || page + 1 >= MOST_AUDIT_PAGES) return { entries, total: totalCount };
      }
    },
  };
}
