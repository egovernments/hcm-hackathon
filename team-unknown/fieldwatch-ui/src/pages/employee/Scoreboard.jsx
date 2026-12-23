// Scoreboard (FR-10) and district summary (FR-15): how fast flags are
// raised, picked up and closed, and how many are false alarms. Response
// numbers only: real data has no confirmed anomalies, so there is no
// accuracy score; SMEs review a sample of flags instead.

import { AiTag, Card, ErrorState, Loader, Notice } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreaName, useBrief, useMetrics } from "../../hooks/fieldwatch/index.js";
import { formatDateTime, formatDuration, formatPct, plural } from "../../utils/format.js";
import { ROLES } from "../../utils/constants.js";

function Kpi({ label, value, sub }) {
  return (
    <div className="fw-kpi">
      <div className="label">{label}</div>
      <div className="value fw-num">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

const minutes = (m) => (m == null ? "–" : formatDuration(m));

// The engine's dismissalRate is dismissed / (confirmed + dismissed): flags not
// yet confirmed or dismissed are left out, so say the same count here.
const decided = (x) => (x.confirmed ?? 0) + (x.dismissed ?? 0);

function rateSub(c) {
  const n = decided(c);
  if (!n) return "No flag is confirmed or dismissed yet.";
  if (n === 1) return `The one flag confirmed or dismissed ${c.dismissed ? "was" : "was not"} a false alarm. Falls after tuning.`;
  return `${c.dismissed} of ${plural(n, "confirmed or dismissed flag")} ${c.dismissed === 1 ? "was a false alarm" : "were false alarms"}. Falls after tuning.`;
}

function ByRule({ rows }) {
  const used = rows.filter((r) => r.flags > 0);
  if (!used.length) return <p className="fw-muted fw-small">No flags yet.</p>;
  return (
    <div role="list" aria-label="Dismissal rate per rule">
      {used.map((r) => (
        <div key={r.ruleId} className="fw-hbar" role="listitem" title={`${r.title}: ${r.dismissed} of ${plural(decided(r), "confirmed or dismissed flag")} dismissed`}>
          <span>{r.title}</span>
          <span className="track" aria-hidden="true">
            <span style={{ width: `${(r.dismissalRate || 0) * 100}%` }} />
          </span>
          <span className="fw-num fw-small">
            {formatPct(r.dismissalRate, 0)} {decided(r) > 0 && <span className="fw-muted">({r.dismissed}/{decided(r)})</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function ByArea({ rows }) {
  const nameOf = useAreaName();
  const named = rows.some((a) => a.supervisorLabel); // the engine does not say who looks after an area
  if (!rows.length) return <p className="fw-muted fw-small">No areas yet.</p>;
  return (
    <div className="fw-table-wrap">
      <table className="fw-table">
        <caption className="fw-sr">District summary by area</caption>
        <thead>
          <tr>
            <th>Area</th>
            {named && <th>Supervisor</th>}
            <th className="r">Open</th>
            <th className="r">Escalated</th>
            <th className="r">Closed</th>
            <th className="r">Dismissed</th>
            <th className="r">Dismissal rate</th>
            <th className="r">Coverage gaps</th>
            <th className="r">Flag → close</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.areaPath}>
              <td title={a.areaPath}>{a.name || nameOf(a.areaPath)}</td>
              {named && <td>{a.supervisorLabel || "–"}</td>}
              <td className="r">{a.open}</td>
              <td className="r">{a.escalated}</td>
              <td className="r">{a.closed}</td>
              <td className="r">{a.dismissed}</td>
              <td className="r">{formatPct(a.dismissalRate, 0)}</td>
              <td className="r">{a.coverageGaps ?? "–"}</td>
              <td className="r">{minutes(a.medianFlagToCloseMin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Dismissals saved with "Dismiss anyway" after a comment warning, per person.
// The API sends it only to district supervisors and up, about people below them.
function CommentOverrides({ data }) {
  const { people = [], minWarned: min, flagShare: share } = data;
  return (
    <Card aria-labelledby="override-h">
      <div className="fw-card-head">
        <h2 id="override-h" className="fw-section-title">Dismissed anyway after a comment warning</h2>
      </div>
      <p className="fw-small fw-muted">
        Someone is marked when at least {min} of their dismissals today got a comment warning and they saved {formatPct(share, 0)} or more of
        those anyway. It is a reason to talk, never a verdict: Claude can be wrong, and “Used before” also catches standard wording.
      </p>
      {people.length === 0 ? (
        <p className="fw-muted fw-small">No dismissal got a comment warning today.</p>
      ) : (
        <div className="fw-table-wrap">
          <table className="fw-table">
            <caption className="fw-sr">Dismissals saved anyway after a comment warning, per person</caption>
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th className="r">Warned</th>
                <th className="r">Saved anyway</th>
                <th className="r">Share</th>
                <th><span className="fw-sr">Mark</span></th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.userId}>
                  <td>{p.name || p.userId}</td>
                  <td>{ROLES[p.role] || "–"}</td>
                  <td className="r">{p.warned}</td>
                  <td className="r">{p.overridden}</td>
                  <td className="r">{formatPct(p.share, 0)}</td>
                  <td>{p.flagged && <span className="fw-tag escalated">Worth a look</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const PAGE_HEAD = (
  <div className="fw-page-head">
    <div>
      <h1>Scoreboard</h1>
      <p>How fast flags are raised, picked up and closed, and how many turn out to be false alarms.</p>
    </div>
  </div>
);

export default function Scoreboard() {
  const { me, tz } = useSession();
  const metrics = useMetrics();
  const brief = useBrief();
  const { data, isLoading, error, refetch } = metrics;
  if (isLoading) return <Loader label="Loading the scoreboard" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (isMissing(metrics)) {
    return (
      <>
        {PAGE_HEAD}
        <Notice tone="info" title="The scoreboard is not built in the engine yet">
          It fills in once the engine has /fieldwatch/metrics/v1/_search (review and response numbers). Until then, the flag list and its counters show what is open.
        </Notice>
      </>
    );
  }
  const c = data.current;
  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Scoreboard</h1>
          <p>Computed by the engine at {formatDateTime(data.asOf, tz)} campaign time, over the flags in your areas.</p>
        </div>
      </div>
      <div className="fw-kpis">
        <Kpi label="Median time from event to flag" value={minutes(c.medianEventToFlagMin)} sub={`Over ${plural(c.flagsRaised, "flag")}. Lower is better.`} />
        <Kpi label="Median time from flag to review" value={minutes(c.medianFlagToReviewMin)} sub="Until a supervisor starts review. Lower is better." />
        <Kpi label="Median time from flag to close" value={minutes(c.medianFlagToCloseMin)} sub={`Over ${plural(c.closed, "closed flag")}. Lower is better.`} />
        <Kpi label="Dismissal rate" value={formatPct(c.dismissalRate)} sub={rateSub(c)} />
        <Kpi label="Escalated" value={c.escalated ?? "–"} sub="Flags that went up a level because nobody acted in time." />
      </div>
      <Notice tone="info">
        These are response numbers, not accuracy. Real data has no confirmed anomalies to score against, so subject-matter experts review a sample of flags instead.
      </Notice>
      <div className="fw-grid-2">
        <Card aria-labelledby="rule-h">
          <h2 id="rule-h" className="fw-section-title">False alarms by rule</h2>
          <ByRule rows={data.byRule || []} />
        </Card>
        {!isMissing(brief) && (
          <Card aria-labelledby="brief-h">
            <h2 id="brief-h" className="fw-section-title">
              End-of-day brief {brief.data?.source === "ai" && <AiTag />}
            </h2>
            {brief.isLoading ? <Loader /> : brief.error ? <ErrorState error={brief.error} onRetry={brief.refetch} /> : <p>{brief.data?.text}</p>}
          </Card>
        )}
      </div>
      <Card aria-labelledby="area-h">
        <div className="fw-card-head">
          <h2 id="area-h" className="fw-section-title">{me.level > 1 ? "District summary" : "Your areas"}</h2>
          <span className="fw-small fw-muted">Coverage gaps are open “families in this area may have been missed” flags.</span>
        </div>
        <ByArea rows={data.byArea || []} />
      </Card>
      {data.commentOverrides && <CommentOverrides data={data.commentOverrides} />}
    </>
  );
}
