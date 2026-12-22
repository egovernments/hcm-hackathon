import { randomBytes, randomUUID } from "node:crypto";
import { addDays, readableRange } from "./dates.js";
import { buildIcs } from "./ics.js";

const UPCOMING_DAYS = 14;

/** Email to people who never log in. `mailer` is null when SMTP is not set up; nothing is then marked as sent. */
export const createNotifier = ({ store, mailer, from, publicUrl, windowDays, today }) => {
  const districtName = (code) => store.one("SELECT name FROM districts WHERE code = ?", code)?.name || code;
  const send = (message) => mailer.sendMail({ from, ...message });
  let queue = Promise.resolve();

  const notifier = {
    enabled: Boolean(mailer),

    subscribe: async (email, district) => {
      const token = randomBytes(24).toString("base64url");
      const existing = store.one("SELECT * FROM subscribers WHERE email = ? AND district = ?", email, district);
      if (existing?.confirmed) return; // the page gives the same answer, so it does not reveal who subscribes
      if (existing) store.run("UPDATE subscribers SET token = ? WHERE id = ?", token, existing.id);
      else store.run("INSERT INTO subscribers (id, email, district, token) VALUES (?,?,?,?)", randomUUID(), email, district, token);
      await send({ to: email, subject: `Confirm campaign alerts for ${districtName(district)}`, text: `Someone asked to send campaign alerts for ${districtName(district)} to this address.\n\nTo confirm, open:\n${publicUrl}/subscription?token=${token}\n\nIf this was not you, ignore this email.` });
    },

    /** Runs one at a time: two runs at once could both send an alert before either marks it as sent. */
    run: () => {
      const result = queue.then(() => notifier.sendAlerts());
      queue = result.catch(() => {});
      return result;
    },

    /** One email per subscriber with everything new for their district. */
    sendAlerts: async () => {
      if (!mailer) return 0;
      const day = today();
      const campaigns = store.campaigns().filter((c) => c.status !== "cancelled");
      const overlaps = store.overlaps(windowDays).filter((o) => o.end >= day && o.decision !== "dismissed");
      let count = 0;
      for (const s of store.all("SELECT * FROM subscribers WHERE confirmed = 1")) {
        const done = new Set(store.all("SELECT item FROM sent WHERE subscriber_id = ?", s.id).map((r) => r.item));
        const newOverlaps = overlaps.filter((o) => o.districts.includes(s.district) && !done.has(`overlap:${o.key}:${o.start}`));
        const upcoming = campaigns.filter((c) => c.districts.includes(s.district) && c.start >= day && c.start <= addDays(day, UPCOMING_DAYS) && !done.has(`upcoming:${c.id}:${c.start}`));
        if (!newOverlaps.length && !upcoming.length) continue;
        const place = districtName(s.district);
        const parts = [];
        if (newOverlaps.length) parts.push(`OVERLAPS IN ${place.toUpperCase()}`, ...newOverlaps.map((o) => `- ${o.type === "clash" ? "Clash" : "Chance to combine"}: ${o.a.name} (${o.a.org}, ${readableRange(o.a.start, o.a.end)}) and ${o.b.name} (${o.b.org}, ${readableRange(o.b.start, o.b.end)}).\n  ${o.reason}`), "");
        if (upcoming.length) parts.push(`STARTING IN THE NEXT ${UPCOMING_DAYS} DAYS`, ...upcoming.map((c) => `- ${c.name} (${c.org}): ${readableRange(c.start, c.end)}, ${c.category}`), "");
        parts.push(`See everything: ${publicUrl}/#district=${encodeURIComponent(s.district)}`, `Stop these emails: ${publicUrl}/subscription?token=${s.token}`);
        const involved = new Map([...upcoming, ...newOverlaps.flatMap((o) => [o.a, o.b])].map((c) => [c.id, c]));
        try {
          await send({
            to: s.email, text: parts.join("\n"),
            subject: newOverlaps.length ? `${place}: ${newOverlaps.length} campaign overlap${newOverlaps.length === 1 ? "" : "s"} to look at` : `${place}: campaigns starting soon`,
            icalEvent: { filename: "campaigns.ics", method: "PUBLISH", content: buildIcs({ title: `Campaigns in ${place}`, campaigns: [...involved.values()], overlaps: [], districtName }) },
          });
        } catch (e) {
          console.error("Alert email failed:", e.code || e.message); // left unsent, so the next run tries again
          continue;
        }
        [...newOverlaps.map((o) => `overlap:${o.key}:${o.start}`), ...upcoming.map((c) => `upcoming:${c.id}:${c.start}`)].forEach((item) => store.run("INSERT INTO sent VALUES (?,?,?)", s.id, item, Date.now()));
        store.log("alert_sent", null, { overlaps: newOverlaps.length, upcoming: upcoming.length });
        count++;
      }
      return count;
    },
  };
  return notifier;
};
