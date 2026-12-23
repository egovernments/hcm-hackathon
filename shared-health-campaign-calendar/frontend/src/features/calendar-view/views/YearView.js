import { mk, monthName, parts, weekdayName } from "../dates";
import { useCalendarText } from "../text";

const level = (count) => (count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4);

/** Twelve small months, each day shaded by how many campaigns run on it. */
const YearView = ({ year, today, list, onDay }) => {
  const { t, n, locale } = useCalendarText();
  const counts = new Map();
  list.forEach((c) =>
    c.rounds.forEach((r) => {
      for (let d = r.s; d <= r.e; d += 1) counts.set(d, (counts.get(d) || 0) + 1);
    })
  );
  return (
    <div className="hcal-year">
      <div className="hcal-heat-key is-top" aria-hidden="true">
        {t("SHCC_HEAT_FEWER")} <i className="l1" />
        <i className="l2" />
        <i className="l3" />
        <i className="l4" /> {t("SHCC_HEAT_MORE")}
      </div>
      <div className="hcal-year-grid">
        {Array.from({ length: 12 }, (_, m) => {
          const name = monthName(m, locale);
          const first = mk(year, m, 1);
          const last = mk(year, m + 1, 0);
          const start = first - parts(first).wd;
          const inMonth = list.filter((c) => c.rounds.some((r) => r.s <= last && r.e >= first)).length;
          return (
            <div key={m} className={`hcal-ym${inMonth === 0 ? " is-off" : ""}`}>
              <div className="hcal-ym-head">
                <h2>{name}</h2>
                <span>{inMonth ? n(inMonth, "SHCC_N_CAMPAIGNS") : t("SHCC_NO_DATA")}</span>
              </div>
              <div className="hcal-ym-grid">
                {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
                  <span key={wd} className="hcal-ym-wd" aria-hidden="true">
                    {weekdayName(wd, locale, "narrow")}
                  </span>
                ))}
                {Array.from({ length: Math.ceil((last - start + 1) / 7) * 7 }, (_, i) => {
                  const d = start + i;
                  if (d < first || d > last) return <span key={d} />;
                  const count = counts.get(d) || 0;
                  const label = count ? n(count, "SHCC_N_CAMPAIGNS") : t("SHCC_NO_CAMPAIGNS");
                  return (
                    <button
                      key={d}
                      type="button"
                      className={`hcal-ym-day l${level(count)}${d === today ? " is-today" : ""}`}
                      onClick={() => onDay(d)}
                      aria-label={`${parts(d).d} ${name}: ${label}`}
                      title={count ? label : undefined}
                    >
                      {parts(d).d}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default YearView;
