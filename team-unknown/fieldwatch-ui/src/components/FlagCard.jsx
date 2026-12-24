// The parts of a flag's page. The page asks for one step at a time, gives one innocent
// reason beside the rule's words, and never shows a worker's name next to a verdict
// (guardrails). Steps come only from allowedActions, so workflow rules live in the API.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AiTag, Button, Notice, SeverityTag, StatusTag, useToast } from "./ui.jsx";
import { FlagComparison } from "./FlagComparison.jsx";
import { noteText } from "./FlagParts.jsx";
import { PenalizedTag, Penalty } from "./Penalty.jsx";
import { TransitionDialog } from "./TransitionDialog.jsx";
import { ACTIONS, ACTION_ORDER, CONTEXT_FIELDS, FINAL_STATUSES, STATUS_ORDER, STATUS } from "../utils/constants.js";
import { isReported, lateness } from "../utils/rights.js";
import { areaShort, formatDateTime, formatHappened, timeLeft, timerFor } from "../utils/format.js";
import { useTransition } from "../hooks/fieldwatch/index.js";
import { ApiError, isCode } from "../services/errors.js";

/** Where the flag is on its way to closure. A dismissed flag stops the track. */
export function StepTrack({ status }) {
  const dismissed = status === "DISMISSED";
  const current = STATUS_ORDER.indexOf(status);
  return (
    <ol className={`fw-steps ${dismissed ? "dismissed" : ""}`} aria-label="Flag steps">
      {STATUS_ORDER.map((s, i) => {
        const done = !dismissed && (i < current || (s === "CLOSED" && i === current));
        const state = dismissed ? "" : done ? "done" : i === current ? "current" : "";
        return (
          <li key={s} className={state} aria-current={!dismissed && i === current ? "step" : undefined}>
            <span className="mark" aria-hidden="true">{done ? "✓" : i + 1}</span>
            <span className="text">
              {STATUS[s].label}
              {done && <span className="fw-sr"> (done)</span>}
            </span>
          </li>
        );
      })}
      {dismissed && (
        <li className="stopped" aria-current="step">
          <span className="mark" aria-hidden="true">×</span>
          <span className="text">{STATUS.DISMISSED.label}</span>
        </li>
      )}
    </ol>
  );
}

/** One line under the title: how serious, where it went, who, where and when. */
export function FlagMeta({ flag, tz }) {
  return (
    <ul className="fw-flag-meta" aria-label="Flag at a glance">
      <li className="fw-tags">
        <SeverityTag severity={flag.severity} />
        {FINAL_STATUSES.includes(flag.status) && <StatusTag status={flag.status} />}
        {isReported(flag) && <span className="fw-tag escalated">Reported</span>}
        <PenalizedTag flag={flag} />
      </li>
      <li>Area <b title={flag.areaPath}>{flag.areaName || areaShort(flag.areaPath)}</b></li>
      <li>{flag.workerRef ? <>Worker <b title={flag.workerRef}>{flag.workerName || flag.workerRef}</b></> : <b>Whole area, no single worker</b>}</li>
      <li>Happened <b>{formatHappened(flag.eventAt, tz)}</b></li>
    </ul>
  );
}

/** The time limit as a ring that fills from when the flag was raised until the limit. */
function TimeRing({ time, children }) {
  const used = Math.round(time.part * 100);
  return (
    <div className={`fw-time ${time.tone}`}>
      <div className="ring" role="progressbar" aria-label="Time used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} aria-valuetext={time.tone === "overdue" ? "Time is up" : `${time.left} left`}>
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="28" />
          {used > 0 && <circle className="used" cx="32" cy="32" r="28" pathLength="100" strokeDasharray={`${used} 100`} transform="rotate(-90 32 32)" />}
        </svg>
        <span aria-hidden="true">{time.short}</span>
      </div>
      <div>
        <b>{time.tone === "overdue" ? "Time is up" : `${time.left} left`}</b>
        {children}
      </div>
    </div>
  );
}

