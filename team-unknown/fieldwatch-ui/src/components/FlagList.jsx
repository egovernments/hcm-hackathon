import { Link, useHref, useNavigate } from "react-router-dom";
import { SeverityTag, StatusTag, Loader, ErrorState } from "./ui.jsx";
import { EmptyFlags } from "./EmptyFlags.jsx";
import { Pager } from "./Pager.jsx";
import { PenalizedTag } from "./Penalty.jsx";
import { areaShort, formatDateTime, formatHappened, plural, timerFor } from "../utils/format.js";
import { BECAUSE, OPEN_STATUSES, RULE_INFO, SEVERITY, STATUS, rowLabel } from "../utils/constants.js";
import { REPORTED_TEXT, isReader, isReported, mayAct } from "../utils/rights.js";
import "../styles/agent.css";

/** The statuses behind each card above the list. */
const VIEWS = { open: OPEN_STATUSES, closed: ["CLOSED"], dismissed: ["DISMISSED"], all: [], reported: [], unstarted: ["NEW"], unfinished: OPEN_STATUSES.slice(1) };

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
    status: VIEWS[filters.view],
    severity: filters.severity ? [filters.severity] : undefined,
    ruleId: filters.ruleId ? [filters.ruleId] : undefined,
    areaPath: filters.area || undefined,
    escalated: filters.escalated ? true : undefined,
    sortBy: filters.order === "suggested" ? "SUGGESTED" : undefined,
  };
  return Object.fromEntries(Object.entries(criteria).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)));
}

const MIN_SEARCH = 3;

/** What to search for: empty until enough is typed. */
export const searchText = (typed) => (typed.trim().length >= MIN_SEARCH ? typed.trim() : "");

/** Does a flag have every typed word, in anything its row shows? Null when too little is typed. */
export function searchFor(text, nameOf = areaShort) {
  const words = searchText(text).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  return (f) => {
    const row = [`#${f.id}`, f.title, f.workerName, f.workerRef || "whole area", f.areaName || nameOf(f.areaPath), SEVERITY[f.severity]?.label, STATUS[f.status]?.label]
      .filter(Boolean).join("\n").toLowerCase();
    return words.every((w) => row.includes(w));
  };
}

const isFiltered = (f) => f.search || f.severity || f.ruleId || f.area;

export function FlagFilters({ filters, onChange, onReset, rules = [], areas = [] }) {
  const set = (patch) => onChange({ ...filters, ...patch });
  return (
    <div className="fw-card fw-filters" role="group" aria-label="Filter flags">
      <div className="fw-filter search">
        <div className="head">
          <label htmlFor="f-search">Search</label>
          <span id="f-search-hint" role="status">{filters.search.trim() && !searchText(filters.search) ? `Type at least ${MIN_SEARCH} characters` : ""}</span>
        </div>
        <div className="box">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>
          <input id="f-search" type="search" className="fw-input" placeholder="Flag number, description, worker or area" maxLength={100} autoComplete="off" spellCheck={false} aria-describedby="f-search-hint"
            value={filters.search} onChange={(e) => set({ search: e.target.value })} />
        </div>
      </div>
      <div className="fw-filter">
        <label htmlFor="f-rule">Rule</label>
        <select id="f-rule" className="fw-select" value={filters.ruleId} onChange={(e) => set({ ruleId: e.target.value })}>
          <option value="">All rules</option>
          {rules.map((r) => (
            <option key={r.ruleId} value={r.ruleId}>{r.title}</option>
          ))}
        </select>
      </div>
      <div className="fw-filter">
        <label htmlFor="f-sev">Severity</label>
        <select id="f-sev" className="fw-select" value={filters.severity} onChange={(e) => set({ severity: e.target.value })}>
          <option value="">All severities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>
      <div className="fw-filter">
        <label htmlFor="f-area">Area</label>
        <select id="f-area" className="fw-select" value={filters.area} onChange={(e) => set({ area: e.target.value })}>
          <option value="">All my areas</option>
          {/* The report can ask for a wider area than the ones with open flags. */}
          {filters.area && !areas.some((a) => a.areaPath === filters.area) && <option value={filters.area}>{areaShort(filters.area)}</option>}
          {areas.map((a) => (
            <option key={a.areaPath} value={a.areaPath}>{a.name || areaShort(a.areaPath)}</option>
          ))}
        </select>
      </div>
      <button type="button" className="fw-btn link small" onClick={onReset} disabled={!isFiltered(filters)}>Clear</button>
    </div>
  );
}

