import { useRef } from "react";
import { AiTag, SeverityTag, StatusTag, Loader, ErrorState, Button } from "./ui.jsx";
import { timerFor, areaShort } from "../utils/format.js";
import { BECAUSE, LEVELS, OPEN_STATUSES, RULE_INFO } from "../utils/constants.js";
import "../styles/agent.css";

export const VIEWS = {
  open: { label: "Open", status: OPEN_STATUSES },
  closed: { label: "Closed", status: ["CLOSED"] },
  dismissed: { label: "Dismissed", status: ["DISMISSED"] },
  all: { label: "All", status: [] },
};

/**
 * "28 deliveries in 10 min" / "64% of deliveries far from …", and the limit in
 * the same unit. Null when the list item has no measure (the engine's list
 * does not carry one yet; the card does).
 */
export function measureText(item) {
  if (item.measured == null) return null;
  const unit = item.unit || RULE_INFO[item.ruleId]?.unit || "";
  if (unit.startsWith("%")) return { value: `${item.measured}%${unit.slice(1)}`, limit: `limit ${item.threshold}%` };
  return { value: `${item.measured} ${unit}`.trim(), limit: `limit ${item.threshold}` };
}

/** Turn the screen's filter state into Flag search criteria (/flag/v1/_search). Empty ones are left out. */
export function toQuery(filters) {
  const criteria = {
    status: VIEWS[filters.view]?.status,
    severity: filters.severity ? [filters.severity] : undefined,
    ruleId: filters.ruleId ? [filters.ruleId] : undefined,
    areaPath: filters.area || undefined,
    escalated: filters.escalated ? true : undefined,
    sortBy: filters.order === "suggested" ? "SUGGESTED" : undefined,
  };
  return Object.fromEntries(Object.entries(criteria).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)));
}

const isFiltered = (f) => f.view !== "open" || f.severity || f.ruleId || f.area || f.escalated;

export function FlagFilters({ filters, onChange, onReset, rules = [], areas = [] }) {
  const set = (patch) => onChange({ ...filters, ...patch });
  return (
    <div className="fw-filters" role="group" aria-label="Filter flags">
      <div className="wide line">
        <div className="fw-segment" role="group" aria-label="Status">
          {Object.entries(VIEWS).map(([key, v]) => (
            <button key={key} type="button" aria-pressed={filters.view === key} onClick={() => set({ view: key })}>
              {v.label}
            </button>
          ))}
        </div>
        <button type="button" className="fw-toggle" aria-pressed={filters.escalated} onClick={() => set({ escalated: !filters.escalated })}>
          {filters.escalated ? "✓ " : ""}Escalated
        </button>
      </div>
      <label className="fw-sr" htmlFor="f-rule">Rule</label>
      <select id="f-rule" className="fw-select wide" value={filters.ruleId} onChange={(e) => set({ ruleId: e.target.value })}>
        <option value="">Any rule</option>
        {rules.map((r) => (
          <option key={r.ruleId} value={r.ruleId}>{r.title}</option>
        ))}
      </select>
      <label className="fw-sr" htmlFor="f-sev">Severity</label>
      <select id="f-sev" className="fw-select" value={filters.severity} onChange={(e) => set({ severity: e.target.value })}>
        <option value="">Any severity</option>
        <option value="high">High</option>
        <option value="medium">Medium</option>
        <option value="low">Low</option>
      </select>
      <label className="fw-sr" htmlFor="f-area">Area</label>
      <select id="f-area" className="fw-select" value={filters.area} onChange={(e) => set({ area: e.target.value })}>
        <option value="">All my areas</option>
        {areas.map((a) => (
          <option key={a.areaPath} value={a.areaPath}>{a.name || areaShort(a.areaPath)}</option>
        ))}
      </select>
      {onReset && isFiltered(filters) && (
        <div className="wide">
          <button type="button" className="fw-btn link small" onClick={onReset}>Clear filters</button>
        </div>
      )}
    </div>
  );
}

