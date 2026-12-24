// Schedules and sending. A run is claimed in the database before anything is sent, so two workers, a restart or a double
// click cannot send twice: one run per schedule and time, one message per run and person.
import { createHash } from "node:crypto";
import { newId, isDuplicate } from "./db.mjs";
import * as P from "./policy.mjs";
import { addDay, localDate, localTime, nextRun, nextRuns, toInstant, validZone, WEEKDAYS } from "./time.mjs";
import { current } from "./rules.mjs";
import { makeReading, targetOf, namesOf, noRecords, onTheClock } from "./reading.mjs";
import { NO_DAYS, applyRange, lastDays, rangeOf, rangeText, withRange, withoutDays } from "./ranges.mjs";
import * as M from "./message.mjs";
import { mustKnowCampaign } from "./lens.mjs";
import { mustAllow } from "./mail.mjs";
import { sheetRows } from "./sheets.mjs";
import { forFiles, mustHaveAsked } from "./wording.mjs";

const { Refusal } = P;
const MIN = 60000;
export const RETRY_AFTER = [1 * MIN, 5 * MIN, 15 * MIN]; // four tries in all, then it is a recorded failure
const WAIT_UNTIL = "22:00"; // with no records for its dates, a scheduled report is tried again every hour until then, on the same day
const LATE_LIMIT = 6 * 60 * MIN; // older than this after an outage: recorded as missed, not sent
export const FORMATS = { pdf: ["pdf", "application/pdf"], xlsx: ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], docx: ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], pptx: ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"], csv: ["csv", "text/csv"], superset: ["zip", "application/zip"], phone: ["png", "image/png"], message: ["txt", "text/plain"], checklist: ["pdf", "application/pdf"] };
/** CSV of a report with several parts comes as a zip, so the name follows what was really sent. */
export const fileName = (title, format, type) => `${title.normalize("NFKD").replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "report"}.${/zip/.test(type ?? "") && format === "csv" ? "zip" : FORMATS[format][0]}`;
/** For the file only: name the limits as report filters too, so the first page shows them. */
export function forFile(scoped, reach, who) {
  const asked = scoped.spec.sections.filter((s) => s.query?.kind).map((s) => s.query.filters ?? []), key = (f) => JSON.stringify([f.dimension, f.op ?? "eq", f.value]), had = new Set(scoped.limits.map(key));
  const shared = (asked[0] ?? []).filter((f) => !had.has(key(f)) && asked.every((l) => l.some((g) => key(g) === key(f)))), some = [...scoped.limits, ...shared].filter((f) => f.op === "in" && P.LEVELS.includes(f.dimension)).at(-1); // a limit that every part has is the report's own: "only these two districts"
  const lines = [scoped.spec.subtitle.replace(/\.$/, ""), some ? `Only ${namesOf(some.value)}` : reach === "*" ? "" : `Area: ${P.placeLabel(reach)}`, scoped.covers ? `Covers the ${scoped.covers.text}` : ""].filter(Boolean);
  // The words in a partner's version are settled here, so the file keeps them: page, message and file then say the same. A part with
  // its own figures never gets this far for a partner; should one ever, its mark keeps it out of the file as well.
  const sections = scoped.forPartner ? scoped.spec.sections.map((s) => s.data ? { ...s, internalOnly: true } : s.query?.kind ? { ...s, internalOnly: false } : s) : scoped.spec.sections;
  // Only those who may share with partners make files for them (the access policy says who). One of our own people who got a partner version has an internal file, with their own figures.
  const audience = scoped.spec.audience === "partner" && who && who.role !== "partner" && !P.can(who, "share.partner") ? "internal" : scoped.spec.audience;
  return forFiles({ ...scoped.spec, audience, sections, filters: [...scoped.limits, ...shared], subtitle: lines.reduce((a, x) => a ? `${a}${/[?!]$/.test(a) ? "" : "."} ${x}` : x, "") }, reach, Boolean(scoped.forPartner));
}
const CHANNELS = ["email", "sms", "whatsapp"];
/** What each channel can carry. "link" is an email without a file: the link asks who is reading and shows only what they may see. */
/** Several files in one email: these formats, up to this size together and this many rows in Excel. */
export const TOGETHER = { formats: ["pdf", "docx", "xlsx", "link"], bytes: 10 * 2 ** 20, excelRows: 20000 };
export const WAYS = { email: [...Object.keys(FORMATS), "link"], whatsapp: ["message", "pdf"], sms: ["line"] };
const CALLED = { email: "Email", whatsapp: "WhatsApp", sms: "SMS" };
const transient = (message) => Object.assign(new Error(message), { transient: true });

