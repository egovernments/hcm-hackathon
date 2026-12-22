import { useEffect, useRef } from "react";
import { fmtRange, mk, monthName, parts } from "../dates";
import { coverage, diseaseOf, span, statusOf } from "../model";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

const PX = 7; // pixels a day
const LEFT = 300;

/** One row per campaign, grouped by country, on a scrolling line of months. */
const TimelineView = ({ from, today, list, countries, onOpen, onTip, offTip }) => {
  const { t, locale } = useCalendarText();
  const box = useRef(null);
  const range = coverage(list, today);
  const width = (range.e - range.s + 1) * PX;
  const x = (d) => (d - range.s) * PX;

  useEffect(() => {
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.current?.scrollTo?.({ left: Math.max(0, (from - range.s) * PX - 8), behavior: reduce ? "auto" : "smooth" });
  }, [from, range.s]);

  const months = [];
  for (let d = range.s; d <= range.e; ) {
    const p = parts(d);
    const next = mk(p.y, p.m + 1, 1);
    months.push({ x: x(d), w: (next - d) * PX, label: `${monthName(p.m, locale, "short")}${p.m === 0 || d === range.s ? ` ${p.y}` : ""}` });
    d = next;
  }
  const groups = countries
    .map((ct) => ({ ct, items: list.filter((c) => c.countryKey === ct.key).sort((a, b) => span(a).s - span(b).s) }))
    .filter((g) => g.items.length);

  return (
    <div className="hcal-tl" ref={box} style={{ "--left": `${LEFT}px` }} tabIndex={0} role="region" aria-label={t("SHCC_VIEW_TIMELINE")}>
      <div className="hcal-tl-canvas" style={{ width: LEFT + width }}>
        <div className="hcal-tl-head">
          <div className="hcal-tl-left">{t("SHCC_CAMPAIGN")}</div>
          <div className="hcal-tl-scale" style={{ width }}>
            {months.map((m) => (
              <span key={m.x} style={{ left: m.x, width: m.w }}>
                {m.label}
              </span>
            ))}
          </div>
        </div>
        <div className="hcal-tl-lines" style={{ left: LEFT, width }} aria-hidden="true">
          {months.map((m) => (
            <span key={m.x} style={{ left: m.x }} />
          ))}
          <span className="hcal-tl-today" style={{ left: x(today) }} />
        </div>
        {groups.map(({ ct, items }) => (
          <div key={ct.key}>
            <div className="hcal-tl-group">
              <div className="hcal-tl-left">
                {ct.name} <span>{items.length}</span>
              </div>
            </div>
            {items.map((c) => {
              const d = diseaseOf(c.disease);
              const status = statusOf(c, today);
              return (
                <div key={c.id} className="hcal-tl-row" style={{ "--c": d.colour, "--t": d.tint }}>
                  <button type="button" className="hcal-tl-left hcal-tl-name" onClick={(e) => onOpen(c.id, e.currentTarget)}>
                    <OrgBadge name={c.organisation} size="sm" />
                    <span className="hcal-ellipsis">{c.name}</span>
                  </button>
                  <div className="hcal-tl-track" style={{ width }}>
                    {c.rounds.map((r, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`hcal-tl-bar hcal-ev--${status}`}
                        style={{ left: x(r.s), width: Math.max(8, (r.e - r.s + 1) * PX) }}
                        onClick={(e) => onOpen(c.id, e.currentTarget)}
                        onMouseEnter={(e) => onTip(c.id, e)}
                        onMouseMove={(e) => onTip(c.id, e)}
                        onMouseLeave={offTip}
                        aria-label={`${c.name}${c.rounds.length > 1 ? `, ${t("SHCC_ROUND_N", { n: i + 1 })}` : ""}, ${fmtRange(r.s, r.e, locale)}`}
                      >
                        {c.rounds.length > 1 && (r.e - r.s + 1) * PX >= 24 ? t("SHCC_ROUND_SHORT", { n: i + 1 }) : ""}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};

export default TimelineView;
