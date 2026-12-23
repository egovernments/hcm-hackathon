// Home: the flag queue. The day's numbers, the user's areas (folded), the
// filters and one row per flag; the button opens the flag's own page.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AiTag, Card } from "../../components/ui.jsx";
import { FlagFilters, FlagList, toQuery } from "../../components/FlagList.jsx";
import { FlagGroups } from "../../components/FlagGroups.jsx";
import { DayAdvice } from "../../components/DayAdvice.jsx";
import { AreaMap, AreaTable } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreas, useBrief, useCampaignNow, useFlagCount, useFlagList, useGroups, useRules, useSummary } from "../../hooks/fieldwatch/index.js";
import { PAGE_SIZE, RULE_OPTIONS } from "../../utils/constants.js";
import { areaShort } from "../../utils/format.js";

const DEFAULT_FILTERS = { view: "open", severity: "", ruleId: "", area: "", escalated: false, order: "suggested" };
/** The one card that is on. Open is split further: high severity and escalated flags have their own. */
const activeCard = (f) => (f.view !== "open" ? f.view : f.escalated ? "escalated" : f.severity === "high" ? "high" : "open");

/** Why the list may be empty: the card has no flags, or the filter bar narrows it further. */
const emptyKind = (f) => (f.ruleId || f.area || (f.severity && activeCard(f) !== "high") ? "filtered" : activeCard(f));

