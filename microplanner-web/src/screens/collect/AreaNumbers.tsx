import type { AreaFacts, CollectArea } from "../../api/collectTypes";
import { changeInWords } from "../../lib/collect";
import { formatNumber, when } from "../../labels";

/** What is known about one health area: how many villages are done, its people, and when it was sent. */
export function AreaNumbers({ area, facts }: { area: CollectArea; facts: AreaFacts | undefined }) {
  const villages = facts?.villages ?? null;
  const done = area.villages_done ?? 0;
  const last = facts?.last_people ?? null;
  const percent = area.people !== null && last ? Math.round((area.people / last - 1) * 100) : null;
  return (
    <div className="area-numbers">
      {villages !== null && villages > 0 && (
        <>
          <div>
            <strong>
              {formatNumber(done)} of {formatNumber(villages)}
            </strong>{" "}
            villages done
          </div>
          <div className="progress" aria-hidden="true">
            <div style={{ width: `${Math.min(100, (done / villages) * 100)}%` }} />
          </div>
        </>
      )}
      <dl className="pairs">
        <dt>People now</dt>
        <dd>{area.people === null ? "when it is sent" : formatNumber(area.people)}</dd>
        <dt>Last campaign</dt>
        <dd>
          {last === null ? "not known" : formatNumber(last)}
          {percent !== null && <span className="muted"> ({changeInWords(percent)})</span>}
        </dd>
        {area.submitted_at && (
          <>
            <dt>Sent</dt>
            <dd>{when(area.submitted_at)}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
