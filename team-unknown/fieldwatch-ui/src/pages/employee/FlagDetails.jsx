// The full flag card: the page an alert email links to (/flags/{id}).

import { Link, useParams } from "react-router-dom";
import { Card, ErrorState, Loader } from "../../components/ui.jsx";
import { FlagSummary } from "../../components/FlagCard.jsx";
import { ActivityChart, EvidenceTable, Trail } from "../../components/FlagParts.jsx";
import { ContextForm } from "../../components/ContextForm.jsx";
import { AreaMap } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useActivity, useAreas, useCampaignNow, useFlag, useRules } from "../../hooks/fieldwatch/index.js";
import { formatTime, paramList, paramValue } from "../../utils/format.js";

export default function FlagDetails() {
  const { id } = useParams();
  const { tz } = useSession();
  const now = useCampaignNow();
  const flag = useFlag(id);
  const activity = useActivity(flag.data ? id : null);
  const areas = useAreas();
  const rules = useRules();

  if (flag.isLoading) return <Loader label="Loading flag" />;
  if (flag.error) {
    return (
      <>
        <Link className="fw-back" to="/">← All flags</Link>
        <ErrorState error={flag.error} onRetry={flag.refetch} />
      </>
    );
  }
  const f = flag.data;
  const focusHour = Number(formatTime(f.event_at, tz).slice(0, 2));
  const others = activity.data?.other_flags || [];
  const areaLabel = f.area_name || f.area_path;
  // The flag carries its rule's settings; the rules list (when built) names them.
  const tunable = rules.data?.items?.find((r) => r.rule_id === f.rule.id)?.tunable;
  const params = paramList(f.rule.params, tunable);
  const dayTitle = f.worker_ref ? `${f.worker_ref}'s day, deliveries per hour` : `${areaLabel}, deliveries per hour (whole area)`;

  return (
    <>
      <Link className="fw-back" to={`/?flag=${f.id}`}>← All flags</Link>
      <div className="fw-detail">
        <div>
          <Card>
            <FlagSummary flag={f} tz={tz} now={now} variant="page" />
          </Card>
          <Card aria-labelledby="ev-h">
            <h2 id="ev-h" className="fw-section-title">The data behind the flag</h2>
            <EvidenceTable evidence={f.evidence} tz={tz} />
            {params.length > 0 && (
              <ul className="fw-param-list" aria-label={`Rule ${f.rule.id} version ${f.rule.version} settings`}>
                <li>
                  <b className="fw-mono">{f.rule.id}</b> version {f.rule.version}
                </li>
                {params.map((p) => (
                  <li key={p.key}>
                    {p.label}: <b className="fw-num">{paramValue(p)}</b>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card aria-labelledby="act-h">
            <h2 id="act-h" className="fw-section-title">{dayTitle}</h2>
            {activity.isLoading && <Loader label="Loading activity" />}
            {activity.error && <ErrorState error={activity.error} onRetry={activity.refetch} />}
            {activity.data && <ActivityChart activity={activity.data} focusHour={focusHour} tz={tz} />}
            {others.length > 0 && (
              <p className="fw-small fw-mt">
                Other flags for {f.worker_ref}:{" "}
                {others.map((o, i) => (
                  <span key={o}>
                    {i > 0 && ", "}
                    <Link to={`/flags/${o}`}>#{o}</Link>
                  </span>
                ))}
              </p>
            )}
          </Card>
        </div>
        <div>
          <Card aria-labelledby="ctx-h">
            <h2 id="ctx-h" className="fw-section-title">Your notes on this flag</h2>
            <ContextForm flag={f} otherFlags={others} />
          </Card>
          <Card aria-labelledby="trail-h">
            <h2 id="trail-h" className="fw-section-title">Audit trail</h2>
            <Trail trail={f.trail} tz={tz} />
          </Card>
          <Card aria-labelledby="map-h">
            <h2 id="map-h" className="fw-section-title">Area: {areaLabel}</h2>
            {isMissing(areas) ? (
              <p className="fw-small fw-muted">No map yet: the engine does not serve area shapes (GET /api/areas).</p>
            ) : areas.error ? (
              <ErrorState error={areas.error} onRetry={areas.refetch} />
            ) : (
              <AreaMap areas={areas.data} highlightArea={f.area_path} variant="page" label={`Map showing ${areaLabel}`} />
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
