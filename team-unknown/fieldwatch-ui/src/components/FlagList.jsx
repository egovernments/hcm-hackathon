import { Link, useHref, useNavigate } from "react-router-dom";
import { AiTag, SeverityTag, StatusTag, Loader, ErrorState, Button } from "./ui.jsx";
import { EmptyFlags } from "./EmptyFlags.jsx";
import { areaShort, formatDateTime, plural, timerFor } from "../utils/format.js";
import { BECAUSE, LEVELS, OPEN_STATUSES, RULE_INFO } from "../utils/constants.js";
import "../styles/agent.css";

/** The statuses behind each card above the list. */
const VIEWS = { open: OPEN_STATUSES, closed: ["CLOSED"], dismissed: ["DISMISSED"], all: [] };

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

const isFiltered = (f) => f.severity || f.ruleId || f.area;

export function FlagFilters({ filters, onChange, onReset, rules = [], areas = [] }) {
  const set = (patch) => onChange({ ...filters, ...patch });
  return (
    <div className="fw-card fw-filters" role="group" aria-label="Filter flags">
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

function FlagRow({ item, now, tz }) {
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
  // "Review" starts the work on a new flag; after that you open it to go on.
  const canAct = OPEN_STATUSES.includes(item.status) && item.canAct !== false;
  const label = !canAct ? "View" : item.status === "NEW" ? "Review" : "Open";
  return (
    <tr className={item.severity === "high" ? "alert" : undefined} onClick={openFlag}>
      <td data-label="Flag">
        <b className="fw-num">#{item.id}</b>
        <span className="sub">{formatDateTime(item.eventAt, tz)}</span>
      </td>
      <td data-label="Issue" className="issue">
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
          {item.level > 1 && <span className="fw-tag escalated" title={`Escalated to ${LEVELS[item.level].toLowerCase()}`}>Escalated</span>}
          {item.canAct === false && <span className="fw-tag readonly" title="You can read this flag but not change it">Read only</span>}
        </span>
      </td>
      <td data-label="Area">{item.areaName || areaShort(item.areaPath)}</td>
      <td data-label="Worker">{item.workerRef || "Whole area"}</td>
      <td data-label="Due">{timer ? <span className={`fw-timer ${timer.tone}`}>{timer.text}</span> : "–"}</td>
      <td className="act">
        <Link className="fw-btn small" to={`/flags/${item.id}`} aria-label={`${label} flag #${item.id}`}>
          {label}
        </Link>
      </td>
    </tr>
  );
}

/** The flag queue: one row per flag, most urgent first or in the engine's suggested order. */
export function FlagList({ query, now, tz, empty, order, onOrder }) {
  const { data, error, isLoading, refetch, isPlaceholderData, fetchNextPage, hasNextPage, isFetchingNextPage } = query;
  // While another filter loads, the old rows would pass for its answer.
  if (isLoading || isPlaceholderData) return <Loader label="Loading flags" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const items = data.pages.flatMap((p) => p.Flags || []);
  const total = data.pages[0]?.TotalCount ?? 0;
  // The engine offers an order only while its AI agent is connected.
  const offered = !!data.pages[0]?.suggestedOrder && !!onOrder;
  const suggested = offered && order === "suggested";
  return (
    <>
      <p className="fw-queue-bar" aria-live="polite">{total > 0 ? `${plural(total, "flag")}, ${suggested ? "in the suggested order" : "most urgent first"}` : "0 flags"}</p>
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
      {items.length > 0 ? (
        <div className="fw-table-wrap">
          <table className="fw-table fw-queue">
            <thead>
              <tr>
                <th scope="col">Flag</th>
                <th scope="col">Issue</th>
                <th scope="col">Severity</th>
                <th scope="col">Status</th>
                <th scope="col">Area</th>
                <th scope="col">Worker</th>
                <th scope="col">Due</th>
                <th scope="col"><span className="fw-sr">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => <FlagRow key={item.id} item={item} now={now} tz={tz} />)}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyFlags kind={empty} />
      )}
      {items.length > 0 && (
        <div className="fw-queue-foot">
          {hasNextPage && <Button size="small" label={isFetchingNextPage ? "Loading…" : "Show more"} onClick={() => fetchNextPage()} disabled={isFetchingNextPage} />}
          <span className="fw-num">1–{items.length} of {total}</span>
        </div>
      )}
    </>
  );
}
