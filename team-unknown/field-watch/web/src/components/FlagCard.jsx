// The flag card. Every card opens with "Worth checking" and one innocent
// reason, and never shows a worker's name next to a verdict (guardrails).
// Buttons come only from allowed_actions, so workflow rules live in the API.

import { useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, ErrorState, Loader, Notice, SeverityTag, StatusTag } from "./ui.jsx";
import { MeasureBar, Trail } from "./FlagParts.jsx";
import { TransitionDialog } from "./TransitionDialog.jsx";
import { ACTIONS, ACTION_ORDER, CHECKS, FINAL_STATUSES, LEVELS, RULE_INFO, STATUS_ORDER, STATUS } from "../utils/constants.js";
import { formatDateTime, formatTime, timerFor } from "../utils/format.js";
import { useFlag } from "../hooks/fieldwatch/index.js";

function StepTrack({ status }) {
  const dismissed = status === "DISMISSED";
  const current = STATUS_ORDER.indexOf(status);
  return (
    <ol className="fw-btn-row fw-small" aria-label="Flag steps" style={{ listStyle: "none", padding: 0, margin: "4px 0 10px", gap: 4 }}>
      {STATUS_ORDER.map((s, i) => (
        <li key={s} className="fw-tag" style={i === current ? { background: "#0b4b66", color: "#fff", borderColor: "#0b4b66" } : i < current ? { borderColor: "#0b4b66" } : { opacity: 0.6 }} aria-current={i === current ? "step" : undefined}>
          {i < current ? "✓ " : ""}
          {STATUS[s].label}
        </li>
      ))}
      {dismissed && <li className="fw-tag fw-status DISMISSED" aria-current="step">Dismissed</li>}
    </ol>
  );
}

export function FlagSummary({ flag, tz, now, variant = "panel" }) {
  const [action, setAction] = useState(null);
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
        {flag.explanation}{" "}
        {flag.explanation_source === "ai" && <span className="fw-tag ai" title="Written by AI from the flag's facts; the rule decided the flag">AI-written</span>}
      </p>
      <p className="innocent">
        <b>Possible innocent reason:</b> {flag.innocent_reason}
      </p>
      <MeasureBar measured={flag.measured} threshold={flag.threshold} unit={flag.unit || info.unit} />
      <dl className="fw-facts" style={{ marginTop: 10 }}>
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
        <dd>{formatTime(flag.detected_at, tz)}</dd>
        {flag.ack_due_at && (
          <>
            <dt>Start review by</dt>
            <dd>{formatTime(flag.ack_due_at, tz)}</dd>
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
          <p style={{ marginTop: 12 }}>
            <Link to={`/flags/${flag.id}`}>Open the full card: evidence, worker's day, notes and full trail →</Link>
          </p>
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
        <p className="fw-empty">Choose a flag from the list to see why it was raised and what you can do.</p>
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
