// The flag card. Every card opens with "Worth checking" and one innocent
// reason, and never shows a worker's name next to a verdict (guardrails).
// Buttons come only from allowedActions, so workflow rules live in the API.

import { useState } from "react";
import { Link } from "react-router-dom";
import { AiTag, Button, Card, ErrorState, Loader, Notice, SeverityTag, StatusTag } from "./ui.jsx";
import { MeasureBar, Trail } from "./FlagParts.jsx";
import { TransitionDialog } from "./TransitionDialog.jsx";
import { ACTIONS, ACTION_ORDER, CHECKS, FINAL_STATUSES, LEVELS, RULE_INFO, STATUS_ORDER, STATUS } from "../utils/constants.js";
import { formatDateTime, timerFor } from "../utils/format.js";
import { useFlag } from "../hooks/fieldwatch/index.js";

/** Where the flag is on its way to closure. A dismissed flag stops the track. */
function StepTrack({ status }) {
  const dismissed = status === "DISMISSED";
  const current = STATUS_ORDER.indexOf(status);
  return (
    <ol className={`fw-steps ${dismissed ? "dismissed" : ""}`} aria-label="Flag steps">
      {STATUS_ORDER.map((s, i) => {
        const state = dismissed ? "" : i < current || (s === "CLOSED" && i === current) ? "done" : i === current ? "current" : "";
        return (
          <li key={s} className={state} aria-current={!dismissed && i === current ? "step" : undefined} title={STATUS[s].hint}>
            {state === "done" ? "✓ " : ""}
            {STATUS[s].label}
          </li>
        );
      })}
      {dismissed && <li className="dismissed" aria-current="step">Dismissed</li>}
    </ol>
  );
}

export function FlagSummary({ flag, tz, now, variant = "panel" }) {
  const [action, setAction] = useState(null);
  const timer = timerFor(flag, now, tz);
  const actions = ACTION_ORDER.filter((a) => (flag.allowedActions || []).includes(a));
  // The engine sends no reason: an open flag without actions has not reached the user's level.
  const readOnly = flag.readOnlyReason || (!actions.length && !FINAL_STATUSES.includes(flag.status)
    ? "This flag has not been escalated to your level. You can read it, and act on it once it is." : null);
  // The engine's flag carries the rule id only; the check and unit come from the rule list.
  const info = RULE_INFO[flag.ruleId] || {};
  const check = flag.check || info.check;
  return (
    <div className="fw-flagcard">
      <div className="eyebrow">Worth checking · Flag #{flag.id}</div>
      <h2>{flag.title}</h2>
      <div className="tags">
        <SeverityTag severity={flag.severity} />
        <StatusTag status={flag.status} />
        {flag.level > 1 && <span className="fw-tag escalated">Escalated to {LEVELS[flag.level].toLowerCase()}</span>}
        {timer && <span className={`fw-timer ${timer.tone}`}>{timer.text}</span>}
      </div>
      <StepTrack status={flag.status} />
      <p className="explain">{flag.explanation}</p>
      {flag.aiExplanation?.text && (
        <div className="ai-note" role="note" aria-label="AI suggestion">
          <AiTag title="Made by AI from the flag's facts. The rule's sentence above raised the flag; you decide what to do." />
          <p>{flag.aiExplanation.text}</p>
          {flag.aiExplanation.nextStep && (
            <p>
              <b>Next step:</b> {flag.aiExplanation.nextStep}
            </p>
          )}
        </div>
      )}
      <p className="innocent">
        <b>Possible innocent reason:</b> {flag.innocentReason}
      </p>
      <MeasureBar measured={flag.measured} threshold={flag.threshold} unit={flag.unit || info.unit} />
      <dl className="fw-facts">
        <dt>Rule</dt>
        <dd>
          <span className="fw-mono">{flag.ruleId}</span> version {flag.ruleVersion}
          {check && <span className="fw-muted"> · {CHECKS[check] || check}</span>}
        </dd>
        <dt>Worker</dt>
        <dd>{flag.workerRef || "Whole area (no single worker)"}</dd>
        <dt>Area</dt>
        <dd>{flag.areaName || flag.areaPath}</dd>
        <dt>Happened</dt>
        <dd>{formatDateTime(flag.eventAt, tz)}</dd>
        <dt>Flagged</dt>
        <dd>{formatDateTime(flag.detectedAt, tz)}</dd>
        {flag.ackDueAt && (
          <>
            <dt>Start review by</dt>
            <dd>{formatDateTime(flag.ackDueAt, tz)}</dd>
          </>
        )}
        {flag.closeDueAt && (
          <>
            <dt>Close by</dt>
            <dd>{formatDateTime(flag.closeDueAt, tz)}</dd>
          </>
        )}
      </dl>
      <div className="fw-actions">
        {readOnly && <Notice tone="info" title="Read only">{readOnly}</Notice>}
        {actions.length > 0 && (
          <div className="fw-btn-row">
            {actions.map((a) => (
              <Button key={a} variation={ACTIONS[a].primary ? "primary" : "secondary"} label={ACTIONS[a].label} onClick={() => setAction(a)} />
            ))}
          </div>
        )}
        {!actions.length && !readOnly && (
          <p className="fw-small fw-muted">{STATUS[flag.status].label}. No further steps.</p>
        )}
      </div>
      {variant === "panel" && (
        <>
          <h3 className="fw-section-title">Latest steps</h3>
          <Trail trail={flag.trail} tz={tz} limit={3} />
          <div className="fw-card-link">
            <span className="fw-small fw-muted">Evidence, {flag.workerRef ? "the worker's day" : "the area's day"}, notes and the full trail</span>
            <Link className="fw-btn small" to={`/flags/${flag.id}`}>Open full card →</Link>
          </div>
        </>
      )}
      {action && <TransitionDialog flag={flag} action={action} onClose={() => setAction(null)} />}
    </div>
  );
}

/** Home-screen panel for the selected flag. */
export function FlagPanel({ id, tz, now }) {
  const { data, error, isLoading, refetch } = useFlag(id);
  if (id == null) {
    return (
      <Card>
        <div className="fw-empty">
          <span className="fw-empty-icon" aria-hidden="true">←</span>
          Choose a flag from the list to see why it was raised and what you can do.
        </div>
      </Card>
    );
  }
  return (
    <Card aria-label="Selected flag">
      {isLoading && <Loader label="Loading flag" />}
      {error && <ErrorState error={error} onRetry={refetch} />}
      {data && <FlagSummary flag={data} tz={tz} now={now} variant="panel" />}
    </Card>
  );
}
