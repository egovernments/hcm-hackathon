// Campaign review, for campaign managers: how the whole campaign went, to plan
// the next round. Outcome per district, a review of each rule, the areas to
// follow up, and a print layout and CSV files of the tables. Built from
// /fieldwatch/metrics/v1/_search. Dismissal reasons per rule come from its
// byRule rows when the engine sends them, and waiting rule drafts from
// /fieldwatch/rule/v1/_search with status DRAFT.

import { Link } from "react-router-dom";
import { AiTag, Button, Card, ErrorState, Loader, Notice, SeverityTag } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreas, useMetrics, useReplay, useRuleDrafts, useRules, useSignals, useSummary } from "../../hooks/fieldwatch/index.js";
import { RULE_INFO } from "../../utils/constants.js";
import { formatDateTime, formatDuration, formatPct, plural, ruleChanges } from "../../utils/format.js";
import {
  CHECK_FROM, MIN_DECIDED, OFF_FROM, areaNamer, byGroup, canReviewCampaign, downloadCsv, followUps, nextStep, toCsv, topReasons,
} from "../../utils/campaignReview.js";

function Kpi({ label, value, sub }) {
  return (
    <div className="fw-kpi">
      <div className="label">{label}</div>
      <div className="value fw-num">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

/** A card head with a CSV button that the print layout hides. */
function Head({ id, title, onCsv, children }) {
  return (
    <div className="fw-card-head">
      <h2 id={id} className="fw-section-title">{title}</h2>
      <div className="fw-btn-row">
        {children}
        {onCsv && <Button size="small" className="fw-noprint" label="Download CSV" onClick={onCsv} />}
      </div>
    </div>
  );
}

/** The day of `asOf` (ms) for a file name. */
const fileDay = (asOf) => new Date(asOf ?? Date.now()).toISOString().slice(0, 10);

// ---------------------------------------------------------------- outcome

function Outcome({ c, groups, nameOf, asOf }) {
  const decided = (c.confirmed ?? 0) + (c.dismissed ?? 0);
  const csv = () =>
    downloadCsv(`fieldwatch-campaign-outcome-${fileDay(asOf)}.csv`, toCsv([
      { label: "Area", value: (g) => nameOf(g.areaPath) },
      { label: "Area path", value: (g) => g.areaPath },
      { label: "Flags raised", value: (g) => g.raised },
      { label: "Confirmed", value: (g) => g.confirmed },
      { label: "Dismissed as false alarms", value: (g) => g.dismissed },
      { label: "False-alarm rate", value: (g) => formatPct(g.dismissalRate, 0) },
      { label: "Still open", value: (g) => g.open },
      { label: "Escalated", value: (g) => g.escalated },
    ], groups));
  return (
    <>
      <div className="fw-kpis">
        <Kpi label="Flags raised" value={c.flagsRaised ?? "–"} sub="Over the whole campaign in your areas." />
        <Kpi label="Confirmed problems" value={c.confirmed ?? "–"} sub="A supervisor checked the data and found something to follow up." />
        <Kpi
          label="False alarms"
          value={formatPct(c.dismissalRate, 0)}
          sub={decided ? `${c.dismissed} of ${plural(decided, "confirmed or dismissed flag")} dismissed.` : "No flag is confirmed or dismissed yet."}
        />
        <Kpi label="Still open" value={c.open ?? "–"} sub="Not closed or dismissed. Carry these into the next round." />
        <Kpi label="Escalated" value={c.escalated ?? "–"} sub="Went up a level because nobody acted in time." />
        <Kpi
          label="Median time from flag to close"
          value={c.medianFlagToCloseMin == null ? "–" : formatDuration(c.medianFlagToCloseMin)}
          sub={`Over ${plural(c.closed, "closed flag")}.`}
        />
      </div>
      <Card aria-labelledby="cr-outcome-h">
        <Head id="cr-outcome-h" title="Outcome by area" onCsv={groups.length ? csv : null} />
        <p className="fw-small fw-muted">One row per area one level below yours. Each row adds up the areas under it.</p>
        {groups.length === 0 ? (
          <p className="fw-muted fw-small">No flags in your areas.</p>
        ) : (
          <div className="fw-table-wrap">
            <table className="fw-table">
              <caption className="fw-sr">Campaign outcome by area</caption>
              <thead>
                <tr>
                  <th>Area</th>
                  <th className="r">Flags raised</th>
                  <th className="r">Confirmed</th>
                  <th className="r">Dismissed</th>
                  <th className="r">False-alarm rate</th>
                  <th className="r">Still open</th>
                  <th className="r">Escalated</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.areaPath}>
                    <td>
                      {nameOf(g.areaPath)}
                      {g.areas > 1 && <span className="fw-muted fw-small"> · {plural(g.areas, "area")}</span>}
                    </td>
                    <td className="r">{g.raised}</td>
                    <td className="r">{g.confirmed}</td>
                    <td className="r">{g.dismissed}</td>
                    <td className="r">{formatPct(g.dismissalRate, 0)}</td>
                    <td className="r">{g.open}</td>
                    <td className="r">{g.escalated}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

// ------------------------------------------------------------ rule review

/** "Draft: Deliveries in the window over 20 → over 24.", with the AI tag when AI proposed it. */
function DraftText({ draft, current, unitOf }) {
  const changes = ruleChanges(draft, current, unitOf);
  return (
    <>
      {draft.proposedBy === "AI" && <><AiTag /> </>}
      {changes.length ? `Draft: ${changes.join("; ")}.` : `Draft waiting (version ${draft.version}).`}
    </>
  );
}

function RuleReview({ rows, pendingOf, haveReasons, asOf }) {
  const used = rows.filter((r) => r.flags > 0);
  const silent = rows.filter((r) => !r.flags);
  const csv = () =>
    downloadCsv(`fieldwatch-rule-review-${fileDay(asOf)}.csv`, toCsv([
      { label: "Rule id", value: (r) => r.ruleId },
      { label: "Rule", value: (r) => r.title },
      { label: "Flags", value: (r) => r.flags },
      { label: "Confirmed", value: (r) => r.confirmed },
      { label: "Dismissed", value: (r) => r.dismissed },
      { label: "False-alarm rate", value: (r) => formatPct(r.dismissalRate, 0) },
      ...(haveReasons ? [{ label: "Main dismissal reasons", value: (r) => topReasons(r.dismissReasons) }] : []),
      { label: "Suggested next step", value: (r) => nextStep(r).label },
    ], used));
  return (
    <Card aria-labelledby="cr-rules-h">
      <Head id="cr-rules-h" title="Rule review" onCsv={used.length ? csv : null}>
        <Link className="fw-small fw-noprint" to="/rules">Open the rules</Link>
      </Head>
      <p className="fw-small fw-muted">
        A suggested next step is only a starting point: a campaign manager changes a rule on the Rules page. It needs {MIN_DECIDED} confirmed or
        dismissed flags. Check the threshold from {formatPct(CHECK_FROM, 0)} false alarms; consider turning the rule off from {formatPct(OFF_FROM, 0)}.
      </p>
      {used.length === 0 ? (
        <p className="fw-muted fw-small">No rule raised a flag in your areas.</p>
      ) : (
        <div className="fw-table-wrap">
          <table className="fw-table">
            <caption className="fw-sr">Rule review: flags, false alarms and a suggested next step per rule</caption>
            <thead>
              <tr>
                <th>Rule</th>
                <th className="r">Flags</th>
                <th className="r">Confirmed</th>
                <th className="r">Dismissed</th>
                <th className="r">False-alarm rate</th>
                {haveReasons && <th>Main dismissal reasons</th>}
                <th>Suggested next step</th>
              </tr>
            </thead>
            <tbody>
              {used.map((r) => {
                const step = nextStep(r);
                const pending = pendingOf(r.ruleId);
                const severity = r.severity || RULE_INFO[r.ruleId]?.severity;
                return (
                  <tr key={r.ruleId}>
                    <td>
                      <div>{r.title || r.ruleId}</div>
                      <div className="fw-small fw-muted">
                        {r.ruleId}
                        {severity && <> · <SeverityTag severity={severity} /></>}
                      </div>
                    </td>
                    <td className="r">{r.flags}</td>
                    <td className="r">{r.confirmed ?? 0}</td>
                    <td className="r">{r.dismissed ?? 0}</td>
                    <td className="r">{formatPct(r.dismissalRate, 0)}</td>
                    {haveReasons && <td className="fw-small">{topReasons(r.dismissReasons) || <span className="fw-muted">–</span>}</td>}
                    <td>
                      <span className={`fw-tag fw-step ${step.key}`}>{step.label}</span>
                      <div className="fw-small fw-muted">{step.hint}</div>
                      {pending && <div className="fw-small"><DraftText {...pending} /> <Link className="fw-noprint" to="/rules">Decide on the Rules page</Link></div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {silent.length > 0 && (
        <p className="fw-small fw-muted">
          No flags from: {silent.map((r) => r.title || r.ruleId).join(", ")}. If you expected some, check the rule is switched on.
        </p>
      )}
      {!haveReasons && (
        <p className="fw-small fw-muted">The engine does not send dismissal reasons per rule yet, so they are not shown.</p>
      )}
    </Card>
  );
}

// ------------------------------------------------------ next round areas

function NextRound({ rows, nameOf, asOf }) {
  const list = followUps(rows);
  const quiet = rows.length - list.length;
  const withSupervisor = rows.some((r) => r.supervisorLabel);
  const csv = () =>
    downloadCsv(`fieldwatch-next-round-areas-${fileDay(asOf)}.csv`, toCsv([
      { label: "Area", value: (r) => nameOf(r.areaPath) },
      { label: "Area path", value: (r) => r.areaPath },
      ...(withSupervisor ? [{ label: "Supervisor", value: (r) => r.supervisorLabel }] : []),
      { label: "Confirmed problems", value: (r) => r.confirmed ?? 0 },
      { label: "Still open", value: (r) => r.open ?? 0 },
      { label: "Coverage gaps", value: (r) => r.coverageGaps ?? 0 },
      { label: "Escalated", value: (r) => r.escalated ?? 0 },
    ], list));
  return (
    <Card aria-labelledby="cr-next-h">
      <Head id="cr-next-h" title="Areas to follow up next round" onCsv={list.length ? csv : null} />
      <p className="fw-small fw-muted">
        Most confirmed problems first, then flags still open, coverage gaps and escalations. Coverage gaps are open “families in this
        area may have been missed” flags, so they are also counted as still open.
      </p>
      {list.length === 0 ? (
        <p className="fw-muted fw-small">No area has anything to follow up.</p>
      ) : (
        <div className="fw-table-wrap">
          <table className="fw-table">
            <caption className="fw-sr">Areas to follow up next round, most confirmed problems first</caption>
            <thead>
              <tr>
                <th>Area</th>
                {withSupervisor && <th>Supervisor</th>}
                <th className="r">Confirmed problems</th>
                <th className="r">Still open</th>
                <th className="r">Coverage gaps</th>
                <th className="r">Escalated</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.areaPath}>
                  <td>{nameOf(r.areaPath)}</td>
                  {withSupervisor && <td>{r.supervisorLabel || "–"}</td>}
                  <td className="r">{r.confirmed ?? 0}</td>
                  <td className="r">{r.open ?? 0}</td>
                  <td className="r">{r.coverageGaps ?? 0}</td>
                  <td className="r">{r.escalated ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {quiet > 0 && list.length > 0 && <p className="fw-small fw-muted">{plural(quiet, "other area")} had nothing to follow up.</p>}
    </Card>
  );
}

// ------------------------------------------------------------------- page

const PageHead = () => (
  <div className="fw-page-head">
    <div>
      <h1>Campaign review</h1>
    </div>
  </div>
);

function NotForYou() {
  return (
    <>
      <PageHead />
      <Notice tone="info" title="This page is for campaign managers">
        It looks back over the whole campaign. Your own numbers are on the <Link to="/scoreboard">scoreboard</Link>.
      </Notice>
    </>
  );
}

function Report() {
  const { me, tz } = useSession();
  const metrics = useMetrics();
  const rules = useRules();
  const drafts = useRuleDrafts();
  const signals = useSignals();
  const areas = useAreas();
  const summary = useSummary();
  const replay = useReplay();
  const { data, isLoading, error, refetch } = metrics;
  if (isLoading) return <Loader label="Loading the campaign review" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (isMissing(metrics)) {
    return (
      <>
        <PageHead />
        <Notice tone="info" title="The engine does not send campaign numbers yet">
          This page fills in once the engine has POST /fieldwatch/metrics/v1/_search.
        </Notice>
      </>
    );
  }
  const mine = me.areas.map((a) => a.areaPath);
  const byArea = data.byArea || [];
  const byRule = data.byRule || [];
  const nameOf = areaNamer({ mine: [...(summary.data?.areas || []), ...me.areas], rows: byArea, features: areas.data?.features || [] });
  const groups = byGroup(byArea, mine).sort((a, b) => nameOf(a.areaPath).localeCompare(nameOf(b.areaPath)));
  const haveReasons = byRule.some((r) => r.dismissReasons);
  const units = Object.fromEntries((signals.data || []).flatMap((s) => (s.metrics || []).map((m) => [m.name, m.unit])));
  const unitOf = (metric) => units[metric] || "";
  const pendingOf = (id) => {
    const draft = (drafts.data || []).find((d) => d.id === id && d.status === "DRAFT");
    const current = (rules.data || []).find((r) => r.id === id);
    return draft ? { draft, current, unitOf } : null;
  };
  const running = replay.data && replay.data.state !== "FINISHED";
  return (
    <div className="fw-review">
      <div className="fw-page-head">
        <div>
          <h1>Campaign review</h1>
          <p>
            How the campaign went in your areas, to plan the next round. {me.campaign?.name && <>{me.campaign.name}. </>}
            Computed by the engine at {formatDateTime(data.asOf, tz)} campaign time.
          </p>
        </div>
        <div className="fw-btn-row fw-noprint">
          <Button label="Print" onClick={() => window.print()} />
        </div>
      </div>
      {running && (
        <Notice tone="warn" title="The campaign day is still running">
          These numbers change until the day is over. “Still open” means open now.
        </Notice>
      )}
      <Notice tone="info">
        These are counts per area and per rule, never per worker. A false alarm is a flag a supervisor dismissed with a reason.
      </Notice>
      <Outcome c={data.current} groups={groups} nameOf={nameOf} asOf={data.asOf} />
      <RuleReview rows={byRule} pendingOf={pendingOf} haveReasons={haveReasons} asOf={data.asOf} />
      <NextRound rows={byArea} nameOf={nameOf} asOf={data.asOf} />
    </div>
  );
}

export default function CampaignReview() {
  const { me } = useSession();
  return canReviewCampaign(me) ? <Report /> : <NotForYou />;
}
