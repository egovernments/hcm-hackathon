import { Button } from "@egovernments/digit-ui-components";
import { fmt, fmtLong } from "../dates";
import { dayInRound, roundWord, runningOn, titleOf, toneOf } from "../model";
import { useCalendarText } from "../text";
import ItemCard from "./ItemCard";

/** Every campaign running on one day, one card each. With none, a link to the next day that has one. */
const DayView = ({ day, today, list, countryName, onOpen, onDay }) => {
  const { t, n, locale } = useCalendarText();
  const running = runningOn(list, day);
  const nextAny = list
    .flatMap((c) => c.rounds.map((r) => r.s))
    .filter((s) => s > day)
    .sort((a, b) => a - b)[0];
  const heading = fmtLong(day, locale);

  return (
    <div className="hcal-day">
      <section>
        <h2 className="hcal-day-h">
          {day === today ? t("SHCC_TODAY_DATE", { date: heading }) : heading} <span aria-label={n(running.length, "SHCC_N_CAMPAIGNS")}>{running.length}</span>
        </h2>
        {running.length === 0 ? (
          <div className="hcal-day-empty">
            <p>{t("SHCC_NONE_ON_DAY")}</p>
            {nextAny !== undefined && (
              <p>
                {t("SHCC_NEXT_CAMPAIGN_ON")}{" "}
                <span className="hcal-next-link">
                  <Button variation="link" size="medium" label={fmt(nextAny, locale)} onClick={() => onDay(nextAny)} />
                </span>
              </p>
            )}
          </div>
        ) : (
          <ul className="hcal-day-list">
            {running.map((c) => {
              const i = c.rounds.findIndex((r) => r.s <= day && day <= r.e);
              const r = c.rounds[i];
              const step = c.rounds.length > 1 ? ` · ${t(roundWord(c), { n: i + 1 })}` : "";
              const meta = `${countryName(c.countryKey)} · ${dayInRound(t, day, r.s, r.e)}${step}`;
              return (
                <li key={c.id}>
                  <ItemCard c={c} title={titleOf(c)} meta={meta} tone={toneOf(c, day, r.e, today)} onOpen={onOpen} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

export default DayView;
