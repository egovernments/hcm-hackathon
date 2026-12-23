import { useEffect } from "react";
import { monthName, parts, weekdayName, weekStart } from "../dates";
import { dayInRound, roundWord, titleOf, toneOf } from "../model";
import { useCalendarText } from "../text";
import ItemCard from "./ItemCard";

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** One row per day of the week, with a card for every campaign running that day. `picked` is a day chosen in the date picker. */
const WeekView = ({ cursor, today, list, countryName, onOpen, picked = null }) => {
  const { t, n, locale } = useCalendarText();
  const ws = weekStart(cursor);
  useEffect(() => {
    if (picked === null) return;
    document.querySelector(`.hcal-wd-row[data-day="${picked}"]`)?.scrollIntoView?.({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [picked]);
  return (
    <div className="hcal-wd">
      {Array.from({ length: 7 }, (_, i) => {
        const day = ws + i;
        const p = parts(day);
        const items = [];
        list.forEach((x) =>
          x.rounds.forEach((r, k) => {
            if (r.s <= day && day <= r.e) items.push({ c: x, r: k, s: r.s, e: r.e });
          })
        );
        items.sort((a, b) => a.s - b.s || titleOf(a.c).localeCompare(titleOf(b.c)));
        const id = `hcal-wd-${day}`;
        return (
          <section
            key={day}
            data-day={day}
            className={`hcal-wd-row${day === today ? " is-today" : ""}${day === picked ? " is-picked" : ""}${p.wd >= 5 ? " is-wkend" : ""}`}
            aria-labelledby={id}
          >
            <h2
              id={id}
              className="hcal-wd-date"
              aria-label={`${weekdayName(p.wd, locale, "long")} ${p.d} ${monthName(p.m, locale)}${day === today ? `, ${t("SHCC_TODAY_LOWER")}` : ""}, ${n(items.length, "SHCC_N_CAMPAIGNS")}`}
            >
              <span className="hcal-wd-wd">{weekdayName(p.wd, locale)}</span>
              <span className="hcal-wd-num">{p.d}</span>
              <span className="hcal-wd-mon">{monthName(p.m, locale, "short")}</span>
            </h2>
            {items.length === 0 ? (
              <p className="hcal-wd-empty">{t("SHCC_NO_CAMPAIGNS")}</p>
            ) : (
              <ul className="hcal-wd-list">
                {items.map((it) => {
                  const step = it.c.rounds.length > 1 ? ` · ${t(roundWord(it.c), { n: it.r + 1 })}` : "";
                  const meta = `${countryName(it.c.countryKey)} · ${dayInRound(t, day, it.s, it.e)}${step}`;
                  return (
                    <li key={`${it.c.id}-${it.r}`}>
                      <ItemCard c={it.c} title={titleOf(it.c)} meta={meta} tone={toneOf(it.c, day, it.e, today)} onOpen={onOpen} />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
};

export default WeekView;
