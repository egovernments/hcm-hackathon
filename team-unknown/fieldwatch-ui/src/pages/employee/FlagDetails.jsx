// The full flag card: the page an alert email links to (/flags/{id}).
// Opening it starts the review of a new flag, unless it was opened from its group.
// Left: what happened. Right, always in view: the next step and the history.

import { Link, useLocation, useParams } from "react-router-dom";
import { Card, ErrorState, Loader, StatusTag } from "../../components/ui.jsx";
import { FlagMeta, FlagSummary, NextStep, StepTrack } from "../../components/FlagCard.jsx";
import { ActivityChart, EvidenceTable, Trail } from "../../components/FlagParts.jsx";
import { ContextForm } from "../../components/ContextForm.jsx";
import { AreaMap } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { useActivity, useAreas, useCampaignNow, useFlag, useFlagsInFull, useRuleVersions } from "../../hooks/fieldwatch/index.js";
import { CHECKS, REASONS, RULE_INFO } from "../../utils/constants.js";
import { areaShort, conditionText, formatDateTime, formatHappened, formatTime, isWholeDay, paramList, paramValue } from "../../utils/format.js";

/** How many of a worker's other flags are read in full when the engine sends only their ids. */
const OTHERS = 20;

/** Evidence the page already shows elsewhere. Anything more, and the details open by themselves. */
const SHOWN_ABOVE = new Set(["window_start", "window_end", "deliveries", "others_usual", "others_compared"]);

/** The rule, its settings, the times and every number the rule looked at. */
function RuleDetails({ flag, tz }) {
  // The flag names the rule version that raised it; its settings come from the rule's history.
  const versions = useRuleVersions(flag.ruleId);
  const raisedBy = versions.data?.find((v) => v.version === flag.ruleVersion);
  const check = flag.check || RULE_INFO[flag.ruleId]?.check;
  const facts = [
    ["Rule", <><span className="fw-mono">{flag.ruleId}</span> version {flag.ruleVersion}{check && ` · ${CHECKS[check] || check}`}</>],
    ...(raisedBy?.when || []).map((c) => ["Flags when", conditionText(c)]),
    ...paramList(raisedBy?.params).map((p) => [p.label, paramValue(p)]),
    ["Flagged", formatDateTime(flag.detectedAt, tz)],
    flag.ackDueAt && ["Start review by", formatDateTime(flag.ackDueAt, tz)],
    flag.closeDueAt && ["Close by", formatDateTime(flag.closeDueAt, tz)],
  ].filter(Boolean);
  return (
    <details className="fw-card fw-more" open={Object.keys(flag.evidence || {}).some((k) => !SHOWN_ABOVE.has(k))}>
      <summary><h2>Rule and details</h2></summary>
      <EvidenceTable evidence={flag.evidence} tz={tz} />
      <dl className="fw-facts">
        {/* A rule with two conditions has the same label twice. */}
        {facts.map(([label, value], i) => (
          <div key={`${label}-${i}`}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export default function FlagDetails() {
  const { id } = useParams();
  // A flag opened from its group is only being looked at: the group's one decision covers it.
  const fromGroup = useLocation().state?.group != null;
  const { tz } = useSession();
  const now = useCampaignNow();
  const flag = useFlag(id);
  const activity = useActivity(flag.data ? id : null);
  const areas = useAreas();
  // An older engine sends only the ids of the worker's other flags, so read the first ones.
  const bare = activity.data && !activity.data.otherFlags ? (activity.data.otherFlagIds || []).slice(0, OTHERS).map((o) => ({ id: o })) : [];
  const known = new Map(useFlagsInFull(bare).data?.map((o) => [o.id, o]));

  if (flag.isLoading) return <Loader label="Loading flag" />;
  if (flag.error) {
    return (
      <ErrorState error={flag.error} onRetry={flag.refetch} />
    );
  }
  const f = flag.data;
  const focusHour = isWholeDay(f.eventAt, tz) ? null : Number(formatTime(f.eventAt, tz).slice(0, 2));
  const others = activity.data?.otherFlagIds || [];
  const history = activity.data?.otherFlags || others.map((o) => {
    const { title, status, eventAt, trail = [] } = known.get(o) || {};
    return { id: o, title, status, eventAt, reasonCode: status === "DISMISSED" ? trail.findLast((t) => t.action === "DISMISS")?.reasonCode : null };
  });
  const areaLabel = f.areaName || areaShort(f.areaPath);

  return (
    <>
      <div className="fw-flag-head">
        <h1>{f.title}</h1>
        <FlagMeta flag={f} tz={tz} />
      </div>
      <Card className="fw-track">
        <StepTrack status={f.status} />
      </Card>
      <div className="fw-detail">
        <div>
          <Card className="fw-lead" aria-labelledby="why-h">
            <h2 id="why-h" className="fw-section-title">Why this was flagged</h2>
            <FlagSummary flag={f} />
          </Card>
          <Card aria-labelledby="act-h">
            <h2 id="act-h" className="fw-section-title">{f.workerRef ? "This worker's day" : "The whole area's day"}</h2>
            <p className="fw-small fw-muted">Deliveries per hour. {focusHour == null ? "The flag is about the whole day." : "The darker bar is the hour of the flag."}</p>
            {activity.isLoading && <Loader label="Loading activity" />}
            {activity.error && <ErrorState error={activity.error} onRetry={activity.refetch} />}
            {activity.data && <ActivityChart activity={activity.data} focusHour={focusHour} tz={tz} />}
          </Card>
          {history.length > 0 && (
            <Card aria-labelledby="others-h">
              <h2 id="others-h" className="fw-section-title">Other flags for this worker</h2>
              <ul className={`fw-flag-links${history.some((o) => o.title) ? " rows" : ""}`}>
                {history.map((o) => (
                  <li key={o.id}>
                    <Link to={`/flags/${o.id}`}>{o.title || "Flag"} #{o.id}</Link>
                    {o.eventAt != null && <span className="fw-small fw-muted">{formatHappened(o.eventAt, tz)}</span>}
                    {o.status && <StatusTag status={o.status} />}
                    {o.reasonCode && <span className="fw-small">Reason: {REASONS[o.reasonCode] || o.reasonCode}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <RuleDetails key={f.id} flag={f} tz={tz} />
          {/* The engine does not serve area shapes yet; without them there is nothing to show. */}
          {areas.data && (
            <Card aria-labelledby="map-h">
              <h2 id="map-h" className="fw-section-title">Area: {areaLabel}</h2>
              <AreaMap areas={areas.data} highlightArea={f.areaPath} variant="page" label={`Map showing ${areaLabel}`} />
            </Card>
          )}
        </div>
        <div className="side">
          <Card className="fw-lead fw-next-card">
            {/* Not from a cached copy: its version may be old, and the engine would refuse it. */}
            <NextStep key={f.id} flag={f} tz={tz} now={now} autoStart={!flag.isFetching && !fromGroup} />
          </Card>
          <Card aria-labelledby="trail-h">
            <h2 id="trail-h" className="fw-section-title">History</h2>
            <Trail key={f.id} trail={f.trail} tz={tz} />
          </Card>
          {f.allowedActions?.length > 0 && (
            <details className="fw-card fw-more">
              <summary><h2>All notes{others.length > 0 && " and related flags"}</h2></summary>
              <ContextForm key={f.id} flag={f} otherFlags={others} />
            </details>
          )}
        </div>
      </div>
    </>
  );
}
