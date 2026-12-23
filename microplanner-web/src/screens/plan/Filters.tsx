// The search boxes and filters above the sites and the issues. The filtering itself is lib/filters.ts.

import { useState } from "react";
import type { Issue, Location } from "../../api/types";
import { countBy, type IssueFilter, type SeverityFilter, type SiteFilter } from "../../lib/filters";
import { ruleLabel } from "../../lib/issues";
import { plural } from "../../labels";

export function SiteSearch({
  value,
  onChange,
  areas,
}: {
  value: SiteFilter;
  onChange: (next: SiteFilter) => void;
  areas: Location[];
}) {
  return (
    <div className="row tight">
      <input
        className="i grow"
        type="search"
        aria-label="Find a site or village"
        placeholder="Find a site or village (name or HCM code)"
        value={value.query}
        onChange={(e) => onChange({ ...value, query: e.target.value })}
      />
      {areas.length > 1 && (
        <select
          className="i auto"
          aria-label="Health area"
          value={value.areaId}
          onChange={(e) => onChange({ ...value, areaId: e.target.value })}
        >
          <option value="">All health areas</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

const SEVERITIES: [SeverityFilter, string][] = [
  ["all", "All"],
  ["blocking", "Must be decided"],
  ["warning", "Warnings"],
  ["info", "Notes"],
];

export function IssueFilters({
  value,
  onChange,
  issues,
}: {
  value: IssueFilter;
  onChange: (next: IssueFilter) => void;
  issues: Issue[];
}) {
  const bySeverity = new Map(countBy(issues, (i) => i.severity));
  const rules = countBy(issues, (i) => i.rule);
  return (
    <div className="stack tight">
      <input
        className="i"
        type="search"
        aria-label="Search the things to look at"
        placeholder="Search, e.g. a village or a site"
        value={value.query}
        onChange={(e) => onChange({ ...value, query: e.target.value })}
      />
      <div className="row tight" role="group" aria-label="How important">
        {SEVERITIES.filter(([s]) => s === "all" || bySeverity.has(s)).map(([s, label]) => (
          <button
            key={s}
            className={value.severity === s ? "b small" : "s small"}
            aria-pressed={value.severity === s}
            onClick={() => onChange({ ...value, severity: s })}
          >
            {label} {s === "all" ? issues.length : bySeverity.get(s)}
          </button>
        ))}
      </div>
      {rules.length > 1 && (
        <select
          className="i"
          aria-label="Kind"
          value={value.rule}
          onChange={(e) => onChange({ ...value, rule: e.target.value })}
        >
          <option value="">Every kind</option>
          {rules.map(([rule, n]) => (
            <option key={rule} value={rule}>
              {ruleLabel(rule)} ({n})
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/**
 * Long lists show a few at a time. `shown` grows with "Show more" and starts again when `resetKey` changes
 * (a new search).
 */
export function useShown(step: number, resetKey: string): [number, () => void] {
  const [state, setState] = useState({ key: resetKey, shown: step });
  const shown = state.key === resetKey ? state.shown : step;
  return [shown, () => setState({ key: resetKey, shown: shown + step })];
}

export function ShowMore({
  shown,
  total,
  onMore,
  noun,
}: {
  shown: number;
  total: number;
  onMore: () => void;
  noun: string;
}) {
  if (shown >= total) return null;
  return (
    <button className="s" onClick={onMore}>
      Show more ({plural(total - shown, noun)} left)
    </button>
  );
}
