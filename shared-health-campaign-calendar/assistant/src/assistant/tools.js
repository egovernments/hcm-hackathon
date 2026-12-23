// What the assistant can look up. Everything here only reads, and every count is made here, not by the AI.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CLOSE_DAYS, findClashes, findClose, clashBetween, pairOf } from '../clash.js';
import { addDays, dayPicked, daysBetween, isDay, overlap } from '../dates.js';
import { placeKey } from '../places.js';
import { createPlanner } from './plan.js';
import { laterRounds, roundsKey } from './rounds.js';
import { diseaseOf, GROUPS } from '../../public/parts/disease.js';
import { clean, distance, longDay, soundsLike } from './words.js';

const { types: TYPES } = JSON.parse(readFileSync(new URL('../../knowledge/types.json', import.meta.url), 'utf8'));
// A code first, then the words people use, because other tools send words such as measles-rubella.
export const typeEntry = (code) => TYPES.find((t) => t.codes.some((c) => clean(c) === clean(code))) ?? TYPES.find((t) => t.words.some((w) => clean(w) === clean(code)));
export const typeName = (code) => typeEntry(code)?.name ?? code;

const NAMED_IN = ['fr', 'pt', 'hi', 'sw', 'ar', 'es'];
// Words for a disease that several types of campaign are for.
const DISEASE_WORDS = {
  malaria: ['malaria', 'paludisme', 'paludismo', 'malária', 'मलेरिया', 'الملاريا', 'ملاريا'],
  ntd: ['ntd', 'ntds', 'neglected tropical disease', 'neglected tropical diseases', 'maladies tropicales négligées', 'doenças tropicais negligenciadas'],
};

// The kind as said inside a sentence, in another language when there is a translation.
export function kindIn(lang, code) {
  const name = typeEntry(code)?.[lang] ?? typeName(code) ?? '';
  return /^\p{Lu}\p{Ll}/u.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
}

// The types in this calendar with their names in the language of an answer, so that none is translated by guess.
const LANGUAGES = { French: 'fr', Portuguese: 'pt', Hindi: 'hi', Swahili: 'sw', Arabic: 'ar', Spanish: 'es' };
export function namesIn(language, codes) {
  const lang = LANGUAGES[language];
  return lang ? [...new Set(codes.map(typeEntry).filter((t) => t?.[lang]))].map((t) => `${t.name} = ${t[lang]}`).join('; ') : '';
}

const SOURCES = { hcm: 'HCM', dhis2: 'DHIS2', commcare: 'CommCare', reveal: 'Reveal', afro: 'AFRO calendar', manual: 'Added by hand', csv: 'Spreadsheet', paper: 'Paper plan' };
export const sourceName = (source) => SOURCES[source.toLowerCase()] ?? source;
const tally = (items) => Object.fromEntries([...Map.groupBy(items, (x) => x)].map(([k, v]) => [k, v.length]).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))));
const unique = (items) => [...new Set(items)];