export function makeEngine({ db, store, lens, mailer, render, words = null, signIn, clock = () => new Date(), link, log = console.log, retryFileAfter: cfgRetryFile = 1500, tickets = null, connected = ["email"], together = TOGETHER }) {
  const now = () => clock().toISOString();
  const campaigns = () => db.all("SELECT * FROM campaigns ORDER BY id").map((c) => {
    const cycles = JSON.parse(c.cycles), endsOn = cycles.map((x) => x.to).sort().at(-1) ?? null;
    return { ...c, cycles, endsOn, ended: P.accessEnds() && Boolean(endsOn) && localDate(clock(), c.timezone) > endsOn };
  });
  /** The campaigns as these people may use them: one that isn't in everybody's sign-in is closed. */
  const campaignsFor = (...who) => campaigns().map((c) => who.every((w) => P.worksOn(w, c.id)) ? c : { ...c, ended: true, notYours: true });
  /** What to limit a query to when no single campaign is chosen: null, or the list someone may see. */
  const onlyFor = (...who) => { const all = campaignsFor(...who); return all.some((c) => c.notYours) ? all.filter((c) => !c.ended).map((c) => c.id) : undefined; };
  const campaignOf = (spec) => campaigns().find((c) => [c.id, c.label].includes(spec.campaign));

  // ---- who
  const personFrom = (sender, key) => key.startsWith("mail:") ? P.outsider(mustAllow(key.slice(5)), sender.tenant) : key === sender.id ? sender : P.colleague(sender, key);
  const everyRole = (key) => `Every ${store.roleWord(key.slice(5))} you can serve`;
  /** "district-2" | "role:district" | "me" | an address | { person } | { role } | { email } -> stored keys */
  function cleanTo(me, to, channel, already = []) { // `already`: whoever a schedule goes to now may stay on it
    const list = Array.isArray(to) ? to : to === undefined ? [] : [to];
    if (!list.length || list.length > 50) throw new Refusal(422, "WHO", "Say who gets it (at most 50).");
    return [...new Set(list.map((t) => {
      const raw = typeof t === "string" ? t.trim() : t?.person ? String(t.person) : t?.role ? `role:${t.role}` : String(t?.email ?? "");
      if (raw === "me") return me.id;
      if (raw.startsWith("role:")) { if (!Object.hasOwn(P.roles(), raw.slice(5))) throw new Refusal(422, "UNKNOWN_ROLE", `No role called "${raw.slice(5)}".`); return raw; }
      const found = raw && P.colleague(me, raw), mayPick = (p) => already.includes(p.id) || store.knows(me, p); if (found && mayPick(found)) return found.id;
      if (channel === "email" && raw && !raw.includes("@")) { P.mustKnowPeople(me); throw P.nobodyCalled(raw); } // the same answer whether that person exists or not
      if (channel !== "email") throw new Refusal(422, "NO_NUMBERS", "Pick a demo person or role. This demo holds no phone numbers.");
      const address = mustAllow(raw);
      const theirs = address === me.email ? me : P.everyone(me.tenant).find((p) => p.email === address && mayPick(p));
      if (!theirs) { P.mustKnowPeople(me); P.outsider(address, me.tenant); }
      return theirs?.id ?? `mail:${address}`;
    }))];
  }
  /** Everyone this person's schedules of this report go to now: looking at one again must work, whoever is on it. */
  const onNow = (me, item) => db.all("SELECT recipients FROM schedules WHERE item_id = ? AND owner = ? AND deleted = 0", item?.id ?? "", me.id).flatMap((s) => JSON.parse(s.recipients));
  /** Stored keys -> people, checked against the sender's rights. For a role, people the sender cannot serve are skipped. */
  function readersFor(sender, keys, audience, opts) {
    const out = new Map(), skipped = [];
    for (const k of keys) {
      if (!k.startsWith("role:")) {
        const p = personFrom(sender, k);
        if (!p) { P.mustKnowPeople(sender); if (opts?.running) { skipped.push(store.who(k).label); continue; } throw new Refusal(422, "UNKNOWN_PERSON", "One of these people can't sign in any more. Take them off the list."); }
        try { P.mustReceive(sender, p, audience, opts); } catch (e) { if (!opts?.running || e.code !== "NOT_IN_DIRECTORY") throw e; skipped.push(p.label); continue; }
        out.set(p.id, p); continue; }
      let any = false;
      P.mustKnowPeople(sender);
      for (const p of P.peopleInRole(k.slice(5), sender.tenant)) {
        try { P.mustReceive(sender, p, audience, opts); out.set(p.id, p); any = true; } catch (e) { if (e.code !== "NO_SHARED_AREA") throw e; if (store.knows(sender, p)) skipped.push(p.label); }
      }
      if (!any) throw new Refusal(422, "NO_SHARED_AREA", "Nobody in that role covers an area you can see.");
    }
    return { readers: [...out.values()], skipped };
  }

  // ---- the main figures, as the report page shows them
  const reading = makeReading({ lens, clock, log, applyRange });
  /** The report's own area, if someone chose one: the page opens there when it is inside the reader's area. */
  const chosen = (spec) => {
    if (spec.filled?.area && spec.filled.area !== "*") return spec.filled.area;
    const at = (k) => (spec.filters ?? []).find((f) => f?.dimension === k && f.op === "eq")?.value, out = [];
    for (const k of ["state", "lga", "ward", "facility"]) { if (typeof at(k) !== "string") break; out.push(at(k)); }
    return out.join("|") || "*";
  };
  const datesOf = (spec, upTo, camp) => rangeOf(spec.audience === "partner" ? withoutDays(spec).spec : spec, upTo, lens.catalogue().periods, camp?.id);
  /** The dates of a sending: { from, to } as they are, or a number of last days up to the newest data. */
  const spanOf = (last, day) => last.from ? { from: last.from, to: last.to } : day ? lastDays(last, day) : null;
  const movingDates = (last, spec) => spec.audience === "partner" ? undefined : last; // "the last 3 days" means nothing where figures have no days
  const firstNumber = (spec) => spec.sections.find((s) => s.query?.kind === "value")?.query.measure;
  const mainMeasure = (spec) => firstNumber(spec) ?? spec.sections.find((s) => s.query?.kind)?.query.measure;
  /** What the report says about the target for this reader and place: for its own dates if it has them, otherwise as its page does. */
  const forPartners = (reader, spec) => reader.role === "partner" || lens.asPartner(reader, spec);
  const says = (reader, camp, area, spec, range, among) => range || among ? reading.dated(reader, camp, area, range, among, forPartners(reader, spec)) : reading.about(reader, camp, area, firstNumber(spec), forPartners(reader, spec));
  const dayUpTo = async (who, reach, camp) => P.howFor(who) === null ? null : lens.as(who).dataUpTo(reach, camp?.id ?? onlyFor(who)).catch(() => null);
  const isArea = (f) => P.LEVELS.includes(f?.dimension) && ["eq", "in"].includes(f.op ?? "eq"), list = (f) => [f.value].flat();
  /** The places a report is limited to, as paths; null when it covers whatever its reader may see. A limit counts when the whole report, or each of its parts, has it. */
  async function placesOf(spec, by) {
    if (spec.filled?.area && spec.filled.area !== "*") return [spec.filled.area];
    const asked = spec.sections.filter((s) => s.query?.kind).map((s) => s.query.filters ?? []), key = (f) => JSON.stringify([f.dimension, f.op ?? "eq", f.value]), all = [...(spec.filters ?? []), ...(asked[0] ?? []).filter((f) => asked.every((l) => l.some((g) => key(g) === key(f))))].filter(isArea);
    if (!all.length) return null;
    const deep = Math.max(...all.map((f) => P.LEVELS.indexOf(f.dimension))), one = P.LEVELS.slice(0, deep + 1).map((l) => all.find((f) => f.dimension === l && list(f).length === 1)?.value);
    if (one.every(Boolean)) return [one.map((v) => [v].flat()[0]).join("|")];
    const found = (await lens.as(by).areas(deep + 1)).map((a) => a.code).filter((c) => { const at = c.split("|"); return at.length === deep + 1 && all.every((f) => list(f).includes(at[P.LEVELS.indexOf(f.dimension)])); });
    return found.length ? found : null;
  }
  /** What a message to this reader is about: { root, about, among }. Refuses when the report isn't about any place of theirs. */
  async function topic(sender, reader, reach, spec) {
    const own = await placesOf(spec, sender), { root, about } = places(spec, reader, reach); if (!own) return { root, about, among: null, area: P.placeLabel(about) };
    const mine = [...new Set(own.map((c) => P.meet({ area: c }, { area: reach })).filter((c) => c !== undefined))];
    if (!mine.length) throw new Refusal(422, "NOT_IN_REPORT", `This report is about ${namesOf(own)}. ${P.placeLabel(reach)} is not part of it.`);
    return mine.length === 1 ? { root, about: mine[0], among: null, area: P.placeLabel(mine[0]) } : { root, about: reach, among: mine, area: namesOf(mine) };
  }
  /** Where the page opens for this reader, and where this message is about: they differ when the sender sees less than the reader. */
  function places(spec, reader, reach) {
    const own = chosen(spec), root = P.reaches(reader, own) ? own : reader.area, about = P.meet({ area: root }, { area: reach }) ?? reach;
    return { root, about };
  }
  const json = (v) => v ? JSON.stringify(v) : null, parse = (v) => v ? JSON.parse(v) : null;
  /** One person's own link. In the simulation it says who is reading; a signed-in person's sign-in says that, and nothing else may. */
  function linkFor(item, reader, place, version, campaign) {
    if (reader.outside) return null; // they have no way in
    const q = new URLSearchParams();
    if (campaign) q.set("campaign", campaign); // a ready report isn't about one campaign by itself
    if (version) q.set("v", version); // the version that was sent, whatever is saved later
    if (place) q.set("place", place.replaceAll("|", "/"));
    if (signIn.demo && reader.tenant === "demo" && !reader.signedIn) q.set("as", reader.id);
    return `${link(item.id, reader)}${q.size ? `?${q}` : ""}`;
  }
  /** Sharing inside the app sends no file or email, but the figures of that moment are kept the same way. */
  async function keepFigures(me, item, since) {
    const spec = store.view(me, item, { full: true }).spec, camp = campaignOf(spec); if (!camp || item.kind !== "report") return;
    const range = datesOf(spec, await dayUpTo(me, me.area, camp), camp), of = async (p) => { const t = p && await topic(me, p, p.area, spec).catch(() => null), f = t && (await says(p, camp, t.about, spec, range, t.among))?.figures; return json(f && { ...f, version: item.version }); };
    for (const m of db.all("SELECT id, to_key FROM messages WHERE item_id = ? AND channel = 'app' AND figures IS NULL AND at >= ?", item.id, since)) db.run("UPDATE messages SET figures = ? WHERE id = ?", await of(P.person(m.to_key)), m.id);
    db.run("UPDATE shares SET figures = ? WHERE item_id = ? AND channel = 'app' AND by = ? AND figures IS NULL AND at >= ?", await of(me), item.id, me.id, since);
  }

  /** A message to a partner carries the title partners may see: subject, text and page alike. */
  const titled = (reader, report) => reader.role === "partner" || report.spec.audience === "partner" ? { ...report, title: P.partnerTitle(report.spec) } : report;

  // ---- people we hold no sign-in or ticket for
  /** Their figures are read only when they sign in themselves, so a message to them has none, and no file. */
  const isAway = (p) => P.howFor(p) === null;
  const AWAY = "This email has no figures and no file. The link opens the report with what you may see.";
  const linksOnly = (sender, readers) => {
    const people = readers.filter((r) => r.id !== sender.id && isAway(r)).map((r) => ({ id: r.id, label: r.label })), k = people.length;
    return { count: k, people, text: k ? `${k === 1 ? `${people[0].label} gets` : `${k} people get`} a link, without figures or a file. ${k === 1 ? "They sign in" : "Each of them signs in"} to see the figures for their own area.` : null };
  };
  /** Which report, where and when, who sent it, and the way in. Nothing here was asked in the reader's name. */
  async function invite(sender, reader, item, { version, last } = {}) {
    const report = titled(reader, store.view(sender, item, { full: true, version })), reach = P.meet(sender, reader); if (reach === undefined) throw new Refusal(422, "NO_SHARED_AREA", "There is no area you both cover.");
    const camp = campaignOf(report.spec), { root, about } = places(report.spec, reader, reach), t = isAway(sender) ? { about, area: P.placeLabel(about) } : await topic(sender, reader, reach, report.spec);
    const day = isAway(sender) ? null : await dayUpTo(sender, reach, camp), moving = movingDates(last, report.spec), range = moving ? spanOf(moving, day) : datesOf(report.spec, day, camp);
    return { away: true, report, reach, area: t.area, scoped: { spec: report.spec, notes: [] }, facts: [], campaign: camp?.label ?? P.campaignNamed(reader, report.campaign), look: "", early: "", dates: range ? rangeText(range) : null, figures: null, place: t.about === root ? null : t.about, finding: `${sender.label} shared a report with you. Sign in to see the figures for your area.`, dataUpTo: null };
  }

  const ABOUT_TARGET = new Set(["target_achievement", "treatment_coverage", "treated", "target", "target_gap", "net_coverage", "nets_distributed", "target_nets", "records", "tasks", "success_rate"]);
  // ---- building one message
  /** Reads the report for this reader: the smaller of both areas, and this reader's rules. */
  async function prepare(sender, reader, item, { hits, none, condition, version, last, given } = {}) {
    const report = titled(reader, given ?? store.view(sender, item, { full: true, version }));
    const reach = P.meet(sender, reader);
    if (reach === undefined) throw new Refusal(422, "NO_SHARED_AREA", "There is no area you both cover.");
    // Two limits apply together: what both roles may see, and the area both cover.
    const camp0 = campaignOf(report.spec), only = onlyFor(sender, reader), { root, about, among, area } = await topic(sender, reader, reach, report.spec), upTo = await lens.as(sender).dataUpTo(reach, camp0?.id ?? only); // a partner's totals have no days, so the date comes from whoever sends them
    // "The last 3 days" is worked out now, from the last day with data; otherwise the report has its own dates, or none.
    const span = movingDates(last, report.spec) && spanOf(last, upTo); if (span) report.spec = withRange(report.spec, span, lens.catalogue(), camp0?.id);
    const range = datesOf(report.spec, upTo, camp0), today = localDate(clock(), camp0?.timezone ?? "Africa/Lagos");
    const arrived = await reading.arrived(sender, about, camp0, { among, range, only, today });
    if (arrived && camp0 && !arrived.ever && arrived.target === 0 && reader.id !== sender.id) { // nothing planned and nothing done here, while the campaign does run elsewhere
      const all = await reading.arrived(sender, sender.area, camp0, { today });
      if (all?.ever || all?.target) throw new Refusal(422, "NO_PART", `${area} has no part in ${camp0.label}.`);
    }
    const partner = forPartners(reader, report.spec);
    // The sender may see hours, a partner only days.
    const came = partner && arrived?.lastAt ? { ...arrived, lastAt: arrived.lastAt.slice(0, 10) } : arrived, data = lens.as(reader, { partner }); // the reader's own numbers: what the data service opens to them is the first lock, our own narrowing the second
    const scoped = await data.scope(report.spec, { reach, campaigns: campaignsFor(sender, reader), who: [sender, reader] });
    const facts = await M.readFacts(data, scoped, { partner, tenant: sender.tenant });
    const own = facts.length ? [...facts] : null; // the headline comes from the report itself
    if (scoped.spec.sections.length && facts.length < 2) { // a report with one number gets the campaign's usual ones beside it, same area and campaign
      const { measures } = await data.meta(), have = new Set(facts.map((f) => f.measure));
      const usual = [...(camp0 && !targetOf(camp0.type) ? [] : ["target_achievement", "net_coverage"]), "tasks", "success_rate"].filter((m) => measures.has(m) && !have.has(m)).map((measure) => ({ title: "", show: "kpi", query: { kind: "value", measure } }));
      const more = await data.scope({ campaign: scoped.spec.campaign, audience: scoped.spec.audience, sections: usual }, { reach, campaigns: campaignsFor(sender, reader), who: [sender, reader] });
      facts.push(...(await M.readFacts(data, more, { partner, tenant: sender.tenant })).filter((f) => f.value !== null).slice(0, 3 - facts.length));
    }
    const campaign = scoped.campaign?.label ?? P.campaignNamed(reader, report.campaign);
    const measure = condition && (await data.meta()).measures.get(condition.measure);
    // The page's own answer comes first, unless the report or an alert is about something else.
    const camp = scoped.campaign, asks = mainMeasure(report.spec);
    const page = scoped.spec.sections.length ? await says(reader, camp, about, report.spec, range, among) : null;
    // A report about something else than the target says its own main number.
    const main = report.spec.sections.find((s) => s.query?.kind === "value") ?? report.spec.sections.find((s) => s.query?.kind), narrowed = [...(report.spec.filters ?? []), ...(main?.query.filters ?? [])].some((f) => !isArea(f) && !["campaign", "area_campaign", "campaign_type", "cycle"].includes(f.dimension)); // only girls, only one product: the target's share isn't what it says
    const itsOwn = hits?.length || none?.length || !page || (narrowed && own?.some((f) => f.value !== null && !f.hidden)) || (asks && !ABOUT_TARGET.has(asks) && !(asks === "not_treated" && !range) && (own ?? []).some((f) => f.measure === asks && f.value !== null && !f.hidden));
    const dates = range && scoped.spec.sections.some((s) => s.query?.time || (s.query?.filters ?? []).some((f) => f.dimension === "cycle")) ? rangeText(range) : null;
    const line = !scoped.spec.sections.length && !hits?.length && !none?.length ? "No part of this report is open to your role." : itsOwn ? M.finding({ facts: own ?? facts, area, campaign, hits, none, condition, measure }) : page.answer;
    const worst = hits?.length && condition && [...hits].sort((a, b) => condition.op === "below" ? a.value - b.value : b.value - a.value)[0];
    const look = worst ? (worst.key === "all" ? "" : `Look first at ${worst.label}.`) : (itsOwn && page ? "" : page?.look) ?? facts.find((f) => f.caution && !f.hidden)?.caution ?? "";
    if (came && !came.records && !hits?.length && !none?.length) // on demand it still goes, and says so
      return { report, reach, area, scoped, facts: [], campaign, look: "", dates, covers: scoped.covers, early: "", empty: true, figures: null, place: about === root ? null : about, finding: noRecords(area, range, onTheClock(came.lastAt, camp0?.timezone)), dataUpTo: came.lastAt, zone: camp0?.timezone };
    const own1 = hits?.length || none?.length || partner ? null : await ownLine(scoped, reach, reader), full = itsOwn && dates && !hits?.length && !none?.length ? line.replace(/\.$/, `, ${dates}.`) : line;
    return { report, reach, area, scoped, early: reading.earlyLine(came?.early, partner), facts, campaign, look: own1 ? [full, look].filter(Boolean).join(" ") : look, dates, covers: scoped.covers, ...(page?.started && !own1 && line === page.answer && { started: page.started }), figures: page ? { ...page.figures, asOf: page.figures.asOf ?? upTo, version: report.version } : null, place: about === root ? null : about, finding: own1 ?? full, dataUpTo: came?.lastAt ?? upTo, zone: camp0?.timezone };
  }
  /** The summary line somebody rewrote, with this reader's figures in it. null: ours stands, also when the export service can't be asked. */
  async function ownLine(scoped, reach, reader) {
    if (!words || !scoped.spec.said || !scoped.spec.sections.length) return null; const spec = forFile(scoped, reach, reader); if (!spec.said) return null;
    try { const { said } = await words({ spec, who: reader, wait: 10000 }); return said ? `${said.replace(/[.!?\s]+$/, "")}.` : null; } catch (e) { log(`words: ${e.message}`); return null; }
  }
  async function attach(scoped, format, who, reach) {
    const type = FORMATS[format][1];
    if (!scoped.spec.sections.length) return { ok: false, why: "Nothing is attached: no part of this report is open for this reader." };
    try {
      const make = () => render({ spec: forFile(scoped, reach, who), format, who }), f = await make().catch(async (e) => { if (!P.headersFor(who) || e.status === 401) throw e; await new Promise((ok) => setTimeout(ok, cfgRetryFile)); return make(); }); // one more try before we say no
      return { ok: true, name: fileName(scoped.spec.audience === "partner" ? P.partnerTitle(scoped.spec) : scoped.spec.title, format, f.type), type: f.type ?? type, bytes: f.bytes };
    } catch (e) { return { ok: false, why: e.status === 503 ? "No file is attached: the data could not be reached when this was sent. Open the report to see it." : `The ${{ pdf: "PDF", xlsx: "Excel", docx: "Word", pptx: "PowerPoint", csv: "CSV", superset: "Superset", phone: "picture", message: "text", checklist: "checklist" }[format]} file could not be made this time, so nothing is attached. Open the report to see it.`, error: e.message, tooBig: e.status === 413 }; }
  }
  const and = (l) => l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`;
  const rowsIn = (bytes) => { try { return sheetRows(bytes); } catch { return Infinity; } }; // what can't be counted is left out
  /** Several files for one reader, all from the same narrowed report, so none can say more than another. Too big for a mailbox: the link alone. */
  async function attachAll(scoped, formats, who, reach, sender) {
    if (!scoped.spec.sections.length) return attach(scoped, formats[0], who, reach);
    const files = [], alone = (why) => ({ ok: false, why, list: files.map((f) => ({ format: f.format, attached: false, why })) });
    for (const format of formats) {
      if (!who.outside && !P.canFile(who, format)) { files.push({ format, ok: false, why: `The ${FILE[format]} is not open to your role.` }); continue; }
      const f = await attach(scoped, format, who, reach);
      if (f.ok && format === "xlsx" && rowsIn(f.bytes) > together.excelRows) files.push({ format, ok: false, why: `The Excel file is left out: it has more than ${together.excelRows.toLocaleString("en")} rows. Choose fewer places or shorter dates to get it.` });
      else files.push({ format, ...f, ...(f.error && { why: `The ${FILE[format]} could not be made this time.` }) });
    }
    const good = files.filter((f) => f.ok), size = good.reduce((a, f) => a + f.bytes.length, 0);
    if (size > together.bytes || files.some((f) => f.tooBig)) return alone(`No file is attached: ${formats.length > 1 ? "together they are" : "it would be"} larger than ${together.bytes / 2 ** 20} MB. ${who.outside ? `Ask ${sender.label} for the report.` : "The link opens the report with what you may see."}`);
    const but = files.filter((f) => !f.ok).map((f) => f.why).join(" "), error = files.map((f) => f.error).filter(Boolean).join(" ") || undefined;
    return { ok: good.length > 0, name: and(good.map((f) => f.name)), size, files: good, but, why: good.length ? but : `Nothing is attached. ${but} Open the report to see it.`, error, list: files.map((f) => ({ format: f.format, name: f.name, bytes: f.bytes?.length, attached: f.ok, why: f.ok ? undefined : f.why, error: f.error })) };
  }
  const compose = (channel, given) => {
    const m = M.mayQuote({ ...given, dataUpTo: onTheClock(given.dataUpTo, given.zone) }); // what is stored stays as the data has it
    if (channel === "email") return M.email(m);
    const r = channel === "sms" ? M.sms(m) : M.whatsapp(m);
    return { subject: null, text: r.text, html: null, detail: { size: r.size, parts: r.parts, notice: M.SIMULATED } };
  };

  /** The sender's own words go to a partner only when the sender says they are for partners. */
  const noteTo = (reader, note, marked) => reader.role === "partner" && (!marked || P.holdsFigure(note)) ? "" : note; // a plan from before may still hold a number
  const cleanNote = (n) => n ? String(n).replace(/\s+/g, " ").trim().slice(0, 500) : "";
  /** A message to a partner is sent only if its writer has said yes or no to that; nothing is dropped behind their back. */
  const specOf = (me, item) => store.view(me, item, { full: true }).spec;
  function mustConfirmNote(note, readers, marked) {
    if (note && marked === undefined && readers.some((r) => r.role === "partner")) throw new Refusal(422, "NOTE_FOR_PARTNERS", "Your message would also go to a partner. Confirm that it holds nothing internal, or send it without your message to them.", { confirm: "noteForPartners" });
    P.mustBeClearNote(note, marked === true && readers.some((r) => r.role === "partner"));
  }
  const LINK_ONLY = "No file is attached. The link opens the report with what you may see.";
  /** The exact message for one reader, nothing sent or saved. */
  async function preview(sender, item, { channel, to, format: one, formats, note, noteForPartners, range: asked }) {
    const several = channel === "email" && formats !== undefined ? cleanFormats(formats) : null, given = several ? several.format : one ?? (channel === "email" ? undefined : formats?.[0]), format = given ?? "pdf";
    if (!CHANNELS.includes(channel)) throw new Refusal(422, "CHANNEL", "Pick email, sms or whatsapp.");
    if (channel === "email" && !WAYS.email.includes(format)) throw new Refusal(422, "FORMAT", "That file type does not exist.");
    const all = readersFor(sender, cleanTo(sender, to ?? "me", channel, onNow(sender, item)), item.audience).readers.map((x) => x.id === sender.id ? sender : x), [reader] = all;
    note = P.mustBeClearNote(cleanNote(note), noteForPartners === true && all.some((r) => r.role === "partner"));
    const dates = cleanRange(asked, true), last = dates?.from ? dates : dates?.last, p = isAway(reader) ? await invite(sender, reader, item, { last }) : await prepare(sender, reader, item, { last });
    const m = compose(channel, { ...p, sender, reader, note: noteTo(reader, note, noteForPartners === true), notes: p.scoped.notes, link: linkFor(item, reader, p.place, p.report.version), document: channel === "whatsapp" && format === "pdf" && given ? fileName(p.report.title, "pdf") : undefined, attachment: { ok: false, why: p.away ? AWAY : format === "link" ? LINK_ONLY : several?.formats?.length > 1 ? `${and(several.formats.map((f) => CALLS[f]))} files will be attached when this is sent. If they are larger than ${together.bytes / 2 ** 20} MB together, only the link goes.` : `A ${format} file will be attached when this is sent.` }, why: "" });
    return { channel, to: { id: reader.id, label: reader.label }, linksOnly: linksOnly(sender, all), simulated: channel !== "email", connected: connected.includes(channel), subject: m.subject, text: m.text, html: m.html, ...m.detail, notice: channel === "email" ? "Test only: this goes to the test inbox, not to real people." : connected.includes(channel) ? M.SIMULATED : `${CALLED[channel]} is not connected, so this is only a preview.` };
  }

  // ---- runs
  const busy = new Set();
  const finish = (id, status, reason = null) => db.run("UPDATE runs SET status = ?, reason = ?, retry_at = NULL, finished_at = ? WHERE id = ?", status, reason, now(), id);
  const scheduleOf = (run) => run.schedule_id ? db.get("SELECT * FROM schedules WHERE id = ?", run.schedule_id) : null;

  /** `me`: the person asking right now, whose verified sign-in is the freshest word on their rights. */
  async function execute(runId, me = null) {
    if (busy.has(runId)) return;
    busy.add(runId);
    try { await work(runId, me); } finally { busy.delete(runId); }
  }
  async function work(runId, me) {
    const run = db.get("SELECT * FROM runs WHERE id = ?", runId);
    if (!run || run.status !== "running") return;
    const plan = JSON.parse(run.plan), sched = scheduleOf(run), item = store.row(run.item_id);
    let sender = me ?? { id: run.by, tenant: item.tenant, role: "none", area: null, label: store.who(run.by).label };
    const attempts = run.attempts + 1, tries = attempts - (plan.waits ?? 0); // waiting for data isn't a failed try
    db.run("UPDATE runs SET attempts = ?, retry_at = NULL WHERE id = ?", attempts, runId);
    const auditRun = (outcome, extra) => store.audit(sender, run.trigger === "share" ? "report.send" : run.trigger === "test" ? "schedule.test" : "schedule.run", { item, outcome, run: runId, channel: plan.channel, format: plan.format, ...(formatsOf(plan) && { formats: formatsOf(plan) }), ...extra });
    let failures = []; const ways = (plan.channels ?? [{ channel: plan.channel, format: plan.format, ...(plan.formats && { formats: plan.formats }) }]).filter((w) => connected.includes(w.channel));
    if (!ways.length) { finish(runId, "nothing_to_send", `${CALLED[plan.channel]} is not connected, so nothing can be sent there.`); auditRun("done", { result: "nothing_to_send" }); return; }
    // A scheduled run asks in each absent person's own name, with a short ticket. Only here: never for a request, never for the simulation.
    const acts = tickets && run.trigger === "schedule" && !me && item.tenant !== "demo", act = (p) => acts && p.signedIn && !p.outside ? P.withTicket({ ...p }, () => tickets(p, `schedule:${sched.id}`)) : p;
    if (sched && run.trigger === "schedule" && attempts > 1) { // it may have been changed since the first try
      if (sched.deleted || !sched.active) { finish(runId, "missed", "The schedule was stopped before this could be sent."); return; }
      const still = new Set(JSON.parse(sched.recipients)); plan.to = plan.to.filter((k) => still.has(k)); if (!plan.to.length) { finish(runId, "missed", "Nobody it was meant for is on the list any more."); return; }
    }
    try {
      // Access is checked again every time: the owner may have lost it since. Nobody's token is kept; Keycloak is asked what they may do now.
      if (item.tenant !== "demo" && !(await signIn.refresh(item.tenant, 5)) && !me) throw transient("People's current access could not be checked with the sign-in service, so nothing was sent.");
      const unsure = (e) => transient(`People's current access could not be checked with the sign-in service, so nothing was sent: ${e.message}`);
      sender = me ?? P.person(run.by) ?? sender;
      if (!me && item.tenant !== "demo" && sender.role !== "none") sender = await signIn.confirm(sender).catch((e) => { throw unsure(e); }) ?? { ...sender, role: "none", area: null };
      if (sender.role === "none") throw Object.assign(new Refusal(403, "LOST_ACCESS", "The owner of this schedule has no access any more, so it has stopped."), { stop: true });
      sender = act(sender);
      if (run.trigger === "schedule" && !P.can(sender, "schedule")) throw Object.assign(new Refusal(403, "LOST_ACCESS", "The owner of this schedule may no longer schedule reports, so it has stopped."), { stop: true });
      P.mustHaveData(sender);
      try { P.mustSee(sender, item, store.grants(item.id)); } catch { throw Object.assign(new Refusal(403, "LOST_ACCESS", "The owner of this schedule can no longer open the report, so it has stopped."), { stop: true }); }
      if (!plan.version) { plan.version = store.view(sender, item).version; db.run("UPDATE runs SET plan = ? WHERE id = ?", JSON.stringify(plan), runId); } // fixed at the first try, so every reader and every new try gets the same one
      const itsSpec = store.view(sender, item, { full: true, version: plan.version }).spec, camp = campaignOf(itsSpec);
      mustKnowCampaign(itsSpec.campaign, camp);
      if (camp?.ended) throw Object.assign(new Refusal(403, "CAMPAIGN_ENDED", `${camp.label} has ended, so this schedule has stopped.`), { stop: true });
      const readers = readersFor(sender, plan.to, item.audience, { scheduled: run.trigger === "schedule", running: true }).readers.map((x) => x.id === sender.id ? sender : x); // the sender's own copy goes with their own sign-in
      for (const w of ways) if (w.channel === "email" && w.format !== "link") for (const f of w.formats ?? [w.format]) P.mustFile(sender, f);
      const only = camp?.id ?? onlyFor(sender);
      if (camp && !P.worksOn(sender, camp.id)) throw Object.assign(new Refusal(403, "LOST_ACCESS", `The owner of this schedule no longer works on ${camp.label}, so it has stopped.`), { stop: true });

      const cond = plan.condition;
      if (cond && !plan.checked) {
        const day = plan.last ? await dayUpTo(sender, sender.area, camp) : null, range = day ? lastDays(plan.last, day) : undefined; plan.range = range;
        const theirs = { partner: lens.asPartner(sender, itsSpec) }, all = await lens.as(sender, theirs).check(cond, { reach: sender.area, campaign: only, range });
        const was = JSON.parse(sched.state), before = new Set(was.hits ?? []), fresh = all.filter((h) => !before.has(h.key)), beforeNone = new Set(was.none ?? []);
        plan.hits = run.trigger === "test" ? all : fresh;
        const quietPlaces = camp ? await quietIn(lens.as(sender, theirs), cond, camp, { reach: sender.area, campaign: only, range }, tries, plan.hits.length) : [];
        plan.checked = true; plan.metNow = all.length + (quietPlaces?.length ?? 0); plan.unsure = !quietPlaces;
        plan.none = run.trigger === "test" ? quietPlaces ?? [] : (quietPlaces ?? []).filter((h) => !beforeNone.has(h.key));
        db.tx(() => {
          if (run.trigger === "schedule") { plan.before = [...before]; db.run("UPDATE schedules SET state = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(sched.state), hits: all.map((h) => h.key), none: quietPlaces ? quietPlaces.map((h) => h.key) : was.none ?? [] }), sched.id); }
          db.run("UPDATE runs SET plan = ? WHERE id = ?", JSON.stringify(plan), runId);
        });
      }
      if (cond && run.trigger === "schedule" && !plan.hits.length && !plan.none?.length) {
        let why = plan.metNow ? "The condition is still met by the same areas, which were already reported." : "The condition was not met."; if (plan.unsure) why += ` ${UNSURE}`;
        finish(runId, "not_met", why); auditRun("done", { result: "not_met" }); return;
      }

      if (ways.some((w) => w.channel === "email") || run.trigger !== "share") store.giveAccess(sender, item, readers, run.trigger === "share" ? "email" : "schedule", { explicit: false });
      // For the sender: the same report, for the sender's own area.
      const spec = store.view(sender, item, { full: true, version: plan.version }).spec, day = await dayUpTo(sender, sender.area, camp), range = (movingDates(plan.last, spec) && spanOf(plan.last, day)) || datesOf(spec, day, camp), about = await topic(sender, sender, sender.area, spec).catch(() => null), mine = camp && about && await says(sender, camp, about.about, spec, range, about.among);
      db.run("UPDATE runs SET figures = ? WHERE id = ?", json(mine && { ...mine.figures, version: plan.version }), runId);
      const files = new Map(), held = [], bareNotes = []; let done = 0, simulated = 0;
      const until = run.trigger === "schedule" ? toInstant(localDate(run.slot, sched.timezone), waitUntil(JSON.parse(sched.rule)), sched.timezone) : null;
      const whole = plan;
      for (const [way, person] of ways.flatMap((w) => readers.filter((r) => w.channel === "email" || !r.outside).map((r) => [w, r]))) {
        const plan = { ...whole, ...way }; let reader = person;
        const old = db.get("SELECT * FROM messages WHERE run_id = ? AND channel = ? AND to_key = ?", runId, plan.channel, reader.id);
        if (old && ["sent", "simulated", "skipped"].includes(old.status)) { if (old.status === "sent") done++; else if (old.status === "simulated") simulated++; continue; }
        const id = old?.id ?? newId("g");
        // Fixed once the row exists, so a retry carries the same id and can be recognised in the test inbox.
        const messageId = `${id}@hack-share.example.org`;
        const put = (status, m = {}, detail = {}) => {
          const { figures, version, ...rest } = detail, v = [status, m.subject ?? null, m.text ?? null, m.html ?? null, JSON.stringify({ ...m.detail, ...rest }), now(), json(figures) ?? m.figures ?? null];
          if (db.get("SELECT 1 FROM messages WHERE id = ?", id)) { db.run("UPDATE messages SET status = ?, subject = ?, text = ?, html = ?, detail = ?, at = ?, figures = ? WHERE id = ?", ...v, id); if (version) db.run("UPDATE messages SET version = ? WHERE id = ?", version, id); }
          else db.insert("messages", { id, run_id: runId, item_id: item.id, to_key: reader.id, to_role: reader.role, address: plan.channel === "email" ? reader.email : null, channel: plan.channel, simulated: Number(plan.channel !== "email"), status: v[0], subject: v[1], text: v[2], html: v[3], detail: v[4], at: v[5], figures: v[6], version: version ?? null });
        };
        if (reader.id !== sender.id && !reader.outside && store.isRevoked(item, reader)) { put("skipped", {}, { why: "The owner took back their access to this report." }); continue; }
        try {
          if (old && plan.channel === "email" && ["sending", "failed"].includes(old.status)) {
            // It may have left just before a crash or a timeout. Ask the inbox before sending again; if it cannot say, do not send.
            const found = await mailer.find(messageId).catch((x) => { throw transient(`The test inbox did not answer: ${x.message}`); });
            if (found) { db.run("UPDATE messages SET status = 'sent', detail = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(old.detail), error: undefined, inboxId: found }), id); done++; continue; }
          }
          // Asked again for each reader, just before their message: a list read earlier may already be out of date.
          if (reader.id !== sender.id && reader.tenant !== "demo" && !reader.outside) {
            const today = await signIn.confirm(reader).catch((e) => { throw unsure(e); }); let no = "They have no access any more.";
            if (today) try { P.mustReceive(sender, today, item.audience, { scheduled: run.trigger === "schedule", running: true }); no = null; } catch (e) { if (!(e instanceof Refusal)) throw e; no = e.message; }
            if (no) { put("skipped", {}, { why: no }); continue; }
            reader = act(today);
          }
          const away = isAway(reader);
          let hits = plan.hits, none = reader.role === "partner" ? [] : plan.none ?? [], unsure = Boolean(plan.unsure) && reader.role !== "partner";
          if (cond && !away && reader.id !== sender.id) { // only areas this reader may see, by their own numbers
            const reach = P.meet(sender, reader), hidden = lens.conditionSections(cond).map((s) => P.hiddenFrom(reader, s)).find(Boolean);
            const keys = new Set(hits.map((h) => h.key));
            hits = hidden ? [] : (await lens.as(reader, { partner: lens.asPartner(reader, itsSpec) }).check(cond, { reach, campaign: camp?.id ?? onlyFor(sender, reader), range: plan.range })).filter((h) => keys.has(h.key));
            if (hidden) { none = []; unsure = false; }
            if (none.length) { const theirs = await quietIn(lens.as(sender), cond, camp, { reach, campaign: camp.id, range: plan.range }, tries, hits.length); unsure ||= !theirs; none = none.filter((h) => theirs?.some((x) => x.key === h.key)); }
            if (!hits.length && !none.length && run.trigger === "schedule") { put("skipped", {}, { why: hidden ? `Hidden for their role: ${hidden}.` : `The condition is not met in their area.${unsure ? ` ${UNSURE}` : ""}` }); continue; }
          }
          const p = away ? await invite(sender, reader, item, { version: plan.version, last: plan.last }) : await prepare(sender, reader, item, { hits, none, condition: cond, version: plan.version, last: plan.last });
          if (unsure && !away) p.scoped.notes.push(UNSURE);
          if (!p.scoped.spec.sections.length) { put("skipped", {}, { why: "No part of this report is open to them." }); continue; }
          // No data, no report. Only when it's scheduled: someone who asks for a report now always gets it.
          const waits = p.empty && run.trigger === "schedule";
          if (waits && +clock() < +until) { put("waiting", {}, { why: p.finding }); held.push({ reader, why: p.finding }); continue; }
          if (waits && (reader.role === "partner" || p.report.audience === "partner")) { put("skipped", {}, { why: `${p.finding} Partners get no message about that.` }); bareNotes.push(p.finding); continue; }
          if (waits) bareNotes.push(p.finding);
          const quiet = !waits && plan.ifNoNewData === "short_note" && run.trigger === "schedule" && p.dataUpTo && db.get("SELECT 1 FROM messages m JOIN runs r ON r.id = m.run_id WHERE r.schedule_id = ? AND r.trigger = 'schedule' AND m.to_key = ? AND m.status IN ('sent','simulated') AND json_extract(m.detail, '$.dataUpTo') >= ?", run.schedule_id, reader.id, p.dataUpTo);
          if (quiet) { p.look = ""; p.finding = `No new data has arrived${p.area === "All areas" ? "" : ` from ${p.area}`} since the last report (${M.niceDate(p.dataUpTo)}).`; p.facts = []; p.early = ""; }
          let attachment = { ok: false, why: "" };
          if (plan.channel === "email") {
            if (away) attachment = { ok: false, why: AWAY, away: true };
            else if (waits) attachment = { ok: false, why: "Nothing is attached: a report on these dates would be empty." };
            else if (plan.format === "link") attachment = { ok: false, why: LINK_ONLY, linkOnly: true };
            else if (quiet) attachment = { ok: false, why: "Nothing is attached, because nothing changed." };
            else {
              const key = `${p.reach}|${reader.role}|${reader.area}|${reader.campaigns ?? ""}|${reader.signedIn ? reader.id : ""}`; // fixed figures depend on the reader's whole area
              if (!files.has(key)) files.set(key, plan.formats ? await attachAll(p.scoped, plan.formats, reader, p.reach, sender) : await attach(p.scoped, plan.format, reader, p.reach));
              attachment = files.get(key);
            }
          }
          const rule = sched && JSON.parse(sched.rule);
          const why = run.trigger === "share" ? `You got this because ${sender.label} sent it to you.` : `You got this because ${sender.label} scheduled it: ${describeRule(rule, sched.timezone, await label(rule, sender))}.`;
          const m = compose(plan.channel, { document: plan.channel === "whatsapp" && plan.format === "pdf" ? fileName(p.report.title, "pdf") : undefined, ...p, sender, reader, note: noteTo(reader, plan.note, plan.noteForPartners), notes: p.scoped.notes, link: linkFor(item, reader, p.place, p.report.version), attachment, why, test: run.trigger === "test" });
          const info = { noteOnly: waits || undefined, version: p.report.version, dates: p.dates ?? undefined, figures: p.figures, dataUpTo: p.dataUpTo, area: p.reach, place: p.place ?? undefined, attachment: plan.channel === "email" ? { attached: attachment.ok, name: attachment.name, bytes: attachment.size ?? attachment.bytes?.length, why: attachment.ok && !attachment.but ? undefined : attachment.why, error: attachment.error, files: attachment.list, linkOnly: attachment.linkOnly, away: attachment.away } : undefined };
          if (plan.channel !== "email") { put("simulated", m, info); simulated++; continue; }
          put("sending", m, { ...info, messageId });
          try { await mailer.send({ to: reader.email, account: reader.signedIn && reader.username ? `${reader.tenant}.${reader.username}` : null, ...m, messageId, attachment: attachment.ok ? attachment : null }); }
          catch (e) { if (e instanceof Refusal || (e.responseCode >= 500 && e.responseCode < 600)) throw e; throw transient(`The test inbox did not take it: ${e.message}`); }
          const inboxId = await mailer.find(messageId).catch(() => null);
          put("sent", m, { ...info, messageId, inboxId }); done++;
        } catch (e) {
          if (["NOT_IN_REPORT", "NO_PART", "NOBODY"].includes(e.code)) { put("skipped", {}, { why: e.message, leftOut: true }); continue; }
          const why = e.why ? `${e.message} (${e.why})` : e.message;
          failures.push({ to: reader.id, why, again: Boolean(e.transient) });
          const had = db.get("SELECT * FROM messages WHERE id = ?", id);
          put("failed", had ?? {}, { ...(had ? JSON.parse(had.detail) : {}), error: why });
        }
      }
      if (failures.some((f) => f.again) && tries <= RETRY_AFTER.length) {
        const at = new Date(+clock() + RETRY_AFTER[tries - 1]).toISOString();
        db.run("UPDATE runs SET retry_at = ?, reason = ? WHERE id = ?", at, failures[0].why, runId);
        auditRun("failed", { reason: failures[0].why, attempt: attempts, retryAt: at });
        return;
      }
      if (held.length) { // the others have theirs; these wait for the data
        const at = new Date(Math.min(+clock() + 60 * MIN, +until)).toISOString(), why = [...new Set(held.map((h) => h.why))].join(" "), clockTime = localTime(until, sched.timezone);
        if (!plan.waits) tell(sender, null, `No records yet: "${sched.name}"`, `${why} The report has not been sent${done + simulated ? ` to ${held.length === 1 ? held[0].reader.label : `${held.length} people`}` : ""}. We try again every hour until ${clockTime}.`);
        plan.waits = (plan.waits ?? 0) + 1; db.run("UPDATE runs SET retry_at = ?, reason = ?, plan = ? WHERE id = ?", at, why, JSON.stringify(plan), runId);
        auditRun("done", { result: "waiting", reason: why, waiting: held.map((h) => h.reader.id), retryAt: at });
        return;
      }
      if (bareNotes.length) tell(sender, null, `Not sent today, no records: "${sched.name}"`, `${[...new Set(bareNotes)].join(" ")} The report was not sent. ${noteCount(runId)}`);
      const good = done + simulated;
      const status = failures.length ? (good ? "partly_sent" : "failed") : good ? "sent" : "nothing_to_send", leftOut = db.all("SELECT detail FROM messages WHERE run_id = ? AND status = 'skipped'", runId).map((m) => JSON.parse(m.detail)).find((d) => d.leftOut)?.why;
      if (status === "failed") forgetHits(run, plan);
      if (failures.length) tellOwner(run, sched, sender, `${failures.length === 1 ? "One person" : `${failures.length} people`} did not get it. ${failures[0].why}`);
      const bare = withoutFile(runId);
      if (bare.length && !failures.length) tellOwner(run, sched, sender, `It was sent, but without the ${lost(runId, plan)}: ${bare.length === 1 ? bare[0].label : `${bare.length} people`} got the message ${formatsOf(plan) ? "without it" : "and the link only"}. ${bare.some((m) => m.canTryAgain) ? "You can try again." : bare[0].why}`, "Sent, but without its file");
      finish(runId, status, failures[0]?.why ?? (status === "nothing_to_send" ? leftOut ?? bareNotes[0] ?? "Nobody had anything to receive." : null));
      auditRun(failures.length ? "failed" : "done", { result: status, sent: done, simulated, to: readers.map((r) => r.id), reason: failures[0]?.why });
    } catch (e) {
      const why = e.why ? `${e.message} (${e.why})` : e.message;
      if (e.code === "NOBODY") e.stop = true;
      if (e.transient && tries <= RETRY_AFTER.length) {
        const at = new Date(+clock() + RETRY_AFTER[tries - 1]).toISOString();
        db.run("UPDATE runs SET retry_at = ?, reason = ? WHERE id = ?", at, why, runId);
        auditRun("failed", { reason: why, attempt: attempts, retryAt: at });
        return;
      }
      if (!(e instanceof Refusal)) log(`run ${runId}:`, e);
      forgetHits(run, plan);
      finish(runId, "failed", why); auditRun(e instanceof Refusal && !e.transient ? "refused" : "failed", { reason: why, attempt: attempts });
      if (!e.stop) tellOwner(run, sched, sender, why);
      if (e.stop && sched) {
        db.run("UPDATE schedules SET active = 0, next_run_at = NULL WHERE id = ?", sched.id);
        const last = sender.role === "none" ? store.seen(sender.id) : sender, up = last && P.nextUp(last);
        for (const p of [sender, up].filter(Boolean)) tell(p, null, `A schedule has stopped: "${sched.name}"`, `${why} It belonged to ${sender.label}.`);
      }
    }
  }
  const ONLY_ONCE = "This was planned for one time, so it won't run again by itself.";
  /** After the last try: the owner hears of it inside the app, and the schedule goes on at its next time. */
  function tellOwner(run, sched, sender, why, what = "A scheduled report was not sent") {
    if (!sched || run.trigger !== "schedule") return;
    const next = db.get("SELECT next_run_at FROM schedules WHERE id = ?", sched.id)?.next_run_at, once = JSON.parse(sched.rule).once;
    tell(sender, null, `${what}: "${sched.name}"`, `${why}${/[.!?]$/.test(why) ? "" : "."}${next ? " It will run again at its next time." : once ? ` ${ONLY_ONCE}` : ""}`);
  }
  const noteCount = (runId) => { const k = db.all("SELECT detail FROM messages WHERE run_id = ? AND status IN ('sent','simulated')", runId).filter((m) => JSON.parse(m.detail).noteOnly).length; return k ? `${k === 1 ? "One person" : `${k} people`} got a short note that says so.` : "Nobody was told, because it was for partners."; };
  const CALLS = { pdf: "PDF", docx: "Word", xlsx: "Excel" }, formatsOf = (plan) => plan.formats ?? plan.channels?.find((w) => w.formats)?.formats;
  /** The files that could not be made, by name. */
  const lost = (runId, plan) => { const l = formatsOf(plan) ? new Set(db.all("SELECT detail FROM messages WHERE run_id = ? AND status = 'sent'", runId).flatMap((m) => JSON.parse(m.detail).attachment?.files ?? []).filter((f) => f.error).map((f) => FILE[f.format])) : null; return l?.size ? and([...l]) : FILE[plan.format]; };
  const FILE = { pdf: "PDF", xlsx: "Excel file", docx: "Word file", pptx: "PowerPoint file", csv: "CSV file", superset: "Superset file", phone: "picture", message: "text file", checklist: "checklist" };
  /** Who got the message without the file that belonged to it, and hasn't had it since. */
  const withoutFile = (runId) => db.all("SELECT to_key, detail FROM messages WHERE run_id = ? AND status = 'sent' ORDER BY rowid", runId).map((m) => ({ id: m.to_key, d: JSON.parse(m.detail) })).filter((m) => m.d.attachment?.error && !m.d.fileCameIn).map((m) => ({ id: m.id, label: store.who(m.id.replace(/^mail:/, "")).label, why: m.d.attachment.never ? "They get their file by signing in and opening the report." : m.d.attachment.why, canTryAgain: !m.d.attachment.never }));
  const UNSURE = "Which places have sent no records at all couldn't be checked.";
  /**
   * Places with a target and no records: a list, or null when that couldn't be checked, which is never the same as none.
   * When the data can't be read just now the whole run is tried again; after the last try, whatever else was found still goes out.
   */
  async function quietIn(data, cond, camp, about, tries, found) {
    const target = targetOf(camp.type); if (!target) { log(`places without records: unknown type ${camp.type}`); return null; }
    try { return await data.silent(cond, { ...about, target }); }
    catch (e) { if (!(e instanceof Refusal) || (e.transient && (tries <= RETRY_AFTER.length || !found))) throw e; log(`places without records: ${e.why ?? e.message}`); return null; }
  }
  /** An alert that never went out must be able to fire again. */
  function forgetHits(run, plan) {
    if (run.trigger !== "schedule" || !plan.condition || !plan.before) return;
    const s = scheduleOf(run), st = JSON.parse(s.state), lost = new Set(plan.hits.map((h) => h.key));
    db.run("UPDATE schedules SET state = ? WHERE id = ?", JSON.stringify({ ...st, hits: (st.hits ?? []).filter((k) => !lost.has(k)), none: (st.none ?? []).filter((k) => !(plan.none ?? []).some((h) => h.key === k)) }), s.id);
  }
  /** A notice inside the app. */
  function tell(person, itemId, subject, text) {
    const r = itemId && store.row(itemId);
    db.insert("messages", { id: newId("g"), run_id: null, item_id: itemId, version: r?.kind === "report" ? r.version : null, to_key: person.id, to_role: person.role, address: null, channel: "app", status: "sent", simulated: 0, subject, text, html: null, detail: "{}", at: now() });
  }
  const startRun = (row) => { const id = newId("x"); db.insert("runs", { id, status: "running", attempts: 0, started_at: now(), ...row, plan: JSON.stringify(row.plan) }); return id; };

  // ---- the clock
  const ctx = (s) => { const c = campaigns().find((x) => x.id === s.campaign); return { timezone: s.timezone, cycles: c?.cycles ?? [], endsOn: JSON.parse(s.rule).endsOn ?? null }; };
  /** `day`: leaves out people added so lately that their first one is still to come. */
  const planOf = (s, day) => { const rule = JSON.parse(s.rule); return { to: JSON.parse(s.recipients).filter((k) => !day || !(rule.waits?.[k] > day)), channel: s.channel, format: s.format, condition: rule.condition, ifNoNewData: rule.ifNoNewData, ...(rule.channels && { channels: rule.channels }), ...(rule.range && { last: rule.range.last }), ...(rule.dates && { last: rule.dates }), ...(rule.note && { note: rule.note, noteForPartners: rule.noteForPartners === true }) }; };
  let ticking = false;
  /** Claims everything that is due, then sends. Safe to call as often as you like. */
  async function tick() {
    if (ticking) return; ticking = true;
    try {
      current(); // no usable policy: nothing is claimed, and the runs wait
      const at = now(), ours = signIn.demo ? "" : " AND item_id IN (SELECT id FROM items WHERE tenant <> 'demo')"; // the simulation's schedules rest while it is switched off
      for (const s of db.all(`SELECT * FROM schedules WHERE active = 1 AND deleted = 0 AND next_run_at <= ?${ours}`, at)) {
        const rule = JSON.parse(s.rule), c = ctx(s);
        let slot = s.next_run_at, skipped = 0;
        for (let n = nextRun(rule, c, slot); n && n <= at; n = nextRun(rule, c, slot)) { slot = n; skipped++; } // after an outage only the latest counts
        try {
          db.tx(() => {
            const live = db.get("SELECT next_run_at, active FROM schedules WHERE id = ?", s.id);
            if (!live.active || live.next_run_at !== s.next_run_at) return; // another worker has it, or it was just changed
            db.run("UPDATE schedules SET next_run_at = ? WHERE id = ?", nextRun(rule, c, at), s.id);
            const late = new Date(at) - new Date(slot) > LATE_LIMIT;
            const base = { schedule_id: s.id, item_id: s.item_id, by: s.owner, trigger: "schedule", plan: planOf(s, localDate(slot, s.timezone)) };
            if (skipped) startRun({ ...base, slot: s.next_run_at, status: "missed", reason: `The service was off, so ${skipped === 1 ? "one run was" : `${skipped} runs were`} skipped.`, finished_at: at });
            startRun({ ...base, slot, ...(late && { status: "missed", reason: "The service was off at that time, and it is now too late to send.", finished_at: at }) });
            if (late && rule.once) tell({ id: s.owner, role: null }, null, `Not sent: "${s.name}"`, `The service was off at that time, and it is now too late to send. ${ONLY_ONCE}`);
          });
        } catch (e) { if (!isDuplicate(e)) throw e; db.run("UPDATE schedules SET next_run_at = ? WHERE id = ? AND next_run_at = ?", nextRun(rule, c, at), s.id, s.next_run_at); }
      }
      for (const r of db.all(`SELECT id FROM runs WHERE status = 'running' AND (retry_at IS NULL OR retry_at <= ?)${ours} ORDER BY started_at`, at)) await execute(r.id);
    } finally { ticking = false; }
  }

  // ---- schedules
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/, DAY = /^\d{4}-\d\d-\d\d$/;
  const label = async (rule, who) => rule?.condition && who && !isAway(who) && P.hasData(who) ? (await lens.as(who).meta()).measures.get(rule.condition.measure) : null;
  function describeRule(rule, tz, measure) {
    const zone = tz.split("/").pop().replace(/_/g, " "), t = `${rule.time}, ${zone} time`, about = rule.range ? `, about ${rule.range.last === 1 ? "the last day" : `the last ${rule.range.last} days`} with data` : rule.dates ? `, about ${rangeText(rule.dates)}` : rule.wholeCampaign ? ", about the whole campaign, because partners' figures have no days" : "";
    if (rule.once) return `Once, on ${M.niceDate(rule.once)} at ${t}${about}`;
    if (rule.type === "weekly") return `Every ${rule.weekday[0].toUpperCase()}${rule.weekday.slice(1)} at ${t}${about}`;
    if (rule.type === "monthly") return `${rule.monthDay === "last" ? "On the last day of each month" : `On day ${rule.monthDay} of each month`} at ${t}${about}`;
    if (rule.type === "daily") return `Every day at ${t}${about}`;
    if (rule.type === "campaign_days") return `Every campaign day at ${t}${about}`;
    if (rule.type === "end_of_cycle") return `On the last day of each cycle at ${t}${about}`;
    const c = rule.condition, per = { state: "a state", lga: "a district", ward: "a ward", facility: "a facility", community: "a community", all: "the whole area" }[c.per];
    return `When ${per} goes ${c.op} ${M.formatLimit(c.value, measure?.format)} for ${(measure?.label ?? c.measure).toLowerCase()}, checked every day at ${t}${about}`;
  }
  /** Dates that move with the data: { last: 3 } is the last 3 days with data. Nothing means the report's own dates. */
  const realDay = (d) => DAY.test(d ?? "") && new Date(`${d}T00:00:00Z`).getTime() > 0 && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
  /** `fixed`: { from, to } counts too. Only for something sent once: a regular report on the same days would say the same every time. */
  function cleanRange(r, fixed = false) {
    if (r === undefined || r === null || r === "report") return null;
    if (fixed && (r.from !== undefined || r.to !== undefined)) {
      if (!realDay(r.from) || !realDay(r.to) || r.from > r.to || Date.parse(r.to) - Date.parse(r.from) > 366 * 864e5) throw new Refusal(422, "RANGE", "Give the first and the last day of the data as YYYY-MM-DD, at most a year apart.");
      return { from: r.from, to: r.to };
    }
    if (!Number.isInteger(r.last) || r.last < 1 || r.last > 92) throw new Refusal(422, "RANGE", "Dates for a regular report are the last 1 to 92 days, or the report's own.");
    return { last: r.last };
  }
  const waitUntil = (rule) => rule.waitUntil ?? (rule.time < WAIT_UNTIL ? WAIT_UNTIL : "23:59");
  const waitText = (rule) => `If there are no records yet for its dates, we try again every hour until ${waitUntil(rule)}. After that, only a short note is sent, and nothing to partners.`;
  async function cleanWhen(when, item, me, timezone, { draft = false, spec: given } = {}) { // a draft may name a time that has passed: that is checked when it is switched on
    if (!given) P.mustHaveData(me);
    const spec = given ?? store.view(me, item, { full: true }).spec, camp = campaignOf(spec);
    mustKnowCampaign(spec.campaign, camp);
    const bad = (code, m) => { throw new Refusal(422, code, m); };
    if (!when || !["daily", "weekly", "monthly", "campaign_days", "end_of_cycle", "condition", "once"].includes(when.type)) bad("WHEN", "Pick when to send: once, daily, weekly, monthly, campaign_days, end_of_cycle or condition.");
    if (!TIME.test(when.time ?? "")) bad("TIME", "Give a time such as 07:00.");
    const tz = timezone ?? camp?.timezone ?? "Africa/Lagos";
    if (!validZone(tz)) bad("TIMEZONE", "That time zone does not exist.");
    if (["campaign_days", "end_of_cycle"].includes(when.type) && !camp) bad("NO_CAMPAIGN", "Choose one campaign for this report first, so we know its days.");
    const lastDay = camp?.endsOn ?? campaigns().filter((c) => !c.ended).map((c) => c.endsOn).filter(Boolean).sort().at(-1) ?? null;
    const once = when.type === "once"; if (once && !realDay(when.date)) bad("DATE", "Give the day to send on as YYYY-MM-DD.");
    if (once && !draft && +toInstant(when.date, when.time, tz) <= +clock()) bad("PASSED", PASSED);
    const endsOn = once ? when.date : when.endsOn ?? lastDay ?? localDate(+clock() + 30 * 864e5, tz);
    if (!DAY.test(endsOn) || Number.isNaN(Date.parse(endsOn))) bad("ENDS_ON", "Give the last day as YYYY-MM-DD.");
    if (P.accessEnds() && lastDay && endsOn > lastDay) bad("ENDS_ON", `A schedule stops when the campaign does (${M.niceDate(lastDay)}).`);
    // Once is stored as a daily plan whose first and last day are the same: a version of this service that doesn't know "once" sends it once, too.
    const rule = { type: once ? "daily" : when.type, time: when.time, endsOn, ifNoNewData: when.ifNoNewData === "short_note" && !once ? "short_note" : "send", ...(once && { once: when.date, startsOn: when.date }) };
    if (when.type === "weekly") { rule.weekday = String(when.weekday ?? "").toLowerCase(); if (!WEEKDAYS.includes(rule.weekday)) bad("WEEKDAY", "Pick the day of the week, such as monday."); }
    if (when.type === "monthly") { rule.monthDay = when.monthDay === "last" ? "last" : Number(when.monthDay); if (rule.monthDay !== "last" && !(Number.isInteger(rule.monthDay) && rule.monthDay >= 1 && rule.monthDay <= 31)) bad("MONTH_DAY", "Pick a day of the month from 1 to 31, or last."); }
    if (when.waitUntil !== undefined && when.waitUntil !== null) { if (!TIME.test(when.waitUntil) || when.waitUntil <= when.time) bad("WAIT_UNTIL", "Give a time later on the same day, such as 22:00."); rule.waitUntil = when.waitUntil; }
    else rule.waitUntil = waitUntil(rule);
    const range = cleanRange(when.range, once), partners = spec.audience === "partner";
    if (range && partners && when.type === "condition") bad("NO_DAYS_FOR_PARTNERS", `${NO_DAYS} Leave out the dates of this alert, or make it from the internal report.`);
    if (once && range?.from > when.date) bad("RANGE", "The data would start after the day it is sent.");
    if (range?.from && !partners) rule.dates = range; else if (range && !partners) rule.range = range; else if (partners && (range || withoutDays(spec).dated)) rule.wholeCampaign = true;
    if (when.type === "condition") {
      const c = when.condition ?? {}, own = lens.as(me, { partner: lens.asPartner(me, spec) }), { measures } = await own.meta();
      if (!measures.has(c.measure)) bad("CONDITION", `"${c.measure}" is not in the data yet, so it cannot be watched.`);
      if (!["below", "above"].includes(c.op) || typeof c.value !== "number" || !Number.isFinite(c.value) || !["all", "state", "lga", "ward", "facility", "community"].includes(c.per ?? "all")) bad("CONDITION", "A condition needs a measure, per (all, state, lga, ward, facility or community), op (below or above) and a number.");
      rule.condition = { measure: c.measure, per: c.per ?? "all", op: c.op, value: c.value };
      const hidden = lens.conditionSections(rule.condition).map((s) => P.hiddenFrom(me, s)).find(Boolean);
      if (hidden) throw new Refusal(403, "HIDDEN_FOR_ROLE", `Hidden for your role: ${hidden}.`);
      await own.check(rule.condition, { reach: me.area, campaign: camp?.id ?? onlyFor(me) }); // fails now rather than at 7 in the morning
    }
    return { rule, tz, camp };
  }
  const PASSED = "That time has passed. Pick a later one.";
  /** A rule as the page gives it: once is a kind of its own there. */
  const whenOf = ({ draft, ...rule }) => { if (!rule.once) return rule; const { once, dates, startsOn, endsOn, range, ...r } = rule; return { ...r, type: "once", date: once, ...((dates ?? range) && { range: dates ?? range }) }; };
  const plainOf = (rule, tz, measure) => `${describeRule(rule, tz, measure)}${rule.once ? "" : `, until ${M.niceDate(rule.endsOn)}`}`;
  /** Not before this day. Something sent once has only its own day, so it is refused instead of moved. */
  function notBefore(rule, day) {
    if (rule.once && rule.once < day) throw new Refusal(422, "STARTS_TOMORROW", `${EARLIEST} That is ${M.niceDate(day)}. Pick that day or a later one, or send the report now.`, { startsOn: day });
    rule.startsOn = rule.once ?? day;
  }
  async function checkWhen(me, item, when, timezone, to) {
    const { rule, tz, camp } = await cleanWhen(when, item, me, timezone);
    if (to !== undefined && forOthers(me, cleanTo(me, to, "email", onNow(me, item)))) notBefore(rule, nextDay(tz, camp));
    const runs = nextRuns(rule, { timezone: tz, cycles: camp?.cycles, endsOn: rule.endsOn }, now());
    return { when: whenOf(rule), timezone: tz, plain: plainOf(rule, tz, await label(rule, me)), nextRuns: runs, ifNoRecords: waitText(rule), startNote: startNote(rule, tz, runs[0]), note: runs.length ? null : rule.startsOn ? `There are no days left to send on. ${EARLIEST}` : "There are no days left to send on." };
  }
  /** Its latest run by the clock, not a test. */
  const itsRun = (s) => db.get("SELECT * FROM runs WHERE schedule_id = ? AND trigger = 'schedule' ORDER BY started_at DESC, rowid DESC LIMIT 1", s.id);
  async function viewSchedule(s, me = P.person(s.owner)) {
    const rule = JSON.parse(s.rule), its = itsRun(s), last = (rule.once && its) || db.get("SELECT * FROM runs WHERE schedule_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1", s.id), ways = rule.channels ?? [{ channel: s.channel, format: s.format }];
    const finished = Boolean(rule.once && its && its.status !== "running"), status = its?.status === "running" ? "sending" : finished ? ["sent", "partly_sent"].includes(its.status) ? its.status : "not_sent" : !s.active ? last?.trigger === "schedule" && last.status === "failed" && / has stopped\.$/.test(last.reason ?? "") ? "stopped" : "paused" : s.next_run_at ? "planned" : "stopped";
    const item = store.row(s.item_id);
    return { id: s.id, ifNoRecords: waitText(rule), name: s.name, report: { id: item.id, title: item.title }, owner: store.who(s.owner), when: whenOf(rule), status, finished, draft: rule.draft === true, plain: plainOf(rule, s.timezone, await label(rule, me)), timezone: s.timezone, channel: s.channel, simulated: s.channel !== "email", format: s.format, formats: ways.find((w) => w.formats)?.formats ?? [s.format], channels: ways, notConnected: (rule.channels ?? [{ channel: s.channel }]).map((w) => w.channel).filter((c) => !connected.includes(c)),
      to: JSON.parse(s.recipients).map((k) => ({ key: k, label: k.startsWith("role:") ? everyRole(k) : store.who(k.replace(/^mail:/, "")).label })),
      active: Boolean(s.active), nextRunAt: s.next_run_at, startNote: s.active ? startNote(rule, s.timezone, s.next_run_at) ?? waitNote(rule, ctx(s)) : null, nextRuns: s.active ? nextRuns(rule, ctx(s), now()) : [], lastRun: last ? viewRun(last, me) : null };
  }
  /** Figures and headlines only for places the person looking may see: whoever owns a report may see less than whoever sent it. */
  /** What to tell the person who sent it. Never just "sent" when the file is missing. */
  function fileState(r) {
    const bare = ["sent", "partly_sent"].includes(r.status) ? withoutFile(r.id) : [], plan = JSON.parse(r.plan), file = lost(r.id, plan);
    const rows = db.all("SELECT to_key, status, detail FROM messages WHERE run_id = ? ORDER BY rowid", r.id).map((m) => ({ id: m.to_key, status: m.status, d: JSON.parse(m.detail) })), one = (m) => ({ id: m.id, label: store.who(m.id.replace(/^mail:/, "")).label, why: m.d.why });
    const leftOut = rows.filter((m) => m.d.leftOut).map(one), waitingFor = r.status === "running" ? rows.filter((m) => m.status === "waiting").map(one) : [], notes = rows.filter((m) => m.d.noteOnly && m.status !== "failed").length, some = leftOut.length === 1 ? ` ${leftOut[0].label} was left out: ${leftOut[0].why}` : leftOut.length ? ` ${leftOut.length} people were left out.` : "";
    const links = rows.filter((m) => m.d.attachment?.away && m.status === "sent").map((m) => ({ id: m.id, label: store.who(m.id).label })), linked = links.length ? ` ${links.length === 1 ? `${links[0].label} got` : `${links.length} people got`} a link, without figures or a file.` : "";
    const said = notes && notes === rows.filter((m) => ["sent", "simulated"].includes(m.status)).length ? "No records yet, so only a short note was sent." : null;
    return { withoutFile: bare, gotLink: links, leftOut, waitingFor, canTryAgain: bare.some((m) => m.canTryAgain), summary: waitingFor.length ? `Waiting for data. ${waitingFor[0].why}` : r.status === "sent" ? said ?? (bare.length ? `Sent, but without the ${file}.` : "Sent.") + linked + some : r.status === "partly_sent" ? "Some people did not get it." : r.status === "failed" ? "Not sent." : r.status === "nothing_to_send" ? leftOut.length ? `Not sent.${some}` : "Nothing to send." : r.status === "running" ? "Still being sent." : null };
  }
  function viewRun(r, me) {
    const figures = parse(r.figures), sees = (area) => Boolean(me) && P.reaches(me, area), code = (f) => f.area ? f.area.replaceAll("/", "|") : "*";
    return { id: r.id, trigger: r.trigger, plannedFor: r.trigger === "schedule" ? r.slot : null, startedAt: r.started_at, finishedAt: r.finished_at, status: r.status, reason: r.reason, attempts: r.attempts, retryAt: r.retry_at, figures: figures && sees(code(figures)) ? figures : null, version: JSON.parse(r.plan).version ?? null, ...fileState(r),
      deliveries: db.all("SELECT * FROM messages WHERE run_id = ? ORDER BY rowid", r.id).map((m) => { const d = JSON.parse(m.detail), f = parse(m.figures), open = m.to_key === me?.id || (d.area ? sees(d.area) : !f); return { id: m.id, to: { id: m.to_key, label: store.who(m.to_key.replace(/^mail:/, "")).label }, channel: m.channel, status: m.status, simulated: Boolean(m.simulated), subject: open ? m.subject : null, figures: open ? f : null, attachment: d.attachment ?? null, error: d.error ?? d.why ?? null, openInTestInbox: d.inboxId ? `${mailer.inbox}/view/${d.inboxId}` : null }; }) };
  }
  const mine = (me, id) => { const s = db.get("SELECT * FROM schedules WHERE id = ? AND deleted = 0", String(id)); if (!s || s.owner !== me.id) throw new Refusal(404, "NOT_FOUND", "This schedule does not exist, or it is not yours."); return s; };
  /** ["pdf", "docx", "link"] -> { format, formats }. The link is in every message anyway. `was`: how it is stored now, kept when it is the same one file. */
  function cleanFormats(list, was) {
    if (Array.isArray(list) && list.length === 1 && WAYS.email.includes(list[0]) && (list[0] === was || !together.formats.includes(list[0]))) return { format: list[0] };
    if (!Array.isArray(list) || !list.length || new Set(list).size < list.length || list.some((f) => !together.formats.includes(f))) throw new Refusal(422, "FORMAT", "Together in one email: PDF, Word, Excel and the link, each once.");
    const files = together.formats.filter((f) => f !== "link" && list.includes(f));
    return files.length ? { format: files[0], formats: files } : { format: "link" };
  }
  /** { channel, format } or { channels: [{ channel, format }, ...] } -> the channels to use, each with its own format. */
  function cleanWays(b, me, was) {
    const list = b.channels === undefined ? [{ channel: b.channel, format: b.format, formats: b.formats }] : b.channels;
    if (!Array.isArray(list) || !list.length || list.length > CHANNELS.length) throw new Refusal(422, "CHANNEL", "Pick at least one channel, each only once.");
    const out = list.map((w) => {
      const channel = w?.channel; if (!CHANNELS.includes(channel)) throw new Refusal(422, "CHANNEL", "Pick email, sms or whatsapp.");
      if (!connected.includes(channel)) throw new Refusal(422, "CHANNEL_NOT_CONNECTED", `${CALLED[channel]} is not connected, so nothing can be sent there. You can preview the message, or send it by email.`, { channel, connected });
      if (channel === "email" && w.formats !== undefined) { const f = cleanFormats(w.formats, was); if (f.format !== "link") for (const x of f.formats ?? [f.format]) P.mustFile(me, x); return { channel, ...f }; }
      const format = channel === "sms" ? "line" : w.format ?? w.formats?.[0] ?? (channel === "email" ? "pdf" : "message");
      if (!WAYS[channel].includes(format)) throw new Refusal(422, "FORMAT", channel === "email" ? "That file type does not exist." : `${CALLED[channel]} takes a short message with a link, or a PDF.`);
      if (channel === "email" && format !== "link") P.mustFile(me, format);
      return { channel, format };
    });
    if (new Set(out.map((w) => w.channel)).size < out.length) throw new Refusal(422, "CHANNEL", "Pick at least one channel, each only once.");
    return out;
  }
  function mustReach(ways, readers) {
    const out = readers.filter((r) => r.outside); if (out.length && ways.some((w) => w.format === "link")) throw new Refusal(422, "LINK_NEEDS_SIGN_IN", `${out[0].label} can't sign in, so a link would not open for them. Attach a file instead.`);
  }
  /** A schedule may ask in other people's names, a click may not. So one made or changed just now reaches other people on the next day at the earliest:
      the next day where the schedule runs and where the campaign is, or picking a far time zone would make tomorrow a few minutes away. */
  const forOthers = (me, to) => me.tenant !== "demo" && to.some((k) => k !== me.id);
  const nextDay = (tz, camp) => [tz, camp?.timezone].filter(Boolean).map((z) => addDay(localDate(clock(), z))).sort().at(-1);
  const EARLIEST = "A schedule for other people starts on the day after it is made or changed, at the earliest.";
  const waitNote = (rule, timing) => {
    const day = Object.values(rule.waits ?? {}).filter((d) => d > localDate(clock(), timing.timezone)).sort().at(-1), first = day && nextRun({ ...rule, startsOn: day }, timing, now());
    return first ? `People you just added get their first one on ${M.niceDate(localDate(first, timing.timezone))} at ${rule.time}. Everyone else gets theirs as before.` : null;
  };
  const startNote = (rule, tz, first) => !rule.once && rule.startsOn && first && rule.startsOn > localDate(clock(), tz) ? `${rule.type === "condition" ? "We first check on" : "The next one goes out on"} ${M.niceDate(localDate(first, tz))} at ${rule.time}. ${EARLIEST}` : null;
  function firstRun(rule, timing) {
    const at = nextRun(rule, timing, now());
    if (!at && rule.startsOn && nextRun({ ...rule, startsOn: undefined }, timing, now())) throw new Refusal(422, "STARTS_TOMORROW", `${EARLIEST} That is ${M.niceDate(rule.startsOn)}, and this one would end before its first run. Pick a later end date, or send the report now.`, { startsOn: rule.startsOn });
    if (!at && rule.once && rule.startsOn > rule.once) notBefore(rule, rule.startsOn);
    if (!at && rule.once) throw new Refusal(422, "PASSED", PASSED);
    return at;
  }
  /** Who hears it, when, and about what: a change to these is a new click. The end date, the note and the file type are not. */
  const heart = (rule, tz) => { const { note, noteForPartners, channels, startsOn, waits, endsOn, waitUntil: until, ifNoNewData, draft, ...r } = rule; return JSON.stringify([tz, Object.entries(r).sort(([a], [b]) => a < b ? -1 : 1)]); };
  async function createSchedule(me, b) {
    P.must(me, "schedule");
    P.mustKnowPeople(me); // a run has to look its owner up, so say now if that can't work
    const item = store.open(me, b.reportId, "report"), ways = cleanWays(b, me), { channel, format } = ways[0];
    const to = cleanTo(me, b.to ?? "me", ways.some((w) => w.channel === "email") ? "email" : channel), { readers, skipped } = readersFor(me, to, item.audience, { scheduled: true }); mustReach(ways, readers);
    const draft = b.active === false, { rule, tz, camp } = await cleanWhen(b.when, item, me, b.timezone, { draft }), note = cleanNote(b.note);
    if (ways.length > 1 || ways[0].formats) rule.channels = ways;
    if (draft) rule.draft = true; else if (forOthers(me, to)) notBefore(rule, nextDay(tz, camp)); // nobody gets anything from a draft, access included
    if (note) { mustConfirmNote(note, readers, b.noteForPartners); Object.assign(rule, { note, noteForPartners: b.noteForPartners === true }); }
    if (!draft) mustHaveAsked(me, readers, specOf(me, item), { message: note, ok: b.typedOk });
    const s = { id: newId("c"), item_id: item.id, owner: me.id, name: String(b.name || item.title).slice(0, 120), rule: JSON.stringify(rule), timezone: tz, campaign: camp?.id ?? null, channel, recipients: JSON.stringify(to), format, active: draft ? 0 : 1,
      next_run_at: draft ? null : firstRun(rule, { timezone: tz, cycles: camp?.cycles, endsOn: rule.endsOn }), created_at: now() };
    const accessGiven = db.tx(() => { db.insert("schedules", s); store.audit(me, "schedule.create", { item, schedule: s.id, to, channel: s.channel, ...(draft && { draft }) }); return draft ? [] : store.giveAccess(me, item, readers, "schedule"); });
    return { ...(await viewSchedule(db.get("SELECT * FROM schedules WHERE id = ?", s.id), me)), skipped, accessGiven, noAccess: readers.filter((r) => r.outside).map((r) => r.label) };
  }
  async function changeSchedule(me, id, b) {
    P.must(me, "schedule");
    const s = mine(me, id), item = store.open(me, s.item_id, "report"), rule0 = JSON.parse(s.rule);
    const mustBeAhead = () => { if (rule0.once && itsRun(s)) throw new Refusal(409, "FINISHED", "This was sent once and is finished. Make a new one to send it again."); }; mustBeAhead();
    const asked = b.channels !== undefined || b.channel !== undefined || b.format !== undefined || b.formats !== undefined, had = rule0.channels ?? [{ channel: s.channel, format: s.format }]; // pausing one whose channel isn't connected must stay possible
    const ways = asked ? cleanWays(b.channels !== undefined ? b : { channel: b.channel ?? s.channel, formats: b.formats ?? (b.format === undefined && (b.channel ?? s.channel) === s.channel ? rule0.channels?.[0].formats : undefined), format: b.format ?? (b.channel && b.channel !== s.channel ? undefined : s.format ?? undefined) }, me, rule0.channels?.some((w) => w.formats) ? undefined : had.find((w) => w.channel === "email")?.format) : had, { channel, format } = ways[0];
    if (!asked) for (const w of ways) if (w.channel === "email" && w.format !== "link") for (const f of w.formats ?? [w.format]) P.mustFile(me, f);
    const to = b.to !== undefined || channel !== s.channel ? cleanTo(me, b.to ?? JSON.parse(s.recipients).map((k) => k.replace(/^mail:/, "")), channel, JSON.parse(s.recipients)) : JSON.parse(s.recipients);
    const { readers } = readersFor(me, to, item.audience, { scheduled: true }); mustReach(ways, readers);
    const w = b.when || b.timezone ? await cleanWhen(b.when ?? whenOf(rule0), item, me, b.timezone ?? s.timezone, { draft: !(b.active ?? s.active) }) : null;
    const rule = { ...(w?.rule ?? rule0) }, note = b.note === undefined ? rule0.note : cleanNote(b.note), marked = b.noteForPartners ?? (b.note === undefined ? rule0.noteForPartners : undefined);
    delete rule.channels; if (ways.length > 1 || ways[0].formats) rule.channels = ways;
    // Asked again only for what is new: a changed message, people just added, or a draft or pause that ends.
    const fresh = to.filter((k) => !JSON.parse(s.recipients).includes(k)), wakes = b.active === true && !s.active;
    if (b.active ?? s.active) { if (wakes || fresh.length) mustHaveAsked(me, readersFor(me, wakes ? to : fresh, item.audience, { scheduled: true }).readers, specOf(me, item), { ok: b.typedOk }); if (wakes || fresh.length || note !== rule0.note) mustHaveAsked(me, readers, { sections: [] }, { message: note, ok: b.typedOk }); }
    mustConfirmNote(note, readers, marked); delete rule.note; delete rule.noteForPartners; if (note) Object.assign(rule, { note, noteForPartners: marked === true });
    const tz = w?.tz ?? s.timezone, active = b.active === undefined ? s.active : Number(Boolean(b.active));
    delete rule.draft; if (rule0.draft && !active) rule.draft = true; const opening = rule0.draft && active;
    const timing = { timezone: tz, cycles: campaigns().find((c) => c.id === (w ? w.camp?.id : s.campaign))?.cycles, endsOn: rule.endsOn };
    // A different condition starts fresh; otherwise areas already reported stay reported.
    const state = JSON.stringify(rule.condition) === JSON.stringify(rule0.condition) ? s.state : "{}";
    const before = new Set(JSON.parse(s.recipients)), added = to.filter((k) => !before.has(k)); // only people just added, so editing the time does not undo a revoke
    delete rule.startsOn; delete rule.waits; if (rule.once) rule.startsOn = rule.once; if (forOthers(me, to)) {
      const day = nextDay(tz, w ? w.camp : campaigns().find((c) => c.id === s.campaign)), today = localDate(clock(), tz), whole = (active && !s.active) || heart(rule, tz) !== heart(rule0, s.timezone);
      const from = whole ? day : rule0.startsOn; if (from) notBefore(rule, from); // a wait that is still running isn't shortened by another change
      const waits = { ...rule0.waits, ...Object.fromEntries(added.filter((k) => k !== me.id).map((k) => [k, day])) }, left = Object.entries(waits).filter(([k, d]) => to.includes(k) && d > today && !(d <= rule.startsOn));
      if (left.length === to.length) rule.startsOn = left.map(([, d]) => d).sort()[0]; // nobody else is on it
      if (left.length) rule.waits = Object.fromEntries(left);
      if (active && left.length) firstRun({ ...rule, startsOn: left.map(([, d]) => d).sort().at(-1) }, timing); // refused when they would never get one
    }
    const next = active ? firstRun(rule, timing) : null;
    const accessGiven = db.tx(() => {
      mustBeAhead(); // it may have gone out while we were asking
      db.run("UPDATE schedules SET name = ?, rule = ?, timezone = ?, campaign = ?, channel = ?, recipients = ?, format = ?, active = ?, state = ?, next_run_at = ? WHERE id = ?",
        String(b.name ?? s.name).slice(0, 120), JSON.stringify(rule), tz, w ? w.camp?.id ?? null : s.campaign, channel, JSON.stringify(to), format, active, state, next, id);
      store.audit(me, "schedule.change", { item, schedule: id, changed: Object.keys(b) });
      const news = rule.draft ? [] : opening ? to : added;
      return news.length ? store.giveAccess(me, item, readersFor(me, news, item.audience, { scheduled: true }).readers, "schedule") : [];
    });
    return { ...(await viewSchedule(db.get("SELECT * FROM schedules WHERE id = ?", id), me)), accessGiven };
  }
  function removeSchedule(me, id) { const s = mine(me, id); db.tx(() => { db.run("UPDATE schedules SET deleted = 1, active = 0, next_run_at = NULL WHERE id = ?", id); store.audit(me, "schedule.delete", { item: store.row(s.item_id), schedule: id }); }); }
  async function testSchedule(me, id, { to = "me" } = {}) {
    P.must(me, "schedule");
    const s = mine(me, id); store.open(me, s.item_id, "report");
    const plan = { ...planOf(s), ...(to === "everyone" ? {} : { to: [me.id] }) };
    // A double click lands on the same slot, and the database allows one run per slot.
    const slot = `test:${to === "everyone" ? "everyone" : "me"}:${Math.floor(+clock() / 10000)}`;
    let runId, duplicate = false;
    try { runId = startRun({ schedule_id: id, item_id: s.item_id, slot, by: me.id, trigger: "test", plan }); }
    catch (e) { if (!isDuplicate(e)) throw e; duplicate = true; runId = db.get("SELECT id FROM runs WHERE schedule_id = ? AND slot = ?", id, slot).id; }
    if (!duplicate) await execute(runId, me);
    const run = db.get("SELECT * FROM runs WHERE id = ?", runId), p = JSON.parse(run.plan);
    return { ...viewRun(run, me), duplicate, conditionMet: p.condition ? Boolean(p.metNow) : undefined };
  }
  async function schedules(me, reportId) { return Promise.all(db.all("SELECT s.* FROM schedules s JOIN items i ON i.id = s.item_id WHERE s.owner = ? AND s.deleted = 0 AND i.deleted = 0 ORDER BY s.created_at DESC", me.id).filter((s) => !reportId || s.item_id === reportId).map((s) => viewSchedule(s, me))); }
  const runs = (me, id) => { mine(me, id); return db.all("SELECT * FROM runs WHERE schedule_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 100", id).map((r) => viewRun(r, me)); };

  /** Send now. The same thing to the same people within a minute is one send. */
  async function sendNow(me, item, b) {
    if (b.channels !== undefined) throw new Refusal(422, "CHANNEL", "Send now takes one channel at a time.");
    const ways = cleanWays(b, me), [{ format, formats }] = ways, to = cleanTo(me, b.to, b.channel), { readers, skipped } = readersFor(me, to, item.audience); mustReach(ways, readers);
    const note = cleanNote(b.note), version = store.view(me, item).version, dates = cleanRange(b.range, true), last = dates?.from ? dates : dates?.last;
    mustConfirmNote(note, readers, b.noteForPartners); mustHaveAsked(me, readers, specOf(me, item), { message: note, ok: b.typedOk });
    const key = createHash("sha256").update(JSON.stringify([me.id, item.id, version, b.channel, [...to].sort(), format, note, b.noteForPartners === true, ...(formats || last ? [formats ?? null, last ?? null] : [])])).digest("hex");
    const { runId, shareId, duplicate, access } = db.tx(() => {
      const old = db.get("SELECT id, run_id FROM shares WHERE dedupe = ? AND at > ?", key, new Date(+clock() - MIN).toISOString());
      if (old) return { runId: old.run_id, shareId: old.id, duplicate: true };
      const id = newId("s"), run = startRun({ schedule_id: null, item_id: item.id, slot: now(), by: me.id, trigger: "share", plan: { to, version, channel: b.channel, format, ...(formats && { formats }), ...(last && { last }), note, noteForPartners: b.noteForPartners === true } });
      const access = b.channel === "email" ? store.giveAccess(me, item, readers, "email") : [];
      db.insert("shares", { id, item_id: item.id, channel: b.channel, who_kind: "send", who: JSON.stringify(to), right: null, by: me.id, at: now(), note: note || null, run_id: run, dedupe: key });
      return { runId: run, shareId: id, duplicate: false, access };
    });
    if (!duplicate) await execute(runId, me);
    return { id: shareId, channel: b.channel, simulated: b.channel !== "email", notice: b.channel === "email" ? "Test only: this went to the test inbox, not to real people." : M.SIMULATED, duplicate, skipped, accessGiven: access ?? store.giveAccess(me, item, readers, "email", { dry: true }), noAccess: readers.filter((r) => r.outside).map((r) => r.label), readers: readers.length, runId, ...(({ id, ...v }) => v)(viewRun(db.get("SELECT * FROM runs WHERE id = ?", runId), me)) };
  }

  /** Sends again, only to the people whose file was missing, the same version as before. */
  async function tryAgain(me, runId) {
    const old = db.get("SELECT * FROM runs WHERE id = ?", String(runId)), item = old && store.row(old.item_id);
    if (!old || old.by !== me.id || !item || item.deleted) throw new Refusal(404, "NOT_FOUND", "This sending does not exist, or it is not yours.");
    P.mustSee(me, item, store.grants(item.id));
    const plan = JSON.parse(old.plan), missing = withoutFile(old.id).filter((m) => m.canTryAgain);
    if (!missing.length) throw new Refusal(409, "NOTHING_MISSING", "There is no file left that trying again could add.");
    const to = missing.map((m) => m.id); readersFor(me, to, item.audience, { scheduled: Boolean(old.schedule_id) });
    const { version, channel, format, note, noteForPartners, last } = plan, formats = formatsOf(plan), id = newId("s");
    const run = db.tx(() => {
      const again = db.get("SELECT 1 FROM runs WHERE status = 'running' AND trigger = 'share' AND json_extract(plan, '$.again') = ?", old.id);
      if (again) throw new Refusal(409, "BUSY", "We are already trying again.");
      const run = startRun({ schedule_id: null, item_id: item.id, slot: now(), by: me.id, trigger: "share", plan: { to, version, channel, format, ...(formats && { formats }), note, noteForPartners, last, again: old.id } });
      db.insert("shares", { id, item_id: item.id, channel, who_kind: "send", who: JSON.stringify(to), right: null, by: me.id, at: now(), note: note || null, run_id: run });
      return run;
    });
    await execute(run, me);
    const got = new Set(db.all("SELECT to_key, detail FROM messages WHERE run_id = ? AND status = 'sent'", run).filter((m) => { const a = JSON.parse(m.detail).attachment; return a?.attached && !a.error; }).map((m) => m.to_key));
    for (const m of db.all("SELECT id, to_key, detail FROM messages WHERE run_id = ?", old.id)) if (got.has(m.to_key)) db.run("UPDATE messages SET detail = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(m.detail), fileCameIn: run }), m.id);
    const { id: r, ...rest } = viewRun(db.get("SELECT * FROM runs WHERE id = ?", run), me); return { id, runId: r, channel, readers: to.length, ...rest };
  }
  /** Who this person may send this report to, by name. Nobody is chosen in advance. */
  async function peopleFor(me, item, { scheduled = false, audience = "internal" } = {}) {
    P.mustKnowPeople(me);
    if (!item && !["internal", "partner"].includes(audience)) throw new Refusal(422, "AUDIENCE", "Audience is either internal or partner.");
    const own = item ? await placesOf(store.view(me, item, { full: true }).spec, me) : null, inside = (p) => { const reach = P.meet(me, p); return !own || own.some((c) => P.meet({ area: c }, { area: reach }) !== undefined); };
    const may = P.everyone(me.tenant).filter((p) => p.id !== me.id && P.hasData(p)).filter((p) => { try { P.mustReceive(me, p, item?.audience ?? audience, { scheduled }); return true; } catch { return false; } }), lines = P.linesFor(may), people = may
      .map((p) => ({ id: p.id, ...lines.get(p.id), label: p.label, role: p.role, roleLabel: P.roles()[p.role].label, area: { code: p.area, label: P.placeLabel(p.area) }, inReport: inside(p), gets: !scheduled && isAway(p) ? "link" : "report", ...(!inside(p) && { why: `This report is about ${namesOf(own)}, which is outside their area.` }) }));
    return { me: { id: me.id, label: me.label }, people, groups: Object.keys(P.roles()).map((role) => ({ key: `role:${role}`, label: everyRole(`role:${role}`), people: people.filter((p) => p.role === role).map((p) => p.id) })).filter((g) => g.people.length), selected: [], linkNote: !scheduled && people.some(isAway) ? "They get a link, without figures or a file. Each of them signs in to see the figures for their own area." : null, note: people.length ? null : "There is nobody you can send this to. You can still send it to yourself." };
  }

  const STATUS = { sent: "Delivered to the test inbox", sending: "On its way", failed: "Not delivered", simulated: M.SIMULATED, skipped: "Nothing to send" };
  function inbox(me) {
    return db.all("SELECT m.*, i.kind, i.version AS item_version FROM messages m LEFT JOIN items i ON i.id = m.item_id WHERE m.to_key = ? AND m.status IN ('sent','simulated') ORDER BY m.at DESC, m.rowid DESC LIMIT 200", me.id).map((m) => {
      const d = JSON.parse(m.detail);
      return { id: m.id, channel: m.channel, simulated: Boolean(m.simulated), status: m.status, statusLabel: m.channel === "app" ? "In the app" : STATUS[m.status], at: m.at, subject: m.subject, text: m.text, html: m.html, parts: d.parts, size: d.size, attachment: d.attachment ?? null,
        report: m.item_id ? { id: m.item_id, title: store.titleFor(me, store.row(m.item_id)) } : null, version: m.version, newerVersion: Boolean(m.version && m.item_version > m.version), dates: d.dates ?? null, figures: parse(m.figures), link: m.item_id ? linkFor({ id: m.item_id }, me, parse(m.detail)?.place, d.campaign ? null : m.version, d.campaign) : null, openInTestInbox: d.inboxId ? `${mailer.inbox}/view/${d.inboxId}` : null };
    });
  }
  /** For setup.mjs: the same rules for times, files and words. */
  const tools = { cleanWhen, cleanFormats, attachAll, compose, linkFor, describeRule, whenOf, plainOf, firstRun, waitUntil, LINK_ONLY, notBeforeIf: (yes, rule, tz, camp) => { if (yes) notBefore(rule, nextDay(tz, camp)); } };
  return { tools, forget: reading.forget, tick, execute, preview, prepare, sendNow, createSchedule, changeSchedule, removeSchedule, testSchedule, schedules, runs, checkWhen, inbox, linkFor, tryAgain, peopleFor, tell, keepFigures, campaigns, campaignsFor, campaignOf, viewRun, localTime };
}
