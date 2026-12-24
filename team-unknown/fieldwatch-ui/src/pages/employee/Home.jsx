// Home: the flag queue. The day's numbers, the user's areas (folded), the
// filters and one row per flag; the button opens the flag's own page.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AiTag, Card } from "../../components/ui.jsx";
import { FlagFilters, FlagList, searchFor, searchText, toQuery } from "../../components/FlagList.jsx";
import { FlagGroups, lastView } from "../../components/FlagGroups.jsx";
import { DayAdvice } from "../../components/DayAdvice.jsx";
import { AreaMap, AreaTable } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreaName, useAreaNames, useAreas, useBrief, useCampaignNow, useFlagCount, useFlagList, useGroups, useReported, useRules, useSummary } from "../../hooks/fieldwatch/index.js";
import { PAGE_SIZE, RULE_OPTIONS } from "../../utils/constants.js";
import { areaShort } from "../../utils/format.js";
import { isReader } from "../../utils/rights.js";

const DEFAULT_FILTERS = { search: "", view: "open", severity: "", ruleId: "", area: "", escalated: false };
/** The one card that is on. Open is split further: high severity and reported flags have their own. */
const activeCard = (f) => (f.view === "reported" ? (f.severity === "high" ? "high" : "reported") : f.view !== "open" ? f.view : f.escalated ? "escalated" : f.severity === "high" ? "high" : "open");

/** Why the list may be empty: the card has no flags, or the filter bar narrows it further. */
const emptyKind = (f) => (searchText(f.search) ? "searched" : f.ruleId || f.area || (f.severity && activeCard(f) !== "high") ? "filtered" : activeCard(f));

/** The numbers of the reported flags, for those who see no others. */
function countReported(flags, nameOf) {
  const areas = new Map();
  for (const f of flags) {
    const a = areas.get(f.areaPath) ?? { areaPath: f.areaPath, name: nameOf(f.areaPath), open: 0, high: 0 };
    areas.set(f.areaPath, { ...a, open: a.open + 1, high: a.high + (f.severity === "high" ? 1 : 0) });
  }
  return { flags, areas: [...areas.values()].sort((a, b) => b.high - a.high || b.open - a.open || a.areaPath.localeCompare(b.areaPath)) };
}

function ReportedOverview({ flags, filters, onFilter }) {
  const count = (test) => flags?.filter(test).length;
  const active = activeCard(filters);
  return (
    <div className="fw-overview"><Cards active={active} onFilter={onFilter} items={[
      { key: "reported", label: "Reported", hint: "Not handled in time", value: flags?.length },
      { key: "high", label: "High severity", hint: "Read these first", value: count((f) => f.severity === "high"), patch: { view: "reported", severity: "high" } },
      { key: "unstarted", label: "Review not started", hint: "Nobody opened them", value: count((f) => f.status === "NEW") },
      { key: "unfinished", label: "Not closed in time", hint: "Started, not finished", value: count((f) => ["IN_REVIEW", "VALIDATED", "ACTION"].includes(f.status)) },
    ]} /></div>
  );
}

/** One card per status. A click shows those flags in the list. */
function Cards({ items, active, onFilter }) {
  return (
    <div className="fw-counters" role="group" aria-label="Show flags by status" style={{ "--cards": items.length, "--cards-mid": items.length === 4 ? 4 : 3 }}>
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
  );
}

