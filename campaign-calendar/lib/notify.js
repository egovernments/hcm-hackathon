import { randomBytes, randomUUID } from "node:crypto";
import { addDays, readable, readableRange, startOfWeek } from "./dates.js";
import { REMIND_DAYS } from "./emergency.js";
import { buildIcs } from "./ics.js";
import { REASONS } from "./replies.js";
import { SHARED, actsFor, withRounds } from "./rounds.js";
import { overlapsWith } from "./overlaps.js";
import { planState } from "./plans.js";

const UPCOMING_DAYS = 14;
const MAX_LISTED = 20;
const ESCALATE_DAYS = 21; // a coordinator hears about undecided overlaps this close
const LINK_DAYS = 30; // how long an email can be used to update plans without signing in
const STALE_DAYS = 14, STALE_AHEAD = 30; // ask about plans untouched this long that start this soon
/** A subscriber follows a district, or an organisation's own campaigns. This is how the second is stored. */
export const orgTopic = (orgId) => `org:${orgId}`;
const listed = (words) => new Intl.ListFormat("en").format(words);
const REFUSED = { withdrew: "withdrew its proposal for a joint round", left: "left the joint round", declined: "declined the joint round" };
const NOT_MERGED = { withdrew: "no longer asks to merge", left: "separated the merged campaigns", declined: "did not agree to merge" };
const DECISIONS = { combine: "would like to run these together", clash: "decided: needs a date change", dismissed: "decided: no problem" };

