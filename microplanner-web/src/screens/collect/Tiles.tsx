import type { AreaFacts, CollectArea } from "../../api/collectTypes";
import { changeInWords, peopleCounted, progressOf, type Filter } from "../../lib/collect";
import { formatNumber } from "../../labels";

const sinceLast = (percent: number) =>
  percent === 0 ? "Same as last campaign" : `${changeInWords(percent)} since last campaign`;

/** How the collection is going, in five numbers. Three of them also choose what the list and the map show. */
export function Tiles({
  areas,
  facts,
  filter,
  onFilter,
}: {
  areas: CollectArea[];
  facts: ReadonlyMap<string, AreaFacts>;
  filter: Filter | null;
  onFilter: (filter: Filter | null) => void;
}) {
  const progress = progressOf(areas);
  const counted = peopleCounted(areas, facts);
  const choices: { filter: Filter; label: string; count: number; strong: string }[] = [
    { filter: "waiting", label: "Waiting for you", count: progress.toLookAt, strong: "attention" },
    { filter: "late", label: "Late", count: progress.late, strong: "down" },
    { filter: "nobody", label: "Needs a person", count: progress.nobody, strong: "attention" },
  ];
  return (
    <div className="tiles low">
      <div className="c tile">
        <span className="d muted">Answered</span>
        <span className="v">
          {progress.answered}
          <span className="of"> of {areas.length}</span>
        </span>
        <div className="progress" aria-hidden="true">
          <div style={{ width: `${(progress.answered / Math.max(1, areas.length)) * 100}%` }} />
        </div>
      </div>
      {choices.map((c) => (
        <button
          key={c.filter}
          className={`c tile choose ${filter === c.filter ? "on" : ""}`}
          aria-pressed={filter === c.filter}
          disabled={c.count === 0 && filter !== c.filter}
          onClick={() => onFilter(filter === c.filter ? null : c.filter)}
        >
          <span className="d muted">{c.label}</span>
          <span className={`v ${c.count ? c.strong : ""}`}>{c.count}</span>
          <span className="d link">{filter === c.filter ? "Show all" : c.count > 0 ? "Show" : ""}</span>
        </button>
      ))}
      <div className="c tile">
        <span className="d muted">People counted</span>
        <span className="v">{formatNumber(counted.people)}</span>
        <span className="d muted">{counted.percent === null ? "in the answers sent" : sinceLast(counted.percent)}</span>
      </div>
    </div>
  );
}
