// The full flag card: the page an alert email links to (/flags/{id}).

import { Link, useParams } from "react-router-dom";
import { Card, ErrorState, Loader } from "../../components/ui.jsx";
import { FlagDecision, FlagStrip, FlagSummary } from "../../components/FlagCard.jsx";
import { ActivityChart, EvidenceTable, Trail } from "../../components/FlagParts.jsx";
import { ContextForm } from "../../components/ContextForm.jsx";
import { AreaMap } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useActivity, useAreas, useCampaignNow, useFlag, useRuleVersions } from "../../hooks/fieldwatch/index.js";
import { conditionText, formatTime, paramList, paramValue } from "../../utils/format.js";

export default function FlagDetails() {
  const { id } = useParams();
  const { tz } = useSession();
  const now = useCampaignNow();
  const flag = useFlag(id);
  const activity = useActivity(flag.data ? id : null);
  const areas = useAreas();
  // The flag names the rule version that raised it; its settings come from the rule's history.
  const versions = useRuleVersions(flag.data?.ruleId);

  if (flag.isLoading) return <Loader label="Loading flag" />;
  if (flag.error) {
    return (
      <ErrorState error={flag.error} onRetry={flag.refetch} />
    );
  }
  const f = flag.data;
  const focusHour = Number(formatTime(f.eventAt, tz).slice(0, 2));
  const others = activity.data?.otherFlagIds || [];
  const areaLabel = f.areaName || f.areaPath;
  const raisedBy = versions.data?.find((v) => v.version === f.ruleVersion);
  const conditions = raisedBy?.when || [];
  const params = paramList(raisedBy?.params);
  const dayTitle = f.workerRef ? `${f.workerRef}'s day, deliveries per hour` : `${areaLabel}, deliveries per hour (whole area)`;

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>{f.title}</h1>
          <p>Worth checking, never a verdict. Look at the data, then choose the next step.</p>
        </div>
      </div>
      <div className="fw-detail">
        <div>
          <Card className="fw-lead" aria-label="Flag at a glance">
            <FlagStrip flag={f} tz={tz} now={now} />
          </Card>
          <Card className="fw-lead" aria-labelledby="why-h">
            <h2 id="why-h" className="fw-section-title">Why this was flagged</h2>
            <FlagSummary flag={f} tz={tz} />
          </Card>
          <Card aria-labelledby="ev-h">
            <h2 id="ev-h" className="fw-section-title">The data behind the flag</h2>
            <EvidenceTable evidence={f.evidence} tz={tz} />
            {raisedBy && (
              <ul className="fw-param-list" aria-label={`Rule ${f.ruleId} version ${f.ruleVersion} settings`}>
                <li>
                  <b className="fw-mono">{f.ruleId}</b> version {f.ruleVersion}
                </li>
                {conditions.map((c) => (
                  <li key={c.metric}>
                    Flags when: <b className="fw-num">{conditionText(c)}</b>
                  </li>
                ))}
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
                Other flags for {f.workerRef}:{" "}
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
          <Card className="fw-lead" aria-labelledby="dec-h">
            <h2 id="dec-h" className="fw-section-title">Decision</h2>
            <FlagDecision flag={f} />
          </Card>
          <Card aria-labelledby="trail-h">
            <h2 id="trail-h" className="fw-section-title">Audit trail</h2>
            <Trail trail={f.trail} tz={tz} />
          </Card>
          <Card aria-labelledby="ctx-h">
            <h2 id="ctx-h" className="fw-section-title">Your notes on this flag</h2>
            <ContextForm flag={f} otherFlags={others} />
          </Card>
          <Card aria-labelledby="map-h">
            <h2 id="map-h" className="fw-section-title">Area: {areaLabel}</h2>
            {isMissing(areas) ? (
              <p className="fw-small fw-muted">No map yet: the engine does not serve area shapes.</p>
            ) : areas.error ? (
              <ErrorState error={areas.error} onRetry={areas.refetch} />
            ) : (
              <AreaMap areas={areas.data} highlightArea={f.areaPath} variant="page" label={`Map showing ${areaLabel}`} />
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
