// The search box above the sites, and long lists a few at a time. The filtering itself is lib/filters.ts.

import { useState } from "react";
import type { Location } from "../../api/types";
import type { SiteFilter } from "../../lib/filters";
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
