// Campaign review, for campaign managers: how the whole campaign went, to plan
// the next round. Outcome per district, a review of each rule, the areas to
// follow up, and a print layout and CSV files of the tables. The numbers show
// after an analysis (the Analyse button), when the engine can run one. Built from
// /fieldwatch/metrics/v1/_search. Dismissal reasons per rule come from its
// byRule rows when the engine sends them, and waiting rule drafts from
// /fieldwatch/rule/v1/_search with status DRAFT.

import { Link } from "react-router-dom";
import { AiTag, Button, Card, ErrorState, Loader, Notice, SeverityTag } from "../../components/ui.jsx";
import { CampaignCard } from "../../components/Analysis.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAnalysis, useAreas, useMetrics, useReplay, useRuleDrafts, useRuleRights, useRules, useSignals, useSummary } from "../../hooks/fieldwatch/index.js";
import { RULE_INFO } from "../../utils/constants.js";
import { formatDateTime, formatDuration, formatPct, plural, ruleChanges } from "../../utils/format.js";
import {
  CHECK_FROM, MIN_DECIDED, OFF_FROM, areaNamer, byGroup, canReviewCampaign, downloadCsv, followUps, groupName, nextStep, toCsv, topReasons,
} from "../../utils/campaignReview.js";

function Kpi({ label, value, sub, tone = "" }) {
  return (
    <div className={`fw-kpi ${tone}`}>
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

const decidedOf = (x) => (x.confirmed ?? 0) + (x.dismissed ?? 0);

/** "25% (1 of 4)": a share means little without the count it is over. */
const FalseAlarms = ({ of }) => (
  <td className={`r ${decidedOf(of) ? "" : "zero"}`}>
    {formatPct(of.dismissalRate, 0)}
    {decidedOf(of) > 0 && <span className="fw-muted"> ({of.dismissed ?? 0} of {decidedOf(of)})</span>}
  </td>
);
const Count = ({ n, late }) => <td className={`r ${!n ? "zero" : late ? "late" : ""}`}>{n ?? 0}</td>;

/** Where an area's flags stand now, drawn against the area with the most flags. The numbers beside it say the same. */
const SPLIT = [["open", "Still open"], ["closed", "Closed"], ["dismissed", "Dismissed"]];
const SplitBar = ({ g, most }) => (
  <span className="fw-split" aria-hidden="true" title={SPLIT.map(([key, label]) => `${label}: ${g[key]}`).join(", ")}>
    {SPLIT.map(([key]) => g[key] > 0 && <i key={key} className={key} style={{ width: `${(g[key] / most) * 100}%` }} />)}
  </span>
);

function Outcome({ c, groups, nameOf, asOf }) {
  const decided = decidedOf(c);
  const most = Math.max(1, ...groups.map((g) => g.raised));
  const csv = () =>
    downloadCsv(`fieldwatch-campaign-outcome-${fileDay(asOf)}.csv`, toCsv([
      { label: "Area", value: (g) => groupName(g, nameOf) },
      { label: "Area path", value: (g) => g.areaPath },
      { label: "Flags raised", value: (g) => g.raised },
      { label: "Confirmed", value: (g) => g.confirmed },
      { label: "Dismissed as false alarms", value: (g) => g.dismissed },
      { label: "False-alarm rate", value: (g) => formatPct(g.dismissalRate, 0) },
      { label: "Still open", value: (g) => g.open },
      { label: "Reported", value: (g) => g.escalated },
    ], groups));
  return (
    <>
      <div className="fw-kpis fw-scores">
        <Kpi label="Flags raised" value={c.flagsRaised ?? "–"} sub="Over the whole campaign." />
        <Kpi label="Confirmed problems" value={c.confirmed ?? "–"} tone="confirmed" sub="Checked, and something to follow up." />
        <Kpi
          label="False alarms"
          tone="false"
          value={formatPct(c.dismissalRate, 0)}
          sub={decided ? `${c.dismissed} of ${plural(decided, "checked flag")} dismissed.` : "No flag is confirmed or dismissed yet."}
        />
        <Kpi label="Still open" value={c.open ?? "–"} tone="open" sub="Carry these into the next round." />
        <Kpi label="Reported" value={c.escalated ?? "–"} tone={c.escalated ? "late" : ""} sub="Nobody acted in time." />
        {c.medianFlagToCloseMin != null && ( // the engine has no median for a few flags or a clock that stands still
          <Kpi label="Time to close" value={formatDuration(c.medianFlagToCloseMin)} sub={`The median over ${plural(c.closed, "closed flag")}.`} />
        )}
      </div>
      <Card aria-labelledby="cr-outcome-h">
        <Head id="cr-outcome-h" title="Outcome by area" onCsv={groups.length ? csv : null} />
        <p className="fw-split-key">{SPLIT.map(([key, label]) => <span key={key}><i className={key} aria-hidden="true" />{label}</span>)}</p>
        {groups.length === 0 ? (
          <p className="fw-muted fw-small">No flags in your areas.</p>
        ) : (
          <div className="fw-table-wrap">
            <table className="fw-table fw-area-scores">
              <caption className="fw-sr">Campaign outcome by area, the most flags first</caption>
              <thead>
                <tr>
                  <th>Area</th>
                  <th>Flags raised</th>
                  <th className="r">Still open</th>
                  <th className="r">Confirmed</th>
                  <th className="r">False alarms</th>
                  <th className="r">Reported</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.areaPath}>
                    <td title={g.areaPath}>
                      <b>{groupName(g, nameOf)}</b>
                      {g.areas > 1 && <span className="fw-muted fw-small"> · {plural(g.areas, "area")}</span>}
                    </td>
                    <td className="open"><span className="fw-num">{g.raised}</span><SplitBar g={g} most={most} /></td>
                    <Count n={g.open} />
                    <Count n={g.confirmed} />
                    <FalseAlarms of={g} />
                    <Count n={g.escalated} late />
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
      {changes.length ? `Draft: ${changes.join("; ")}.` : "Draft waiting."}
    </>
  );
}

/** A rule by its name. Its id is for the engine, not for people. */
const nameOf = (r) => r.title || RULE_INFO[r.ruleId]?.title || "Unnamed rule";

const STEP_ORDER = ["off", "check", "keep", "few"];

function RuleReview({ rows, pendingOf, haveReasons, asOf }) {
  const { me, tz } = useSession();
  const { locked } = useRuleRights(me, tz);
  const used = rows.filter((r) => r.flags > 0);
  // The rules to do something about come first. One with too few decisions has nothing to say yet, unless a draft waits.
  const isShort = (r) => nextStep(r).key === "few" && !pendingOf(r.ruleId);
  const judged = used.filter((r) => !isShort(r)).sort((a, b) => STEP_ORDER.indexOf(nextStep(a).key) - STEP_ORDER.indexOf(nextStep(b).key) || b.flags - a.flags);
  const short = used.filter(isShort).sort((a, b) => b.flags - a.flags);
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
        Suggestions only; you decide on the Rules page{locked && ", once the campaign is over"}. From {formatPct(CHECK_FROM, 0)} false alarms: check the threshold. From {formatPct(OFF_FROM, 0)}: consider turning the rule off.
      </p>
      {used.length === 0 ? (
        <p className="fw-muted fw-small">No rule raised a flag in your areas.</p>
      ) : judged.length > 0 && (
        <div className="fw-table-wrap">
          <table className="fw-table fw-area-scores">
            <caption className="fw-sr">Rule review: flags, false alarms and a suggested next step per rule</caption>
            <thead>
              <tr>
                <th>Rule</th>
                <th className="r">Flags</th>
                <th className="r">Confirmed</th>
                <th className="r">False alarms</th>
                {haveReasons && <th>Main dismissal reasons</th>}
                <th>Suggested next step</th>
              </tr>
            </thead>
            <tbody>
              {judged.map((r) => {
                const step = nextStep(r);
                const pending = pendingOf(r.ruleId);
                const severity = r.severity || RULE_INFO[r.ruleId]?.severity;
                return (
                  <tr key={r.ruleId}>
                    <td>
                      <b>{nameOf(r)}</b>
                      {severity && <div className="fw-small"><SeverityTag severity={severity} /></div>}
                    </td>
                    <Count n={r.flags} />
                    <Count n={r.confirmed} />
                    <FalseAlarms of={r} />
                    {haveReasons && <td className="fw-small">{topReasons(r.dismissReasons) || <span className="fw-muted">–</span>}</td>}
                    <td>
                      <span className={`fw-tag fw-step ${step.key}`}>{step.label}</span>
                      <div className="fw-small fw-muted">{step.hint}</div>
                      {pending && <div className="fw-small"><DraftText {...pending} /> <Link className="fw-noprint" to="/rules">{locked ? "See it" : "Decide"} on the Rules page</Link></div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {short.length > 0 && (
        <div className="fw-undecided">
          <h3>Too early to judge: fewer than {MIN_DECIDED} flags confirmed or dismissed</h3>
          <ul>
            {short.map((r) => <li key={r.ruleId}>{nameOf(r)} <span className="fw-muted">({plural(r.flags, "flag")}, {decidedOf(r)} checked)</span></li>)}
          </ul>
        </div>
      )}
      {silent.length > 0 && (
        <p className="fw-small fw-muted fw-after">
          No flags from: {silent.map(nameOf).join(", ")}. If you expected some, check the rule is switched on.
        </p>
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
      { label: "Reported", value: (r) => r.escalated ?? 0 },
    ], list));
  return (
    <Card aria-labelledby="cr-next-h">
      <Head id="cr-next-h" title="Areas to follow up next round" onCsv={list.length ? csv : null} />
      <p className="fw-small fw-muted">
        The most confirmed problems first. Coverage gaps: open flags that families in the area may have been missed.
      </p>
      {list.length === 0 ? (
        <p className="fw-muted fw-small">No area has anything to follow up.</p>
      ) : (
        <div className="fw-table-wrap">
          <table className="fw-table fw-area-scores">
            <caption className="fw-sr">Areas to follow up next round, most confirmed problems first</caption>
            <thead>
              <tr>
                <th>Area</th>
                {withSupervisor && <th>Supervisor</th>}
                <th className="r">Confirmed problems</th>
                <th className="r">Still open</th>
                <th className="r">Coverage gaps</th>
                <th className="r">Reported</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.areaPath}>
                  <td title={r.areaPath}><b>{nameOf(r.areaPath)}</b></td>
                  {withSupervisor && <td>{r.supervisorLabel || "–"}</td>}
                  <Count n={r.confirmed} />
                  <Count n={r.open} />
                  <Count n={r.coverageGaps} />
                  <Count n={r.escalated} late />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {quiet > 0 && list.length > 0 && <p className="fw-small fw-muted fw-after">{plural(quiet, "other area")} had nothing to follow up.</p>}
    </Card>
  );
}

// ------------------------------------------------------------------- page

const PageHead = ({ children }) => (
  <div className="fw-page-head">
    <div>
      <h1>Campaign review</h1>
      {children}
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

/** The campaign's numbers, under the Analyse button. */
function Numbers({ me, tz }) {
  const metrics = useMetrics();
  const rules = useRules();
  const drafts = useRuleDrafts();
  const signals = useSignals();
  const areas = useAreas();
  const summary = useSummary();
  const replay = useReplay();
  const { data, isLoading, error, refetch } = metrics;
  if (isLoading) return <Loader label="Loading the campaign's numbers" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (isMissing(metrics)) {
    return (
      <Notice tone="info" title="The engine does not send campaign numbers yet">
        This page fills in once the engine has POST /fieldwatch/metrics/v1/_search.
      </Notice>
    );
  }
  const mine = me.areas.map((a) => a.areaPath);
  const byArea = data.byArea || [];
  const byRule = data.byRule || [];
  const nameOf = areaNamer({ mine: [...(summary.data?.areas || []), ...me.areas], rows: byArea, features: areas.data?.features || [] });
  const groups = byGroup(byArea, mine).sort((a, b) => b.raised - a.raised || groupName(a, nameOf).localeCompare(groupName(b, nameOf)));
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
    <>
      <div className="fw-numbers-head">
        <p className="fw-small fw-muted">Computed by the engine at {formatDateTime(data.asOf, tz)} campaign time.</p>
        <Button className="fw-noprint" size="small" label="Print" onClick={() => window.print()} />
      </div>
      {running && (
        <Notice tone="warn" title="The campaign day is still running">
          These numbers change until the day is over. “Still open” means open now.
        </Notice>
      )}
      <Outcome c={data.current} groups={groups} nameOf={nameOf} asOf={data.asOf} />
      <RuleReview rows={byRule} pendingOf={pendingOf} haveReasons={haveReasons} asOf={data.asOf} />
      <NextRound rows={byArea} nameOf={nameOf} asOf={data.asOf} />
      <p className="fw-small fw-muted">Counts per area and per rule, never per worker. A false alarm is a flag that a supervisor dismissed with a reason.</p>
    </>
  );
}

function Report() {
  const { me, tz } = useSession();
  const analysis = useAnalysis(me);
  // With an Analyse button the numbers wait for it. Without one there is nothing to wait for.
  const show = analysis.finished || ["missing", "auto", "failed"].includes(analysis.mode);
  return (
    <div className="fw-review">
      <PageHead>
        <p>How the campaign went in your areas, to plan the next round.</p>
      </PageHead>
      <CampaignCard campaign={me.campaign} analysis={analysis} tz={tz} />
      {show ? <Numbers me={me} tz={tz} /> : analysis.mode === "loading" && <Loader label="Loading the campaign review" />}
    </div>
  );
}

export default function CampaignReview() {
  const { me } = useSession();
  return canReviewCampaign(me) ? <Report /> : <NotForYou />;
}
