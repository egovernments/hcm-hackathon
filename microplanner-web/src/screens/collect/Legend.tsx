import type { CollectArea } from "../../api/collectTypes";
import { GROUPS, groupOf, type Filter, type Group } from "../../lib/collect";

/** What the colours mean, how many there are, and a click to see only those. */
export function Legend({
  areas,
  filter,
  onFilter,
}: {
  areas: CollectArea[];
  filter: Filter | null;
  onFilter: (filter: Filter | null) => void;
}) {
  const count = (group: Group) => areas.filter((a) => groupOf(a) === group).length;
  return (
    <div className="legend" role="group" aria-label="Show only">
      {(Object.keys(GROUPS) as Group[])
        .filter((group) => count(group) > 0)
        .map((group) => (
          <button key={group} aria-pressed={filter === group} onClick={() => onFilter(filter === group ? null : group)}>
            <span className="legend-dot" style={{ background: GROUPS[group].colour }} />
            {GROUPS[group].text} <strong>{count(group)}</strong>
          </button>
        ))}
    </div>
  );
}
