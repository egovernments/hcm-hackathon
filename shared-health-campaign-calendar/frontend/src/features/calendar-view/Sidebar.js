import { useEffect, useState } from "react";
import { Ico } from "./icons";
import { mk, monthName, parts, weekdayName } from "./dates";
import { SOURCES } from "./model";
import { Check, OrgBadge } from "./parts";
import { useCalendarText } from "./text";

const toggle = (list, value) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

/** Small month in the sidebar. A dot marks days with campaigns. */
export const MiniMonth = ({ cursor, today, list, onPick }) => {
  const { t, locale } = useCalendarText();
  const c = parts(cursor);
  const [shown, setShown] = useState({ y: c.y, m: c.m });
  useEffect(() => setShown({ y: c.y, m: c.m }), [c.y, c.m]);
  const first = mk(shown.y, shown.m, 1);
  const start = first - parts(first).wd;
  const days = Array.from({ length: 42 }, (_, i) => start + i);
  const busy = new Set();
  list.forEach((x) =>
    x.rounds.forEach((r) => {
      for (let d = Math.max(r.s, start); d <= Math.min(r.e, start + 41); d += 1) busy.add(d);
    })
  );
  const move = (dir) => {
    const p = parts(mk(shown.y, shown.m + dir, 1));
    setShown({ y: p.y, m: p.m });
  };
  return (
    <div className="hcal-mini">
      <div className="hcal-mini-head">
        <span>
          {monthName(shown.m, locale)} {shown.y}
        </span>
        <button type="button" className="hcal-icon hcal-icon--sm" aria-label={t("SHCC_PREVIOUS_MONTH")} onClick={() => move(-1)}>
          <Ico name="chevL" size={16} />
        </button>
        <button type="button" className="hcal-icon hcal-icon--sm" aria-label={t("SHCC_NEXT_MONTH")} onClick={() => move(1)}>
          <Ico name="chevR" size={16} />
        </button>
      </div>
      <div className="hcal-mini-grid">
        {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
          <span key={wd} className="hcal-mini-wd" aria-hidden="true">
            {weekdayName(wd, locale, "narrow")}
          </span>
        ))}
        {days.map((d) => {
          const p = parts(d);
          const label = `${p.d} ${monthName(p.m, locale)} ${p.y}${busy.has(d) ? `, ${t("SHCC_HAS_CAMPAIGNS")}` : ""}`;
          return (
            <button
              key={d}
              type="button"
              className={`hcal-mini-day${p.m !== shown.m ? " is-out" : ""}${d === today ? " is-today" : ""}${d === cursor ? " is-sel" : ""}`}
              onClick={() => onPick(d)}
              aria-label={label}
              aria-current={d === cursor ? "date" : undefined}
            >
              {p.d}
              {busy.has(d) && <i aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const Section = ({ title, titleFor, onClear, children }) => {
  const { t } = useCalendarText();
  return (
    <section className="hcal-side-sec">
      <div className="hcal-side-head">
        <h2>{titleFor ? <label htmlFor={titleFor}>{title}</label> : title}</h2>
        {onClear && (
          <button type="button" className="hcal-link" onClick={onClear}>
            {t("SHCC_CLEAR")}
          </button>
        )}
      </div>
      {children}
    </section>
  );
};

/** Filters: organisations, where the campaign is run, and country. Counts are over every campaign. */
const Sidebar = ({ campaigns, filters, setFilter, countries, cursor, today, list, onPickDay, sample }) => {
  const { t, organisation, source } = useCalendarText();
  const organisations = [...new Set(campaigns.map((c) => c.organisation))].sort((a, b) =>
    a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)
  );
  const sources = SOURCES.filter((s) => campaigns.some((c) => c.source === s.key));

  return (
    <aside className="hcal-side" aria-label={t("SHCC_FILTERS")}>
      <MiniMonth cursor={cursor} today={today} list={list} onPick={onPickDay} />

      <Section title={t("SHCC_FILTER_ORGANISATIONS")} onClear={filters.organisations.length ? () => setFilter("organisations", []) : null}>
        {organisations.map((org) => (
          <Check
            key={org || "unknown"}
            on={filters.organisations.includes(org)}
            onChange={() => setFilter("organisations", toggle(filters.organisations, org))}
            count={campaigns.filter((c) => c.organisation === org).length}
          >
            <OrgBadge name={org} size="sm" />
            <span className="hcal-ellipsis">{organisation({ organisation: org })}</span>
          </Check>
        ))}
      </Section>

      <Section title={t("SHCC_FILTER_SOURCES")} onClear={filters.sources.length ? () => setFilter("sources", []) : null}>
        {sources.map((s) => (
          <Check
            key={s.key}
            on={filters.sources.includes(s.key)}
            onChange={() => setFilter("sources", toggle(filters.sources, s.key))}
            count={campaigns.filter((c) => c.source === s.key).length}
          >
            <i className={`hcal-dot hcal-dot--${s.key}`} aria-hidden="true" />
            {source(s.key)}
          </Check>
        ))}
      </Section>

      <Section title={t("SHCC_FILTER_COUNTRY")} titleFor="hcal-country" onClear={filters.countries.length ? () => setFilter("countries", []) : null}>
        <div className="hcal-select">
          <select
            id="hcal-country"
            value={filters.countries[0] || ""}
            onChange={(e) => setFilter("countries", e.target.value ? [e.target.value] : [])}
          >
            <option value="">{t("SHCC_ALL_COUNTRIES", { count: campaigns.length })}</option>
            {/* "Country not given" is a group in the views, not a choice: "" already means all countries. */}
            {countries
              .filter((c) => c.key)
              .map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name} ({campaigns.filter((x) => x.countryKey === c.key).length})
                </option>
              ))}
          </select>
          <Ico name="chevD" size={18} />
        </div>
      </Section>

      {sample && <p className="hcal-note">{t("SHCC_SAMPLE_NOTE")}</p>}
    </aside>
  );
};

export default Sidebar;
