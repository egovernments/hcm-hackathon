import { randomBytes, randomUUID } from "node:crypto";
import { addDays, readable, readableRange, startOfWeek } from "./dates.js";
import { buildIcs } from "./ics.js";
import { REASONS } from "./replies.js";
import { SHARED, actsFor, withRounds } from "./rounds.js";

const UPCOMING_DAYS = 14;
const MAX_LISTED = 20;
const ESCALATE_DAYS = 21; // a coordinator hears about undecided overlaps this close
const LINK_DAYS = 30; // how long an email can be used to update plans without signing in
const STALE_DAYS = 14, STALE_AHEAD = 30; // ask about plans untouched this long that start this soon
/** A subscriber follows a district, or an organisation's own campaigns. This is how the second is stored. */
export const orgTopic = (orgId) => `org:${orgId}`;
const listed = (words) => new Intl.ListFormat("en").format(words);
const REFUSED = { withdrew: "withdrew its proposal for a joint round", left: "left the joint round", declined: "declined the joint round" };
const DECISIONS = { combine: "would like to run these together", clash: "decided: needs a date change", dismissed: "decided: no problem" };

/** Email to people who never log in. `mailer` is null when SMTP is not set up; nothing is then marked as sent. */
export const createNotifier = ({ store, mailer, from, publicUrl, windowDays, today }) => {
  const districtName = (code) => store.one("SELECT name FROM districts WHERE code = ?", code)?.name || code;
  const orgOf = (topic) => (topic.startsWith("org:") ? store.one("SELECT id, name, role FROM orgs WHERE id = ?", topic.slice(4)) : null);
  const topicName = (topic) => orgOf(topic)?.name || districtName(topic);
  const contactOf = (orgId) => store.one("SELECT email FROM subscribers WHERE district = ? AND confirmed = 1", orgTopic(orgId))?.email;
  const send = (message) => mailer.sendMail({ from, ...message });
  let queue = Promise.resolve();

  const notifier = {
    enabled: Boolean(mailer),
    topicName,

    subscribe: async (email, district) => {
      const token = randomBytes(24).toString("base64url");
      const existing = store.one("SELECT * FROM subscribers WHERE email = ? AND district = ?", email, district);
      if (existing?.confirmed) return; // the page gives the same answer, so it does not reveal who subscribes
      if (existing) store.run("UPDATE subscribers SET token = ? WHERE id = ?", token, existing.id);
      else store.run("INSERT INTO subscribers (id, email, district, token) VALUES (?,?,?,?)", randomUUID(), email, district, token);
      await send({ to: email, subject: `Confirm campaign alerts for ${topicName(district)}`, text: `Someone asked to send campaign alerts for ${topicName(district)} to this address.\n\nTo confirm, open:\n${publicUrl}/subscription?token=${token}\n\nIf this was not you, ignore this email.` });
    },

    /** The message a coordinator wrote, to one worker. */
    tellWorker: (worker, campaign, message, by) => send({
      to: worker.email, subject: `${worker.name}, a message about ${campaign.name}`,
      text: `Hello ${worker.name},\n\n${message}\n\nCampaign: ${campaign.name}\nDates: ${readableRange(campaign.start, campaign.end)}\nWhere: ${campaign.districts.map(districtName).join(", ")}\n\nSent by ${by}. If this is not meant for you, please tell them.`,
    }),

    /** Runs one at a time: two runs at once could both send an alert before either marks it as sent. */
    run: () => {
      const result = queue.then(() => notifier.sendAlerts());
      queue = result.catch(() => {});
      return result;
    },

    /** For an organisation in a joint round: what it is asked, and what the others did. A coordinator hears for HCM campaigns. */
    roundNews: (org, rounds, done, day) => rounds.flatMap((r) => {
      if (!r.members.some((m) => actsFor(org, m.campaign)) || !r.members.some((m) => m.campaign.end >= day)) return [];
      const where = r.districts.map(districtName).join(", ");
      const names = (members) => listed(members.map((m) => `${m.campaign.name} (${m.campaign.org})`));
      const plan = `${names(r.live)} in ${where}, ${readableRange(r.start, r.end)}.\n  Sharing ${listed(r.shared.map((k) => SHARED[k]))}. Led by ${store.one("SELECT name FROM orgs WHERE id = ?", r.lead)?.name}.${r.note ? ` Note: ${r.note}` : ""}`;
      const news = [];
      const asked = r.live.filter((m) => r.waiting.includes(m.campaignId) && actsFor(org, m.campaign));
      if (asked.length) {
        news.push({ item: `round:${r.id}:ask`, subject: `Joint round proposed in ${where}: reply by ${readable(r.replyBy)}`, text: `- Please reply by ${readable(r.replyBy)}: ${plan}` });
        if (r.late) news.push({ item: `round:${r.id}:late`, subject: `Still waiting for your reply: joint round in ${where}`, text: `- Your reply was due ${readable(r.replyBy)}: ${plan}` });
      }
      if (r.status === "agreed") news.push({ item: `round:${r.id}:agreed:${r.agreedAt}`, subject: `Joint round agreed in ${where}`, text: `- Agreed: ${plan}` });
      if (r.status === "review") { const text = r.changes.map((x) => x.text).join(" "); news.push({ item: `round:${r.id}:review:${text}`, subject: `Joint round in ${where} needs another look`, text: `- Needs another look: ${text}\n  ${plan}` }); }
      r.members.forEach((m) => {
        if (m.answer === "no" && !actsFor(org, m.campaign)) news.push({ item: `round:${r.id}:no:${m.campaignId}:${m.at}`, subject: `${m.by} ${REFUSED[m.how]} in ${where}`, text: `- ${m.by} ${REFUSED[m.how]} in ${where} (${m.campaign.name}): ${m.reason}${r.status === "ended" ? "\n  The joint round is over. Your campaign carries on as planned." : ""}` });
        else if (m.answer !== "no" && m.campaign.status === "cancelled") news.push({ item: `round:${r.id}:cancelled:${m.campaignId}`, subject: `${m.campaign.name} is cancelled`, text: `- ${m.campaign.name} (${m.campaign.org}), part of your joint round in ${where}, is cancelled.${r.status === "ended" ? " The joint round is over. Your campaign carries on as planned." : ""}` });
      });
      return news.filter((n) => !done.has(n.item));
    }),

    /** Coordinators hear that a draft was asked for. The owner hears what became of it. */
    draftNews: (org, campaigns, day) => {
      const requests = store.hcmRequests();
      return campaigns.filter((c) => c.end >= day && requests.has(c.id)).flatMap((c) => {
        const { status, by, at, reason, reference } = requests.get(c.id), item = `hcm:${c.id}:${status}:${at}`;
        const where = `${c.districts.length > 4 ? `${c.districts.length} districts` : c.districts.map(districtName).join(", ")}, ${readableRange(c.start, c.end)}`;
        if (status === "asked") return org.role === "coordinator" && c.orgId !== org.id ? [{ item, asks: true, subject: `${c.org} asks to run ${c.name} in HCM`, text: `- ${c.org} asks for a draft of ${c.name} in HCM: ${where}.` }] : [];
        if (c.orgId !== org.id || by === org.name) return [];
        if (status === "created") return [{ item, subject: `${c.name} is now a draft in HCM`, text: `- ${by} created a draft of ${c.name} in HCM: ${reference}. It starts only when its setup is completed there. Dates now come from HCM.` }];
        if (status === "declined") return [{ item, subject: `${c.name} will not be created in HCM`, text: `- ${by} declined to create ${c.name} in HCM: ${reason}\n  Your campaign stays in the calendar as it is.` }];
        return [{ item, subject: `The HCM draft of ${c.name} was removed`, text: `- The draft of ${c.name} was removed in HCM. Your own entry is back, and you can edit it again.` }];
      });
    },

    /** For an organisation: overlaps with its campaigns, what others decided, and plans to check. For a coordinator: a weekly list of undecided overlaps. */
    orgNews: (org, campaigns, allOverlaps, rounds, done, day, subscriberId = null) => {
      const own = allOverlaps.filter((o) => o.end >= day && [o.a.orgId, o.b.orgId].includes(org.id));
      const joint = notifier.roundNews(org, rounds, done, day);
      const flagged = own.filter((o) => o.open && !done.has(`overlap:${o.key}:${o.start}`));
      const decided = own.filter((o) => o.decision && o.decidedBy !== org.name && !done.has(`decision:${o.key}:${o.decidedAt}`));
      const stale = campaigns.filter((c) => c.orgId === org.id && !c.inHcm && c.status === "planned" && c.start >= day && c.start <= addDays(day, STALE_AHEAD) && c.updated < Date.parse(day) - STALE_DAYS * 86400000 && !done.has(`stale:${c.id}:${c.updated}`));
      const digest = `digest:${startOfWeek(day)}`;
      const undecided = org.role === "coordinator" && !done.has(digest) ? allOverlaps.filter((o) => !o.settled && o.end >= day && o.start <= addDays(day, ESCALATE_DAYS)) : [];
      const drafts = notifier.draftNews(org, campaigns, day).filter((n) => !done.has(n.item));
      const objections = store.replies(day).filter((r) => !r.answer && actsFor(org, r.campaign) && !done.has(`reply:${r.id}`));
      if (!objections.length && !drafts.length && !joint.length && !flagged.length && !decided.length && !stale.length && !undecided.length) return null;
      const line = (o) => {
        const [mine, other] = o.a.orgId === org.id ? [o.a, o.b] : [o.b, o.a];
        const contact = other.orgId !== org.id && contactOf(other.orgId);
        return `- Your ${mine.name} (${readableRange(mine.start, mine.end)}) and ${other.name} (${other.org}, ${readableRange(other.start, other.end)}) in ${o.districts.map(districtName).join(", ")}.\n  ${o.reason}${contact ? `\n  Contact ${other.org}: ${contact}` : ""}`;
      };
      const list = (title, items, text) => (items.length ? [title, ...items.slice(0, MAX_LISTED).map(text), ...(items.length > MAX_LISTED ? [`And ${items.length - MAX_LISTED} more in the calendar.`] : []), ""] : []);
      return {
        subject: joint.length ? joint.at(-1).subject
          : objections.length ? `${districtName(objections.at(-1).district)}: the dates of ${objections.at(-1).campaign.name} will not work`
          : drafts.length ? drafts.at(-1).subject
          : undecided.length ? `This week: ${undecided.length} campaign overlap${undecided.length === 1 ? "" : "s"} still open`
          : flagged.length ? `${flagged.length} campaign overlap${flagged.length === 1 ? "" : "s"} for ${org.name} to decide`
          : decided.length ? `A decision about ${org.name}'s campaigns` : `${org.name}: are these dates still correct?`,
        parts: [
          ...list("JOINT ROUNDS", joint, (n) => n.text),
          ...list("DATES THAT WILL NOT WORK IN A DISTRICT", objections, (r) => `- ${r.campaign.name}, ${readableRange(r.campaign.start, r.campaign.end)}: ${r.by ? `${r.by} says for ${districtName(r.district)}` : `someone who follows ${districtName(r.district)} says`}: ${REASONS[r.reason].toLowerCase()}.${r.note ? ` "${r.note}"` : ""}\n  Change the dates, or answer in the calendar.`),
          ...list("CAMPAIGNS AND HCM", drafts, (n) => n.text),
          ...list(`STILL OPEN, SECOND CAMPAIGN STARTS WITHIN ${ESCALATE_DAYS} DAYS`, undecided, (o) => `- ${readable(o.start)}: ${o.a.name} (${o.a.org}) and ${o.b.name} (${o.b.org}) in ${o.districts.length > 4 ? `${o.districts.length} districts` : o.districts.map(districtName).join(", ")}.${o.waiting ? ` ${o.decidedBy} recorded that dates must change, but they have not changed yet.` : ""}`),
          ...list("DECISIONS BY OTHERS", decided, (o) => `${line(o)}\n  ${o.decidedBy} ${DECISIONS[o.decision]}.${o.note ? ` Note: ${o.note}` : ""}`),
          ...list("OVERLAPS WITH YOUR CAMPAIGNS", flagged, line),
          ...list("ARE THESE DATES STILL CORRECT?", stale, (c) => `- ${c.name}: ${readableRange(c.start, c.end)}.`),
          ...(stale.length && subscriberId ? [`Confirm or change these dates without signing in (works for ${LINK_DAYS} days):\n${publicUrl}/plans?token=${store.createLink(subscriberId, LINK_DAYS)}`, ""] : []),
          !joint.length && !flagged.length && !decided.length && !undecided.length && !objections.length ? `Open the calendar: ${publicUrl}/#tab=${drafts.some((n) => n.asks) ? "meeting" : "calendar"}` : undecided.length ? `Go through them together: ${publicUrl}/#tab=meeting` : `Sign in and record what you agree: ${publicUrl}/#tab=${flagged.length || decided.length || joint.length ? "overlaps" : "meeting"}`,
        ],
        items: [...[...joint, ...drafts].map((n) => n.item), ...objections.map((r) => `reply:${r.id}`), ...flagged.map((o) => `overlap:${o.key}:${o.start}`), ...decided.map((o) => `decision:${o.key}:${o.decidedAt}`), ...stale.map((c) => `stale:${c.id}:${c.updated}`), ...(undecided.length ? [digest] : [])],
      };
    },

    /** One email per subscriber with everything new for their district or organisation. */
    sendAlerts: async () => {
      if (!mailer) return 0;
      const day = today();
      const everyCampaign = new Map(store.campaigns().map((c) => [c.id, c]));
      const campaigns = [...everyCampaign.values()].filter((c) => c.status !== "cancelled");
      const rounds = store.rounds(day);
      const allOverlaps = withRounds(store.overlaps(windowDays), rounds);
      const overlaps = allOverlaps.filter((o) => o.end >= day && o.decision !== "dismissed");
      let count = 0;
      for (const s of store.all("SELECT * FROM subscribers WHERE confirmed = 1")) {
        const done = new Set(store.all("SELECT item FROM sent WHERE subscriber_id = ?", s.id).map((r) => r.item));
        const org = orgOf(s.district);
        if (org) {
          const news = notifier.orgNews(org, campaigns, allOverlaps, rounds, done, day, s.id);
          if (!news) continue;
          try { await send({ to: s.email, subject: news.subject, text: [...news.parts, `Stop these emails: ${publicUrl}/subscription?token=${s.token}`].join("\n") }); } catch (e) {
            console.error("Alert email failed:", e.code || e.message);
            continue;
          }
          news.items.forEach((item) => store.run("INSERT INTO sent VALUES (?,?,?)", s.id, item, Date.now()));
          store.log("alert_sent", org.id, { organisation: true, items: news.items.length });
          count++;
          continue;
        }
        const agreedKey = (r) => `round:${r.id}:agreed:${r.agreedAt}`;
        const joint = rounds.filter((r) => r.agreedAt && r.districts.includes(s.district)).flatMap((r) => {
          const names = listed(r.members.filter((m) => m.answer === "yes").map((m) => `${m.campaign.name} (${m.campaign.org})`));
          if (r.status === "agreed" && !done.has(agreedKey(r))) return [{ item: agreedKey(r), text: `- ${names} will work together, ${readableRange(r.start, r.end)}, sharing ${listed(r.shared.map((k) => SHARED[k]))}.` }];
          // Only people who heard about the agreement need to hear that it is off
          if (r.status === "ended" && done.has(agreedKey(r)) && !done.has(`round:${r.id}:off`) && r.members.some((m) => m.campaign.end >= day)) return [{ item: `round:${r.id}:off`, text: `- No longer a joint round: ${listed(r.members.map((m) => m.campaign.name))}. Each campaign now runs on its own unless it is cancelled.` }];
          return [];
        });
        const newOverlaps = overlaps.filter((o) => o.districts.includes(s.district) && !o.joint.includes(s.district) && !done.has(`overlap:${o.key}:${o.start}`));
        // People booked staff around what we told them before, so say what moved or was cancelled
        const changes = store.all("SELECT * FROM told WHERE subscriber_id = ? AND end >= ?", s.id, day).flatMap((t) => {
          const c = everyCampaign.get(t.campaign_id);
          if (!c) return []; // hidden, not cancelled
          if (c.status === "cancelled") return [{ t, c, gone: true, text: `${t.name} (${c.org}), ${readableRange(t.start, t.end)}, is cancelled.` }];
          if (!c.districts.includes(s.district)) return [{ t, c, gone: true, text: `${t.name} (${c.org}), ${readableRange(t.start, t.end)}, no longer includes ${districtName(s.district)}.` }];
          return c.start === t.start && c.end === t.end ? [] : [{ t, c, text: `${c.name} (${c.org}) moved. New dates: ${readableRange(c.start, c.end)}. Before: ${readableRange(t.start, t.end)}.` }];
        });
        const changed = new Set(changes.map((x) => x.c.id));
        const upcoming = campaigns.filter((c) => !changed.has(c.id) && c.districts.includes(s.district) && c.start >= day && c.start <= addDays(day, UPCOMING_DAYS) && !done.has(`upcoming:${c.id}:${c.start}`));
        // Whoever said that dates will not work hears what the planners answered
        const answered = store.replies(day).filter((r) => r.who === `sub:${s.id}` && r.answer && !done.has(`answer:${r.id}:${r.answeredAt}`));
        if (!newOverlaps.length && !upcoming.length && !changes.length && !joint.length && !answered.length) continue;
        const place = districtName(s.district);
        const parts = changes.length ? ["CHANGED SINCE WE LAST TOLD YOU", ...changes.map((x) => `- ${x.text}`), ""] : [];
        if (answered.length) parts.push("ANSWERS TO WHAT YOU TOLD US", ...answered.map((r) => `- ${r.campaign.name} keeps its dates, ${readableRange(r.campaign.start, r.campaign.end)}. ${r.answeredBy}: "${r.answer}"`), "");
        if (joint.length) parts.push(`JOINT ROUNDS IN ${place.toUpperCase()}`, ...joint.map((n) => n.text), "");
        if (newOverlaps.length) parts.push(`OVERLAPS IN ${place.toUpperCase()}`, ...newOverlaps.map((o) => `- ${o.type === "clash" ? "Clash" : "Chance to combine"}: ${o.a.name} (${o.a.org}, ${readableRange(o.a.start, o.a.end)}) and ${o.b.name} (${o.b.org}, ${readableRange(o.b.start, o.b.end)}).\n  ${o.reason}`), "");
        if (upcoming.length) parts.push(`STARTING IN THE NEXT ${UPCOMING_DAYS} DAYS`, ...upcoming.map((c) => `- ${c.name} (${c.org}): ${readableRange(c.start, c.end)}, ${c.category}`), "");
        if (upcoming.length || newOverlaps.length || changes.some((x) => !x.gone)) parts.push(`Will some of these dates not work in ${place}? Tell the planners, no login needed: ${publicUrl}/reply?token=${s.token}`);
        parts.push(`See everything: ${publicUrl}/#district=${encodeURIComponent(s.district)}`, `Stop these emails: ${publicUrl}/subscription?token=${s.token}`);
        const involved = new Map([...upcoming, ...changes.map((x) => x.c), ...newOverlaps.flatMap((o) => [o.a, o.b])].map((c) => [c.id, c]));
        try {
          await send({
            to: s.email, text: parts.join("\n"),
            subject: changes.length ? `${place}: ${changes.length === 1 ? changes[0].text.replace(/\.$/, "") : `${changes.length} campaigns changed`}` : newOverlaps.length ? `${place}: ${newOverlaps.length} campaign overlap${newOverlaps.length === 1 ? "" : "s"} to look at` : joint.length ? `${place}: joint round news` : answered.length ? `${place}: an answer about ${answered[0].campaign.name}` : `${place}: campaigns starting soon`,
            icalEvent: { filename: "campaigns.ics", method: "PUBLISH", content: buildIcs({ title: `Campaigns in ${place}`, campaigns: [...involved.values()], overlaps: [], districtName }) },
          });
        } catch (e) {
          console.error("Alert email failed:", e.code || e.message); // left unsent, so the next run tries again
          continue;
        }
        [...joint.map((n) => n.item), ...answered.map((r) => `answer:${r.id}:${r.answeredAt}`), ...newOverlaps.map((o) => `overlap:${o.key}:${o.start}`), ...[...upcoming, ...changes.map((x) => x.c)].map((c) => `upcoming:${c.id}:${c.start}`)].forEach((item) => store.run("INSERT OR IGNORE INTO sent VALUES (?,?,?)", s.id, item, Date.now()));
        changes.filter((x) => x.gone).forEach((x) => store.run("DELETE FROM told WHERE subscriber_id = ? AND campaign_id = ?", s.id, x.c.id));
        involved.forEach((c) => { if (c.status !== "cancelled" && c.districts.includes(s.district)) store.run("INSERT OR REPLACE INTO told VALUES (?,?,?,?,?)", s.id, c.id, c.name, c.start, c.end); });
        store.log("alert_sent", null, { changes: changes.length, overlaps: newOverlaps.length, upcoming: upcoming.length });
        count++;
      }
      return count;
    },
  };
  return notifier;
};
