import { monthName, parts, weekdayName, weekStart } from "../dates";
import { DiseaseIcon } from "../icons";
import { diseaseOf, roundWord, statusOf } from "../model";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

const TONE_LABEL = { done: "SHCC_TONE_DONE", planned: "SHCC_STATUS_PLANNED", live: "SHCC_TONE_RUNNING_NOW", confirmed: "SHCC_STATUS_CONFIRMED" };

/** One row per day of the week, with a card for every campaign running that day. */
const WeekView = ({ cursor, today, list, countryName, onOpen }) => {
  const { t, n, locale, organisation } = useCalendarText();
  const ws = weekStart(cursor);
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
        items.sort((a, b) => a.s - b.s || a.c.name.localeCompare(b.c.name));
        const id = `hcal-wd-${day}`;
        return (
          <section key={day} className={`hcal-wd-row${day === today ? " is-today" : ""}${p.wd >= 5 ? " is-wkend" : ""}`} aria-labelledby={id}>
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
                  const d = diseaseOf(it.c.disease);
                  const where =
                    it.s === it.e
                      ? t("SHCC_ONE_DAY")
                      : day === it.s
                        ? t("SHCC_STARTS_TODAY")
                        : day === it.e
                          ? t("SHCC_ENDS_TODAY")
                          : t("SHCC_DAY_N_OF", { n: day - it.s + 1, total: it.e - it.s + 1 });
                  const status = statusOf(it.c, today);
                  const tone = it.e < today ? "done" : status === "planned" ? "planned" : day === today ? "live" : "confirmed";
                  const round = it.c.rounds.length > 1 ? ` · ${t(roundWord(it.c), { n: it.r + 1 })}` : "";
                  return (
                    <li key={`${it.c.id}-${it.r}`}>
                      <button
                        type="button"
                        className="hcal-wd-item"
                        style={{ "--c": d.colour, "--t": d.tint }}
                        onClick={(e) => onOpen(it.c.id, e.currentTarget)}
                        aria-label={[it.c.name, countryName(it.c.countryKey), organisation(it.c), `${where}${round}`, t(TONE_LABEL[tone])].join(", ")}
                      >
                        <span className="hcal-wd-ic" aria-hidden="true">
                          <DiseaseIcon k={it.c.disease} size={14} />
                        </span>
                        <span className="hcal-wd-text">
                          <strong>{it.c.name}</strong>
                          <span>
                            {countryName(it.c.countryKey)} · {where}
                            {round}
                          </span>
                        </span>
                        <OrgBadge name={it.c.organisation} size="sm" />
                        <span className={`hcal-mcard-st is-${tone}`}>
                          {tone === "live" && <i aria-hidden="true" />}
                          {t(TONE_LABEL[tone])}
                        </span>
                      </button>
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