export function FlagRow({ item, selected, onSelect, onKeyDown, now, tz }) {
  const timer = timerFor(item, now, tz);
  const m = measureText(item);
  const escalated = item.level > 1;
  return (
    <li>
      <button
        type="button"
        className={`fw-flagrow ${item.severity}`}
        aria-current={selected ? "true" : undefined}
        data-flag-id={item.id}
        onClick={() => onSelect(item.id)}
        onKeyDown={onKeyDown}
      >
        <span className="top">
          <span className="title">{item.title}</span>
          <SeverityTag severity={item.severity} />
        </span>
        {m && (
          <span className="measure">
            <b className="fw-num">{m.value}</b> <span className="fw-muted">· {m.limit}</span>
          </span>
        )}
        {item.priority && item.priority !== "NORMAL" && item.because?.length > 0 && (
          <span className="suggested">
            {item.priority === "FIRST" ? <span className="fw-tag first">Look at first</span> : <span className="fw-muted">Can come later:</span>}
            <span className="fw-muted">{item.because.map((b) => BECAUSE[b]).filter(Boolean).join(" · ")}</span>
          </span>
        )}
        <span className="meta">
          <StatusTag status={item.status} />
          <span>{item.workerRef || "Whole area"}</span>
          <span className="sep">{item.areaName || areaShort(item.areaPath)}</span>
          <span className="sep">#{item.id}</span>
        </span>
        {(timer || escalated || item.canAct === false) && (
          <span className="foot">
            {timer ? <span className={`fw-timer ${timer.tone}`}>{timer.text}</span> : <span />}
            <span className="fw-btn-row">
              {escalated && <span className="fw-tag escalated" title={`Escalated to ${LEVELS[item.level].toLowerCase()}`}>Escalated</span>}
              {item.canAct === false && <span className="fw-tag readonly" title="You can read this flag but not change it">Read only</span>}
            </span>
          </span>
        )}
      </button>
    </li>
  );
}

export function FlagList({ query, selectedId, onSelect, now, tz, emptyText = "No flags match these filters.", order, onOrder }) {
  const { data, error, isLoading, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = query;
  const listRef = useRef(null);
  if (isLoading) return <Loader label="Loading flags" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const items = data.pages.flatMap((p) => p.Flags || []);
  const total = data.pages[0]?.TotalCount ?? 0;
  // The engine offers an order only while its AI agent is connected.
  const offered = !!data.pages[0]?.suggestedOrder && !!onOrder;
  const suggested = offered && order === "suggested";

  // Up and down arrows move through the list and open the flag they land on.
  const onKeyDown = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const buttons = [...(listRef.current?.querySelectorAll("button[data-flag-id]") || [])];
    const at = buttons.indexOf(e.currentTarget);
    const next = buttons[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.scrollIntoView({ block: "nearest" });
    onSelect(Number(next.dataset.flagId), { keyboard: true });
  };

  return (
    <>
      <div aria-live="polite">
        {total > 0 ? (
          <div className="fw-list-head">
            <p className="fw-small fw-muted">{`${total} flag${total === 1 ? "" : "s"}, ${suggested ? "in the suggested order" : "most urgent first"}`}</p>
            {total > 1 && <span className="fw-tiny fw-muted fw-kbd-hint" aria-hidden="true">↑↓ to move</span>}
          </div>
        ) : (
          <div className="fw-empty">
            <span className="fw-empty-icon" aria-hidden="true">✓</span>
            {emptyText}
          </div>
        )}
      </div>
      {offered && total > 1 && (
        <div className="fw-list-order">
          <div className="fw-segment" role="group" aria-label="Order of flags">
            <button type="button" aria-pressed={suggested} onClick={() => onOrder("suggested")}>Suggested</button>
            <button type="button" aria-pressed={!suggested} onClick={() => onOrder("urgent")}>By severity</button>
          </div>
          {suggested && <AiTag title="AI suggests this order from masked facts. It decides nothing: a person does." />}
          <span className="fw-tiny fw-muted">Overdue flags are always on top. No flag is hidden.</span>
        </div>
      )}
      {items.length > 0 && (
        <ul className="fw-flaglist" aria-label="Flags" ref={listRef}>
          {items.map((item) => (
            <FlagRow key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect} onKeyDown={onKeyDown} now={now} tz={tz} />
          ))}
        </ul>
      )}
      {hasNextPage && (
        <div className="fw-mt">
          <Button size="small" label={isFetchingNextPage ? "Loading…" : "Show more"} onClick={() => fetchNextPage()} disabled={isFetchingNextPage} />
        </div>
      )}
    </>
  );
}
