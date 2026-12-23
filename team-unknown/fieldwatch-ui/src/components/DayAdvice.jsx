// "Before you start today": what stood out on the last campaign day in the user's
// areas. The engine makes it in the background; it raises no flag and changes nothing.

import { useId, useState } from "react";
import { useDayAdvice } from "../hooks/fieldwatch/index.js";
import { AiTag } from "./ui.jsx";
import { areaShort } from "../utils/format.js";
import "../styles/agent.css";

const FOLDED_KEY = "fw-advice-folded";
const SHORT = 3;
/** "2026-01-14" as "14 January", without a time zone shifting the day. */
const dayName = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const COMPARED = { LAST_CAMPAIGN: "compared with the last campaign", OTHER_AREAS: "compared with all areas that day" };

export function DayAdvice({ areas = [], onSelectArea }) {
  const { data } = useDayAdvice();
  // Folded for this day only: tomorrow's advice opens again.
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLDED_KEY));
  const [all, setAll] = useState(false);
  const bodyId = useId();
  if (!data?.forDay || !data.Advice.length) return null;
  const open = folded !== data.forDay;
  const toggle = () => {
    const next = open ? data.forDay : "";
    localStorage.setItem(FOLDED_KEY, next);
    setFolded(next);
  };
  const shown = all ? data.Advice : data.Advice.slice(0, SHORT);
  const nameOf = (path) => areas.find((a) => a.areaPath === path)?.name || areaShort(path);
  return (
    <section className="fw-card fw-advice" aria-label="Before you start today">
      <h2>
        <button type="button" className="fw-areas-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
          <span className="chev" aria-hidden="true" />
          Before you start today
        </button>
      </h2>
      <p className="fw-small fw-muted">From the records of {dayName(data.fromDay)}, {COMPARED[data.comparedWith]}. This is advice, not a flag.</p>
      <div id={bodyId} hidden={!open}>
        <ul className="fw-advice-list">
          {shown.map((a) => (
            <li key={a.id}>
              <h3>{a.title} {a.source === "AI" && <AiTag title="Written by AI from masked totals and checked by the engine. It can be wrong; you decide." />}</h3>
              <p>{a.message}</p>
              <p><b>This morning:</b> {a.step}</p>
              <button type="button" className="fw-btn link small" onClick={() => onSelectArea(a.areaPath)}>Show flags in {nameOf(a.areaPath)}</button>
            </li>
          ))}
        </ul>
        {data.Advice.length > SHORT && (
          <button type="button" className="fw-btn small" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${data.Advice.length}`}</button>
        )}
      </div>
    </section>
  );
}