function FlagRow({ item, now, tz, me, nameOf }) {
  const navigate = useNavigate();
  const href = useHref(`/flags/${item.id}`);
  // The whole row opens the flag, for the mouse. The button stays the way in for keyboards and screen readers.
  const openFlag = (e) => {
    if (e.target.closest("a, button") || window.getSelection()?.toString()) return; // the button itself, or text being copied
    if (e.ctrlKey || e.metaKey) window.open(href, "_blank", "noopener");
    else navigate(`/flags/${item.id}`);
  };
  const timer = timerFor(item, now, tz);
  const m = measureText(item);
  const canAct = mayAct(item, me);
  const label = rowLabel(item.status, canAct);
  return (
    <tr className={item.severity === "high" ? "alert" : undefined} onClick={openFlag}>
      <td data-label="Flag">
        <b className="fw-num">#{item.id}</b>
        <span className="sub">{formatHappened(item.eventAt, tz)}</span>
      </td>
      <td data-label="Description" className="issue">
        <b>{item.title}</b>
        {m && <span className="sub">{m.value} · {m.limit}</span>}
        {item.priority && item.priority !== "NORMAL" && item.because?.length > 0 && (
          <span className="suggested">
            {item.priority === "FIRST" ? <span className="fw-tag first">Look at first</span> : <span className="fw-muted">Can come later:</span>}
            <span className="fw-muted">{item.because.map((b) => BECAUSE[b]).filter(Boolean).join(" · ")}</span>
          </span>
        )}
      </td>
      <td data-label="Severity"><SeverityTag severity={item.severity} /></td>
      <td data-label="Status">
        <span className="fw-tags">
          <StatusTag status={item.status} />
          {isReported(item) && <span className="fw-tag escalated" title="Reported to the district supervisor and the campaign manager">Reported</span>}
          <PenalizedTag flag={item} />
          {!canAct && !isReader(me) && OPEN_STATUSES.includes(item.status) && <span className="fw-tag readonly" title={isReported(item) ? REPORTED_TEXT : "You can read this flag but not change it"}>Read only</span>}
        </span>
      </td>
      <td data-label="Area">{item.areaName || nameOf(item.areaPath)}</td>
      <td data-label="Worker" title={item.workerRef || undefined}>{item.workerName || item.workerRef || "Whole area"}</td>
      <td data-label="Due">{timer ? <span className={`fw-timer ${timer.tone}`}>{timer.text}</span> : OPEN_STATUSES.includes(item.status) && !isReported(item) ? <span className="fw-small fw-muted">No deadline</span> : "–"}</td>
      <td className="act">
        <Link className="fw-btn small" to={`/flags/${item.id}`} aria-label={`${label}: flag #${item.id}`}>
          {label}
        </Link>
      </td>
    </tr>
  );
}

/** The flag queue: one page of rows, most urgent first or in the engine's suggested order. `onPage` gets the offset to show. */
export function FlagList({ query, now, tz, me, nameOf = areaShort, empty, order, onPage }) {
  const { data, error, isLoading, refetch, isPlaceholderData } = query;
  if (isLoading) return <Loader label="Loading flags" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const items = data.Flags || [];
  const total = data.TotalCount ?? 0;
  // The engine has a suggested order only while its AI agent is connected.
  const suggested = !!data.suggestedOrder && order === "suggested";
  return (
    <>
      <p className="fw-queue-bar" aria-live="polite">{total > 0 ? `${plural(total, "flag")}, ${suggested ? "in the suggested order" : "most urgent first"}` : "0 flags"}</p>
      {items.length > 0 ? (
        <div className="fw-table-wrap" aria-busy={!!isPlaceholderData}>
          <table className="fw-table fw-queue">
            <thead>
              <tr>
                <th scope="col">Flag</th>
                <th scope="col">Description</th>
                <th scope="col">Severity</th>
                <th scope="col">Status</th>
                <th scope="col">Area</th>
                <th scope="col">Worker</th>
                <th scope="col">Due</th>
                <th scope="col"><span className="fw-sr">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => <FlagRow key={item.id} item={item} now={now} tz={tz} me={me} nameOf={nameOf} />)}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyFlags kind={empty} />
      )}
      {items.length > 0 && (
        <Pager label="Pages of flags" offset={data.offset || 0} count={items.length} total={total} busy={!!isPlaceholderData} onPage={onPage} />
      )}
    </>
  );
}
