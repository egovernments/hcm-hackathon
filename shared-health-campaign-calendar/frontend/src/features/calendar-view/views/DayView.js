import { fmt, fmtRange } from "../dates";
import { runningOn } from "../model";
import { useCalendarText } from "../text";
import CampaignCard from "./CampaignCard";

const SOON_DAYS = 14;

/** What runs on one day, by country, and what starts in the next 14 days. */
const DayView = ({ day, today, list, countries, onOpen, onDay }) => {
  const { t, n, locale } = useCalendarText();
  const running = runningOn(list, day);
  const soon = list
    .map((c) => ({ c, next: c.rounds.find((r) => r.s > day && r.s <= day + SOON_DAYS) }))
    .filter((x) => x.next)
    .sort((a, b) => a.next.s - b.next.s);
  const groups = countries.map((ct) => ({ ct, items: running.filter((c) => c.countryKey === ct.key) })).filter((g) => g.items.length);
  const nextAny = list
    .flatMap((c) => c.rounds.map((r) => r.s))
    .filter((s) => s > day)
    .sort((a, b) => a - b)[0];

  return (
    <div className="hcal-day">
      <section>
        <h2 className="hcal-day-h">
          {t(day === today ? "SHCC_RUNNING_TODAY" : "SHCC_RUNNING_ON_DAY")} <span>{running.length}</span>
        </h2>
        {running.length === 0 ? (
          <div className="hcal-day-empty">
            <p>{t("SHCC_NONE_ON_DAY")}</p>
            {nextAny !== undefined && (
              <button type="button" className="hcal-btn hcal-btn--ghost" onClick={() => onDay(nextAny)}>
                {t("SHCC_GO_TO_NEXT", { date: fmt(nextAny, locale) })}
              </button>
            )}
          </div>
        ) : (
          groups.map(({ ct, items }) => (
            <div key={ct.key} className="hcal-day-group">
              <h3>{ct.name}</h3>
              <ul>
                {items.map((c) => {
                  const i = c.rounds.findIndex((r) => r.s <= day && day <= r.e);
                  const r = c.rounds[i];
                  const round = c.rounds.length > 1 ? `${t("SHCC_ROUND_N_OF", { n: i + 1, total: c.rounds.length })} · ` : "";
                  const note = `${round}${fmtRange(r.s, r.e, locale)} · ${t("SHCC_DAY_N_OF", { n: day - r.s + 1, total: r.e - r.s + 1 })}`;
                  return (
                    <li key={c.id}>
                      <CampaignCard c={c} today={today} onOpen={onOpen} note={note} />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </section>
      <section className="hcal-day-soon">
        <h2 className="hcal-day-h">
          {t("SHCC_STARTING_SOON", { days: SOON_DAYS })} <span>{soon.length}</span>
        </h2>
        {soon.length === 0 ? (
          <p className="hcal-muted">{t("SHCC_NOTHING_SOON", { days: SOON_DAYS })}</p>
        ) : (
          <ul>
            {soon.map(({ c, next }) => (
              <li key={c.id}>
                <CampaignCard
                  c={c}
                  today={today}
                  onOpen={onOpen}
                  note={`${t("SHCC_STARTS_ON", { date: fmt(next.s, locale) })} · ${n(next.s - day, "SHCC_IN_N_DAYS")}`}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default DayView;
