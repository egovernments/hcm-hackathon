// Writes sample.jsonl: a small invented campaign, until the file is prepared from the made-up data. Always gives the same file.
//   node core/feed/make-sample.mjs
import { writeFileSync } from "node:fs";
const WARDS = ["Zemebodor/Belepim/Belozu", "Zemebodor/Belepim/Triavizu", "Zemebodor/Kelodor/Pluarambo", "Kelerizu/Novadri/Sarimbo"];
const FROM = Date.parse("2026-07-02T00:00:00Z"), DAYS = 15, HOUR = 3600_000;
const none = (ward, day) => ward.endsWith("Belozu") && day >= 10 && day < 13; // the delivery of 12 July never came: the medicine runs out on the 13th
const silent = (ward, day) => ward.endsWith("Triavizu") && day >= 11; // nothing comes from here from 13 July on
let x = 20260702; const chance = () => (x = (x * 48271) % 2147483647) / 2147483647, whole = (from, to) => from + Math.floor(chance() * (to - from + 1));
const events = [], put = (ms, type, place, data) => events.push({ at: new Date(ms).toISOString(), type, place, stand_in: true, data });
const doses = new Map(WARDS.map((w) => [w, 0]));

for (let day = 0; day < DAYS; day++) for (let h = 6; h <= 18; h++) for (const ward of WARDS) {
  const t = FROM + (day * 24 + h) * HOUR;
  if (h === 6) { const n = whole(3, 9); put(t, "login", ward, { count: n }); put(t, "sync.down", ward, { count: n }); }
  if (h === 7 && (day % 5 === 0 || (ward.endsWith("Belozu") && day === 13)) && !none(ward, day)) { doses.set(ward, doses.get(ward) + 900); put(t, "stock.received", ward, { value: 900, unit: "doses" }); }
  if (h > 7 && !silent(ward, day)) {
    const visits = whole(8, 24), refused = chance() < 0.15 ? whole(1, 2) : 0, treated = Math.min(doses.get(ward), visits - refused - whole(0, 3));
    doses.set(ward, doses.get(ward) - treated);
    put(t, "visit.recorded_batch", ward, { count: visits }); put(t, "delivery.recorded_batch", ward, { count: treated, unit: "doses" });
    if (refused) put(t, "refusal.reported", ward, { count: refused });
    put(t, "sync.up", ward, { count: whole(2, 6), first_today: h === 8 ? 6 : h === 9 ? whole(0, 3) : 0 });
  }
  if (h === 18 && !silent(ward, day)) put(t, "stock.level", ward, { value: doses.get(ward), unit: "doses" });
}
const parts = (w) => w.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"));
const head = { feed: 1, campaign: "SMC 2026", time_zone: "Africa/Lagos", from: new Date(FROM).toISOString(), to: new Date(FROM + DAYS * 24 * HOUR).toISOString(), places: [...new Set(WARDS.flatMap(parts))].sort(),
  provides: ["visit.recorded_batch", "delivery.recorded_batch", "refusal.reported", "stock.received", "stock.level", "sync.up", "sync.down", "login"], targets: Object.fromEntries(WARDS.map((w) => [w, { day: 160, campaign: 160 * DAYS }])), note: "Invented by hand. Not from the data service. Stock and doses are totals for all medicines together." };
writeFileSync(new URL("sample.jsonl", import.meta.url), [head, ...events].map((e) => JSON.stringify(e)).join("\n") + "\n");
console.log(`${events.length} events, ${head.from} to ${head.to}`);