/** Every status with its count, in one place. A click shows those flags in the list. */
function Overview({ summary, brief, filters, onFilter }) {
  const s = summary || {};
  const closed = useFlagCount("CLOSED").data;
  const dismissed = useFlagCount("DISMISSED").data;
  const all = [s.open, closed, dismissed].includes(undefined) ? undefined : s.open + closed + dismissed;
  const items = [
    { key: "all", label: "All flags", hint: "Any status", value: all },
    // Only the full mock counts overdue flags; the engine's summary does not yet.
    { key: "open", label: "Open", hint: s.overdue > 0 ? `${s.overdue} past a deadline` : "To decide", late: s.overdue > 0, value: s.open },
    { key: "high", label: "High severity", hint: "Open, check first", value: s.high, patch: { view: "open", severity: "high" } },
    { key: "escalated", label: "Escalated", hint: "Open, sent higher", value: s.escalated, patch: { view: "open", escalated: true } },
    { key: "closed", label: "Closed", hint: "Dealt with", value: closed },
    { key: "dismissed", label: "Dismissed", hint: "No action needed", value: dismissed },
  ];
  const active = activeCard(filters);
  return (
    <div className="fw-overview">
      <div className="fw-counters" role="group" aria-label="Show flags by status">
        {items.map((i) => (
          <button
            key={i.key}
            type="button"
            className={`fw-counter ${i.key} ${i.value ? "" : "none"}`}
            aria-pressed={i.key === active}
            onClick={() => onFilter({ view: i.key, severity: "", escalated: false, ...i.patch })}
          >
            <span className="label">{i.label}</span>
            <b className="fw-num">{i.value ?? "–"}</b>
            <small className={i.late ? "late" : undefined}>{i.hint}</small>
          </button>
        ))}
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

/** The page last shown, so coming back from a flag does not start at the first page again. */
let lastPage = { of: "", offset: 0 };

/** Which page of the list shows. Another user, filter or order starts at the first page. */
function usePage(userId, criteria) {
  const of = JSON.stringify([userId, criteria]);
  const [page, setPage] = useState(lastPage);
  const show = (offset) => {
    lastPage = { of, offset };
    setPage(lastPage);
  };
  return [page.of === of ? page.offset : 0, show];
}

/** Who last chose the groups, so coming back from a flag shows them again. */
let groupsFor = null;

/** All flags come first. The groups show once chosen, or when the address names an open group. */
function useWantsGroups(userId) {
  const [params, setParams] = useSearchParams();
  const [wants, setWants] = useState(() => groupsFor === userId || params.has("group"));
  const choose = (next) => {
    groupsFor = next ? userId : null;
    setWants(next);
    if (!next) setParams((p) => { p.delete("group"); return p; }, { replace: true });
  };
  return [wants, choose];
}

export default function Home() {
  const { me, tz } = useSession();
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const criteria = toQuery(filters);
  const [offset, showOffset] = usePage(me.userId, criteria);
  const query = useFlagList(criteria, offset);
  const list = useRef(null);
  const toListTop = () => list.current?.scrollIntoView({ block: "start" });
  const showPage = (to) => {
    showOffset(to);
    toListTop();
  };
  // The last flag of the last page was dealt with: show the page before it.
  const { data: shown, isPlaceholderData } = query;
  const pastEnd = offset > 0 && !isPlaceholderData && shown?.Flags?.length === 0;
  useEffect(() => {
    if (pastEnd) showOffset(Math.max(0, Math.ceil(shown.TotalCount / PAGE_SIZE) - 1) * PAGE_SIZE);
  });
  const summary = useSummary();
  const areas = useAreas();
  const rules = useRules();
  const brief = useBrief();
  const now = useCampaignNow();
  const [wantsGroups, setWantsGroups] = useWantsGroups(me.userId);
  // Groups hold open flags of any severity and rule, so another card or filter shows single flags.
  const canGroup = activeCard(filters) === "open" && !filters.severity && !filters.ruleId;
  const groups = useGroups(filters.area, canGroup);
  const grouped = wantsGroups && canGroup && !isMissing(groups);

  const areaOptions = useMemo(() => summary.data?.areas || [], [summary.data]);
  const setArea = (area) => setFilters((f) => ({ ...f, area }));
  // From the report under the list: back up to the flags it asks for.
  const showArea = (area) => {
    setFilters({ ...DEFAULT_FILTERS, order: filters.order, area });
    window.scrollTo({ top: 0 });
  };
  const ruleOptions = rules.data?.map((r) => ({ ruleId: r.id, title: r.title })) || RULE_OPTIONS;

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Flags in your areas</h1>
          <p>Signals to check, most urgent first. Nothing here changes anything about a worker; every step is yours, and recorded.</p>
        </div>
      </div>
      <Overview
        summary={summary.data}
        brief={isMissing(brief) || brief.error ? null : brief.data}
        filters={filters}
        onFilter={(patch) => setFilters((f) => ({ ...f, ...patch }))}
      />
      <div className="fw-home-stack">
        <AreasStrip me={me} areas={areas} counts={summary.data?.areas} selectedArea={filters.area} onSelectArea={setArea} />
        <FlagFilters filters={filters} onChange={setFilters} onReset={() => setFilters((f) => ({ ...f, severity: "", ruleId: "", area: "" }))} rules={ruleOptions} areas={areaOptions} />
        <div ref={list} className="fw-queue-top">
          <Card className="fw-flush" aria-label="Flag queue">
            {canGroup && groups.data && (
              <div className="fw-group-switch">
                <div className="fw-segment" role="group" aria-label="Show flags as">
                  <button type="button" aria-pressed={!grouped} onClick={() => setWantsGroups(false)}>All flags</button>
                  <button type="button" aria-pressed={grouped} onClick={() => setWantsGroups(true)}>Grouped</button>
                </div>
              </div>
            )}
            {grouped ? <FlagGroups key={filters.area} query={groups} now={now} tz={tz} empty={emptyKind(filters)} onPage={toListTop} /> : (
              <FlagList query={query} now={now} tz={tz} empty={emptyKind(filters)}
                order={filters.order} onOrder={(order) => setFilters((f) => ({ ...f, order }))} onPage={showPage} />
            )}
          </Card>
        </div>
        {/* A report on the last campaign day, so it comes after today's flags. */}
        <DayAdvice areas={summary.data?.areas} onSelectArea={showArea} />
      </div>
    </>
  );
}
