// Home: the flag queue. The day's numbers, the user's areas (folded), the
// filters and one row per flag; "Review" opens the flag's own page.

import { useId, useMemo, useState } from "react";
import { AiTag, Card } from "../../components/ui.jsx";
import { FlagFilters, FlagList, toQuery } from "../../components/FlagList.jsx";
import { DayAdvice } from "../../components/DayAdvice.jsx";
import { AreaMap, AreaTable } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreas, useBrief, useCampaignNow, useFlagList, useRules, useSummary } from "../../hooks/fieldwatch/index.js";
import { RULE_OPTIONS } from "../../utils/constants.js";
import { areaShort } from "../../utils/format.js";

const DEFAULT_FILTERS = { view: "open", severity: "", ruleId: "", area: "", escalated: false, order: "suggested" };
const EMPTY_BY_VIEW = { open: "No open flags in your areas.", closed: "No closed flags yet.", dismissed: "No dismissed flags.", all: "No flags in your areas yet." };
const emptyText = (f) =>
  f.severity || f.ruleId || f.area || f.escalated ? "No flags match these filters." : EMPTY_BY_VIEW[f.view] || EMPTY_BY_VIEW.all;

/**
 * The day's numbers. Open, high and escalated are also shortcuts: a click
 * filters the list to them, a second click clears that filter.
 */
function Overview({ summary, brief, filters, onFilter }) {
  const s = summary || {};
  const items = [
    { key: "open", label: "Open", value: s.open, patch: { view: "open", severity: "", escalated: false } },
    { key: "high", label: "High, open", value: s.high, patch: { view: "open", severity: "high", escalated: false } },
    { key: "escalated", label: "Escalated", value: s.escalated, patch: { view: "open", severity: "", escalated: true } },
  ];
  const isOn = (patch) => Object.entries(patch).every(([k, v]) => filters[k] === v);
  return (
    <div className="fw-overview">
      <div className="fw-counters" role="group" aria-label="Today in your areas">
        {items.map((i) => {
          const on = isOn(i.patch);
          return (
            <button
              key={i.key}
              type="button"
              className={`fw-counter ${i.key}`}
              aria-pressed={on}
              onClick={() => onFilter(on && i.key !== "open" ? { severity: "", escalated: false } : i.patch)}
            >
              <b className="fw-num">{i.value ?? "–"}</b>
              <span>{i.label}</span>
            </button>
          );
        })}
        {/* Proposed by the dashboard; the engine's summary does not have it yet. */}
        {s.overdue !== undefined && (
          <div className={`fw-counter overdue ${s.overdue > 0 ? "alert" : ""}`}>
            <b className="fw-num">{s.overdue}</b>
            <span>Past a deadline</span>
          </div>
        )}
      </div>
      {brief !== null && (
        <section className="fw-brief" aria-live="polite" aria-label="Day so far">
          <header>
            Day so far {brief?.source === "ai" && <AiTag />}
          </header>
          <p>{brief ? brief.text : "…"}</p>
        </section>
      )}
    </div>
  );
}

const AREAS_KEY = "fw-areas-open";

/**
 * The areas as a strip above the list: a map (when the engine serves shapes)
 * or a table, both of which filter the list. Folded at first so the list
 * comes first; opening it is remembered.
 */
function AreasStrip({ me, areas, counts = [], selectedArea, onSelectArea }) {
  const noMap = isMissing(areas) || !!areas.error;
  const [view, setView] = useState("map");
  const [saved, setSaved] = useState(() => localStorage.getItem(AREAS_KEY));
  // Folded until the user opens it, so the list comes first.
  const open = saved === "open";
  const toggle = () => {
    const next = open ? "closed" : "open";
    localStorage.setItem(AREAS_KEY, next);
    setSaved(next);
  };
  const bodyId = useId();
  const showMap = !noMap && view === "map";
  const totalOpen = counts.reduce((n, a) => n + (a.open || 0), 0);
  const chosen = counts.find((a) => a.areaPath === selectedArea);
  return (
    <section className="fw-card fw-areas" aria-label="Your areas">
      <div className="fw-areas-head">
        <h2>
          <button type="button" className="fw-areas-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
            <span className="chev" aria-hidden="true" />
            Your areas
          </button>
        </h2>
        <span className="fw-small fw-muted">
          {counts.length} {counts.length === 1 ? "area" : "areas"} with open flags · {totalOpen} open
        </span>
        {selectedArea && (
          <span className="fw-areas-chosen">
            List shows <b>{chosen?.name || areaShort(selectedArea)}</b>
            <button type="button" className="fw-btn link small" onClick={() => onSelectArea("")}>Show all areas</button>
          </span>
        )}
        {open && !noMap && (
          <div className="fw-segment" role="group" aria-label="Show areas as">
            <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>Map</button>
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
          </div>
        )}
      </div>
      {open && (
        <div id={bodyId} className="fw-areas-body">
          {isMissing(areas) && (
            <p className="fw-small fw-muted">
              No map yet: the engine does not serve area shapes. Choose an area below to filter the list.
            </p>
          )}
          {showMap ? (
            <>
              <AreaMap
                areas={areas.data}
                counts={counts}
                selectedArea={selectedArea}
                onSelectArea={onSelectArea}
                label={`Map of ${me.displayName}'s areas, shaded by open flags. The table view has the same numbers.`}
              />
              <p className="fw-small fw-muted fw-mt">Counts per area, never single points. Choose an area to filter the list.</p>
            </>
          ) : (
            <div className="fw-areas-table">
              <AreaTable counts={counts} selectedArea={selectedArea} onSelectArea={onSelectArea} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function Home() {
  const { me, tz } = useSession();
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const query = useFlagList(toQuery(filters));
  const summary = useSummary();
  const areas = useAreas();
  const rules = useRules();
  const brief = useBrief();
  const now = useCampaignNow();

  const areaOptions = useMemo(() => summary.data?.areas || [], [summary.data]);
  const setArea = (area) => setFilters((f) => ({ ...f, area }));
  const ruleOptions = rules.data?.map((r) => ({ ruleId: r.id, title: r.title })) || RULE_OPTIONS;

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Flags in your areas</h1>
          <p>Signals to check, most urgent first. Nothing here changes anything about a worker; every step is yours, and recorded.</p>
        </div>
      </div>
      <DayAdvice areas={summary.data?.areas} onSelectArea={(area) => setFilters({ ...DEFAULT_FILTERS, order: filters.order, area })} />
      <Overview
        summary={summary.data}
        brief={isMissing(brief) || brief.error ? null : brief.data}
        filters={filters}
        onFilter={(patch) => setFilters((f) => ({ ...f, ...patch }))}
      />
      <div className="fw-home-stack">
        <AreasStrip me={me} areas={areas} counts={summary.data?.areas} selectedArea={filters.area} onSelectArea={setArea} />
        <FlagFilters filters={filters} onChange={setFilters} onReset={() => setFilters((f) => ({ ...DEFAULT_FILTERS, order: f.order }))} rules={ruleOptions} areas={areaOptions} />
        <Card className="fw-flush" aria-label="Flag queue">
          <FlagList query={query} now={now} tz={tz} emptyText={emptyText(filters)}
            order={filters.order} onOrder={(order) => setFilters((f) => ({ ...f, order }))} />
        </Card>
      </div>
    </>
  );
}
