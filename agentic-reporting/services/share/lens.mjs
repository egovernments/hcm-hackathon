// The only way numbers get in: the data service. Also narrows a report to an area, campaign and period.
import { INTERNAL_PART, TYPED, can, wordsForPartners, hidesFixed, isSensitive, mustHaveData, smallestCount, trimForPolicy, LEVELS, Refusal, headersFor, howFor, hiddenFrom, lostWords, placeLabel, setPartnerSafe, setOfferedLabels, trimForPartners } from "./policy.mjs";
import { applyRange } from "../../app/catalogue/ranges.mjs";
import { fixedNow, isCatalogue, lastWhole, shut, stopFor } from "../../app/catalogue/settings.mjs";
import { coverage, withoutDays } from "./ranges.mjs";
import { MOST, areaFilters, down, makePlaces, placesCut, refused, unread } from "./places.mjs";

/** Refuses a campaign nobody knows: without a limit to it, the figures would quietly be about all of them. An empty name, or a template's blank that isn't filled in yet, names none. */
export function mustKnowCampaign(name, camp) {
  if (name && !camp && !isBlank(name)) throw new Refusal(422, "CAMPAIGN", `"${name}" is not a campaign in the data, so there are no figures to show. Choose a campaign from the list.`);
}
const isBlank = (name) => name === "{{campaign}}";

/** The same filter written with its fields in another order is still the same filter. */
const filterKey = (f) => JSON.stringify([f.dimension, f.op ?? "eq", f.value]);
const once = (list) => [...new Map(list.map((f) => [filterKey(f), f])).values()];

const PER = { state: ["state"], lga: ["lga"], ward: ["ward"], facility: ["facility"], community: ["community"] };
const conditionQuery = (c, dimension) => dimension ? { kind: "breakdown", dimension, measure: c.measure, limit: MOST, sortBy: "group", sort: "asc" } : { kind: "value", measure: c.measure };
const conditionSections = (c) => (c.per === "all" ? [null] : [PER[c.per][0]]).map((d) => ({ title: "Condition", query: conditionQuery(c, d) }));

/**
 * The numbers, always asked for by somebody. `as(person)` gives everything below for that person only, with their own kept answers:
 * the protected data service answers each person differently, so nothing is shared between two people, and without a person nothing is asked.
 * There is one place to ask, and it always hears who is asking: a token, a signed ticket (scheduled runs) or a demo role. Someone we can ask for
 * in none of these ways gets no numbers here at all; they get a link instead.
 */