/** What people wrote on the flag at earlier steps. */
function Recorded({ flag }) {
  const notes = Object.keys(CONTEXT_FIELDS)
    .map((key) => [key, flag.context?.[key]])
    .filter(([key, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length));
  if (!notes.length) return null;
  return (
    <div className="fw-recorded">
      <h3>{FINAL_STATUSES.includes(flag.status) ? "What was recorded" : "Recorded so far"}</h3>
      <dl>
        {notes.map(([key, value]) => (
          <div key={key}>
            <dt>{CONTEXT_FIELDS[key]}</dt>
            <dd>
              {key === "linked_flag_ids"
                ? value.map((id) => <Link key={id} to={`/flags/${id}`}>#{id}</Link>)
                : noteText(key, value)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The one thing to do now, or why there is none. Start review asks for nothing,
 * so it saves at once; the other buttons open a dialog with the fields of that
 * step. Buttons come only from allowedActions.
 *
 * With autoStart, a new flag the user may review starts by itself, once: the first
 * time autoStart is true decides. A flag the user may start only later, while
 * the page is open, waits for the button. So does one that could not start.
 *
 * `time` is the campaign time: the time left, or a reported flag's delay, is counted to it.
 * With canPenalize, a reported flag offers a penalty for the field supervisor.
 */
export function NextStep({ flag, tz, now, time = now, autoStart = false, canPenalize = false }) {
  const [open, setOpen] = useState(null); // the action whose dialog is open
  const heading = useRef(null);
  const toast = useToast();
  const start = useTransition(flag.id);
  const startReview = (byItself) => start.mutate({ flag, workflow: { action: "START_REVIEW" } }, {
    onSuccess: () => {
      toast(`Review started on flag #${flag.id}. The start-review timer has stopped.`, "success");
      if (!byItself) heading.current?.focus(); // the button is gone; the heading now names the next step
    },
  });
  const decided = useRef(false);
  useEffect(() => {
    if (!autoStart || decided.current) return undefined;
    // A timer, so that React's development double run of effects sends one request.
    const timer = setTimeout(() => {
      decided.current = true;
      if (flag.status === "NEW" && flag.allowedActions?.includes("START_REVIEW")) startReview(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [autoStart]);
  const startError = start.error && (isCode(start.error, "MISMATCHED_ROW_VERSION") ? "Someone else changed this flag first. It has been reloaded: check it, then go on."
    : start.error instanceof ApiError ? start.error.message : "Could not start the review. Check your connection and try again.");

  const actions = ACTION_ORDER.filter((a) => (flag.allowedActions || []).includes(a));
  const action = actions[0]; // DISMISS is last in the order, so it leads only when it is all there is
  const final = FINAL_STATUSES.includes(flag.status);
  const readOnly = final ? null : flag.readOnlyReason || (!actions.length
    ? "You can read this flag, but not change it." : null);
  const timer = timerFor(flag, now, tz);
  const late = timer?.tone === "overdue";
  const running = timeLeft(flag, time);
  const lateBy = isReported(flag) ? lateness(flag, time) : null;
  const due = flag.status === "NEW" && flag.ackDueAt ? ["Start by", flag.ackDueAt] : ["Close by", flag.closeDueAt];
  const deadline = timer && (late ? timer.text : `${due[0]} ${formatDateTime(due[1], tz)}`);

  return (
    <div className={`fw-next ${final ? "done" : ""}`}>
      <h2 ref={heading} tabIndex={-1}>{action ? ACTIONS[action].ask : final ? STATUS[flag.status].label : isReported(flag) ? "Reported" : "Nothing for you to do yet"}</h2>
      {running ? <TimeRing time={running}>{deadline && <p className={`due ${late ? "late" : ""}`}>{deadline}</p>}</TimeRing>
        : deadline && <p className={`due ${late ? "late" : ""}`}>{deadline}</p>}
      {lateBy && <p className="due late">{lateBy}</p>}
      {action && <p className="help">{ACTIONS[action].askHelp}{action !== "DISMISS" && actions.includes("DISMISS") && " Dismiss it if there is an innocent reason."}</p>}
      {readOnly && <Notice tone="info" title="Read only">{readOnly}</Notice>}
      {isReported(flag) && <Penalty flag={flag} tz={tz} lateBy={lateBy} canGive={canPenalize} />}
      {startError && <Notice tone="error">{startError}</Notice>}
      {actions.length > 0 && (
        <div className="fw-next-foot">
          {actions.map((a) => (
            <Button key={a} variation={a === action ? "primary" : "secondary"} label={a === "START_REVIEW" && start.isPending ? "Starting…" : ACTIONS[a].label}
              onClick={a === "START_REVIEW" ? () => startReview(false) : () => setOpen(a)} disabled={start.isPending} />
          ))}
        </div>
      )}
      <Recorded flag={flag} />
      {/* On the body: the card sits in a sticky column, which would keep the dialog under the page header. */}
      {open && createPortal(<TransitionDialog flag={flag} action={open} tz={tz} onClose={() => setOpen(null)} />, document.body)}
    </div>
  );
}

/** The rule's sentence with the measured value and, after it, the limit marked. Unmarked when they are not in it as written. */
function Explained({ text = "", measured, threshold }) {
  const find = (value, from) => {
    const at = new RegExp(`(?<![\\d.,])${String(value).replace(".", "\\.")}%?(?![\\d]|[.,]\\d)`, "g");
    at.lastIndex = from;
    const m = value == null ? null : at.exec(text);
    return m && [m.index, m.index + m[0].length];
  };
  const value = find(measured, 0);
  if (!value) return text;
  const limit = find(threshold, value[1]);
  return (
    <>
      {text.slice(0, value[0])}<b className="value">{text.slice(...value)}</b>
      {limit ? <>{text.slice(value[1], limit[0])}<b className="limit">{text.slice(...limit)}</b>{text.slice(limit[1])}</> : text.slice(value[1])}
    </>
  );
}

/** Why the flag was raised: the rule's words, which give the value and the limit, what the numbers are compared with, and one innocent reason. */
export function FlagSummary({ flag }) {
  return (
    <div className="fw-flagcard">
      <p className="explain"><Explained text={flag.explanation} measured={flag.measured} threshold={flag.threshold} /></p>
      <FlagComparison flag={flag} />
      {flag.aiExplanation?.text && (
        <div className="ai-note" role="note" aria-label="AI Generated">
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
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 21h6v-1.6H9zm3-19a7 7 0 0 0-4 12.7V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.3A7 7 0 0 0 12 2z" /></svg>
        <span><b>Possible innocent reason:</b> {flag.innocentReason}</span>
      </p>
    </div>
  );
}
