import { useState } from "react";
import { Button } from "@egovernments/digit-ui-components";
import { mk, monthName, parts, weekdayName } from "./dates";
import { Ico } from "./icons";
import { useCalendarText } from "./text";

/**
 * The date picker under the Date field (prototype "DatePick"): the grid follows the view.
 * Day and week pick a day, month picks a month, year picks a year. The header label opens the years.
 * A dot marks days, months and years with campaigns.
 */
const DatePick = ({ mode, cursor, today, list, onPick }) => {
  const { t, locale } = useCalendarText();
  const c = parts(cursor);
  const now = parts(today);
  const home = mode === "year" ? "years" : mode === "month" ? "months" : "days";
  const [layer, setLayer] = useState(home);
  const [y, setY] = useState(c.y);
  const [m, setM] = useState(c.m);
  const [y0, setY0] = useState(c.y - 4);

  const busyBetween = (a, b) => list.some((x) => x.rounds.some((r) => r.s <= b && r.e >= a));
  const busyMonth = (yy, mm) => busyBetween(mk(yy, mm, 1), mk(yy, mm + 1, 0));
  const busyYear = (yy) => busyBetween(mk(yy, 0, 1), mk(yy, 11, 31));

  const label = layer === "days" ? `${monthName(m, locale)} ${y}` : layer === "months" ? String(y) : `${y0}–${y0 + 11}`;
  const unit = layer === "days" ? "SHCC_UNIT_MONTH" : layer === "months" ? "SHCC_UNIT_YEAR" : "SHCC_UNIT_12_YEARS";
  const move = (dir) => {
    if (layer === "days") {
      const p = parts(mk(y, m + dir, 1));
      setY(p.y);
      setM(p.m);
    } else if (layer === "months") setY(y + dir);
    else setY0(y0 + dir * 12);
  };
  const has = (b) => (b ? `, ${t("SHCC_HAS_CAMPAIGNS")}` : "");

  const first = mk(y, m, 1);
  const start = first - parts(first).wd;
  const busy = new Set();
  if (layer === "days") {
    list.forEach((x) =>
      x.rounds.forEach((r) => {
        for (let d = Math.max(r.s, start); d <= Math.min(r.e, start + 41); d += 1) busy.add(d);
      })
    );
  }

  return (
    <div className="hcal-dp">
      <div className="hcal-dp-head">
        <Button className="hcal-dp-arrow" variation="teritiary" size="small" icon="ChevronLeft" label="" ariaLabel={t("SHCC_PREVIOUS_UNIT", { unit: t(unit) })} onClick={() => move(-1)} />
        <button type="button" className="hcal-dp-label" aria-expanded={layer === "years"} onClick={() => setLayer(layer === "years" ? home : "years")}>
          {label}
          <Ico name="chevD" size={18} />
        </button>
        <Button className="hcal-dp-arrow" variation="teritiary" size="small" icon="ChevronRight" label="" ariaLabel={t("SHCC_NEXT_UNIT", { unit: t(unit) })} onClick={() => move(1)} />
      </div>

      {layer === "days" && (
        <div className="hcal-dp-days">
          {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
            <span key={wd} className="hcal-dp-wd" aria-hidden="true">
              {weekdayName(wd, locale, "short").slice(0, 2)}
            </span>
          ))}
          {Array.from({ length: 42 }, (_, i) => start + i).map((d) => {
            const p = parts(d);
            if (p.m !== m) return <span key={d} aria-hidden="true" />;
            return (
              <button
                key={d}
                type="button"
                className={`hcal-dp-cell${d === today ? " is-today" : ""}${d === cursor ? " is-sel" : ""}`}
                aria-label={`${p.d} ${monthName(p.m, locale)} ${p.y}${has(busy.has(d))}`}
                aria-current={d === cursor ? "date" : undefined}
                onClick={() => onPick(d)}
              >
                {p.d}
                {busy.has(d) && <i aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {layer === "months" && (
        <div className="hcal-dp-grid">
          {Array.from({ length: 12 }, (_, mm) => {
            const sel = y === c.y && mm === c.m;
            const b = busyMonth(y, mm);
            return (
              <button
                key={mm}
                type="button"
                className={`hcal-dp-cell${y === now.y && mm === now.m ? " is-today" : ""}${sel ? " is-sel" : ""}`}
                aria-current={sel ? "date" : undefined}
                aria-label={`${monthName(mm, locale)} ${y}${has(b)}`}
                onClick={() => {
                  if (mode === "month") onPick(mk(y, mm, 1));
                  else {
                    setM(mm);
                    setLayer("days");
                  }
                }}
              >
                {monthName(mm, locale, "short")}
                {b && <i aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {layer === "years" && (
        <div className="hcal-dp-grid">
          {Array.from({ length: 12 }, (_, i) => y0 + i).map((yy) => {
            const b = busyYear(yy);
            return (
              <button
                key={yy}
                type="button"
                className={`hcal-dp-cell${yy === now.y ? " is-today" : ""}${yy === c.y ? " is-sel" : ""}`}
                aria-current={yy === c.y ? "date" : undefined}
                aria-label={`${yy}${has(b)}`}
                onClick={() => {
                  if (mode === "year") onPick(mk(yy, c.m, 1));
                  else {
                    setY(yy);
                    setLayer("months");
                  }
                }}
              >
                {yy}
                {b && <i aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default DatePick;
