// The full flag card: the page an alert email links to (/flags/{id}).
// Opening it starts the review of a new flag, unless it was opened from its group.
// Left: what happened. Right, always in view: the next step and the history.

import { Link, useLocation, useParams } from "react-router-dom";
import { Card, ErrorState, Loader, StatusTag } from "../../components/ui.jsx";
import { FlagMeta, FlagSummary, NextStep, StepTrack } from "../../components/FlagCard.jsx";
import { ActivityChart, Evidence, Trail } from "../../components/FlagParts.jsx";
import { ContextForm } from "../../components/ContextForm.jsx";
import { AreaMap } from "../../components/AreaMap.jsx";
import { useSession } from "../../components/Shell.jsx";
import { useActivity, useAreas, useCampaignNow, useFlag, useFlagsInFull, useRuleVersions } from "../../hooks/fieldwatch/index.js";
import { CHECKS, REASONS, RULE_INFO } from "../../utils/constants.js";
import { areaShort, formatDateTime, formatHappened, formatTime, isWholeDay, paramList, paramValue, ruleSentence } from "../../utils/format.js";

/** How many of a worker's other flags are read in full when the engine sends only their ids. */
const OTHERS = 20;

/** Checks about stock. The hours of the deliveries do not explain these flags, so the day starts folded. */
const STOCK_CHECKS = new Set(["load_mismatch", "unconfirmed_shipment", "store_count"]);

/** For whoever wants to check the flag: what the rule looked at, and the version of the rule that raised it. */
function RuleDetails({ flag, tz }) {
  // The flag names the rule version that raised it; its settings come from the rule's history.
  const versions = useRuleVersions(flag.ruleId);
  const raisedBy = versions.data?.find((v) => v.version === flag.ruleVersion);
  const check = flag.check || RULE_INFO[flag.ruleId]?.check;
  const facts = [
    ["Rule", <>{check && `${CHECKS[check] || check} · `}<span className="fw-mono">{flag.ruleId}</span> version {flag.ruleVersion}</>],
    raisedBy?.when?.length > 0 && ["Flags when", ruleSentence(raisedBy)],
    ...paramList(raisedBy?.params).map((p) => [p.label, paramValue(p)]),
    ["Flagged", formatDateTime(flag.detectedAt, tz)],
  ].filter(Boolean);
  return (
    <details className="fw-card fw-more fw-rule-details">
      <summary><h2>Rule and details</h2></summary>
      <h3>What the rule looked at</h3>
      <Evidence evidence={flag.evidence} tz={tz} />
      <h3>The rule</h3>
      <dl className="fw-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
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
          <details key={`day-${f.id}`} className="fw-card fw-more" open={!STOCK_CHECKS.has(f.check || RULE_INFO[f.ruleId]?.check)}>
            <summary><h2>{f.workerRef ? "This worker's day" : "The whole area's day"}</h2></summary>
            <p className="fw-small fw-muted">Deliveries per hour. {focusHour == null ? "The flag is about the whole day." : "The darker bar is the hour of the flag."}</p>
            {activity.isLoading && <Loader label="Loading activity" />}
            {activity.error && <ErrorState error={activity.error} onRetry={activity.refetch} />}
            {activity.data && <ActivityChart activity={activity.data} focusHour={focusHour} tz={tz} />}
          </details>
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
            <Trail key={f.id} trail={f.trail} tz={tz} limit={1} />
            {f.allowedActions?.length > 0 && (
              <details className="fw-more fw-more-in">
                <summary><h3>All notes{others.length > 0 && " and related flags"}</h3></summary>
                <ContextForm key={f.id} flag={f} otherFlags={others} />
              </details>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
