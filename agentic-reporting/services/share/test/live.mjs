// One full path on the running services: saved report -> schedule at the next minute -> render -> email in the test inbox.
//   SHARE_URL=http://127.0.0.1:<port> node test/live.mjs live            (takes up to two minutes; removes its schedule and report afterwards, also when it stops half way)
if (process.argv[2] !== "live") { console.log("This works on the running services, so it only starts by hand: node test/live.mjs live"); process.exit(0); }
const api = process.env.SHARE_URL, box = (process.env.INBOX_API || (process.env.INBOX_URL ?? "http://127.0.0.1:8516")).replace(/\/+$/, "");
if (!api) { console.error("Nothing was started: name the sharing service in SHARE_URL. This saves a report and sends an email there."); process.exit(2); }
const call = async (role, method, path, body) => { const r = await fetch(api + path, { method, headers: { "x-demo-role": role, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${path}: ${j.error.message}`); return j; };
const { report } = await call("district", "POST", "/templates/t_daily-progress/use", { save: true, title: "Share test, live check", values: { campaign: "SMC 2026", area: "Zemebodor|Belepim" } });
const at = new Date(Date.now() + 70000), time = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" }).format(at);
const { schedule } = await call("district", "POST", "/schedules", { reportId: report.id, name: "Share test, live check", when: { type: "daily", time }, channel: "email", to: ["me", "supervisor"], format: process.argv[3] ?? "pdf" });
console.log(schedule.plain, "| next", schedule.nextRunAt);
try {
  let run;
  for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 3000)); run = (await call("district", "GET", `/schedules/${schedule.id}/runs`)).runs[0]; if (run && run.status !== "running") break; }
  console.log("run:", run?.status, run?.reason ?? "", "planned", run?.plannedFor, "finished", run?.finishedAt);
  for (const d of run?.deliveries ?? []) {
    const m = await (await fetch(`${box}/api/v1/message/${d.openInTestInbox.split("/").pop()}`)).json();
    console.log(d.to.id, d.status, "|", m.Subject, "|", m.To[0].Address, "| attachment:", m.Attachments.map((a) => `${a.FileName} ${a.Size} bytes`).join() || d.attachment.why, "|", d.openInTestInbox);
  }
} finally { await call("district", "DELETE", `/schedules/${schedule.id}`); await call("district", "DELETE", `/reports/${report.id}`); }