export function makeLens({ base = process.env.SHARE_DATA_URL ?? process.env.DATA_URL ?? "http://127.0.0.1:8535", pack = "campaign", now = fixedNow(new URL("../../app/lenspack.yaml", import.meta.url), undefined, stopFor("The sharing service")), cataloguePath, fetch: f = fetch, waitForRules = 2000, keepAnswers = 60000 } = {}) {
  let read = null; const book = lastWhole(cataloguePath, { first: { measures: [], entities: [], reports: [] }, good: isCatalogue, whileBroken: shut }); // never read yet: the pack's own labels do
  /** The catalogue file: plain words, ready-made reports and which measures are safe for partners. Holds no numbers. */
  function catalogue() {
    const next = book(); if (next !== read) { read = next; setPartnerSafe(book.whole() ? read : { ...read, reports: [] }); } // broken: no title or sentence of ours counts as fit for partners either
    return read;
  }
  /** While the catalogue can't be read, nobody can say what is open to partners, so nothing is. */
  const openToPartners = () => { catalogue(); return book.whole(); };
  const closed = () => Object.assign(new Refusal(503, "PARTNERS_CLOSED", "Partner versions can't be opened, made or sent just now. The report is safe. Try again in a few minutes."), { transient: true, why: "the catalogue is missing or broken" });
  const kept = new Map();
  /** Do figures for this reader come from the partners' own address? Only those who may share with partners ask there (the access policy says who); a partner's own sign-in gets the same answers anyway. */
  const asPartner = (who, spec) => spec?.audience === "partner" && can(who, "share.partner");
  /** `partner`: for a partner version, whoever reads it. Those who may share with partners then ask at the partners' own address, so a version made by them says no more than a partner may see. */
  function as(who, { partner = false } = {}) {
    if (!who?.role) throw new Error("numbers are only read for somebody");
    if ((partner || who.role === "partner") && !openToPartners()) throw closed();
    const how = howFor(who); if (how === null) throw new Refusal(403, "AWAY", "Their figures are only read when they sign in themselves.");
    const from = partner && who.role !== "partner" ? `${pack}_partner` : pack, key = JSON.stringify([from, how, who.id, who.role, who.area, who.campaigns ?? null]);
    let x = kept.get(key); kept.delete(key);
    if (!x) { const d = door({ base, pack: from, headers: () => headersFor(d.who), acting: how === "ticket", forPartner: who.role === "partner" }); x = d; }
    x.who = who; kept.set(key, x); if (kept.size > 200) kept.delete(kept.keys().next().value);
    return x.lens;
  }
  // How much we ask the data service, by minute, for the last hour. Shown in /health.
  const minutes = new Map(), count = (n) => { const m = Math.floor(Date.now() / 60000), x = minutes.get(m) ?? { requests: 0, questions: 0 }; x.requests++; x.questions += n; minutes.set(m, x); for (const k of minutes.keys()) if (k < m - 60) minutes.delete(k); };
  const asked = () => { const m = Math.floor(Date.now() / 60000), sum = (from) => [...minutes].filter(([k]) => k > m - from).reduce((a, [, x]) => ({ requests: a.requests + x.requests, questions: a.questions + x.questions }), { requests: 0, questions: 0 }); return { last10Minutes: sum(10), lastHour: sum(60) }; };
  return { as, asPartner, catalogue, openToPartners, closed, now, conditionSections, asked };

  function door({ base, pack, headers, acting, forPartner = false }) {
  const self = {};
  async function call(path, init = {}) {
    for (let i = 0; ; i++) {
      let r; count(init.method === "POST" ? Object.keys(JSON.parse(init.body).queries).length : 1);
      try { r = await f(`${base}/api/${pack}${path}`, { ...init, headers: { "x-app": "share", ...headers(), ...init.headers }, signal: AbortSignal.timeout(20000) }); } catch (e) { if (i < 1) continue; throw down(e.message); }
      // 503 for about 15 seconds after the access rules change: wait for the new rules, never ask anywhere else.
      if (r.status === 503 && i < 8) { await new Promise((ok) => setTimeout(ok, waitForRules)); continue; }
      if (r.status === 429 || r.status >= 500) { if (i < (r.status === 429 ? 25 : 2)) { await new Promise((ok) => setTimeout(ok, 120 + Math.random() * 60 * (i + 1))); continue; } throw down(`HTTP ${r.status}`); }
      if (acting && [401, 403].includes(r.status)) { // never another way in when a ticket is refused
        const { code } = await r.json().catch(() => ({}));
        if (code === "NOBODY") throw new Refusal(403, "NOBODY", "They can't sign in any more.");
        throw down(code === "RIGHTS_CHANGED" ? "this person's rights have just changed" : `the ticket was refused: ${code ?? r.status}`);
      }
      if (r.status === 401) throw new Refusal(401, "SIGN_IN_AGAIN", "The data service doesn't accept this sign-in any more. Sign in again.");
      if (r.status === 404 && pack.endsWith("_partner")) throw new Refusal(403, "NO_PARTNER_FIGURES", "The figures of a partner version are open to national and state officers and to the partners themselves."); // never asked for anywhere else
      if (r.status === 403) throw new Refusal(403, "NO_DATA", (await r.json().catch(() => ({}))).error ?? "The data service shows this person nothing.");
      return r;
    }
  }
  const answers = new Map();
  /** Several questions in one request. */
  async function ask(queries, at = now) {
    const out = {}, name = (k) => `${at}|${JSON.stringify(queries[k])}`, keys = []; // the same question isn't asked twice within a minute
    for (const k of Object.keys(queries)) { const h = answers.get(name(k)); if (h && Date.now() - h.at < keepAnswers) out[k] = h.r; else keys.push(k); }
    for (let i = 0; i < keys.length; i += 10) {
      const r = await call("/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: at, queries: Object.fromEntries(keys.slice(i, i + 10).map((k) => [k, queries[k]])) }) });
      if (!r.ok) throw new Error(`the data service answered ${r.status}`);
      for (const [k, x] of Object.entries((await r.json()).results)) { out[k] = x; if (x?.ok && keepAnswers) answers.set(name(k), { at: Date.now(), r: x }); }
      while (answers.size > 400) answers.delete(answers.keys().next().value);
    }
    return out;
  }
  let info, infoAt = 0, offered = "";
  async function meta() {
    const cat = catalogue();
    if (info && Date.now() - infoAt < 60000) return info;
    const r = await call(""); if (!r.ok) throw down(`HTTP ${r.status}`);
    const j = await r.json(), plain = new Map(cat.measures.map((m) => [m.key, m]));
    const measures = new Map(j.catalogue.measures.map((m) => [m.key, { ...m, label: plain.get(m.key)?.label ?? m.label, plain: plain.get(m.key)?.plain ?? m.hint ?? "", good: plain.get(m.key)?.goodDirection ?? "none" }]));
    const now_ = JSON.stringify(j.catalogue); if (now_ !== offered) { fitCache.clear(); offered = now_; } // what can be asked changes only with what is offered
    info = { measures, dimensions: new Map(j.catalogue.dimensions.map((d) => [d.key, d])), catalogue: cat, forPartners: forPartner || [pack, j.pack, j.catalogue.pack].some((n) => /_partners?$/.test(n ?? "")) };
    infoAt = Date.now(); setOfferedLabels(info.measures, info.dimensions);
    return info;
  }

  const fitCache = new Map();
  /** Does the data service accept this query, from this person? */
  async function fits(query) {
    // Which place or which days it is about makes no difference, so one answer does for all of them.
    const key = JSON.stringify({ ...query, ...(query.time && { time: Object.keys(query.time).sort().join() }), ...(query.filters && { filters: query.filters.map((f) => LEVELS.includes(f.dimension) ? [f.dimension, f.op ?? "eq"] : f) }) });
    if (!fitCache.has(key)) fitCache.set(key, (await (await call(`/explain?q=${encodeURIComponent(JSON.stringify(query))}`)).json()).ok === true);
    return fitCache.get(key);
  }
  /** Rows as lists: group, split if any, each measure, then the number of records. */
  async function run(query) {
    const { run: r } = await ask({ run: query });
    if (!r?.ok) throw refused(r);
    if (r.data.truncated) throw new Refusal(422, "QUERY", "The data service cut a part of this report short.");
    return { rows: asLists(query, r.data.rows) };
  }
  function asLists(query, rows) {
    const more = query.measures ?? [], cell = (v) => v ?? "";
    return rows.map((x) => [...(query.kind === "value" ? [] : [cell(x.group)]), ...(query.by ? [cell(x.series)] : []), cell(x.value), ...more.map((m) => cell(x.values?.[m])), cell(x.count)]);
  }
  /** Tries each option (a filter, or several that go together) until the data service accepts one. */
  async function withFilter(query, options) {
    const had = new Set((query.filters ?? []).map((f) => filterKey(f)));
    for (const o of options) {
      const more = [o].flat().filter((f) => !had.has(filterKey(f)));
      if (!more.length) return query; // already there
      const q = { ...query, filters: [...(query.filters ?? []), ...more] };
      if (q.filters.length <= 20 && await fits(q)) return q;
    }
    return null;
  }
  const inArea = (q, path) => withFilter(q, [areaFilters(path)]);

  /** Only a plain 0 as the last figure of a row says that nothing is there. Without it we don't know, and a partner is told "Not shown to partners". */
  const noneThere = (r) => r.length > 1 && r.at(-1) !== "" && Number(r.at(-1)) === 0;
  /** One number for a whole population, with the records behind it. */
  async function value(query) {
    const q = await withRecords({ kind: "value", measure: query.measure, ...(query.time && { time: query.time }), ...(query.filters && { filters: query.filters }) });
    const r = (await run(q)).rows[0] ?? [];
    const records = recordsIn(q, r); // no records is "nothing recorded", never a reassuring 0
    // Partners' totals: an empty figure over places that do have rows is not shown to partners. That is not "no records".
    if (partnerPack() && !noneThere(r) && ((r[0] ?? "") === "" || (q.measures && r.at(-2) === ""))) return { value: (r[0] ?? "") === "" ? null : Number(r[0]), records: q.measures && (r.at(-2) ?? "") === "" ? null : records, ...((r[0] ?? "") === "" && { keptBack: true }) };
    return { value: !records || r[0] === undefined || r[0] === "" ? null : Number(r[0]), records };
  }
  // On the plan-and-result table a row is a place and a day, so ask for its visit records to know how many visits a rate rests on.
  async function withRecords(q) {
    const { measures } = await meta(), mine = measures.get(q.measure), rec = measures.get("records");
    return rec && mine && q.measure !== "records" && mine.entity === rec.entity ? { ...q, measures: ["records"] } : q;
  }
  const partnerPack = () => info?.forPartners ?? forPartner; // a partner's sign-in or the partners' own address is enough: an unknown or renamed list never makes their answers ours
  const recordsIn = (q, row) => Number((q.measures ? row.at(-2) : row.at(-1)) || 0);

  /** Refusals, referrals and deaths in this query with any count from 1 to 9. The whole column goes. */
  async function smallCounts(q, tenant, limit) {
    const asked = [...new Set([q.measure, ...(q.measures ?? []), ...(q.compute?.steps ?? []).map((s) => s.to)].filter((m) => typeof m === "string"))];
    const keys = asked.filter((m) => isSensitive(m, tenant));
    if (!keys.length) return [];
    if (q.compare) return keys; // the earlier period is not checked, so it is not shown
    const { measures: info } = await meta(), small = [];
    for (const m of keys) {
      const { rows } = await run({ kind: q.kind, measure: m, ...(q.dimension && { dimension: q.dimension }), ...(q.by && { by: q.by }), ...(q.grain && { grain: q.grain }), ...(q.kind === "breakdown" && { limit: 500 }), ...(q.time && { time: q.time }), ...(q.filters && { filters: q.filters }) });
      const count = (r) => Number(r.at(-2) || 0) * (info.get(m)?.format === "percent" ? Number(r.at(-1) || 0) : 1);
      if (rows.some((r) => count(r) > 0 && Math.round(count(r)) < limit)) small.push(m);
    }
    return small;
  }

  /**
   * Builds an area, campaign and period into every query, so the result is right wherever it is run.
   * reach: a hard limit; a part that cannot be limited is left out. fill: a choice; a part that cannot follow it is left out too, and named.
   */
  async function scope(spec, { reach = "*", fill = {}, campaigns = [], who = null } = {}) {
    const notes = [];
    const viewers = [who].flat().filter(Boolean);
    viewers.forEach(mustHaveData);
    await meta(); // so partner-safe marks are current
    const catalogued = new Set(info.catalogue.measures.map((m) => m.key));
    const base = structuredClone(spec);
    const camp = campaigns.find((c) => [c.id, c.label].includes(fill.campaign || base.campaign));
    mustKnowCampaign(fill.campaign || base.campaign, camp);
    if (!camp && isBlank(base.campaign)) notes.push("No campaign is chosen yet, so figures cover every campaign unless a part says otherwise.");
    if (camp?.notYours) throw new Refusal(403, "OTHER_CAMPAIGN", `${camp.label} is not in ${viewers.length > 1 ? "both people's sign-in" : "your sign-in"}.`);
    if (camp?.ended) throw new Refusal(403, "CAMPAIGN_ENDED", `${camp.label} has ended, and access ends with the campaign in this demo.`);
    const running = campaigns.filter((c) => !c.ended).map((c) => c.id);
    if (campaigns.length && !running.length) throw new Refusal(403, "CAMPAIGN_ENDED", "Every campaign has ended, and access ends with the campaign in this demo.");
    const only = camp ? { op: "eq", value: camp.id } : running.length < campaigns.length ? { op: "in", value: running } : null;
    // Limits this service adds itself do not count against the role when a narrowed report comes back to be exported.
    const ours = new Set([...(reach === "*" ? [] : areaFilters(reach)), ...(only ? ["campaign", "area_campaign"].map((dimension) => ({ dimension, ...only })) : [])].map((f) => filterKey(f)));
    const theirs = (list) => (list ?? []).filter((f) => !ours.has(filterKey(f)));
    const sections = [];
    const rules = [...viewers, ...(base.audience === "partner" ? [{ role: "partner", tenant: viewers[0]?.tenant }] : [])]; // whoever opens it, a partner version stays partner-safe
    const tenant = viewers[0]?.tenant, limit = smallestCount(tenant);
    const forPartner = rules.some((w) => w.role === "partner");
    const covers = forPartner ? coverage(spec, { periods: info.catalogue.periods, campaign: camp?.id ?? base.campaign, asked: fill.period }) : null;
    if (forPartner) { const w = wordsForPartners(base), d = withoutDays(w.spec); for (const k of Object.keys(base)) delete base[k]; Object.assign(base, d.spec); if (w.left) notes.push(INTERNAL_PART); if (w.typed) notes.push(TYPED); if (d.dated || fill.period) notes.push(`Figures in a partner version cover the ${covers.text}, not single days.`); }
    for (const whole of base.sections) {
      if (camp && whole.campaignTypes?.length && !whole.campaignTypes.includes(camp.type)) continue; // a bed-net part in an SMC report
      const { section: t, lost } = forPartner ? trimForPartners(whole, tenant) : { section: whole, lost: [] };
      if (lost.length) notes.push(lostWords(t.title, lost));
      let s = t;
      const cut = [];
      for (const w of viewers) { const t = trimForPolicy(w, s, (k) => info.dimensions.has(k)); cut.push(...t.lost); s = t.section; }
      // Fixed figures can't be narrowed, so it is the whole part or nothing.
      const fixed = rules.map((w) => hidesFixed(w, s)).find(Boolean);
      if (fixed) { notes.push(`"${s.title}" is left out: ${fixed}.`); continue; }
      if (!s.query?.kind) { sections.push(s); continue; }
      const hidden = rules.map((w) => hiddenFrom(w, { ...s, query: { ...s.query, filters: theirs(s.query.filters) } }, base.filters)).find(Boolean);
      if (hidden) { notes.push(`"${s.title}" is hidden ${base.audience === "partner" ? "in a partner version" : "for your role"}: ${hidden}.`); continue; }
      if (cut.length) notes.push(`"${s.title}" leaves out ${cut.join(", ")}: hidden for your role.`);
      const unknown = [s.query.measure, ...(s.query.measures ?? [])].filter((m) => typeof m === "string" && !info.measures.has(m) && catalogued.has(m));
      if (unknown.length) { notes.push(`"${s.title}" is hidden ${forPartner ? "in a partner version" : "for your role"}: the data service doesn't open ${unknown.join(", ")}.`); continue; }
      let q = s.query; const out = (why) => { notes.push(`"${s.title}" is left out: ${why}.`); q = null; };
      if (q.kind === "points" && !(await fits(q))) { const { r } = await ask({ r: q }); out(r?.code === "POSITIONS_CLOSED" && r.error ? r.error.replace(/[.\s]+$/, "") : "the places of homes and visits are closed to everyone"); }
      // Usually every limit fits, so ask about all of them at once; one by one only to find out which doesn't.
      const have = new Set((q?.filters ?? []).map(filterKey)), all = [...(base.filters ?? []), ...(only ? [{ dimension: "campaign", ...only }] : []), ...(fill.area && fill.area !== "*" ? areaFilters(fill.area) : []), ...(reach === "*" ? [] : areaFilters(reach))].filter((f) => !have.has(filterKey(f)) && have.add(filterKey(f)));
      if (q && all.length > 1) { const whole = { ...q, filters: [...(q.filters ?? []), ...all] }; if (whole.filters.length <= 20 && await fits(whole)) q = whole; } // then nothing is left to add below
      for (const flt of base.filters ?? []) if (q) q = (await withFilter(q, [flt])) ?? out(`it cannot be filtered by ${flt.dimension}`) ?? null;
      if (q && only) q = (await withFilter(q, ["campaign", "area_campaign"].map((dimension) => ({ dimension, ...only })))) ?? out("it cannot be limited to one campaign") ?? null;
      if (q && fill.area && fill.area !== "*") q = (await inArea(q, fill.area)) ?? out(`it cannot be limited to ${placeLabel(fill.area)}`) ?? null;
      if (q && reach !== "*") q = (await inArea(q, reach)) ?? out("hidden for this role, because it cannot be limited to one area") ?? null;
      if (q && fill.period && !forPartner) {
        const timed = { ...q, time: fill.period };
        if (await fits(timed)) q = timed; else notes.push(`"${s.title}" covers the whole campaign: its records have no dates.`);
      }
      if (q && who && forPartner) {
        const small = await smallCounts(q, tenant, limit), left = [q.measure, ...(q.measures ?? [])].filter((m) => !small.includes(m));
        if (small.length && (q.compute || !left.includes(q.measure))) out(`it has a count under ${limit}`);
        else if (small.length) { notes.push(`"${s.title}" leaves out ${small.join(", ")}: a count is under ${limit}.`); const { measures, ...rest } = q; q = { ...rest, ...(left.length > 1 && { measures: left.slice(1) }) }; }
      }
      if (q) sections.push({ ...s, query: q });
    }
    return { spec: { ...base, campaign: camp?.id ?? base.campaign, filters: [], sections }, notes, forPartner, covers, campaign: camp, limits: once([...(base.filters ?? []), ...(only ? [{ dimension: "campaign", ...only }] : []), ...(fill.area && fill.area !== "*" ? areaFilters(fill.area) : []), ...(reach === "*" ? [] : areaFilters(reach))]) };
  }

  const inDates = (q, range, campaign) => range && typeof campaign === "string" ? applyRange(q, catalogue().measures.find((m) => m.key === q.measure)?.overRange ?? "dates", range, catalogue().periods ?? [], campaign) : q;
  /** Places with a target and no records at all: an alert of their own, never "low". Throws when it can't be checked: an empty list always means that there are none. */
  async function silent(c, { reach, campaign, range, target }) {
    const filters = [...(campaign ? [{ dimension: "campaign", ...byCampaign(campaign) }] : []), ...(reach === "*" ? [] : areaFilters(reach))], dimension = c.per === "all" ? null : PER[c.per][0], base = { measure: target, measures: ["records"], filters };
    const q = inDates(dimension ? { kind: "breakdown", dimension, ...base, limit: MOST } : { kind: "value", ...base }, range, campaign), { r } = await ask({ r: q });
    if (!r?.ok) throw unread(r);
    return (dimension ? await everyRow(q, reach, r) : r.data.rows).filter((x) => x.value > 0 && !x.values?.records && !(x.values?.records === null && partnerPack()) && (!dimension || (x.group && x.group !== "(none)"))).map((x) => dimension ? { key: x.group, label: dimension === "ward" ? `${x.group} ward` : x.group } : { key: "all", label: placeLabel(reach) });
  }
  const MIN_RECORDS = 30;
  /** One campaign, or a list of the only ones someone may see. */
  const byCampaign = (c) => Array.isArray(c) ? { op: "in", value: c } : { op: "eq", value: c };
  /** Which areas meet the condition now. [{ key, label, value, records }] */
  async function check(c, { reach, campaign, range }) {
    let q = null;
    for (const d of c.per === "all" ? [null] : PER[c.per]) { const t = inDates(conditionQuery(c, d), range, campaign); if (await fits(t)) { q = t; break; } }
    if (!q) throw new Refusal(422, "CONDITION", "That measure cannot be looked at by that kind of area.");
    if (campaign) q = await withFilter(q, ["campaign", "area_campaign"].map((dimension) => ({ dimension, ...byCampaign(campaign) })));
    if (q && reach !== "*") q = await inArea(q, reach);
    if (!q) throw new Refusal(422, "CONDITION", "That measure cannot be limited to this campaign or area.");
    const met = (v) => v !== null && Number.isFinite(v) && (c.op === "below" ? v < c.value : v > c.value);
    const counts = (await meta()).measures.get(c.measure)?.format !== "percent";
    if (q.kind === "value") { const v = await value(q); return met(v.value) && (counts || v.records >= MIN_RECORDS) ? [{ key: "all", label: placeLabel(reach), ...v }] : []; }
    q = await withRecords(q);
    return asLists(q, await everyRow(q, reach, (await ask({ run: q })).run)).filter((r) => r[0] && r[0] !== "(none)")
      .map((r) => ({ key: r[0], label: c.per === "ward" ? `${r[0]} ward` : r[0], value: r[1] === "" ? null : Number(r[1]), records: recordsIn(q, r) }))
      .filter((h) => h.records > 0 && met(h.value) && (counts || h.records >= MIN_RECORDS));
  }

  let upTo = new Map();
  /** The newest day with a visit in this area. */
  async function dataUpTo(reach, campaign) {
    if (!(await meta()).measures.has("tasks")) return null; // a partner's totals have no days
    const key = `${reach}|${campaign ?? ""}`, hit = upTo.get(key);
    if (hit && Date.now() - hit.at < 60000) return hit.v;
    let q = { kind: "series", measure: "tasks", grain: "day" };
    if (campaign) q = (await withFilter(q, [{ dimension: "campaign", ...byCampaign(campaign) }])) ?? q;
    if (reach !== "*") q = (await inArea(q, reach)) ?? q;
    const v = (await run(q)).rows.map((r) => r[0].slice(0, 10)).sort().at(-1) ?? null;
    upTo.set(key, { at: Date.now(), v });
    return v;
  }
  const { everyRow, readPlaces } = makePlaces(ask);
  let places, placesAt = 0;
  /**
   * Every place this person may see as a path, from the data itself. Kept for ten minutes.
   * When a level can't be read in full, the list ends above it and `cut` says how many levels are whole. Whoever needs the first `levels` whole gets an error instead.
   */
  async function areas(levels = 0) {
    const list = places && Date.now() - placesAt < 600000 ? places : await readPlaces((await meta()).dimensions);
    if (list.cut === undefined && list !== places) { places = list; placesAt = Date.now(); } // a cut list is read again the next time
    if (list.cut < levels) throw Object.assign(new Refusal(502, "PLACES_CUT", `${placesCut(list.cut)} Try again in a minute.`), { transient: true });
    return list;
  }
  self.lens = { ask, meta, fits, run, value, scope, check, silent, dataUpTo, areas };
  return self;
  }
}
