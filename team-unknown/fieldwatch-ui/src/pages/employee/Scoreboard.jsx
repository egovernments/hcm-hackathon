// Scoreboard (FR-10) and district summary (FR-15): how fast flags are
// raised, picked up and closed, and how many are false alarms. Response
// numbers only: real data has no confirmed anomalies, so there is no
// accuracy score; SMEs review a sample of flags instead.

import { AiTag, Card, ErrorState, Loader, Notice } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreaName, useBrief, useMetrics } from "../../hooks/fieldwatch/index.js";
import { formatDateTime, formatDuration, formatPct, plural } from "../../utils/format.js";
import { ROLES } from "../../utils/constants.js";

function Kpi({ label, value, sub, tone = "" }) {
  return (
    <div className={`fw-kpi ${tone}`}>
      <div className="label">{label}</div>
      <div className="value fw-num">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

// The engine's dismissalRate is dismissed / (confirmed + dismissed): flags not
// yet confirmed or dismissed are left out, so say the same count here.
const decided = (x) => (x.confirmed ?? 0) + (x.dismissed ?? 0);

function rateSub(c) {
  const n = decided(c);
  if (!n) return "No flag is confirmed or dismissed yet.";
  if (n === 1) return `The one flag confirmed or dismissed ${c.dismissed ? "was" : "was not"} a false alarm.`;
  return `${c.dismissed} of ${plural(n, "confirmed or dismissed flag")} ${c.dismissed === 1 ? "was a false alarm" : "were false alarms"}.`;
}

/** The share of false alarms per rule, the highest first. Rules with no decision yet have no share, so they are only named. */
function ByRule({ rows }) {
  const used = rows.filter((r) => r.flags > 0);
  if (!used.length) return <p className="fw-muted fw-small">No flags yet.</p>;
  const known = used.filter((r) => decided(r) > 0).sort((a, b) => b.dismissalRate - a.dismissalRate || decided(b) - decided(a));
  const waiting = used.filter((r) => !decided(r));
  return (
    <>
      {known.length > 0 && (
        <div role="list" aria-label="False alarms per rule">
          {known.map((r) => (
            <div key={r.ruleId} className="fw-hbar" role="listitem">
              <span>{r.title}</span>
              <span className="track" aria-hidden="true">
                <span style={{ width: `${r.dismissalRate * 100}%` }} />
              </span>
              <span className="fw-num">
                <b>{formatPct(r.dismissalRate, 0)}</b> <span className="fw-muted fw-small">{r.dismissed} of {decided(r)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {waiting.length > 0 && (
        <div className="fw-undecided">
          <h3>No flag confirmed or dismissed yet</h3>
          <ul>{waiting.map((r) => <li key={r.ruleId}>{r.title} <span className="fw-muted">({plural(r.flags, "flag")})</span></li>)}</ul>
        </div>
      )}
    </>
  );
}

/** The three medians. The engine leaves one empty with fewer than five flags, or while its clock stands still. */
function Times({ c }) {
  const times = [
    ["Activity to flag", "From the field activity until the flag is raised", c.medianEventToFlagMin],
    ["Flag to review", "Until a supervisor starts the review", c.medianFlagToReviewMin],
    ["Flag to close", "Until the flag is closed", c.medianFlagToCloseMin],
  ];
  const missing = times.some(([, , m]) => m == null);
  return (
    <>
      <dl className="fw-times">
        {times.map(([label, sub, m]) => (
          <div key={label}>
            <dt>{label}<small>{sub}</small></dt>
            <dd className={m == null ? "none" : "fw-num"}>{m == null ? "Not available" : formatDuration(m)}</dd>
          </div>
        ))}
      </dl>
      {missing && <p className="fw-small fw-muted">A time shows once enough flags have it and the campaign clock is running.</p>}
    </>
  );
}

const Count = ({ n }) => <td className={`r ${n ? "" : "zero"}`}>{n ?? "–"}</td>;

function ByArea({ rows }) {
  const nameOf = useAreaName();
  const named = rows.some((a) => a.supervisorLabel); // the engine does not say who looks after an area
  const timed = rows.some((a) => a.medianFlagToCloseMin != null);
  const most = Math.max(1, ...rows.map((a) => a.open));
  if (!rows.length) return <p className="fw-muted fw-small">No areas yet.</p>;
  return (
    <div className="fw-table-wrap">
      <table className="fw-table fw-area-scores">
        <caption className="fw-sr">District summary by area, the most open flags first</caption>
        <thead>
          <tr>
            <th>Area</th>
            {named && <th>Supervisor</th>}
            <th>Open</th>
            <th className="r">Escalated</th>
            <th className="r">Closed</th>
            <th className="r">Dismissed</th>
            <th className="r">False alarms</th>
            <th className="r">Coverage gaps</th>
            {timed && <th className="r">Time to close</th>}
          </tr>
        </thead>
        <tbody>
          {[...rows].sort((a, b) => b.open - a.open).map((a) => (
            <tr key={a.areaPath}>
              <td title={a.areaPath}><b>{a.name || nameOf(a.areaPath)}</b></td>
              {named && <td>{a.supervisorLabel || "–"}</td>}
              <td className="open">
                <span className="fw-num">{a.open}</span>
                <span className="track" aria-hidden="true"><span style={{ width: `${(a.open / most) * 100}%` }} /></span>
              </td>
              <td className={`r ${a.escalated ? "late" : "zero"}`}>{a.escalated ?? "–"}</td>
              <Count n={a.closed} />
              <Count n={a.dismissed} />
              <td className={`r ${decided(a) ? "" : "zero"}`}>{formatPct(a.dismissalRate, 0)}{decided(a) > 0 && <span className="fw-muted"> ({a.dismissed} of {decided(a)})</span>}</td>
              <Count n={a.coverageGaps} />
              {timed && <td className="r">{a.medianFlagToCloseMin == null ? "–" : formatDuration(a.medianFlagToCloseMin)}</td>}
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
      <div className="fw-kpis fw-scores">
        <Kpi label="Flags raised" value={c.flagsRaised ?? "–"} sub="In your areas." />
        <Kpi label="Still open" value={c.open ?? "–"} tone="open" sub="Not closed or dismissed yet." />
        <Kpi label="Closed" value={c.closed ?? "–"} tone="closed" sub="Followed up to the end." />
        <Kpi label="False alarms" value={formatPct(c.dismissalRate, 0)} tone="false" sub={rateSub(c)} />
        <Kpi label="Escalated" value={c.escalated ?? "–"} tone={c.escalated ? "late" : ""} sub="Went up a level because nobody acted in time." />
      </div>
      <div className="fw-grid-2 fw-scores-grid">
        <Card aria-labelledby="rule-h">
          <h2 id="rule-h" className="fw-section-title">False alarms by rule</h2>
          <p className="fw-small fw-muted">How many of the confirmed or dismissed flags were dismissed. A high share means the rule may be too strict.</p>
          <ByRule rows={data.byRule || []} />
        </Card>
        <div>
          <Card aria-labelledby="times-h">
            <h2 id="times-h" className="fw-section-title">Response times</h2>
            <p className="fw-small fw-muted">The median: half of the flags took less. Lower is better.</p>
            <Times c={c} />
          </Card>
          {!isMissing(brief) && (
            <Card aria-labelledby="brief-h">
              <h2 id="brief-h" className="fw-section-title">
                End-of-day brief {brief.data?.source === "ai" && <AiTag />}
              </h2>
              {brief.isLoading ? <Loader /> : brief.error ? <ErrorState error={brief.error} onRetry={brief.refetch} /> : <p>{brief.data?.text}</p>}
            </Card>
          )}
          <Notice tone="info" title="These numbers show response, not accuracy">
            Nobody has confirmed which real records are wrong, so experts review a sample of flags instead.
          </Notice>
        </div>
      </div>
      <Card aria-labelledby="area-h">
        <div className="fw-card-head">
          <h2 id="area-h" className="fw-section-title">{me.level > 1 ? "District summary" : "Your areas"}</h2>
          <span className="fw-small fw-muted">Coverage gaps: open flags that families in the area may have been missed.</span>
        </div>
        <ByArea rows={data.byArea || []} />
      </Card>
      {data.commentOverrides && <CommentOverrides data={data.commentOverrides} />}
    </>
  );
}
