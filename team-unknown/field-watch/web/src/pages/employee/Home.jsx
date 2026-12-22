// Home: flags, the map of the user's areas and the selected flag's card on
// one screen (requirements doc, "What the supervisor sees").

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Card } from "../../components/ui.jsx";
import { FlagFilters, FlagList, toQuery } from "../../components/FlagList.jsx";
import { AreaMap, AreaTable } from "../../components/AreaMap.jsx";
import { FlagPanel } from "../../components/FlagCard.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreas, useBrief, useCampaignNow, useFlagList, useRules, useSummary } from "../../hooks/fieldwatch/index.js";
import { RULE_OPTIONS } from "../../utils/constants.js";

const DEFAULT_FILTERS = { view: "open", severity: "", rule_id: "", area: "", escalated: false };
const EMPTY_BY_VIEW = { open: "No open flags in your areas.", closed: "No closed flags yet.", dismissed: "No dismissed flags.", all: "No flags in your areas yet." };
const emptyText = (f) =>
  f.severity || f.rule_id || f.area || f.escalated ? "No flags match these filters." : EMPTY_BY_VIEW[f.view] || EMPTY_BY_VIEW.all;

function Counters({ summary, brief }) {
  const s = summary || {};
  const items = [
    { label: "Open", value: s.open },
    { label: "High, open", value: s.high },
    { label: "Escalated", value: s.escalated },
  ];
  // Proposed in the contract; the engine's summary does not have it yet.
  if (s.overdue !== undefined) items.push({ label: "Past a deadline", value: s.overdue, alert: s.overdue > 0 });
  return (
    <div className="fw-counters">
      {items.map((i) => (
        <div key={i.label} className={`fw-counter ${i.alert ? "alert" : ""}`}>
          <b className="fw-num">{i.value ?? "–"}</b>
          <span>{i.label}</span>
        </div>
      ))}
      {brief !== null && (
        <div className="fw-brief" aria-live="polite">
          <header>
            Day so far {brief?.source === "ai" && <span className="fw-tag ai">AI-written</span>}
          </header>
          {brief ? brief.text : "…"}
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const { me, tz } = useSession();
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const query = useFlagList(toQuery(filters));
  const summary = useSummary();
  const areas = useAreas();
  const rules = useRules();
  const brief = useBrief();
  const now = useCampaignNow();

  const selectedId = params.get("flag") ? Number(params.get("flag")) : null;
  const select = (id) => setParams(id ? { flag: String(id) } : {}, { replace: true });
  // A tap in the list on a phone: the card sits below the list, so show it.
  const cardRef = useRef(null);
  const choose = (id) => {
    select(id);
    if (window.matchMedia("(max-width: 900px)").matches) {
      requestAnimationFrame(() => cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  // Open the most urgent flag when nothing is chosen yet.
  const first = query.data?.pages?.[0]?.items?.[0]?.id;
  useEffect(() => {
    if (selectedId == null && first != null) select(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, selectedId]);

  const areaOptions = useMemo(() => summary.data?.areas || [], [summary.data]);
  const setArea = (area) => setFilters((f) => ({ ...f, area }));
  const noMap = isMissing(areas);
  const ruleOptions = rules.data?.items || RULE_OPTIONS;

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>{me.all_areas ? "Flags in every area" : "Flags in your areas"}</h1>
          <p>Signals to check, most urgent first. Nothing here changes anything about a worker; every step is yours, and recorded.</p>
        </div>
      </div>
      <Counters summary={summary.data} brief={isMissing(brief) || brief.error ? null : brief.data} />
      <div className="fw-home">
        <div className="fw-col-list">
          <Card aria-label="Flag list">
            <FlagFilters filters={filters} onChange={setFilters} rules={ruleOptions} areas={areaOptions} />
            <FlagList query={query} selectedId={selectedId} onSelect={choose} now={now} tz={tz} emptyText={emptyText(filters)} />
          </Card>
        </div>
        <div className="fw-col-map">
          <Card aria-label={noMap ? "Open flags per area" : "Map of your areas"}>
            <div className="fw-card-head">
              <h2>{me.all_areas ? "Areas" : "Your areas"}</h2>
              {filters.area && (
                <button type="button" className="fw-btn link small" onClick={() => setArea("")}>Show all areas</button>
              )}
            </div>
            {noMap ? (
              <p className="fw-small fw-muted">
                No map yet: the engine does not serve area shapes (GET /api/areas). Areas with open flags are listed below; choose one to filter the list.
              </p>
            ) : areas.error ? null : (
              <>
                <AreaMap
                  areas={areas.data}
                  counts={summary.data?.areas}
                  selectedArea={filters.area}
                  onSelectArea={setArea}
                  label={`Map of ${me.display_name}'s areas, shaded by open flags. The table below has the same numbers.`}
                />
                <p className="fw-small fw-muted" style={{ marginTop: 8 }}>
                  Counts per area, never single points. Choose an area to filter the list.
                </p>
              </>
            )}
            <AreaTable counts={summary.data?.areas} selectedArea={filters.area} onSelectArea={setArea} />
          </Card>
        </div>
        <div className="fw-col-card" ref={cardRef}>
          <FlagPanel id={selectedId} tz={tz} now={now} />
        </div>
      </div>
    </>
  );
}