export function createTools({ campaigns, today, syncState = () => null, verdicts = () => new Map(), flags: readFlags = () => null, service = null, fileUrl = '', zone = 'UTC', help, changes = () => ({ since: null, items: [] }) }) {
  // One reading of the calendar for one question, so that all its answers agree with each other.
  return function forOneQuestion() {
    const all = campaigns();
    const now = today();
    const says = verdicts();
    // When the calendar keeps its own list of overlaps, only those count, so the chat and the calendar show the same number.
    const flags = readFlags();
    const open = flags && new Map(flags.filter((f) => f.pair && f.state !== 'closed').map((f) => [f.pair, f]));
    const isFlagged = (k) => !open || open.has(k.id);
    const byId = new Map(all.map((c) => [c.id, c]));
    const byRef = new Map(all.filter((c) => c.ref).map((c) => [c.ref, c]));
    // Every overlap from a day on, those with days in common and those that only run close to each other.
    function overlaps(from) {
      const blank = { score: null, strength: null, reason: null, state: null, gapDays: 0 };
      if (!open) return findClashes(all, from, says).map((k) => ({ ...k, ...blank }));
      return [...open.values()].flatMap((f) => {
        const [a, b] = f.sides.map((id) => byId.get(id));
        if (!a || !b) return [];
        const more = { score: f.score, strength: f.strength, state: f.state, advice: f.advice.slice(1), easierToMove: byId.get(f.easierToMove)?.name ?? null, foundOn: f.foundAt ? dayPicked(f.foundAt, zone) : null };
        const k = clashBetween(a, b, says);
        if (k) {
          const days = daysBetween(k.start, k.end) + 1;
          // The days in its sentence are written again from the campaigns, so that one answer never shows two different last days.
          const reason = f.reason?.replace(/\([^()]*\d{4}\)/, `(${days} ${days === 1 ? 'day' : 'days'}: ${longDay(k.start)}${days === 1 ? '' : ` to ${longDay(k.end)}`})`) ?? null;
          const look = f.sameType === null || ['CAN_COMBINE', 'MAYBE_SAME_CAMPAIGN'].includes(k.look) || f.state === 'confirmed' ? k.look : f.sameType ? 'MAYBE_COMBINE' : 'CHECK_STAFF';
          return k.end >= from ? [{ ...k, look, ...more, workedOut: f.sharedDays === days ? f.workedOut : null, reason, gapDays: 0 }] : [];
        }
        const [first, next] = a.start <= b.start ? [a, b] : [b, a];
        if (next.end < from) return [];
        const there = new Set(next.areas.map((x) => x.placeKey));
        const districts = first.areas.filter((x) => there.has(x.placeKey)).map(({ placeKey, district, region, country }) => ({ placeKey, district, region, country, start: null, end: null, days: 0 }));
        const gapDays = Math.max(1, daysBetween(first.end, next.start));
        return [{ id: f.pair, campaigns: [first, next].map(({ id, name, type, organisation, source, start, end }) => ({ id, name, type, organisation, source, start, end })), districts, start: null, end: null, look: f.sameType ? 'MAYBE_COMBINE' : 'CHECK_STAFF', ...more, workedOut: null, gapDays, reason: f.reason?.replace(/\d+ days? apart/, `${gapDays} ${gapDays === 1 ? 'day' : 'days'} apart`) ?? null, firstEnds: first.end, nextStarts: next.start }];
      });
    }
    // Where an overlap stands on the calendar of days: its first shared day, or the end of the first campaign when none is shared.
    const beginOf = (k) => k.start ?? k.firstEnds;
    const status = (c) => (c.end < now ? 'finished' : c.start > now ? 'upcoming' : 'running');

    const places = new Map();
    for (const c of all) for (const a of c.areas) {
      for (const [kind, name, inside] of [['district', a.district, [a.region, a.country]], ['region', a.region, [a.country]], ['country', a.country, []]]) {
        if (!name) continue;
        const label = [name, ...inside].filter(Boolean).join(', ');
        const key = `${kind}|${clean(label)}`;
        if (!places.has(key)) places.set(key, { kind, name, label, key });
      }
    }
    const list = [...places.values()];
    const inPlace = (area, p) => (p.kind === 'country' ? clean(area.country) === clean(p.name)
      : p.kind === 'region' ? clean([area.region, area.country].filter(Boolean).join(', ')) === clean(p.label)
        : clean([area.district, area.region, area.country].filter(Boolean).join(', ')) === clean(p.label));

    // A place somebody asked about that the calendar has never heard of. Kept for the usage page, only if it looks like a name.
    let unknown = null;
    function findPlace(text, { asked = true } = {}) {
      const plain = (x) => clean(x).replace(/\b(district|state|lga|region|province|county|local government area)\b/g, '').replace(/\s+/g, ' ').trim();
      const wanted = plain(text);
      if (!wanted || ['everywhere', 'all', 'anywhere', 'whole calendar'].includes(wanted)) return { everywhere: true };
      // Places are written in English letters here. A name in other letters is not missing, it has to be looked up again.
      if (!/\p{Script=Latin}/u.test(wanted) && /\p{L}/u.test(wanted) && !list.some((p) => clean(p.name) === wanted)) return { problem: `Places are written in English letters in this calendar. Write ${text} in English letters and look up again now. Do not say that the place is missing`, placesInCalendar: list.map((p) => p.name).slice(0, 80) };
      let exact = list.filter((p) => clean(p.label) === wanted || clean(p.name) === wanted);
      // "Toro, Bauchi", "Nigeria / Toro" or "Toro Bauchi": the place with some of the names above it.
      if (!exact.length) {
        const said = text.split(/[,/]/).map(plain).filter(Boolean);
        exact = list.filter((p) => {
          const [own, ...above] = p.label.split(', ').map(clean);
          const at = said.indexOf(own);
          return said.length > 1 ? at >= 0 && said.every((x, i) => i === at || above.includes(x)) : wanted.startsWith(`${own} `) && clean(p.label).startsWith(`${wanted} `);
        });
      }
      if (exact.length === 1) return { place: exact[0] };
      if (exact.length > 1) return { problem: `More than one place is called ${text}`, choose: exact.map((p) => (exact.filter((q) => q.label === p.label).length > 1 ? `${p.label} (${p.kind})` : p.label)) };
      const withKind = list.filter((p) => clean(`${p.label} ${p.kind}`) === clean(text));
      if (withKind.length === 1) return { place: withKind[0] };
      const limit = wanted.length > 6 ? 2 : 1;
      const howFar = (name) => {
        if (clean(name).startsWith(wanted) && wanted.length > 2) return 0.5;
        const letters = distance(clean(name), wanted, limit);
        return letters <= limit ? letters : soundsLike(name, wanted) ? limit + 1 : Infinity;
      };
      const near = list.map((p) => ({ p, far: howFar(p.name) })).filter((x) => x.far < Infinity).sort((a, b) => a.far - b.far);
      if (asked && !near.length && /^[\p{L}\p{M}'’ .,-]{2,60}$/u.test(text) && text.trim().split(/\s+/).length <= 5) unknown = text.trim();
      return { problem: `No campaign in the calendar is in a place called ${text}`, ...(near.length ? { didYouMean: unique(near.map((x) => x.p.label)).slice(0, 4) } : { noSimilarName: true, regionsInCalendar: list.filter((p) => p.kind === 'region').map((p) => p.label).slice(0, 8) }) };
    }
    function oneType(text) {
      const wanted = clean(text);
      const entry = TYPES.find((t) => clean(t.name) === wanted || t.codes.some((c) => clean(c) === wanted) || t.words.some((w) => clean(w) === wanted) || NAMED_IN.some((l) => t[l]?.toLowerCase() === text.trim().toLowerCase()));
      const codes = unique(all.map((c) => c.type)).filter((code) => clean(code) === wanted || (entry && typeEntry(code) === entry));
      return codes.length ? { codes, name: typeName(codes[0]) } : null;
    }
    function findType(text) {
      const one = oneType(text);
      if (one) return one;
      // "malaria" is no single type: medicine, bednets and spraying are all campaigns against it.
      const group = Object.keys(GROUPS).find((g) => g !== 'other' && DISEASE_WORDS[g]?.includes(text.trim().toLowerCase()));
      const ofGroup = group ? unique(all.map((c) => c.type)).filter((code) => diseaseOf({ type: typeName(code) }) === group || diseaseOf({ type: code }) === group) : [];
      if (ofGroup.length) return { codes: ofGroup, name: `${GROUPS[group].name} (${unique(ofGroup.map(typeName)).join(', ')})` };
      return { problem: `No campaign of the type ${text} is in the calendar`, typesInCalendar: unique(all.map((c) => typeName(c.type))) };
    }

    // The same filters for every tool. A wrong or unknown filter stops the search instead of being ignored.
    function select(input) {
      let found = all;
      const about = {};
      if (input.place) {
        const p = findPlace(input.place);
        if (p.problem) return p;
        if (p.place) { about.place = p.place.label; about.placeRef = p.place; found = found.filter((c) => c.areas.some((a) => inPlace(a, p.place))); }
      }
      if (input.type) {
        const t = findType(input.type);
        if (t.problem) return t;
        about.type = t.name;
        found = found.filter((c) => t.codes.includes(c.type));
      }
      for (const side of ['from', 'to']) if (input[side] && !isDay(input[side])) return { problem: `${side} must be a real date like 2027-01-12` };
      if (input.from && input.to && input.to < input.from) return { problem: 'to is before from' };
      const touches = (x) => (!input.from || x.end >= input.from) && (!input.to || x.start <= input.to);
      // In a place, its own dates count: a campaign can be in one district early and in another one late.
      if (input.from || input.to) found = found.filter((c) => (about.placeRef ? c.areas.some((a) => inPlace(a, about.placeRef) && touches(a)) : touches(c)));
      if (input.organisation) {
        const wanted = clean(input.organisation);
        found = found.filter((c) => clean(c.organisation).includes(wanted) || clean(sourceName(c.source)) === wanted);
        about.organisation = input.organisation;
        if (!found.length) return { problem: `No campaign here is run by or comes from ${input.organisation}`, organisations: unique(all.map((c) => c.organisation).filter(Boolean)).slice(0, 12), sources: unique(all.map((c) => sourceName(c.source))) };
      }
      if (input.words) {
        const wanted = clean(input.words).split(/\s+/).filter((w) => w.length > 1);
        const said = (c) => clean([c.name, c.externalId, c.organisation, typeName(c.type), sourceName(c.source), ...(extra(c).tags ?? []), ...stepsOf(c).map((s) => s.what)].filter(Boolean).join(' '));
        found = found.filter((c) => { const text = said(c); return wanted.every((w) => text.includes(w)); });
        about.words = input.words;
        if (!found.length) return { problem: `No campaign here has the words ${input.words} in its name, tags, organisation or steps`, tagsInCalendar: unique(all.flatMap((c) => extra(c).tags ?? [])).slice(0, 12) };
      }
      if (['planned', 'confirmed'].includes(input.dates)) found = found.filter((c) => stageOf(c) === input.dates);
      if (input.when && input.when !== 'any') found = found.filter((c) => status(c) === input.when);
      return { found, about };
    }

    // What only the calendar service knows about a campaign: how settled its dates are, its own steps, its plan, its series.
    const about = service?.about?.() ?? new Map();
    const extra = (c) => about.get(c.ref) ?? {};
    const stepsOf = (c) => (extra(c).steps ?? []).map((s) => ({ start: dayPicked(s.start, zone), end: dayPicked(s.end, zone, 'end'), what: s.what }));
    const stageOf = (c) => (c.start > now && ['planned', 'confirmed'].includes(extra(c).stage) ? extra(c).stage : null);
    const seriesOf = (c) => (extra(c).series ? all.filter((x) => extra(x).series === extra(c).series).sort((x, y) => x.start.localeCompare(y.start)) : []);
    const SETTLED = { planned: 'not final yet', confirmed: 'confirmed' };
    const row = (c, placeRef) => {
      const areas = placeRef ? c.areas.filter((a) => inPlace(a, placeRef)) : c.areas;
      const start = areas.map((a) => a.start).sort()[0];
      const end = areas.map((a) => a.end).sort().at(-1);
      return { id: c.id, pageId: c.ref ?? null, name: c.name, type: typeName(c.type), start, end, status: status({ start, end }), source: sourceName(c.source), organisation: c.organisation, districts: unique(areas.map((a) => a.district)), stage: stageOf(c), steps: stepsOf(c), tags: extra(c).tags ?? [], plan: extra(c).plan ?? null };
    };
    const tell = (r) => ({
      name: r.name, type: r.type, starts: longDay(r.start), ends: longDay(r.end), days: daysBetween(r.start, r.end) + 1, status: r.status, source: r.source, ...(r.organisation ? { organisation: r.organisation } : {}), ...(r.stage ? { dates: SETTLED[r.stage] } : {}),
      districts: r.districts.slice(0, 8), ...(r.districts.length > 8 ? { districtsInAll: r.districts.length } : {}),
    });
    const STATE_WORDS = { open: 'no decision yet', proposed: 'one team offered to run together, the other has not answered', agreed: 'both teams agreed to run together', confirmed: 'a team confirmed that dates must move' };
    const tellClash = (k, full) => ({
      campaigns: k.campaigns.map((c) => ({ name: c.name, type: typeName(c.type), source: sourceName(c.source), ...(c.organisation ? { organisation: c.organisation } : {}), starts: longDay(c.start), ends: longDay(c.end) })),
      where: k.districts.slice(0, 6).map((d) => ({ district: d.district, ...(d.start ? { firstSharedDay: longDay(d.start), lastSharedDay: longDay(d.end), sharedDays: d.days } : {}) })), districtsInAll: k.districts.length,
      ...(k.gapDays ? { sharedDays: 0, daysApart: k.gapDays } : {}),
      ...(k.score === null ? {} : { score: `${k.score} of 100`, strength: k.strength, decision: STATE_WORDS[k.state], reason: k.reason }),
      ...(full && k.score !== null ? { ...(k.workedOut ? { howTheScoreWasWorkedOut: k.workedOut } : {}), calendarSuggests: k.advice, ...(k.easierToMove ? { easierToMove: k.easierToMove } : {}), ...(k.foundOn ? { firstFlaggedOn: longDay(k.foundOn) } : {}) } : {}),
      look: { CAN_COMBINE: 'the calendar marks this pair as one that can be combined', MAYBE_COMBINE: 'same type: could they run together?', CHECK_STAFF: 'different types: are the same workers needed for both?', MAYBE_SAME_CAMPAIGN: 'same type and dates from two sources: may be one campaign entered twice' }[k.look],
    });
    const period = (input) => ({ ...(input.from ? { from: longDay(input.from) } : {}), ...(input.to ? { to: longDay(input.to) } : {}) });
    const fresh = () => {
      const s = syncState();
      return s?.problem ? { warning: `The last reading of new campaigns had a problem, so some may be missing or old${s.lastGood ? '' : '. No reading has worked yet'}` } : {};
    };
    // What was asked, as it was understood: shown under the answer so a wrong reading is seen and changed in one tap.
    const filter = (input, about) => ({ place: about.place ?? null, type: about.type ?? null, from: input.from ?? null, to: input.to ?? null, when: input.when && input.when !== 'any' ? input.when : null, organisation: input.organisation ?? null });
    // "Nearby" is the same state or region: the calendar holds no distances.
    function nearby(input, p) {
      if (p?.kind !== 'district' || !p.label.includes(', ')) return null;
      const area = all.flatMap((c) => c.areas).find((a) => inPlace(a, p));
      const around = area?.region && list.find((x) => x.kind === 'region' && inPlace(area, x));
      if (!around) return null;
      const s = select({ ...input, place: around.label });
      const others = s.found?.filter((c) => !c.areas.some((a) => inPlace(a, p))) ?? [];
      return { region: around.label, others };
    }

    function findCampaign(text) {
      const wanted = clean(text);
      if (!wanted) return { problem: 'A campaign name is needed' };
      let found = all.filter((c) => clean(c.name) === wanted || clean(c.externalId) === wanted);
      if (!found.length) found = all.filter((c) => clean(c.name).includes(wanted));
      if (!found.length) return { problem: `No campaign called ${text} is in the calendar`, didYouMean: all.map((c) => ({ n: c.name, d: distance(clean(c.name), wanted, 4) })).filter((x) => x.d <= 4).sort((a, b) => a.d - b.d).slice(0, 4).map((x) => x.n) };
      if (found.length > 1) return { problem: `${found.length} campaigns have a name like that`, choose: found.slice(0, 6).map((c) => `${c.name}, ${longDay(c.start)}`), total: found.length };
      return { c: found[0] };
    }
    // A kind of campaign that is planned may not be in the calendar yet, so here it only has to be one we know.
    function knownType(text) {
      const known = oneType(text) ?? {};
      const entry = typeEntry(known.codes?.[0] ?? text) ?? TYPES.find((t) => clean(t.name) === clean(text));
      if (!known.codes && !entry) return null;
      const code = entry?.calendar ?? known.codes?.[0] ?? entry.codes[0];
      return { name: known.name ?? entry.name, code, is: (c) => (entry ? typeEntry(c.type) === entry : known.codes.includes(c.type)) };
    }
    // Only when the calendar can be asked, the kind is known, and every district there has the code the calendar knows it by.
    function plannerFor(place, kind) {
      if (!service || !kind) return null;
      const areas = new Map(all.flatMap((c) => c.areas.filter((a) => inPlace(a, place)).map((a) => [a.placeKey, a.code])));
      if (!areas.size || [...areas.values()].some((code) => !code)) return null;
      const places = unique([...areas.values()]);
      return createPlanner({ ask: (from, to) => service.check({ type: kind.code, from, to, places }), campaigns: all, keys: new Set(areas.keys()), inPlace: (a) => inPlace(a, place), isSameType: kind.is, today: now });
    }

    const monthOf = (m) => longDay(`${m}-01`).split(' ').slice(1).join(' ');
    const sayStep = (x) => ({ from: longDay(x.start), ...(x.end !== x.start ? { to: longDay(x.end) } : {}), what: x.what });
    const DECISIONS = { mark_clash: 'say that dates must move', propose_combine: 'offer to run together', accept_combine: 'accept to run together', decline_combine: 'say no to running together' };
    // Every overlap the calendar ever flagged that is over now, and how it ended.
    const END = (f) => { const last = f.steps.findLast((x) => ['ACCEPT_COMBINE', 'AUTO_RESOLVED', 'ENDED'].includes(x.what))?.what; const together = f.steps.findLast((x) => ['ACCEPT_COMBINE', 'DECLINE_COMBINE', 'MARK_CLASH', 'REOPENED'].includes(x.what))?.what === 'ACCEPT_COMBINE'; return together ? 'together' : last === 'ENDED' ? 'ended' : 'apart'; };
    const ENDS = { together: 'both teams ran them together', ended: 'one campaign ended while it was still open', apart: 'they no longer meet: dates, places or status were changed' };
    const HOW = (f) => ENDS[END(f)];
    function pastOverlaps(s, input) {
      if (!flags) return { tell: { problem: 'Only overlaps that are still ahead are known here' } };
      const ids = new Set(s.found.map((c) => c.id));
      const narrowed = Boolean(s.about.place || s.about.type || s.about.organisation);
      const past = flags.filter((f) => f.state === 'closed' && (!narrowed || f.sides.some((id) => ids.has(id)))).map((f) => ({ names: f.names, found: f.foundAt ? dayPicked(f.foundAt, zone) : null, over: f.closedAt ?? f.steps.at(-1)?.at, how: HOW(f), end: END(f), score: f.score, sides: f.sides }))
        .map((f) => ({ ...f, over: f.over ? dayPicked(f.over, zone) : null })).filter((f) => (!input.from || !f.over || f.over >= input.from) && (!input.to || !f.over || f.over <= input.to)).sort((a, b) => String(b.over).localeCompare(String(a.over)));
      const rows = unique(past.flatMap((f) => f.sides)).map((id) => byId.get(id)).filter(Boolean).map((c) => row(c));
      return {
        tell: { place: s.about.place ?? 'everywhere', overlapsThatAreOver: past.length, byHowTheyEnded: tally(past.map((f) => f.how)), overlaps: past.slice(0, 10).map((f) => ({ campaigns: f.names, ...(f.found ? { foundOn: longDay(f.found) } : {}), ...(f.over ? { overOn: longDay(f.over) } : {}), howItEnded: f.how })), ...fresh() },
        view: { kind: 'campaigns', title: s.about.place ?? 'Everywhere', total: rows.length, rows: rows.slice(0, 60), past, filter: null },
      };
    }
    // The calendar writes down every change. What was noticed here at each reading fills the gaps, such as campaigns taken away.
    async function everyChange(since) {
      const own = changes(since);
      if (!service?.audit) return own;
      try {
        const { entries } = await service.audit(Date.parse(`${since}T00:00:00Z`) - 43200000, Date.now());
        const told = entries.flatMap((e) => {
          const c = byRef.get(e.entityId);
          const on = dayPicked(e.time, zone);
          if (!c || on < since) return [];
          const x = e.changes ?? {};
          const day = (v, side, old) => (typeof v?.[old] === 'number' ? dayPicked(v[old], zone, side) : null);
          const dates = e.action !== 'CREATED' && (x.startDate || x.endDate);
          const what = e.action === 'CREATED' ? 'added' : x.status?.to === 'CANCELLED' ? 'cancelled' : dates ? 'moved' : Object.keys(x).some((k) => /area|boundar/i.test(k)) ? 'districts changed' : x.activities ? 'steps changed' : 'details changed';
          const span = (old) => ({ start: day(x.startDate, 'start', old) ?? c.start, end: day(x.endDate, 'end', old) ?? c.end });
          return [{ id: c.id, name: c.name, what, on, by: e.actorKind?.toLowerCase() ?? null, ...(dates ? { before: span('from'), after: span('to') } : {}) }];
        });
        const seen = new Set(told.map((x) => `${x.id}|${x.what}`));
        const rest = own.items.filter((x) => !seen.has(`${x.id}|${x.what}`));
        // The calendar's own list goes back further than the readings here, so it alone says from when changes are known.
        return { since: told.length ? null : own.since, items: [...told, ...rest].sort((a, b) => b.on.localeCompare(a.on)) };
      } catch { return own; }
    }
    // Why two campaigns are not an overlap, from their places and days. No score: only the calendar gives one.
    function whyNot(a, b) {
      const there = new Set(b.areas.map((x) => x.placeKey));
      const places = a.areas.filter((x) => there.has(x.placeKey)).map((x) => x.district);
      if (!places.length) return 'they have no district in common';
      const days = overlap(a.start, a.end, b.start, b.end)?.days ?? 0;
      if (!days && extra(a).series && extra(a).series === extra(b).series) return 'they are rounds of the same series, so the calendar does not compare them';
      if (!days && a.organisation && a.name && clean(a.organisation) === clean(b.organisation) && clean(a.name) === clean(b.name)) return 'they are rounds of one team’s campaign, so the calendar does not compare them';
      const gap = daysBetween(a.end < b.start ? a.end : b.end, a.end < b.start ? b.start : a.start);
      if (days) return `they share ${days} ${days === 1 ? 'day' : 'days'} in ${unique(places).slice(0, 3).join(', ')}, but too little in common for the calendar to flag them`;
      if (gap > CLOSE_DAYS) return `they are ${gap} days apart, more than the ${CLOSE_DAYS} days the calendar looks at`;
      return `they are ${gap} ${gap === 1 ? 'day' : 'days'} apart in ${unique(places).slice(0, 3).join(', ')}, and too little in common for the calendar to flag them`;
    }
    // Rounds of a medicine that would start later if they waited for these dates. The planner's own kind of medicine is left out: that may be the same campaign.
    function roundsThatMove(campaigns, at, kind, input) {
      const seen = new Set();
      return campaigns.flatMap((c) => {
        const apart = typeEntry(c.type)?.daysBetweenRounds;
        // Rounds are one series in the calendar, or were added one by one as "... round 1", "... round 2".
        const series = extra(c).series;
        const named = series ? null : roundsKey(c);
        const key = series ?? named;
        if (!apart || !key || seen.has(key) || typeName(c.type) === kind?.name) return [];
        seen.add(key);
        const rounds = (named ? all.filter((x) => !extra(x).series && roundsKey(x) === named && Math.abs(daysBetween(x.start, c.start)) < 183) : seriesOf(c)).filter((x) => x.type === c.type && x.organisation === c.organisation).map((x) => row(x, at)).filter((r) => r.start);
        const later = rounds.length > 1 && laterRounds(rounds, { start: input.from, end: input.to }, apart, now);
        return later ? [{ name: c.name, type: typeName(c.type), organisation: c.organisation, ...later, of: rounds.map((r) => r.id) }] : [];
      }).slice(0, 2);
    }
    const WHO = { hcm: 'HCM', partner: 'the partner', admin: 'an administrator', system: 'the calendar', email_link: 'the owner, from an email' };
    const STEP = { FOUND: 'an overlap was found', REOPENED: 'the overlap came back', AUTO_RESOLVED: 'the overlap is gone: they no longer meet', ENDED: 'the overlap ended with the campaign', TYPE_CHANGED: 'the overlap changed', STRENGTH_ROSE: 'the overlap became stronger', PROPOSE_COMBINE: 'one team offered to run together', ACCEPT_COMBINE: 'both teams agreed to run together', MARK_CLASH: 'a team confirmed that dates must move', DECLINE_COMBINE: 'one team said no to running together', CREATED: 'added', UPDATED: 'changed', STATUS_CHANGED: 'status changed' };
    const plainStep = (what) => STEP[what] ?? String(what ?? '').toLowerCase().replaceAll('_', ' ');
    // Only dates and status are repeated. Other fields can hold long lists, so only their names are said.
    function tellStep(h) {
      const c = h.changes ?? {};
      const value = (v, side) => (typeof v === 'number' && v > 1e11 ? longDay(dayPicked(v, zone, side)) : typeof v === 'string' ? v.slice(0, 80) : null);
      const pairs = Object.entries(c).filter(([k, v]) => ['startDate', 'endDate', 'status', 'stage', 'name', 'campaignName'].includes(k) && v && typeof v === 'object').map(([k, v]) => ({ field: k, from: value(v.from, k === 'endDate' ? 'end' : 'start'), to: value(v.to, k === 'endDate' ? 'end' : 'start') }));
      return { on: longDay(dayPicked(h.at, zone)), what: plainStep(h.what), ...(h.kind === 'campaign' ? { by: WHO[h.by] ?? h.by } : { withCampaign: byRef.get(h.other)?.name ?? 'a campaign that is not shown here' }), ...(pairs.length ? { changed: pairs } : {}), ...(h.kind === 'campaign' && Object.keys(c).length > pairs.length ? { alsoChanged: Object.keys(c).filter((k) => !pairs.some((p) => p.field === k)).slice(0, 6) } : {}) };
    }

    return {
      today: now,
      findPlace, findType, inPlace, places: list, all, unknownPlace: () => unknown,
      // When the copy of the calendar that answers come from was last read.
      readAt: syncState()?.lastGood ?? null,
      // The calendar could not be read just now, so an older copy answers.
      stale: Boolean(syncState()?.lastTry && (!syncState().lastGood || syncState().lastGood < syncState().lastTry)),
      // The same as long as nothing in the calendar has changed.
      state: () => createHash('sha256').update(JSON.stringify([all, [...says], flags, syncState()?.problem ?? null, changes('0000').items.length])).digest('hex'),
      run: {
        calendar_overview() {
          const active = all.filter((c) => c.end >= now);
          const busiest = Object.entries(tally(active.flatMap((c) => unique(c.areas.map((a) => a.district))))).slice(0, 8);
          return {
            tell: {
              today: longDay(now), campaignsInCalendar: all.length, runningNow: all.filter((c) => status(c) === 'running').length, upcoming: all.filter((c) => status(c) === 'upcoming').length,
              countries: unique(all.flatMap((c) => c.areas.map((a) => a.country)).filter(Boolean)), regions: unique(all.flatMap((c) => c.areas.map((a) => a.region)).filter(Boolean)).slice(0, 40),
              districtsWithMostRunningOrUpcoming: busiest.map(([district, count]) => ({ district, count })), byType: tally(all.map((c) => typeName(c.type))), bySource: tally(all.map((c) => sourceName(c.source))), ...fresh(),
            },
          };
        },
        find_campaigns(input) {
          const s = select(input);
          if (s.problem) return { tell: s };
          const rows = s.found.map((c) => row(c, s.about.placeRef)).sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
          const near = nearby(input, s.about.placeRef);
          return {
            tell: {
              ...(s.about.place ? { place: s.about.place } : { place: 'everywhere' }), ...period(input), total: rows.length,
              byStatus: tally(rows.map((r) => r.status)), byType: tally(rows.map((r) => r.type)), bySource: tally(rows.map((r) => r.source)), byOrganisation: Object.fromEntries(Object.entries(tally(rows.map((r) => r.organisation).filter(Boolean))).slice(0, 12)),
              byRegion: tally(s.found.flatMap((c) => unique(c.areas.map((a) => a.region).filter(Boolean)))), byDistrict: Object.fromEntries(Object.entries(tally(rows.flatMap((r) => r.districts))).slice(0, 12)),
              ...(rows.some((r) => r.stage) ? { byDates: tally(rows.map((r) => SETTLED[r.stage]).filter(Boolean)) } : {}), byStartMonth: tally(rows.map((r) => longDay(r.start).split(' ').slice(1).join(' '))),
              campaigns: rows.slice(0, 12).map(tell), ...(rows.length > 12 ? { shown: 12 } : {}),
              ...(near ? { elsewhereInTheSameRegion: { region: near.region, total: near.others.length, campaigns: near.others.slice(0, 4).map((c) => tell(row(c))) } } : {}), ...fresh(),
            },
            view: { kind: 'campaigns', title: s.about.place ?? 'Everywhere', total: rows.length, rows: rows.slice(0, 60), filter: filter(input, s.about) },
          };
        },
        find_clashes(input) {
          const s = select({ place: input.place, type: input.type, organisation: input.organisation });
          if (s.problem) return { tell: s };
          for (const side of ['from', 'to']) if (input[side] && !isDay(input[side])) return { tell: { problem: `${side} must be a real date like 2027-01-12` } };
          const ids = new Set(s.found.map((c) => c.id));
          const from = input.from ?? now;
          const here = (k) => {
            const districts = k.districts.filter((d) => (!s.about.placeRef || inPlace(d, s.about.placeRef)) && (!d.start || (d.end >= from && (!input.to || d.start <= input.to))));
            return { ...k, districts, ...(k.start ? { start: districts.map((d) => d.start).sort()[0], end: districts.map((d) => d.end).sort().at(-1) } : {}) };
          };
          const mine = (k) => k.campaigns.some((c) => ids.has(c.id)) && (!input.to || beginOf(k) <= input.to);
          if (input.decision === 'over') return pastOverlaps(s, input);
          const wanted = { waiting: ['open', 'proposed'], decided: ['agreed', 'confirmed'] }[input.decision];
          const inTime = (a, b) => beginOf(a).localeCompare(beginOf(b)) || a.id.localeCompare(b.id);
          const clashes = overlaps(from).filter(mine).map(here).filter((k) => k.districts.length || !s.about.placeRef).filter((k) => !wanted || wanted.includes(k.state)).sort(inTime);
          const unflagged = open ? findClashes(all, from, says).filter((k) => !isFlagged(k) && mine(k)).map(here).filter((k) => k.districts.length) : [];
          const close = findClose(all, from, says).filter((k) => !open?.has(k.id) && (ids.has(k.first.id) || ids.has(k.next.id)))
            .map((k) => ({ ...k, places: k.places.filter((d) => (!s.about.placeRef || inPlace(d, s.about.placeRef)) && (!input.to || d.firstEnds <= input.to)) })).filter((k) => k.places.length);
          const closeRows = unique(close.flatMap((k) => [k.first, k.next])).map((c) => row(c, s.about.placeRef));
          const sharing = clashes.filter((k) => k.start);
          return {
            tell: {
              place: s.about.place ?? 'everywhere', ...period({ from, to: input.to }), totalClashes: clashes.length,
              ...(sharing.length && clashes.length > sharing.length ? { whenInWords: `${sharing.length} of the ${clashes.length} ${sharing.length === 1 ? 'is' : 'are'} on the same days, ${clashes.length - sharing.length} ${clashes.length - sharing.length === 1 ? 'is' : 'are'} only close together` } : {}),
              ...(open ? { byStrength: tally(clashes.map((k) => k.strength)), waitingForADecision: clashes.filter((k) => ['open', 'proposed'].includes(k.state)).length } : {}),
              ...(unflagged.length ? { alsoOnTheSameDaysButNotFlagged: { meaning: 'same district and days, but too little in common for the calendar to flag them. Say so in a few words', total: unflagged.length, pairs: unflagged.slice(0, 4).map((k) => k.campaigns.map((c) => c.name).join(' and ')) } } : {}), campaignsInvolved: new Set(clashes.flatMap((k) => k.campaigns.map((c) => c.id))).size,
              ...(sharing.length && sharing.length === clashes.length ? { firstSharedDayOfAll: longDay(sharing[0].start), lastSharedDayOfAll: longDay(sharing.map((k) => k.end).sort().at(-1)) } : {}),
              byDistrict: Object.fromEntries(Object.entries(tally(clashes.flatMap((k) => unique(k.districts.map((d) => d.district))))).slice(0, 12)), clashes: clashes.slice(0, 8).map((k) => tellClash(k, clashes.length <= 3)), ...(clashes.length > 8 ? { shown: 8 } : {}),
              ...(close.length ? { closeButNoSharedDay: { meaning: `not overlaps: in the same district, the second starts within ${CLOSE_DAYS} days after the first ends`, total: close.length, pairs: close.slice(0, 4).map((k) => ({ first: k.first.name, next: k.next.name, district: k.places[0].district, firstEnds: longDay(k.places[0].firstEnds), nextStarts: longDay(k.places[0].nextStarts), daysApart: k.gap, sameType: k.sameType, ...(k.canCombine ? { look: 'the calendar marks this pair as one that can be combined' } : {}) })) } } : {}), ...fresh(),
            },
            view: !clashes.length && close.length ? { kind: 'campaigns', title: s.about.place ?? 'Everywhere', total: closeRows.length, rows: closeRows.slice(0, 60), filter: filter({ ...input, from }, s.about) } : { kind: 'clashes', title: s.about.place ?? 'Everywhere', total: clashes.length, clashes: clashes.slice(0, 30).map(({ workedOut, advice, firstEnds, nextStarts, ...k }) => ({ ...k, campaigns: k.campaigns.map((c) => ({ ...c, pageId: byId.get(c.id)?.ref ?? null, type: typeName(c.type), source: sourceName(c.source) })) })), filter: filter({ ...input, from }, s.about) },
          };
        },
        async check_dates(input) {
          const p = findPlace(input.place ?? '');
          if (p.problem) return { tell: p };
          if (p.everywhere) return { tell: { problem: 'A place is needed to check dates' } };
          if (!isDay(input.from) || !isDay(input.to) || input.to < input.from) return { tell: { problem: 'A real start and end date are needed' } };
          const length = daysBetween(input.from, input.to) + 1;
          if (length > 366) return { tell: { problem: 'That is more than a year. Give the dates of one campaign' } };
          const kind = input.type ? knownType(input.type) : null;
          const here = all.flatMap((c) => c.areas.filter((a) => inPlace(a, p.place)).map((a) => ({ c, start: a.start, end: a.end })));
          const sameDays = unique(here.filter((x) => overlap(input.from, input.to, x.start, x.end)).map((x) => x.c.id)).map((id) => byId.get(id));
          const shared = (r) => overlap(input.from, input.to, r.start, r.end);
          const short = (c, more) => { const r = row(c, p.place); const days = shared(r); return { id: r.id, pageId: r.pageId, name: r.name, type: r.type, organisation: r.organisation, source: r.source, start: r.start, end: r.end, sharedFrom: days?.start ?? null, sharedTo: days?.end ?? null, sharedDays: days?.days ?? 0, gapDays: days ? 0 : Math.max(1, daysBetween(input.to < r.start ? input.to : r.end, input.to < r.start ? r.start : input.from)), score: null, strength: null, reason: null, ...more }; };
          let meets = sameDays.map((c) => short(c));
          const moves = roundsThatMove(sameDays, p.place, kind, input);
          let alsoHere = [];
          let [before, after] = [null, null];
          let crowded = [];
          let maybeSame = [];
          let checkedBy = 'dates';
          let tried = false;
          const planner = plannerFor(p.place, kind);
          if (planner && input.to >= now) {
            tried = true;
            try {
              const answer = await planner.full(input.from, input.to);
              const { results } = answer;
              crowded = answer.busy ?? [];
              maybeSame = answer.maybeSame ?? [];
              const found = results.map((r) => {
                const c = byRef.get(r.ref);
                const { score, strength } = r;
                if (c) return { ...short(c, { score, strength }), said: r.reason };
                // In the calendar, but not in this copy: a campaign whose district is not known.
                const [start, end] = [dayPicked(r.start, zone), dayPicked(r.end, zone, 'end')];
                const days = overlap(input.from, input.to, start, end);
                return { id: null, name: r.name, type: typeName(r.type), organisation: r.organisation, source: sourceName(r.source), start, end, sharedFrom: days?.start ?? null, sharedTo: days?.end ?? null, sharedDays: days?.days ?? 0, gapDays: days ? 0 : r.gapDays, score, strength, reason: null };
              }).map(({ said, ...x }) => ({ ...x, reason: x.sharedDays ? `Same place, ${x.sharedDays} ${x.sharedDays === 1 ? 'day' : 'days'} in common.` : `Same place, ${x.gapDays} ${x.gapDays === 1 ? 'day' : 'days'} apart.` }));
              if (found.length || moves.length) [before, after] = await Promise.all([planner.nearest(input.from, length, -1), planner.nearest(input.from, length, 1)]);
              checkedBy = 'calendar';
              meets = found;
              alsoHere = sameDays.filter((c) => !found.some((f) => f.id === c.id) && !moves.some((m) => m.of.includes(c.id))).map((c) => row(c, p.place));
            } catch { checkedBy = 'dates'; }
          }
          if (checkedBy === 'dates' && meets.length) {
            const free = (start) => !here.some((x) => overlap(start, addDays(start, length - 1), x.start, x.end));
            const look = (step) => { for (let i = 1; i <= 180; i += 1) { const start = addDays(input.from, i * step); if (start <= now) return null; if (free(start)) return { start, end: addDays(start, length - 1) }; } return null; };
            [before, after] = [look(-1), look(1)];
          }
          const unknownRounds = sameDays.filter((c) => typeEntry(c.type)?.daysBetweenRounds && seriesOf(c).length < 2 && !roundsKey(c) && daysBetween(c.start, c.end) >= typeEntry(c.type).daysBetweenRounds).map((c) => c.name).slice(0, 3);
          const closeBy = checkedBy === 'dates' ? unique(here.filter((x) => !sameDays.includes(x.c)).filter((x) => { const gap = input.to < x.start ? daysBetween(input.to, x.start) : daysBetween(x.end, input.from); return gap <= CLOSE_DAYS; }).map((x) => x.c.id)).map((id) => short(byId.get(id))) : [];
          const rows = [...meets.filter((x) => byId.has(x.id)).map((x) => row(byId.get(x.id), p.place)), ...alsoHere];
          const span = (x) => (x ? { starts: longDay(x.start), ends: longDay(x.end) } : 'none found within 180 days');
          const say = (x) => ({ name: x.name, type: x.type, source: x.source, ...(x.organisation ? { organisation: x.organisation } : {}), starts: longDay(x.start), ends: longDay(x.end), sharedDays: x.sharedDays, ...(x.gapDays ? { daysApart: x.gapDays } : {}), ...(x.score === null ? {} : { score: `${x.score} of 100`, strength: x.strength }), ...(kind ? { sameType: x.type === kind.name } : {}) });
          return {
            tell: {
              place: p.place.label, planned: { starts: longDay(input.from), ends: longDay(input.to), days: length, ...(kind ? { type: kind.name } : {}) }, ...(input.from <= now ? { note: 'The start is not in the future' } : {}),
              ...(moves.length ? { answer: `No, not without a conflict: these are the days of round ${moves[0].hit} of ${moves[0].type} here. If that team waits, ${moves[0].moved.length} of its rounds start later, by up to ${Math.max(...moves[0].moved.map((r) => r.late))} days` } : {}),
              free: !meets.length && !moves.length, meets: meets.length, campaigns: meets.slice(0, 10).map(say),
              ...(moves.length ? { onTheDaysOfARound: moves.map((m) => ({
                campaign: m.name, round: m.hit, roundsInAll: m.rounds, meaning: `only if that team waits until these dates are over: ${m.apart ? `its rounds need at least ${m.apart} days from one first day to the next` : 'its rounds keep the distance they were planned with'}, so the rounds after it start later too`,
                roundsThatWouldStartLater: m.moved.map((r) => ({ round: r.round, planned: longDay(r.planned), wouldStart: longDay(r.start), daysLater: r.late })),
              })) } : {}),
              ...(unknownRounds.length ? { roundsNotKnown: { meaning: 'this kind of campaign is given in short rounds, but the calendar has only its first and last day, so its busy days are not known. Say so in one sentence', campaigns: unknownRounds } } : {}),
              ...(alsoHere.length ? { onTheSameDaysButNoOverlap: { meaning: 'there on the same days, but too little in common for the calendar to call it an overlap', campaigns: alsoHere.slice(0, 6).map(tell) } } : {}),
              ...(closeBy.length ? { noSharedDayButWithin14Days: closeBy.slice(0, 6).map(say) } : {}),
              ...(meets.length || moves.length ? { nearestFreeBefore: span(before), nearestFreeAfter: span(after) } : {}),
              ...(crowded.length ? { crowdedMonths: { meaning: 'many campaigns run there in that month, this one counted too. A hint, not an overlap', places: crowded.slice(0, 4).map((b) => ({ place: b.place, month: monthOf(b.month), campaigns: b.campaigns })) } } : {}),
              ...(maybeSame.length ? { mayAlreadyBeInTheCalendar: maybeSame.slice(0, 3) } : {}),
              checked: checkedBy === 'calendar' ? 'by the calendar’s own overlap check' : tried ? 'only by days, because the calendar’s own check could not be reached. Say so' : kind ? 'only by days' : 'only by days, because the kind of campaign was not said. Ask for it at the end: with it the calendar’s own check can be used',
              meaning: 'Free means no overlap in this calendar. The teams still decide.', ...fresh(),
            },
            view: { kind: 'plan', title: p.place.label, plan: { start: input.from, end: input.to, days: length }, checkedBy, asked: { place: p.place.label, type: kind?.name ?? null, from: input.from, to: input.to }, free: !meets.length && !moves.length, overlaps: meets, moves, alsoHere, crowded, maybeSame, rows, before, after, filter: { place: p.place.label, type: kind?.name ?? null, from: null, to: null } },
          };
        },
        // Free stretches in a place, for "when can we go?".
        async find_free_days(input) {
          const p = findPlace(input.place ?? '');
          if (p.problem) return { tell: p };
          if (p.everywhere) return { tell: { problem: 'A place is needed to find free days' } };
          const need = Number(input.days);
          if (!Number.isInteger(need) || need < 1 || need > 120) return { tell: { problem: 'Say how many days in a row are needed, from 1 to 120' } };
          for (const side of ['from', 'to']) if (input[side] && !isDay(input[side])) return { tell: { problem: `${side} must be a real date like 2027-01-12` } };
          const from = [input.from ?? now, addDays(now, 1)].sort().at(-1);
          const to = input.to ?? addDays(from, 90);
          if (to < from || daysBetween(from, to) > 366) return { tell: { problem: 'The period must be in the future and at most a year long' } };
          const kind = input.type ? knownType(input.type) : null;
          const busy = all.flatMap((c) => c.areas.filter((a) => inPlace(a, p.place) && a.end >= from && a.start <= to).map((a) => [a.start, a.end])).sort((a, b) => a[0].localeCompare(b[0]));
          let windows = null;
          const planner = plannerFor(p.place, kind);
          if (planner) try { windows = await planner.stretches(from, to, need, 6); } catch { windows = null; }
          const checkedBy = windows ? 'calendar' : 'dates';
          if (!windows) {
            windows = [];
            let next = from;
            for (const [start, end] of [...busy, [addDays(to, 1), null]]) {
              if (start > next && daysBetween(next, start) >= need) windows.push({ start: next, end: addDays(start, -1), days: daysBetween(next, start) });
              if (end && end >= next) next = addDays(end, 1);
            }
          }
          return {
            tell: { place: p.place.label, daysNeeded: need, ...(kind ? { type: kind.name } : {}), ...period({ from, to }), freeStretches: windows.slice(0, 6).map((w) => ({ starts: longDay(w.start), ends: longDay(w.end), days: w.days })), total: windows.length, checked: checkedBy === 'calendar' ? 'by the calendar’s own overlap check: enough distance to campaigns of the same type is kept' : kind ? 'only by days' : 'only by days, because the kind of campaign was not said. Ask for it at the end: a campaign of the same type a few days away can still count as an overlap', meaning: `Free means no campaign in this calendar${p.place.kind === 'district' ? '' : ` in any district of ${p.place.name}`}. The teams still decide.`, ...fresh() },
            view: { kind: 'free', title: p.place.label, total: windows.length, need, from, to, checkedBy, windows: windows.slice(0, 6).map(({ start, end, days }) => ({ start, end, days })), busy: busy.map(([start, end]) => ({ start, end })), filter: { place: p.place.label, type: kind?.name ?? null, from, to } },
          };
        },
        // Where and when most campaigns come together.
        busy_places(input) {
          const s = select({ place: input.place, type: input.type });
          if (s.problem) return { tell: s };
          for (const side of ['from', 'to']) if (input[side] && !isDay(input[side])) return { tell: { problem: `${side} must be a real date like 2027-01-12` } };
          const from = input.from ?? now;
          const to = input.to ?? addDays(from, 180);
          if (to < from || daysBetween(from, to) > 732) return { tell: { problem: 'The period must be at most two years long' } };
          const months = new Map();
          for (const c of s.found) for (const a of c.areas) {
            if (s.about.placeRef && !inPlace(a, s.about.placeRef)) continue;
            const days = overlap(a.start, a.end, from, to);
            for (let m = days?.start.slice(0, 7); m && m <= days.end.slice(0, 7); m = addDays(`${m}-01`, 32).slice(0, 7)) {
              const key = `${m}|${a.placeKey}`;
              if (!months.has(key)) months.set(key, { month: m, district: a.district, region: a.region, ids: new Set() });
              months.get(key).ids.add(c.id);
            }
          }
          const list = [...months.values()].sort((a, b) => b.ids.size - a.ids.size || a.month.localeCompare(b.month) || a.district.localeCompare(b.district));
          const top = list.slice(0, 8);
          const ids = unique(top.filter((x) => x.ids.size === top[0].ids.size).flatMap((x) => [...x.ids]));
          const rows = ids.map((id) => row(byId.get(id), s.about.placeRef)).sort((a, b) => a.start.localeCompare(b.start));
          return {
            tell: { place: s.about.place ?? 'everywhere', ...period({ from, to }), busiest: top.map((x) => ({ district: x.district, region: x.region, month: longDay(`${x.month}-01`).split(' ').slice(1).join(' '), campaigns: x.ids.size, names: [...x.ids].slice(0, 5).map((id) => byId.get(id).name) })), byMonth: tally(s.found.flatMap((c) => unique(list.filter((x) => x.ids.has(c.id)).map((x) => longDay(`${x.month}-01`).split(' ').slice(1).join(' '))))), ...fresh() },
            view: { kind: 'campaigns', title: s.about.place ?? 'Everywhere', total: rows.length, rows: rows.slice(0, 60), filter: filter({ from, to }, s.about) },
          };
        },
        // What is new or moved since a day, from the notes kept at each reading.
        async what_changed(input) {
          if (input.since && !isDay(input.since)) return { tell: { problem: 'since must be a real date like 2027-01-12' } };
          const s = select({ place: input.place, type: input.type });
          if (s.problem) return { tell: s };
          const since = input.since ?? addDays(now, -7);
          const known = await everyChange(since);
          const mine = new Set(s.found.map((c) => c.id));
          const narrowed = Boolean(s.about.place || s.about.type);
          const items = known.items.filter((x) => mine.has(x.id) || (x.what === 'removed' && !narrowed));
          return {
            tell: { since: longDay(since), ...(known.since && known.since > since ? { warning: `Changes are only known from ${longDay(known.since)}` } : {}), total: items.length, byKind: tally(items.map((x) => x.what)), changes: items.slice(0, 12).map((x) => ({ campaign: x.name, what: x.what, on: longDay(x.on), ...(x.by ? { by: WHO[x.by] ?? x.by } : {}), ...(x.before ? { before: `${longDay(x.before.start)} to ${longDay(x.before.end)}`, after: `${longDay(x.after.start)} to ${longDay(x.after.end)}` } : {}) })), ...(narrowed ? { note: 'Removed campaigns are left out when a place or type is given' } : {}), ...fresh() },
            view: { kind: 'changes', title: s.about.place ?? 'Everywhere', total: items.length, items: items.slice(0, 20), filter: { place: s.about.place ?? null, type: s.about.type ?? null, from: since, to: null } },
          };
        },
        campaign_details(input) {
          const one = findCampaign(input.name);
          if (one.problem) return { tell: one };
          const { c } = one;
          const r = row(c);
          const clashes = overlaps(now).filter((k) => k.campaigns.some((x) => x.id === c.id));
          return {
            ...(r.plan ? { links: [{ text: `Open the plan of ${c.name} (${new URL(r.plan).hostname})`, url: r.plan }] } : {}),
            tell: {
              ...tell(r), number: c.externalId, ...(r.steps.length ? { whatHappens: r.steps.map(sayStep) } : {}), ...(r.tags.length ? { tags: r.tags.slice(0, 12) } : {}), ...(r.plan ? { plan: 'a button to its plan is shown under your answer' } : {}),
              ...(seriesOf(c).length > 1 ? { partOfASeries: seriesOf(c).slice(0, 12).map((x) => ({ name: x.name, starts: longDay(x.start), ends: longDay(x.end) })) } : {}), ...(extra(c).selfReported ? { enteredBy: 'the partner, by hand or from a file' } : {}),
              ...(extra(c).added ? { addedOn: longDay(dayPicked(extra(c).added, zone)) } : {}), ...(extra(c).modified ? { lastChangedOn: longDay(dayPicked(extra(c).modified, zone)) } : {}), ...(c.targetGroup ? { forWhom: c.targetGroup } : {}), ...(c.rounds.length ? { roundsInAll: c.rounds.length, rounds: c.rounds.slice(0, 12).map((x) => ({ starts: longDay(x.start), ends: longDay(x.end) })) } : {}), districtDates: c.areas.slice(0, 15).map((a) => ({ district: a.district, region: a.region, starts: longDay(a.start), ends: longDay(a.end) })), districtsInAll: c.areas.length, clashesNowOrComing: clashes.length, clashesWith: unique(clashes.flatMap((k) => k.campaigns.map((x) => x.name))).filter((n) => n !== c.name).slice(0, 8) },
            view: { kind: 'campaigns', title: c.name, total: 1, rows: [r], filter: null },
          };
        },
        // What happened to one campaign and to its overlaps. The calendar keeps the full story; without it, what was noticed here.
        async campaign_history(input) {
          const one = findCampaign(input.name);
          if (one.problem) return { tell: one };
          const { c } = one;
          const mine = changes('0000').items.filter((x) => x.id === c.id);
          let steps = mine.map((x) => ({ on: longDay(x.on), what: x.what, ...(x.before ? { before: `${longDay(x.before.start)} to ${longDay(x.before.end)}`, after: `${longDay(x.after.start)} to ${longDay(x.after.end)}` } : {}) }));
          let whole = false;
          if (service && c.ref) try { steps = (await service.history(c.ref)).map(tellStep); whole = true; } catch { whole = false; }
          return {
            tell: { campaign: c.name, total: steps.length, steps: steps.slice(0, 20), ...(steps.length > 20 ? { shown: 20 } : {}), ...(whole ? {} : { warning: 'Only changes noticed by this assistant are known here, not the whole history' }), ...fresh() },
            view: { kind: 'campaigns', title: c.name, total: 1, rows: [row(c)], filter: null },
          };
        },
        // One overlap in full: how its score came together, what each team can still do, and what happened so far.
        overlap_details(input) {
          const one = findCampaign(input.first);
          if (one.problem) return { tell: one };
          const other = input.second ? findCampaign(input.second) : null;
          if (other?.problem) return { tell: other };
          const [a, b] = [one.c, other?.c];
          if (b && a.id === b.id) return { tell: { problem: 'These are the same campaign. Name two different ones' } };
          const live = overlaps('0000-01-01').filter((k) => k.campaigns.some((c) => c.id === a.id) && (!b || k.campaigns.some((c) => c.id === b.id)));
          const past = (flags ?? []).filter((f) => f.state === 'closed' && f.sides.includes(a.id) && (!b || f.sides.includes(b.id)));
          const full = (k) => {
            const f = flags?.find((x) => x.pair === k.id && x.state !== 'closed');
            const name = (i) => byId.get(f.sides[i])?.name ?? f.names[i];
            return {
              ...tellClash(k, true),
              ...(f ? {
                ...(f.parts ? { scoreParts: { samePlaces: f.parts.place, sameDays: f.parts.dates, sameType: f.parts.type } } : {}),
                eachCampaign: f.sides.map((id, i) => ({ name: name(i), ...(f.shares?.[i] ? { partOfItsDaysShared: `${f.shares[i].days}%`, partOfItsDistrictsShared: `${f.shares[i].areas}%` } : {}), ...(SETTLED[f.stages?.[i]] ? { dates: SETTLED[f.stages[i]] } : {}), ...(f.changedIn?.[i] ? { datesAreChangedIn: f.changedIn[i] } : {}) })),
                ...(f.canDecide?.length ? { theTeamsCan: f.canDecide.map((d) => DECISIONS[d] ?? d.replaceAll('_', ' ')) } : {}), ...(f.offeredBy >= 0 && f.offeredBy !== null ? { offeredBy: name(f.offeredBy) } : {}),
                whatHappened: f.steps.slice(-10).map((x) => ({ on: x.at ? longDay(dayPicked(x.at, zone)) : null, what: plainStep(x.what), ...(x.side === null || x.side === undefined ? {} : { byTheTeamOf: name(x.side) }) })),
                ...(f.roughPlaces ? { note: 'the places were matched at a wider level than district, so check whether it is really the same district' } : {}),
              } : {}),
            };
          };
          const shown = live.map(({ workedOut, advice, firstEnds, nextStarts, ...k }) => ({ ...k, campaigns: k.campaigns.map((c) => ({ ...c, pageId: byId.get(c.id)?.ref ?? null, type: typeName(c.type), source: sourceName(c.source) })) }));
          return {
            tell: {
              campaign: a.name, ...(b ? { and: b.name } : {}), overlapsNow: live.length, overlaps: live.slice(0, b ? 1 : 3).map(full), ...(live.length > 3 ? { shown: 3 } : {}),
              ...(past.length ? { overlapsThatAreOver: past.slice(0, 5).map((f) => ({ campaigns: f.names, howItEnded: HOW(f), ...(f.closedAt ? { overOn: longDay(dayPicked(f.closedAt, zone)) } : {}) })) } : {}), ...(b && !live.length ? { whyThereIsNone: whyNot(a, b) } : {}), ...fresh(),
            },
            view: live.length ? { kind: 'clashes', title: a.name, total: live.length, clashes: shown.slice(0, 30), filter: null } : { kind: 'campaigns', title: a.name, total: b ? 2 : 1, rows: [a, b].filter(Boolean).map((c) => row(c)), filter: null },
          };
        },
        // Who is on the calendar, and how current what they gave is.
        organisations(input) {
          const s = select(input);
          if (s.problem) return { tell: s };
          const live = overlaps(now);
          const named = s.found.filter((c) => c.organisation);
          const list = [...Map.groupBy(named, (c) => c.organisation)].map(([name, own]) => {
            const ids = new Set(own.map((c) => c.id));
            const next = own.filter((c) => c.start > now).sort((x, y) => x.start.localeCompare(y.start))[0];
            const last = own.map((c) => extra(c).modified).filter(Boolean).sort((x, y) => y - x)[0];
            return { name, campaigns: own.length, running: own.filter((c) => status(c) === 'running').length, types: unique(own.map((c) => typeName(c.type))).slice(0, 6), regions: unique(own.flatMap((c) => c.areas.map((x) => x.region ?? x.country)).filter(Boolean)).slice(0, 6), sources: unique(own.map((c) => sourceName(c.source))), overlapsWaiting: live.filter((k) => ['open', 'proposed', null].includes(k.state) && k.campaigns.some((c) => ids.has(c.id))).length, next: next ? { name: next.name, start: next.start } : null, lastChange: last ? dayPicked(last, zone) : null };
          }).sort((x, y) => y.campaigns - x.campaigns || x.name.localeCompare(y.name));
          const rows = named.map((c) => row(c, s.about.placeRef)).sort((x, y) => x.start.localeCompare(y.start));
          return {
            tell: { place: s.about.place ?? 'everywhere', ...period(input), organisations: list.length, list: list.slice(0, 10).map(({ next, lastChange, ...o }) => ({ ...o, ...(next ? { nextCampaign: next.name, nextStarts: longDay(next.start) } : {}), ...(lastChange ? { lastChangedOn: longDay(lastChange) } : {}) })), ...(list.length > 10 ? { shown: 10 } : {}), campaignsWithNoOrganisationNamed: s.found.length - named.length, ...fresh() },
            view: { kind: 'campaigns', title: s.about.place ?? 'Everywhere', total: rows.length, rows: rows.slice(0, 60), organisations: list.slice(0, 60), filter: filter(input, s.about) },
          };
        },
        // What begins, ends or happens inside a campaign, day by day.
        whats_on(input) {
          const s = select({ place: input.place, type: input.type, organisation: input.organisation });
          if (s.problem) return { tell: s };
          for (const side of ['from', 'to']) if (input[side] && !isDay(input[side])) return { tell: { problem: `${side} must be a real date like 2027-01-12` } };
          const from = input.from ?? now;
          const to = input.to ?? addDays(from, 6);
          if (to < from || daysBetween(from, to) > 92) return { tell: { problem: 'The period must be at most three months long' } };
          const within = (d) => d >= from && d <= to;
          const items = s.found.flatMap((c) => {
            const r = row(c, s.about.placeRef);
            return [...(within(r.start) ? [{ day: r.start, what: 'begins', c: r }] : []), ...(within(r.end) ? [{ day: r.end, what: 'last day', c: r }] : []), ...r.steps.filter((x) => overlap(x.start, x.end, from, to)).map((x) => ({ day: x.start < from ? from : x.start, until: x.end, what: x.what, step: true, c: r }))];
          }).sort((x, y) => x.day.localeCompare(y.day) || Number(Boolean(x.step)) - Number(Boolean(y.step)) || x.c.name.localeCompare(y.c.name));
          const during = s.found.map((c) => row(c, s.about.placeRef)).filter((r) => overlap(r.start, r.end, from, to)).sort((x, y) => x.start.localeCompare(y.start));
          return {
            tell: { place: s.about.place ?? 'everywhere', ...period({ from, to }), campaignsOnInThisTime: during.length, begin: items.filter((x) => x.what === 'begins').length, end: items.filter((x) => x.what === 'last day').length, days: items.slice(0, 16).map((x) => ({ on: longDay(x.day), what: x.what, ...(x.until && x.until !== x.day ? { until: longDay(x.until) } : {}), campaign: x.c.name })), ...(items.length > 16 ? { shown: 16, inAll: items.length } : {}), ...(during.length && !items.length ? { note: 'Nothing begins or ends in this time, but these campaigns run through it', campaigns: during.slice(0, 6).map((r) => r.name) } : {}), ...fresh() },
            view: { kind: 'campaigns', title: s.about.place ?? 'Everywhere', total: during.length, rows: during.slice(0, 60), agenda: items.slice(0, 60).map(({ c, ...x }) => ({ ...x, id: c.id, name: c.name })), filter: filter({ from, to }, s.about) },
          };
        },
        // Which districts have nobody on given days, for a team that can choose where to go.
        async free_places(input) {
          const p = findPlace(input.place ?? '');
          if (p.problem) return { tell: p };
          if (!isDay(input.from) || !isDay(input.to) || input.to < input.from || daysBetween(input.from, input.to) > 366) return { tell: { problem: 'A real start and end date are needed, at most a year apart' } };
          const kind = input.type ? knownType(input.type) : null;
          const known = new Map(all.flatMap((c) => c.areas).filter((a) => p.everywhere || inPlace(a, p.place)).map((a) => [a.placeKey, { district: a.district, region: a.region }]));
          let whole = false;
          const code = p.place && p.place.kind !== 'district' ? all.flatMap((c) => c.areas).find((a) => a.code && !a.code.includes('|') && inPlace(a, p.place))?.code.split('/') : null;
          if (code && service?.districtsOf) try {
            for (const a of await service.districtsOf(code.slice(0, p.place.kind === 'country' ? 1 : -1).join('/'))) { whole = true; const key = placeKey(a); if (!known.has(key)) known.set(key, { district: a.district, region: a.region }); }
          } catch { whole = false; }
          const there = new Map();
          for (const c of all) for (const a of c.areas) if (known.has(a.placeKey) && overlap(a.start, a.end, addDays(input.from, kind?.is(c) ? -CLOSE_DAYS : 0), addDays(input.to, kind?.is(c) ? CLOSE_DAYS : 0))) there.set(a.placeKey, [...(there.get(a.placeKey) ?? []), c]);
          const list = [...known].map(([key, d]) => ({ ...d, campaigns: unique((there.get(key) ?? []).map((c) => c.id)) })).sort((x, y) => x.campaigns.length - y.campaigns.length || x.district.localeCompare(y.district));
          const free = list.filter((d) => !d.campaigns.length);
          const taken = list.filter((d) => d.campaigns.length);
          const label = p.place?.label ?? 'everywhere';
          const rows = unique(taken.flatMap((d) => d.campaigns)).map((id) => row(byId.get(id), p.place)).sort((x, y) => x.start.localeCompare(y.start));
          return {
            tell: { place: label, ...period(input), ...(kind ? { type: kind.name } : {}), districtsLookedAt: list.length, freeDistricts: free.length, free: free.slice(0, 15).map((d) => d.district), ...(free.length > 15 ? { shown: 15 } : {}), taken: taken.slice(0, 10).map((d) => ({ district: d.district, campaigns: d.campaigns.slice(0, 3).map((id) => byId.get(id).name) })), meaning: `Free means no campaign on those days in this calendar${kind ? `, and none of the same type within ${CLOSE_DAYS} days` : ''}. ${whole ? 'All districts of the calendar’s area list were looked at' : 'Only districts that have some campaign in this calendar were looked at. Say so'}`, ...fresh() },
            view: { kind: 'campaigns', title: label, total: rows.length, rows: rows.slice(0, 60), places: { free: free.map((d) => d.district), taken: taken.map((d) => ({ district: d.district, campaigns: d.campaigns.length })) }, filter: { place: p.place?.label ?? null, type: kind?.name ?? null, from: input.from, to: input.to } },
          };
        },
        // The numbers an overlap is found with. A country can have its own.
        async overlap_rules(input) {
          if (!service?.settings) return { tell: { problem: 'The rules of this calendar cannot be read here' } };
          const p = findPlace(input.place ?? '');
          if (p.problem) return { tell: p };
          const key = p.place ? all.filter((c) => c.areas.some((a) => inPlace(a, p.place))).map((c) => extra(c).country).find(Boolean) ?? null : null;
          const r = await service.settings(key ?? 'default');
          if (!r) return { tell: { problem: 'The rules could not be read just now' } };
          return { tell: { country: key ? p.place.label : 'the rules for every country without its own', overlapFromScore: r.flagFromPct, strongFromScore: r.strongFromPct, mostDaysApart: r.windowDays, pointsForSamePlaces: r.placeWeight, pointsForSameDays: r.datesWeight, pointsForSameType: r.typeWeight, placesAreComparedBy: String(r.checkBoundaryType ?? '').toLowerCase(), aPlaceIsCrowdedFrom: `${r.busyAreaCampaigns} campaigns in one month`, neverCompared: ['rounds of the same series that share no day', 'two campaigns with confirmed dates that share no day'] } };
        },
        // A file for one campaign, or a link that keeps a whole place up to date in the person's own calendar.
        calendar_file(input) {
          if (!fileUrl) return { tell: { problem: 'Calendar files are not offered here. The calendar page may have them' } };
          if (input.name) {
            const one = findCampaign(input.name);
            if (one.problem) return { tell: one };
            if (!one.c.ref) return { tell: { problem: 'There is no calendar file for this campaign' } };
            return { tell: { ready: one.c.name, what: 'a file with this one campaign. The button is shown under your answer', updatesByItself: false }, links: [{ text: `Add ${one.c.name} to my calendar`, url: `${fileUrl}/v1/calendar/campaign/${encodeURIComponent(one.c.ref)}.ics` }], view: { kind: 'campaigns', title: one.c.name, total: 1, rows: [row(one.c)], filter: null } };
          }
          const p = findPlace(input.place ?? '');
          if (p.problem) return { tell: p };
          // Only some campaigns of a place, or one kind everywhere: the newer calendar has a link for any choice of filters.
          if (input.type || input.organisation) {
            const s = select({ place: input.place, type: input.type, organisation: input.organisation });
            if (s.problem) return { tell: s };
            if (!service?.hasFilteredFile?.()) return { tell: { problem: 'This calendar has a link for a whole place or a file for one campaign, not for one kind of campaign. Offer the place' } };
            const query = new URLSearchParams();
            const spot = p.place && s.found.flatMap((c) => c.areas).find((a) => a.code && inPlace(a, p.place))?.code;
            if (p.place && !spot) return { tell: { problem: `There is no calendar link for ${p.place.label}` } };
            if (spot) query.set('area', spot.includes('|') ? spot.split('|')[2] : spot.split('/').slice(0, p.place.kind === 'country' ? 1 : p.place.kind === 'region' ? -1 : undefined).join('/'));
            if (spot?.includes('|') && p.place.kind !== 'district') return { tell: { problem: `There is no calendar link for ${p.place.label}. Ask for one district` } };
            if (input.type) for (const code of unique(s.found.map((c) => c.type))) query.append('projectTypes', code);
            if (input.organisation) for (const name of unique(s.found.map((c) => c.organisation).filter(Boolean))) query.append('organisations', name);
            const what = [s.about.type, input.organisation, p.place?.name].filter(Boolean).join(', ');
            return { tell: { ready: what, what: 'a link for these campaigns only. The button is shown under your answer', campaignsInItNow: s.found.length, updatesByItself: true }, links: [{ text: `Follow ${what} in my calendar`, url: `${fileUrl}/v1/calendar/campaigns.ics?${query}` }] };
          }
          if (p.everywhere) return { tell: { problem: 'A place or a campaign is needed' } };
          const code = all.flatMap((c) => c.areas).find((a) => a.code && inPlace(a, p.place))?.code;
          const parts = code && !code.includes('|') ? code.split('/') : null;
          const area = !code ? null : p.place.kind === 'district' ? code.split('|')[2] : !parts ? null : (p.place.kind === 'country' ? parts.slice(0, 1) : parts.slice(0, -1)).join('/');
          if (!area) return { tell: { problem: `There is no calendar link for ${p.place.label}. Ask for one district` } };
          return { tell: { ready: p.place.label, what: 'a link for this place. Opened in Google Calendar, Outlook or a phone calendar it shows every campaign there and keeps itself up to date. The button is shown under your answer', updatesByItself: true }, links: [{ text: `Follow ${p.place.name} in my calendar`, url: `${fileUrl}/v1/calendar/area.ics?area=${encodeURIComponent(area)}` }] };
        },
        search_help(input) { return { tell: { entries: help.search(input.query) } }; },
      },
    };
  };
}

const place = { type: 'string', description: 'A district, region or country as the person wrote it. Leave out for everywhere.' };
const type = { type: 'string', description: 'A kind of campaign as the person wrote it, such as polio, SMC or bednets.' };
const from = { type: 'string', description: 'First day of the period, YYYY-MM-DD.' };
const to = { type: 'string', description: 'Last day of the period, YYYY-MM-DD.' };
const make = (name, description, properties = {}, required = []) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } });
export const TOOL_LIST = [
  make('calendar_overview', 'What the calendar holds in all: how many campaigns, countries, regions, busiest districts, types and sources. Use it for real place names when you must ask where.'),
  make('find_campaigns', 'Campaigns by place, type, period, organisation or source, or status, with ready counts by status, type, source, region, district and month. For how many, which, where, who, what is running, what is coming.', { place, type, from, to, organisation: { type: 'string', description: 'The organisation that runs it or the platform it comes from, such as HCM.' }, when: { type: 'string', enum: ['running', 'upcoming', 'finished', 'any'], description: 'By today. Leave out for any.' }, words: { type: 'string', description: 'Words to look for in names, tags, organisations and steps, such as global fund. Not for places or types.' }, dates: { type: 'string', enum: ['planned', 'confirmed'], description: 'planned: dates not final yet. confirmed: dates are fixed.' } }),
  make('find_clashes', 'Overlaps (people also say clashes): pairs of campaigns in the same place on the same days or close together, with the calendar’s score out of 100, how strong it is, the reason, which one is easier to move, and whether the teams have decided. From today on unless from is given.', { place, type, from, to, organisation: { type: 'string', description: 'Only overlaps of this organisation’s campaigns.' }, decision: { type: 'string', enum: ['waiting', 'decided', 'over', 'any'], description: 'waiting: nobody has settled it yet. Leave out for any. over: those that are gone, and how they ended.' } }),
  make('check_dates', 'Whether dates someone is planning overlap with other campaigns in a place, how strongly, and the nearest free dates before and after. Give the kind of campaign whenever it was said: the calendar’s own check needs it.', { place, from, to, type }, ['place', 'from', 'to']),
  make('find_free_days', 'Stretches with no campaign in a place, when the person has no dates yet: when is it free, when can we go. Without a period it looks at the next 90 days. Give the kind of campaign whenever it was said.', { place, type, days: { type: 'string', description: 'How many days in a row are needed, as a number, such as 5.' }, from, to }, ['place', 'days']),
  make('overlap_details', 'Everything about one overlap, or about one campaign’s overlaps: how the score came together, how much of each campaign is affected, whose dates are not final, what the teams can still do and what happened so far. With two names it also says why they are not an overlap. For why, explain, compare.', { first: { type: 'string', description: 'Name or number of one campaign.' }, second: { type: 'string', description: 'Name or number of the other campaign, when two were named.' } }, ['first']),
  make('organisations', 'Which organisations are on the calendar: how many campaigns each has, of which types, where, what comes next, how many overlaps wait for them and when they last changed something. For who works where, who else is there.', { place, type, from, to }),
  make('whats_on', 'Day by day: which campaigns begin and end, and what happens inside them (such as house-to-house visits). For this week, tomorrow, an agenda. Seven days from today unless a period is given.', { place, type, from, to, organisation: { type: 'string', description: 'Only this organisation’s campaigns.' } }),
  make('free_places', 'Which districts have no campaign on given days, for a team that can choose where to go.', { place, from, to, type }, ['from', 'to']),
  make('overlap_rules', 'The numbers the calendar finds overlaps with: from which score, how many days apart, how many points for place, days and type. A country can have its own.', { place }),
  make('what_changed', 'Campaigns added, moved to other dates or removed since a day. Without a day it is the last 7 days.', { place, type, since: { type: 'string', description: 'First day to look from, YYYY-MM-DD.' } }),
  make('busy_places', 'Where and in which months most campaigns come together, from today for half a year unless a period is given. For which district is busiest, which month is crowded.', { place, type, from, to }),
  make('campaign_history', 'What happened to one campaign: when it was added, which dates were moved, and what became of its overlaps.', { name: { type: 'string', description: 'The name or number of the campaign.' } }, ['name']),
  make('calendar_file', 'A button that puts campaigns into the person’s own calendar (Google, Outlook, phone): give a place to follow everything there, a type or organisation to follow only those, or a name for one campaign.', { place, type, organisation: { type: 'string', description: 'Only this organisation’s campaigns.' }, name: { type: 'string', description: 'The name of one campaign.' } }),
  make('campaign_details', 'One campaign by its name or number: its districts with their own dates, whether the dates are final, what happens in it step by step, its rounds or series, tags, a button to its plan, when it was last changed, its source and what it overlaps with.', { name: { type: 'string', description: 'The name or number of the campaign.' } }, ['name']),
  make('search_help', 'How this calendar works: adding campaigns, HCM, clashes, sign-in, getting campaigns in your own calendar, and what the assistant can and cannot do.', { query: { type: 'string', description: 'A few key words in English.' } }, ['query']),
];
