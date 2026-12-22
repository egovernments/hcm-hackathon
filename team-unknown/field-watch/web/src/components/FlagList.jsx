import { SeverityTag, StatusTag, Loader, ErrorState, Button } from "./ui.jsx";
import { timerFor, areaShort } from "../utils/format.js";
import { LEVELS, OPEN_STATUSES, RULE_INFO } from "../utils/constants.js";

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
  const unit = item.unit || RULE_INFO[item.rule_id]?.unit || "";
  if (unit.startsWith("%")) return { value: `${item.measured}%${unit.slice(1)}`, limit: `limit ${item.threshold}%` };
  return { value: `${item.measured} ${unit}`.trim(), limit: `limit ${item.threshold}` };
}

/** Turn the screen's filter state into GET /api/flags query parameters. */
export function toQuery(filters) {
  return {
    status: VIEWS[filters.view]?.status,
    severity: filters.severity || undefined,
    rule_id: filters.rule_id || undefined,
    area: filters.area || undefined,
    escalated: filters.escalated ? "true" : undefined,
  };
}

export function FlagFilters({ filters, onChange, rules = [], areas = [] }) {
  const set = (patch) => onChange({ ...filters, ...patch });
  return (
    <div className="fw-filters" role="group" aria-label="Filter flags">
      <div className="fw-segment" role="group" aria-label="Status">
        {Object.entries(VIEWS).map(([key, v]) => (
          <button key={key} type="button" aria-pressed={filters.view === key} onClick={() => set({ view: key })}>
            {v.label}
          </button>
        ))}
      </div>
      <label className="fw-sr" htmlFor="f-sev">Severity</label>
      <select id="f-sev" className="fw-select" value={filters.severity} onChange={(e) => set({ severity: e.target.value })}>
        <option value="">Any severity</option>
        <option value="high">High</option>
        <option value="medium">Medium</option>
        <option value="low">Low</option>
      </select>
      <label className="fw-sr" htmlFor="f-rule">Rule</label>
      <select id="f-rule" className="fw-select" value={filters.rule_id} onChange={(e) => set({ rule_id: e.target.value })}>
        <option value="">Any rule</option>
        {rules.map((r) => (
          <option key={r.rule_id} value={r.rule_id}>{r.title}</option>
        ))}
      </select>
      <label className="fw-sr" htmlFor="f-area">Area</label>
      <select id="f-area" className="fw-select" value={filters.area} onChange={(e) => set({ area: e.target.value })}>
        <option value="">All my areas</option>
        {areas.map((a) => (
          <option key={a.area_path} value={a.area_path}>{a.name || a.area_path}</option>
        ))}
      </select>
      <label className="fw-check">
        <input type="checkbox" checked={filters.escalated} onChange={(e) => set({ escalated: e.target.checked })} />
        Escalated only
      </label>
    </div>
  );
}

export function FlagRow({ item, selected, onSelect, now, tz }) {
  const timer = timerFor(item, now, tz);
  const m = measureText(item);
  return (
    <li>
      <button type="button" className={`fw-flagrow ${item.severity}`} aria-current={selected ? "true" : undefined} onClick={() => onSelect(item.id)}>
        <span className="top">
          <span className="title">{item.title}</span>
          <SeverityTag severity={item.severity} />
        </span>
        {m && (
          <span className="measure">
            <b className="fw-num">{m.value}</b> <span className="fw-muted">· {m.limit}</span>
          </span>
        )}
        <span className="meta">
          <StatusTag status={item.status} />
          <span>{item.worker_ref || "Whole area"}</span>
          <span>{item.area_name || areaShort(item.area_path)}</span>
          {item.level > 1 && <span className="fw-tag escalated">Escalated to {LEVELS[item.level].toLowerCase()}</span>}
          {item.can_act === false && <span className="fw-tag readonly" title="You can read this flag but not change it">Read only</span>}
          <span className="fw-muted">#{item.id}</span>
        </span>
        {timer && <span className={`fw-timer ${timer.tone}`}>{timer.text}</span>}
      </button>
    </li>
  );
}

export function FlagList({ query, selectedId, onSelect, now, tz, emptyText = "No flags match these filters." }) {
  const { data, error, isLoading, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = query;
  if (isLoading) return <Loader label="Loading flags" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const items = data.pages.flatMap((p) => p.items);
  const total = data.pages[0]?.total ?? 0;
  return (
    <>
      <p className="fw-small fw-muted" aria-live="polite">
        {total === 0 ? emptyText : `${total} flag${total === 1 ? "" : "s"}, most urgent first`}
      </p>
      {items.length > 0 && (
        <ul className="fw-flaglist" aria-label="Flags">
          {items.map((item) => (
            <FlagRow key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect} now={now} tz={tz} />
          ))}
        </ul>
      )}
      {hasNextPage && (
        <div style={{ marginTop: 8 }}>
          <Button size="small" label={isFetchingNextPage ? "Loading…" : "Show more"} onClick={() => fetchNextPage()} disabled={isFetchingNextPage} />
        </div>
      )}
    </>
  );
}