/** Every status with its count, in one place. */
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
    { key: "escalated", label: "Reported", hint: "Not handled in time", value: s.escalated, patch: { view: "open", escalated: true } },
    { key: "closed", label: "Closed", hint: "Dealt with", value: closed },
    { key: "dismissed", label: "Dismissed", hint: "No action needed", value: dismissed },
  ];
  const active = activeCard(filters);
  return (
    <div className="fw-overview">
      <Cards items={items} active={active} onFilter={onFilter} />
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
function AreasStrip({ me, reader, areas, counts = [], selectedArea, onSelectArea }) {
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
          {counts.length} {counts.length === 1 ? "area" : "areas"} with {reader ? "reported" : "open"} flags · {totalOpen} {reader ? "reported" : "open"}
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
                word={reader ? "Reported" : "Open"}
                areas={areas.data}
                counts={counts}
                selectedArea={selectedArea}
                onSelectArea={onSelectArea}
                label={`Map of ${me.displayName}'s areas, shaded by ${reader ? "reported" : "open"} flags. The table view has the same numbers.`}
              />
              <p className="fw-small fw-muted fw-mt">Counts per area, never single points. Choose an area to filter the list.</p>
            </>
          ) : (
            <div className="fw-areas-table">
              <AreaTable word={reader ? "Reported" : "Open"} counts={counts} selectedArea={selectedArea} onSelectArea={onSelectArea} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** The page last shown in each list, so coming back from a flag or a group does not start at the first page again. */
const lastPages = {};

/** Which page of the list shows. Another user, filter or order starts at the first page. */
function usePage(list, userId, criteria) {
  const of = JSON.stringify([userId, criteria]);
  const [page, setPage] = useState(lastPages[list]);
  const show = (offset) => {
    lastPages[list] = { of, offset };
    setPage(lastPages[list]);
  };
  return [page?.of === of ? page.offset : 0, show];
}

/** All flags come first. The suggested order and the groups show once chosen. */
function useListView(userId) {
  const [view, setView] = useState(() => lastView[userId] || "all");
  const choose = (next) => {
    lastView[userId] = next;
    setView(next);
  };
  return [view, choose];
}

/** One switch for every card. A view that is not possible now stays in its place, greyed out, and says why. */
function ViewSwitch({ view, onView, noSuggested, noGroups, reader }) {
  const views = [
    { key: "all", label: "All flags" },
    { key: "suggested", label: "Suggested", why: noSuggested },
    ...(reader ? [] : [{ key: "grouped", label: "Grouped", why: noGroups }]), // a group is for deciding
  ];
  return (
    <div className="fw-list-view">
      <div className="fw-segment" role="group" aria-label="Show flags as">
        {views.map((v) => (
          <button key={v.key} type="button" aria-pressed={v.key === view} disabled={!!v.why} title={v.why || undefined} onClick={() => onView(v.key)}>{v.label}</button>
        ))}
      </div>
      {view === "suggested" && <span className="fw-tiny fw-muted">Overdue flags are always on top. No flag is hidden.</span>}
    </div>
  );
}

export default function Home() {
  const { me, tz } = useSession();
  const nameOf = useAreaName();
  const reader = isReader(me);
  const [filters, setFilters] = useState(() => ({ ...DEFAULT_FILTERS, view: reader ? "reported" : "open" }));
  const [wanted, setView] = useListView(me.userId);
  const criteria = toQuery({ ...filters, escalated: reader || filters.escalated, order: wanted });
  const [offset, showOffset] = usePage("flags", me.userId, [criteria, searchText(filters.search)]);
  const [groupOffset, showGroupOffset] = usePage("groups", me.userId, { area: filters.area });
  const names = useAreaNames();
  const matches = useMemo(() => searchFor(filters.search, (path) => names[path] || areaShort(path)), [filters.search, names]);
  const query = useFlagList(criteria, offset, matches);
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
  const reported = useReported(reader).data;
  const seen = useMemo(() => reported && countReported(reported, nameOf), [reported, names]);
  const areaCounts = reader ? seen?.areas : summary.data?.areas;
  const areas = useAreas();
  const rules = useRules();
  const brief = useBrief();
  const now = useCampaignNow();
  // Groups hold open flags of any severity and rule, so another card, filter or a search shows single flags.
  const canGroup = activeCard(filters) === "open" && !filters.severity && !filters.ruleId && !matches;
  const groups = useGroups(filters.area, canGroup);
  const grouped = wanted === "grouped" && canGroup && !isMissing(groups);
  // Whether the engine's AI can order the flags. The last answer counts while the next list loads.
  const canSuggest = useRef(false);
  if (query.data) canSuggest.current = !!query.data.suggestedOrder;
  const view = grouped ? "grouped" : wanted === "suggested" && canSuggest.current ? "suggested" : "all";

  const areaOptions = useMemo(() => areaCounts || [], [areaCounts]);
  const setArea = (area) => setFilters((f) => ({ ...f, area }));
  // From the report under the list: back up to the flags it asks for.
  const showArea = (area) => {
    setFilters({ ...DEFAULT_FILTERS, area });
    window.scrollTo({ top: 0 });
  };
  const ruleOptions = rules.data?.map((r) => ({ ruleId: r.id, title: r.title })) || RULE_OPTIONS;

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>{reader ? "Reported flags" : "Flags in your areas"}</h1>
          <p>{reader ? "Flags in your areas that nobody handled in time. You can read them; a reported flag can no longer be changed." : "Signals to check, most urgent first. Nothing here changes anything about a worker; every step is yours, and recorded."}</p>
        </div>
      </div>
      {reader ? <ReportedOverview flags={reported} filters={filters} onFilter={(patch) => setFilters((f) => ({ ...f, ...patch }))} /> : <Overview
        summary={summary.data}
        brief={isMissing(brief) || brief.error ? null : brief.data}
        filters={filters}
        onFilter={(patch) => setFilters((f) => ({ ...f, ...patch }))}
      />}
      <div className="fw-home-stack">
        <AreasStrip me={me} reader={reader} areas={areas} counts={areaCounts} selectedArea={filters.area} onSelectArea={setArea} />
        <FlagFilters filters={filters} onChange={setFilters} onReset={() => setFilters((f) => ({ ...f, search: "", severity: "", ruleId: "", area: "" }))} rules={ruleOptions} areas={areaOptions} />
        <div ref={list} className="fw-queue-top">
          <Card className="fw-flush" aria-label="Flag queue">
            <ViewSwitch reader={reader} view={view} onView={setView}
              noSuggested={!canSuggest.current && "The AI suggests no order now"}
              noGroups={!canGroup ? "Only for the Open card, without a search, rule or severity" : isMissing(groups) && "The engine does not group flags yet"} />
            {grouped ? (
              <FlagGroups query={groups} now={now} tz={tz} empty={emptyKind(filters)} offset={groupOffset} onPage={(to) => { showGroupOffset(to); toListTop(); }} />
            ) : (
              <FlagList query={query} now={now} tz={tz} me={me} nameOf={nameOf} empty={emptyKind(filters)}
                order={view} onPage={showPage} />
            )}
          </Card>
        </div>
        {/* A report on the last campaign day, so it comes after today's flags. */}
        {!reader && <DayAdvice areas={summary.data?.areas} onSelectArea={showArea} />}
      </div>
    </>
  );
}
