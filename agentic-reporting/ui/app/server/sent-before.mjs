// What a report said when it was last sent, beside what it says now.
import { pct } from "../src/read/facts.mjs";

/** Then and now. The sharing service keeps the main figures with each sending, worked out by the same rules as this page. */
export function compare(sent, c, F, p, sections) {
  if (!sent || !p.records) return { sent: null };
  const base = { at: sent.at, word: sent.word }, now = F.counted(p).share, old = sent.figures, from = old?.from ?? old?.range?.from, to = old?.to ?? old?.range?.to;
  if (F.data.about) return { sent: { ...base, kind: "unknown" } }; // several places picked by name: the kept figures are about all of the area around them
  const sameDates = from ? from.slice(0, 10) === F.data.from && to?.slice(0, 10) === F.data.upTo : !F.data.scoped; // figures that name no dates are about the whole campaign
  if (old && sameDates && typeof old.share === "number" && now !== null && old.campaign === c.name && old.area === p.path) {
    const first = F.partner ? "" : F.otherFirst(p, old.first?.area);
    return { sent: pct(old.share) === pct(now) && !first ? { ...base, kind: "same" } : { ...base, kind: "changed", now: pct(now), then: pct(old.share), first }, was: (path) => path === old.first?.area ? old.first.share : null };
  }
  // Older sendings have no figures of their own, but the message said one. It counts places with no target, so it only compares where there are none.
  const said = +(/^Target achievement: (\d+(?:\.\d+)?)%$/m.exec(sent.text)?.[1] ?? NaN);
  // And it must have been about this whole area and the whole campaign, as the report still is.
  const whole = sections.some((s) => s.query?.kind === "value" && s.query.measure === "target_achievement" && !s.query.time && (s.query.filters ?? []).every((f) => ["campaign", "state", "lga", "ward", "facility"].includes(f.dimension)));
  if (said && whole && !F.data.scoped && now !== null && !F.noTarget(p).length) { const x = pct(now), y = pct(said / 100); return { sent: x === y ? { ...base, kind: "same" } : { ...base, kind: "changed", now: x, then: y } }; }
  return { sent: { ...base, kind: "unknown" } };
}
