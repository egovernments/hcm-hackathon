import { readableRange } from "./dates.js";

export const SHARED = { visit: "the same visit", staff: "staff", transport: "transport", training: "training" };

/** Who answers for a campaign: its owner, or a coordinator when it comes from HCM, where no one can sign in. */
export const actsFor = (org, campaign) => Boolean(org) && (campaign.orgId === org.id || (org.role === "coordinator" && campaign.source === "HCM"));

/** What a side agreed to. Kept with its answer, so a later change to another campaign can be noticed. */
export const termsOf = (campaigns) => Object.fromEntries(campaigns.map((c) => [c.id, [c.start, c.end, c.category]]));

/**
 * Works out where a joint round stands from the campaigns as they are now. Nothing here is stored, so an HCM
 * campaign can change at any time without the round being touched.
 *   proposed  fewer than two sides have accepted
 *   agreed    two or more accepted, and nothing they relied on has changed
 *   review    agreed, but a campaign has since moved, changed category or left a district
 *   done      agreed, and every campaign is over
 *   ended     fewer than two campaigns are left, or no one accepted in time
 */
export const readRound = (round, campaigns, today, districtName) => {
  // Taking back your own proposal, leaving after you accepted, and turning one down are different things
  const how = (m) => (m.answer !== "no" ? null : !round.agreedAt && m.by === round.createdByName ? "withdrew" : Object.keys(m.terms).length ? "left" : "declined");
  const members = round.members.flatMap((m) => (campaigns.has(m.campaignId) ? [{ ...m, how: how(m), campaign: campaigns.get(m.campaignId) }] : []));
  const live = members.filter((m) => m.answer !== "no" && m.campaign.status !== "cancelled");
  const accepted = live.filter((m) => m.answer === "yes");
  const same = (c, start, end) => c.start === start && c.end === end;
  const covers = (c) => c.start <= round.start && c.end >= round.end;
  const aligned = live.length > 0 && live.every((m) => same(m.campaign, live[0].campaign.start, live[0].campaign.end));
  // If everyone has moved together, those are the dates now
  const { start, end } = aligned ? live[0].campaign : round;

  const changes = new Map(), look = new Set();
  const note = (campaign, text) => changes.set(`${campaign.id}${text}`, { campaign: campaign.id, text });
  accepted.forEach((m) => accepted.forEach(({ campaign: c }) => {
    const [wasStart, wasEnd, wasCategory] = m.terms[c.id] || [c.start, c.end, c.category];
    if (c.id === m.campaign.id) return; // a side does not need to be told about its own change
    // A campaign that still runs on every agreed day has kept its promise
    if (!aligned && !same(c, wasStart, wasEnd) && !covers(c)) { look.add(m.campaignId); note(c, `${c.name} moved. New dates: ${readableRange(c.start, c.end)}. Before: ${readableRange(wasStart, wasEnd)}.`); }
    if (c.category !== wasCategory) { look.add(m.campaignId); note(c, `${c.name} changed from ${wasCategory} to ${c.category}.`); }
  }));
  let blocked = false;
  live.forEach(({ campaign: c }) => {
    const gone = round.districts.filter((d) => !c.districts.includes(d));
    if (gone.length) { blocked = true; note(c, `${c.name} no longer covers ${gone.map(districtName).join(", ")}.`); }
  });

  const over = live.every((m) => m.campaign.end < today);
  const status = live.length < 2 ? "ended" : over ? (round.agreedAt ? "done" : "ended") : accepted.length < 2 ? "proposed" : look.size || blocked ? "review" : "agreed";
  const waiting = ["ended", "done"].includes(status) ? [] : live.filter((m) => m.answer === "waiting").map((m) => m.campaignId);
  const lead = [round.lead, ...live.map((m) => m.campaign.orgId)].find((id) => id === round.createdBy || live.some((m) => m.campaign.orgId === id)) ?? round.lead;
  return { ...round, members, live, accepted, status, start, end, waiting, lead, look: [...look], changes: [...changes.values()], blocked, started: start <= today, late: waiting.length > 0 && round.replyBy < today };
};

const isActive = (r) => ["proposed", "agreed", "review"].includes(r.status);
const has = (list, id) => list.some((m) => m.campaignId === id);

/** The unfinished round a campaign already has in any of these districts. */
export const activeRoundOf = (rounds, campaignId, districts) => rounds.find((r) => isActive(r) && has(r.live, campaignId) && r.districts.some((d) => districts.includes(d)));

/**
 * Adds to each overlap what joint rounds say about it, district by district:
 *   joint    districts where the two agreed to work together
 *   talking  districts where that is proposed, or needs another look
 *   waiting  a date change was agreed, but the two still meet
 *   settled  nothing left to do
 *   open     somebody still has to start: no decision, no agreement and no proposal. "Run together", which one
 *            side could record before joint rounds existed, is only its wish: the other side never answered
 */
export const withRounds = (overlaps, rounds) => {
  const live = rounds.filter((r) => r.status !== "ended");
  return overlaps.map((o) => {
    const joint = new Set(), talking = new Set();
    live.forEach((r) => {
      const agreed = ["agreed", "done"].includes(r.status) && has(r.accepted, o.a.id) && has(r.accepted, o.b.id);
      if (agreed || (has(r.live, o.a.id) && has(r.live, o.b.id))) r.districts.forEach((d) => (agreed ? joint : talking).add(d));
    });
    const left = o.districts.filter((d) => !joint.has(d));
    return { ...o, joint: o.districts.filter((d) => joint.has(d)), talking: left.filter((d) => talking.has(d)), waiting: o.decision === "clash" && left.length > 0, settled: !left.length || o.decision === "dismissed", open: (!o.decision || o.decision === "combine") && left.some((d) => !talking.has(d)) };
  });
};