/** Email to people who never log in. `mailer` is null when SMTP is not set up; nothing is then marked as sent. */
export const createNotifier = ({ store, mailer, from, publicUrl, windowDays, today }) => {
  const districtName = (code) => store.one("SELECT name FROM districts WHERE code = ?", code)?.name || code;
  const orgOf = (topic) => (topic.startsWith("org:") ? store.one("SELECT id, name, role FROM orgs WHERE id = ?", topic.slice(4)) : null);
  const topicName = (topic) => orgOf(topic)?.name || districtName(topic);
  const contactOf = (orgId) => store.one("SELECT email FROM subscribers WHERE district = ? AND confirmed = 1 AND shared = 1", orgTopic(orgId))?.email;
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
      if (store.accountByEmail(email)?.id === orgOf(district)?.id) return void await send({ to: email, subject: "Confirm your email for the campaign calendar", text: `${topicName(district)} joined the shared campaign calendar with this address.\n\nTo confirm it, open:\n${publicUrl}/subscription?token=${token}\n\nAfter that you hear when a campaign overlaps yours, and you can reset a forgotten password.\n\nIf this was not you, ignore this email.` });
      await send({ to: email, subject: `Confirm campaign alerts for ${topicName(district)}`, text: `Someone asked to send campaign alerts for ${topicName(district)} to this address.\n\nTo confirm, open:\n${publicUrl}/subscription?token=${token}\n\nIf this was not you, ignore this email.` });
    },

    sendReset: (account, token) => send({ to: account.email, subject: "Choose a new password for the campaign calendar", text: `Someone asked for a new password for ${account.name}.\n\nTo choose one, open this link within one hour:\n${publicUrl}/password?token=${token}\n\nIf this was not you, ignore this email. The password stays the same.` }),

    /** The message a coordinator wrote, to one worker. */
    tellWorker: (worker, campaign, message, by) => send({
      to: worker.email, subject: `${worker.name}, a message about ${campaign.name}`,
      text: `Hello ${worker.name},\n\n${message}\n\nCampaign: ${campaign.name}\nDates: ${readableRange(campaign.start, campaign.end)}\nWhere: ${campaign.districts.map(districtName).join(", ")}\n\nSent by ${by}. If this is not meant for you, please tell them.`,
    }),

    /** An emergency alert to one person or organisation: "new", "update" when its message changed, or "over". */
    tellEmergency: (person, { title, districts, message, by }, news = "new") => {
      const where = listed(districts.map(districtName)), isOver = news === "over";
      return send({
        to: person.email, subject: `${{ new: "EMERGENCY", update: "EMERGENCY, new message", over: "Over" }[news]}: ${title}, ${where}`,
        text: `${person.name ? `Hello ${person.name},` : "Hello,"}\n\n${isOver ? `The emergency alert "${title}" in ${where} is over.` : message}${news === "new" && person.campaigns ? `\n\nYou have a campaign there soon. Check with ${by} whether its dates still work:\n${person.campaigns.map((c) => `- ${c.name}, ${readableRange(c.start, c.end)}`).join("\n")}` : ""}\n\nWhere: ${where}\nSent by ${by} from the campaign calendar: ${publicUrl}\nIf this is not meant for you, please tell them.`,
      });
    },

    /** Tells coordinators that an alert goes away soon, so that a real emergency is not forgotten. Once for each last day. */
    remindEmergencies: async () => {
      const day = today();
      store.forgetEmergencies(day);
      if (!mailer) return;
      for (const e of store.emergencies(day).filter((x) => x.until <= addDays(day, REMIND_DAYS) && x.reminded !== x.until)) {
        const where = listed(e.districts.map(districtName)), to = [...new Set(store.all("SELECT id FROM orgs WHERE role = 'coordinator'").map((o) => store.alertEmail(o.id)).filter(Boolean))];
        const sent = await Promise.all(to.map((email) => send({
          to: email, subject: `Still an emergency? ${e.title} shows until ${readable(e.until)}`,
          text: `Hello,\n\nThe emergency alert "${e.title}" in ${where} shows on the calendar until ${readable(e.until)}. After that day it goes away by itself. That does not mean that the emergency is over, and nobody is told.\n\nIs it still going on? Open the alert, choose Change, and pick a later day.\nIs it over? Open the alert and choose End this alert. The people who were warned can then hear it.\n\n${publicUrl}`,
        }).then(() => true, (x) => { console.error("Emergency reminder failed:", x.code || x.name); return false; })));
        if (sent.includes(true)) store.remindedOfEmergency(e.id, e.until);
      }
    },

    /** Runs one at a time: two runs at once could both send an alert before either marks it as sent. */
    run: () => {
      const result = queue.then(async () => { await notifier.remindEmergencies(); return notifier.sendAlerts(); });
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
      if (r.merge) {
        const push = (key, subject, body) => news.push({ item: `round:${r.id}:${key}`, subject: `${subject} in ${where}`, text: `- ${body}` }), both = `${names(r.live)} in ${where}, ${readableRange(r.start, r.end)}`;
        const others = r.members.some((m) => !actsFor(org, m.campaign)); // no news about what you did alone
        if (r.live.some((m) => r.waiting.includes(m.campaignId) && actsFor(org, m.campaign))) {
          push("ask", "Please answer: merge campaigns", `${r.createdByName} asks to show these as one on the calendar: ${both}.${r.note ? ` "${r.note}"` : ""}\n  Your campaign keeps its own dates and results. Please reply by ${readable(r.replyBy)}.`);
          if (r.late) push("late", "Still waiting for your answer about a merge", `Your answer was due ${readable(r.replyBy)}: ${both}.`);
        }
        if (r.status === "agreed" && others) push(`agreed:${r.agreedAt}`, "Merged", `Now one on the calendar: ${both}.`);
        if (r.split && r.agreedAt && others) push("split", "No longer merged", `${names(r.members)} are separate again. ${r.split}`);
        r.members.forEach((m) => { if (m.answer === "no" && !actsFor(org, m.campaign)) push(`no:${m.campaignId}:${m.at}`, `${m.by} ${NOT_MERGED[m.how]}`, `${m.by} ${NOT_MERGED[m.how]}: ${names(r.members)} in ${where}.${m.reason ? ` "${m.reason}"` : ""} Your campaign carries on as planned.`); });
        return news.filter((n) => !done.has(n.item));
      }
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

    /**
     * For an organisation: campaigns near its own that moved or were cancelled since we last told it.
     * `still` holds the pairs that go on overlapping, so that they are not listed a second time.
     */
    neighbourNews: (org, everyCampaign, own, subscriberId, day) => {
      const mine = [...everyCampaign.values()].filter((c) => c.orgId === org.id && c.status !== "cancelled" && c.end >= day), still = new Set(), names = (list) => listed(list.map((c) => c.name));
      const moves = store.all("SELECT * FROM told WHERE subscriber_id = ? AND end >= ?", subscriberId, day).flatMap((t) => {
        const c = everyCampaign.get(t.campaign_id), off = c?.status === "cancelled";
        if (!c || (!off && c.start === t.start && c.end === t.end)) return [];
        const met = overlapsWith({ ...c, start: t.start, end: t.end }, mine, windowDays).map((o) => o.other);
        if (!met.length) return []; // our own campaign moved away first
        const pairs = own.filter((o) => [o.a.id, o.b.id].includes(c.id)), stays = met.filter((m) => pairs.some((o) => [o.a.id, o.b.id].includes(m.id))), left = met.filter((m) => !stays.includes(m));
        pairs.filter((o) => stays.some((m) => [o.a.id, o.b.id].includes(m.id))).forEach((o) => still.add(o.key));
        const clear = left.filter((m) => !own.some((o) => [o.a.id, o.b.id].includes(m.id))), rest = left.filter((m) => !clear.includes(m));
        const what = off ? `${t.name} (${c.org}), ${readableRange(t.start, t.end)}, is cancelled.` : `${c.name} (${c.org}) moved. New dates: ${readableRange(c.start, c.end)}. Before: ${readableRange(t.start, t.end)}.`;
        return [{ what, text: `- ${what}${stays.length ? `\n  It still meets your ${names(stays)}.` : ""}${rest.length ? `\n  It no longer meets your ${names(rest)}.` : ""}${clear.length ? `\n  The dates of your ${names(clear)} are now clear.` : ""}` }];
      });
      return { moves, still };
    },

    /** For an organisation: overlaps with its campaigns, what others decided, and plans to check. For a coordinator: a weekly list of undecided overlaps. */
    orgNews: (org, campaigns, allOverlaps, rounds, done, day, subscriberId = null, { moves = [], still = new Set() } = {}) => {
      const own = allOverlaps.filter((o) => o.end >= day && [o.a.orgId, o.b.orgId].includes(org.id));
      const joint = notifier.roundNews(org, rounds, done, day);
      const flagged = own.filter((o) => o.open && !done.has(`overlap:${o.key}:${o.start}`));
      const decided = own.filter((o) => o.decision && o.decidedBy !== org.name && !done.has(`decision:${o.key}:${o.decidedAt}`));
      const stale = campaigns.filter((c) => c.orgId === org.id && c.status === "planned" && c.start >= day && c.start <= addDays(day, STALE_AHEAD) && c.updated < Date.parse(day) - STALE_DAYS * 86400000 && !done.has(`stale:${c.id}:${c.updated}`));
      const digest = `digest:${startOfWeek(day)}`;
      const undecided = org.role === "coordinator" && !done.has(digest) ? allOverlaps.filter((o) => !o.settled && o.end >= day && o.start <= addDays(day, ESCALATE_DAYS)) : [];
      const state = planState(store, day), plans = campaigns.map((c) => ({ c, ...state(c, org).request })).filter((p) => p.state);
      const asked = plans.filter((p) => p.c.orgId === org.id && p.state === "asked" && !done.has(`plan:${p.c.id}:${p.at}`));
      const replyItem = (p) => (p.state === "kept" ? `kept:${p.c.id}:${p.repliedAt}` : `changed:${p.c.id}:${p.at}`);
      const replied = org.role === "coordinator" ? plans.filter((p) => p.state !== "asked" && !done.has(replyItem(p))) : [];
      const linked = store.sheet(org.id), sheet = linked?.news_at && !done.has(`sheet:${linked.news_at}`) ? [linked] : [];
      const objections = store.replies(day).filter((r) => !r.answer && actsFor(org, r.campaign) && !done.has(`reply:${r.id}`));
      if (!objections.length && !joint.length && !flagged.length && !decided.length && !stale.length && !undecided.length && !moves.length && !asked.length && !replied.length && !sheet.length) return null;
      const line = (o) => {
        const [mine, other] = o.a.orgId === org.id ? [o.a, o.b] : [o.b, o.a];
        const contact = other.orgId !== org.id && contactOf(other.orgId);
        return `- Your ${mine.name} (${readableRange(mine.start, mine.end)}) and ${other.name} (${other.org}, ${readableRange(other.start, other.end)}) in ${o.districts.map(districtName).join(", ")}.\n  ${o.reason}${contact ? `\n  Contact ${other.org}: ${contact}` : ""}`;
      };
      const list = (title, items, text) => (items.length ? [title, ...items.slice(0, MAX_LISTED).map(text), ...(items.length > MAX_LISTED ? [`And ${items.length - MAX_LISTED} more in the calendar.`] : []), ""] : []);
      return {
        subject: joint.length ? joint.at(-1).subject
          : objections.length ? `${districtName(objections.at(-1).district)}: the dates of ${objections.at(-1).campaign.name} will not work`
          : moves.length ? (moves.length === 1 ? moves[0].what.replace(/\.$/, "") : `${moves.length} campaigns near yours changed`)
          : asked.length ? `${asked.at(-1).by} asks you to change ${asked.at(-1).c.name}`
          : replied.length ? (replied.at(-1).state === "kept" ? `${replied.at(-1).c.org} keeps the dates of ${replied.at(-1).c.name}` : `${replied.at(-1).c.org} changed ${replied.at(-1).c.name}`)
          : undecided.length ? `This week: ${undecided.length} campaign overlap${undecided.length === 1 ? "" : "s"} still open`
          : flagged.length ? `${flagged.length} campaign overlap${flagged.length === 1 ? "" : "s"} for ${org.name} to decide`
          : decided.length ? `A decision about ${org.name}'s campaigns` : sheet.length ? `Your ${sheet[0].kind} ${sheet[0].state === "ok" ? "was read" : "needs a look"}` : `${org.name}: are these dates still correct?`,
        parts: [
          ...list("JOINT ROUNDS", joint, (n) => n.text),
          ...list("DATES THAT WILL NOT WORK IN A DISTRICT", objections, (r) => `- ${r.campaign.name}, ${readableRange(r.campaign.start, r.campaign.end)}: ${r.by ? `${r.by} says for ${districtName(r.district)}` : `someone who gets alerts for ${districtName(r.district)} says`}: ${REASONS[r.reason].toLowerCase()}.${r.note ? ` "${r.note}"` : ""}\n  Change the dates, or answer in the calendar.`),
          ...list("CHANGED NEAR YOUR CAMPAIGNS", moves, (m) => m.text),
          ...list("ASKED OF YOU", asked, (p) => `- ${p.c.name}, ${readableRange(p.c.start, p.c.end)}: ${p.by} asks for a change. "${p.reason}"
  Change the dates, or say why they stay.`),
          ...list(`STILL OPEN, SECOND CAMPAIGN STARTS WITHIN ${ESCALATE_DAYS} DAYS`, undecided, (o) => `- ${readable(o.start)}: ${o.a.name} (${o.a.org}) and ${o.b.name} (${o.b.org}) in ${o.districts.length > 4 ? `${o.districts.length} districts` : o.districts.map(districtName).join(", ")}.${o.waiting ? ` ${o.decidedBy} recorded that dates must change, but they have not changed yet.` : ""}`),
          ...list("DECISIONS BY OTHERS", decided, (o) => `${line(o)}\n  ${o.decidedBy} ${DECISIONS[o.decision]}.${o.note ? ` Note: ${o.note}` : ""}`),
          ...list("OVERLAPS WITH YOUR CAMPAIGNS", flagged.filter((o) => !still.has(o.key)), line),
          ...list("REPLIES TO YOUR REQUESTS", replied, (p) => `- ${p.c.name} (${p.c.org}), ${readableRange(p.c.start, p.c.end)}: ${p.state === "kept" ? `the dates stay. "${p.reply}"` : "changed after you asked."}`),
          ...list(`YOUR ${linked?.kind === "calendar" ? "CALENDAR" : "SHEET"}`, sheet, (s) => `- ${s.note}`),
          ...list("ARE THESE DATES STILL CORRECT?", stale, (c) => `- ${c.name}: ${readableRange(c.start, c.end)}.`),
          ...(stale.length && subscriberId ? [`Confirm or change these dates without signing in (works for ${LINK_DAYS} days):\n${publicUrl}/plans?token=${store.createLink(subscriberId, LINK_DAYS)}`, ""] : []),
          !joint.length && !flagged.length && !decided.length && !undecided.length && !objections.length && !asked.length && !replied.length ? `Open the calendar: ${publicUrl}/#tab=calendar` : undecided.length ? `Go through them together: ${publicUrl}/#tab=overlaps&mode=meeting` : `Sign in and record what you agree: ${publicUrl}/#tab=${flagged.length || decided.length || joint.length || asked.length || replied.length ? "overlaps" : "overlaps&mode=meeting"}`,
        ],
        items: [...joint.map((n) => n.item), ...objections.map((r) => `reply:${r.id}`), ...flagged.map((o) => `overlap:${o.key}:${o.start}`), ...decided.map((o) => `decision:${o.key}:${o.decidedAt}`), ...stale.map((c) => `stale:${c.id}:${c.updated}`), ...asked.map((p) => `plan:${p.c.id}:${p.at}`), ...replied.map(replyItem), ...sheet.map((s) => `sheet:${s.news_at}`), ...(undecided.length ? [digest] : [])],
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
          const own = allOverlaps.filter((o) => o.end >= day && [o.a.orgId, o.b.orgId].includes(org.id)), nearby = notifier.neighbourNews(org, everyCampaign, own, s.id, day);
          // From now on these are the dates this organisation knows
          const remember = () => {
            store.run("DELETE FROM told WHERE subscriber_id = ?", s.id);
            own.map((o) => (o.a.orgId === org.id ? o.b : o.a)).filter((c) => c.orgId !== org.id).forEach((c) => store.run("INSERT OR REPLACE INTO told VALUES (?,?,?,?,?)", s.id, c.id, c.name, c.start, c.end));
          };
          const news = notifier.orgNews(org, campaigns, allOverlaps, rounds, done, day, s.id, nearby);
          if (!news) { remember(); continue; }
          try { await send({ to: s.email, subject: news.subject, text: [...news.parts, `Stop these emails: ${publicUrl}/subscription?token=${s.token}`].join("\n") }); } catch (e) {
            console.error("Alert email failed:", e.code || e.message);
            continue;
          }
          remember();
          news.items.forEach((item) => store.run("INSERT INTO sent VALUES (?,?,?)", s.id, item, Date.now()));
          store.log("alert_sent", org.id, { organisation: true, items: news.items.length });
          count++;
          continue;
        }
        const agreedKey = (r) => `round:${r.id}:agreed:${r.agreedAt}`;
        const joint = rounds.filter((r) => r.agreedAt && r.districts.includes(s.district)).flatMap((r) => {
          const names = listed(r.members.filter((m) => m.answer === "yes").map((m) => `${m.campaign.name} (${m.campaign.org})`));
          if (r.status === "agreed" && !done.has(agreedKey(r))) return [{ item: agreedKey(r), text: r.merge ? `- ${names} are planned together, ${readableRange(r.start, r.end)}.` : `- ${names} will work together, ${readableRange(r.start, r.end)}, sharing ${listed(r.shared.map((k) => SHARED[k]))}.` }];
          // Only people who heard about the agreement need to hear that it is off
          if (r.status === "ended" && done.has(agreedKey(r)) && !done.has(`round:${r.id}:off`) && r.members.some((m) => m.campaign.end >= day)) return [{ item: `round:${r.id}:off`, text: `- No longer ${r.merge ? "planned together" : "a joint round"}: ${listed(r.members.map((m) => m.campaign.name))}. Each campaign now runs on its own unless it is cancelled.` }];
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
