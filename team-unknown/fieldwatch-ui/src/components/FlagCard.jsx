// The flag card. Every card opens with "Worth checking" and one innocent
// reason, and never shows a worker's name next to a verdict (guardrails).
// Buttons come only from allowed_actions, so workflow rules live in the API.

import { useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, ErrorState, Loader, Notice, SeverityTag, StatusTag } from "./ui.jsx";
import { MeasureBar, Trail } from "./FlagParts.jsx";
import { TransitionDialog } from "./TransitionDialog.jsx";
import { ACTIONS, ACTION_ORDER, CHECKS, FINAL_STATUSES, LEVELS, RULE_INFO, STATUS_ORDER, STATUS } from "../utils/constants.js";
import { formatDateTime, timerFor } from "../utils/format.js";
import { useFlag, useWording } from "../hooks/fieldwatch/index.js";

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
  const { data: wording } = useWording(flag);
  const aiText = wording?.source === "AI" ? wording.text : null;
  const byAi = aiText || flag.explanation_source === "ai";
  const timer = timerFor(flag, now, tz);
  const actions = ACTION_ORDER.filter((a) => flag.allowed_actions.includes(a));
  // The engine sends no reason: an open flag without actions has not reached the user's level.
  const readOnly = flag.read_only_reason || (!actions.length && !FINAL_STATUSES.includes(flag.status)
    ? "This flag has not been escalated to your level. You can read it, and act on it once it is." : null);
  // The engine's flag carries the rule id only; the check and unit come from the rule list.
  const info = RULE_INFO[flag.rule.id] || {};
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
      <p className="explain">
        {aiText || flag.explanation}{" "}
        {byAi && <span className="fw-tag ai" title="Written by AI from the flag's facts; the rule decided the flag">AI-written</span>}
      </p>
      {aiText && <p className="fw-small fw-muted">The rule says: {flag.explanation}</p>}
      <p className="innocent">
        <b>Possible innocent reason:</b> {flag.innocent_reason}
      </p>
      <MeasureBar measured={flag.measured} threshold={flag.threshold} unit={flag.unit || info.unit} />
      <dl className="fw-facts">
        <dt>Rule</dt>
        <dd>
          <span className="fw-mono">{flag.rule.id}</span> version {flag.rule.version}
          {check && <span className="fw-muted"> · {CHECKS[check] || check}</span>}
        </dd>
        <dt>Worker</dt>
        <dd>{flag.worker_ref || "Whole area (no single worker)"}</dd>
        <dt>Area</dt>
        <dd>{flag.area_name || flag.area_path}</dd>
        <dt>Happened</dt>
        <dd>{formatDateTime(flag.event_at, tz)}</dd>
        <dt>Flagged</dt>
        <dd>{formatDateTime(flag.detected_at, tz)}</dd>
        {flag.ack_due_at && (
          <>
            <dt>Start review by</dt>
            <dd>{formatDateTime(flag.ack_due_at, tz)}</dd>
          </>
        )}
        {flag.close_due_at && (
          <>
            <dt>Close by</dt>
            <dd>{formatDateTime(flag.close_due_at, tz)}</dd>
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
            <span className="fw-small fw-muted">Evidence, {flag.worker_ref ? "the worker's day" : "the area's day"}, notes and the full trail</span>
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
