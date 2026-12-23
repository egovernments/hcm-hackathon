// What happened to one saved report, for whoever may edit it: who made, changed, planned and sent it, when, and to how many people.
// Read from the activity list and the messages; nothing is written here. People it went to are only counted. No figures, no areas, no notes, no reasons.
const MOST = 200;
const KIND = {
  "report.create": "made", "report.copy": "made", "report.save": "changed", "report.restore": "changed",
  "schedule.create": "planned", "schedule.change": "planned", "schedule.delete": "stopped",
  "report.send": "sent", "schedule.run": "sent", "report.share": "shared", "report.access": "shared", "report.unshare": "shared",
}; // not downloads: a reader who downloads may be somebody it was sent to, and those are only counted
const peopleIn = (n) => n === 1 ? "1 person" : `${n} people`;

/** The words after the name: "sent it to 3 people". */
function words(action, d, got) {
  if (action === "report.copy") return "made it as a copy of another report";
  if (action === "report.restore") return `brought back an earlier version as version ${d.version}`;
  if (action === "report.save") return `saved version ${d.version}`;
  if (action === "schedule.create") return d.draft ? "prepared a plan to send it, not switched on" : "planned when to send it";
  if (action === "schedule.change") return "changed the plan";
  if (action === "schedule.delete") return "took back the plan";
  if (action === "report.share") return "shared it in the app";
  if (action === "report.access") return d.level === "private" ? "closed it to others" : d.level === "everyone" ? "opened it to everyone in the app" : "changed who can open it";
  if (action === "report.unshare") return "took back someone's access";
  if (got) return `${got.sent ? `sent it to ${peopleIn(got.sent)}` : `showed a message for ${peopleIn(got.shown)}, not really sent`}${action === "schedule.run" ? ", as planned" : ""}`;
  return "made it";
}

/** `who(ids)` gives a map from a person's id to { name, line }. The caller has checked that this person may edit the report. */
export function historyOf(db, item, who) {
  const kinds = Object.keys(KIND), found = [];
  // How many got it is counted from the messages: one person once per sending, whatever the channels.
  const reached = (run) => { const l = db.all("SELECT to_key, MAX(status = 'sent') AS sent FROM messages WHERE run_id = ? AND status IN ('sent', 'simulated') GROUP BY to_key", run); return { sent: l.filter((x) => x.sent).length, shown: l.filter((x) => !x.sent).length }; };
  const rows = db.all(`SELECT * FROM audit WHERE item_id = ? AND outcome != 'refused' AND action IN (${kinds.map(() => "?").join(",")}) ORDER BY id DESC`, item.id, ...kinds), runs = new Set();
  let more = false;
  for (const a of rows) {
    const d = JSON.parse(a.detail), sending = KIND[a.action] === "sent"; let got = null;
    if (sending) { // several tries of one sending are one line, the latest; one that reached nobody isn't a sending
      if (runs.has(d.run)) continue;
      got = reached(d.run ?? ""); if (!got.sent && !got.shown) continue; runs.add(d.run);
    } else if (a.outcome !== "done") continue;
    if (found.length === MOST) { more = true; break; }
    found.push({ at: a.at, person: a.person, what: KIND[a.action], plain: words(a.action, d, got), version: d.version ?? (KIND[a.action] === "made" ? 1 : null), ...(sending && { people: got.sent || got.shown, simulated: !got.sent }) });
  }
  const names = who(found.map((x) => x.person));
  return { entries: found.map(({ person, ...x }) => ({ ...x, by: names(person) })), ...(more && { note: `Only the latest ${MOST} entries are listed.` }) };
}
