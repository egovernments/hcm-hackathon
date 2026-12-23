import { fmt, fmtRange, mk, monthName, parts, weekdayName } from "../dates";
import { diseaseOf, statusOf, STATUS_LABEL, titleOf } from "../model";
import { OverlapMark } from "../OverlapList";
import { sharedDaysCount } from "../overlaps";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

const LANES = 3; // cards stacked per week before "+N more"

/**
 * One row per week; each campaign round is one card across the days it runs that week.
 * `picked` is a day chosen in the date picker: it is outlined.
 */
const MonthView = ({ cursor, today, list, countryName, onOpen, onDay, onWeek, onTip, offTip, picked = null }) => {
  const { t, n, locale, organisation } = useCalendarText();
  const c = parts(cursor);
  const first = mk(c.y, c.m, 1);
  const last = mk(c.y, c.m + 1, 0);
  const start = first - parts(first).wd;
  const weeks = Math.ceil((last - start + 1) / 7);
  const rounds = list.flatMap((x) => x.rounds.map((r, i) => ({ c: x, r: i, s: r.s, e: r.e })));
  const overlapText = (x) => sharedDaysCount(x) > 0 && n(sharedDaysCount(x), "SHCC_OVERLAPS_WITH");
  const short = (d) => `${weekdayName(parts(d).wd, locale)} ${fmt(d, locale, false)}`;

  return (
    <div className="hcal-mg" role="region" aria-label={`${monthName(c.m, locale)} ${c.y}`}>
      <div className="hcal-mg-head" aria-hidden="true">
        <span>{t("SHCC_WEEK")}</span>
        {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
          <span key={wd}>{weekdayName(wd, locale)}</span>
        ))}
      </div>
      {Array.from({ length: weeks }, (_, w) => {
        const ws = start + w * 7;
        const we = ws + 6;
        // Only days of this month count.
        const from = Math.max(ws, first);
        const to = Math.min(we, last);
        const segs = rounds
          .filter((x) => x.e >= from && x.s <= to)
          .map((x) => ({ ...x, a: Math.max(x.s, from), b: Math.min(x.e, to) }))
          .sort((x, y) => x.a - y.a || y.b - y.a - (x.b - x.a) || titleOf(x.c).localeCompare(titleOf(y.c)));
        // Stack cards in lanes so they never overlap.
        const lanes = [];
        const placed = segs.map((sg) => {
          let lane = lanes.findIndex((end) => end < sg.a);
          if (lane === -1) {
            lane = lanes.length;
            lanes.push(sg.b);
          } else lanes[lane] = sg.b;
          return { ...sg, lane };
        });
        const shown = placed.filter((sg) => sg.lane < LANES);
        const hiddenOn = (d) => placed.filter((sg) => sg.lane >= LANES && sg.a <= d && d <= sg.b).length;
        const range = t("SHCC_WEEK_RANGE", { from: short(ws), to: short(we) });
        const pws = parts(ws);
        const pwe = parts(we);
        const rows = Math.min(LANES, lanes.length) + (placed.some((sg) => sg.lane >= LANES) ? 1 : 0);
        return (
          <div className="hcal-mg-week" role="group" aria-label={t("SHCC_WEEK_OF", { range })} key={ws}>
            <div className="hcal-mg-wkcell">
              <button type="button" className="hcal-mg-wk" onClick={() => onWeek(ws)} aria-label={t("SHCC_OPEN_WEEK_OF", { range })}>
                <strong>
                  {pws.d}–{pwe.d}
                </strong>
                <span>
                  {pws.m === pwe.m ? monthName(pwe.m, locale, "short") : `${monthName(pws.m, locale, "short")}–${monthName(pwe.m, locale, "short")}`}
                </span>
              </button>
            </div>
            <div className="hcal-mg-days" style={{ gridTemplateRows: `40px repeat(${rows}, auto) 1fr` }}>
              {Array.from({ length: 7 }, (_, i) => {
                const d = ws + i;
                const p = parts(d);
                return (
                  <div
                    key={d}
                    className={`hcal-mg-cell${p.m !== c.m ? " is-out" : ""}${d === today ? " is-today" : ""}${d === picked ? " is-picked" : ""}${p.wd >= 5 ? " is-wkend" : ""}`}
                    style={{ gridColumn: i + 1 }}
                  >
                    <button
                      type="button"
                      className="hcal-mg-num"
                      onClick={() => onDay(d)}
                      aria-label={`${weekdayName(p.wd, locale, "long")} ${fmt(d, locale, false)}${d === today ? `, ${t("SHCC_TODAY_LOWER")}` : ""}`}
                    >
                      {p.d === 1 ? fmt(d, locale, false) : p.d}
                    </button>
                  </div>
                );
              })}
              {shown.map((sg) => {
                const dz = diseaseOf(sg.c.disease);
                const done = sg.e < today;
                const days = sg.b - sg.a + 1;
                return (
                  <button
                    key={`${sg.c.id}-${sg.r}`}
                    type="button"
                    className={`hcal-sp${done ? " is-done" : ""}${days === 1 ? " is-short" : ""}`}
                    style={{ "--c": dz.colour, "--t": dz.tint, gridColumn: `${sg.a - ws + 1} / ${sg.b - ws + 2}`, gridRow: sg.lane + 2 }}
                    onClick={(e) => onOpen(sg.c.id, e.currentTarget)}
                    onMouseEnter={(e) => onTip(sg.c.id, e)}
                    onMouseMove={(e) => onTip(sg.c.id, e)}
                    onMouseLeave={offTip}
                    aria-label={[titleOf(sg.c), countryName(sg.c.countryKey), organisation(sg.c), fmtRange(sg.s, sg.e, locale), t(STATUS_LABEL[statusOf(sg.c, today)]), overlapText(sg.c)].filter(Boolean).join(", ")}
                  >
                    <span className="hcal-sp-text">
                      <strong>{titleOf(sg.c)}</strong>
                      <span>{countryName(sg.c.countryKey)}</span>
                    </span>
                    <OverlapMark c={sg.c} />
                    {days > 1 && <OrgBadge name={sg.c.organisation} size="sm" />}
                  </button>
                );
              })}
              {Array.from({ length: 7 }, (_, i) => {
                const count = hiddenOn(ws + i);
                return count > 0 ? (
                  <button
                    key={`more-${i}`}
                    type="button"
                    className="hcal-mg-more"
                    style={{ gridColumn: i + 1, gridRow: LANES + 2 }}
                    onClick={() => onWeek(ws + i)}
                    aria-label={n(count, "SHCC_N_MORE_ON", { date: short(ws + i) })}
                  >
                    {t("SHCC_PLUS_MORE", { count })}
                  </button>
                ) : null;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default MonthView;
