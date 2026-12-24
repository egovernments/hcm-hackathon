// The campaign on the campaign review, with its Analyse button: it asks the engine to check what HCM received since the
// last analysis, shows how far it is, and says what it found. See useAnalysis for the calls.

import { useId } from "react";
import { Button, Card, Notice } from "./ui.jsx";
import { useCampaignId } from "../hooks/fieldwatch/index.js";
import { formatDate, formatDateTime } from "../utils/format.js";
import { isOver, resultText } from "../utils/analysis.js";

/** By rule, or by day when it reads more than one: the engine goes through every rule once a day. */
function Progress({ run }) {
  const { rulesDone = 0, rulesTotal = 0, daysDone = 0, daysTotal = 0 } = run?.progress || {};
  const [done, total, what] = daysTotal > 1 ? [daysDone, daysTotal, "days"] : [rulesDone, rulesTotal, "rules"];
  const running = run?.status === "RUNNING" && total > 0;
  const text = running ? `Checked ${done} of ${total} ${what}` : "Starting";
  return (
    <div className="fw-replay-progress fw-analysis-progress">
      <div className="track" role="progressbar" aria-label="Analysis" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={running ? done : 0} aria-valuetext={text}>
        <span style={{ width: `${running ? (100 * done) / total : 0}%` }} />
      </div>
      <span className="fw-small fw-muted">{text}…</span>
    </div>
  );
}

/** What the last analysis found, or why it found nothing. */
function Result({ run, tz }) {
  if (run.status === "FAILED") {
    return <Notice tone="error" title="The analysis did not run">{run.problem?.message || "Nothing was checked. Press Analyse to try again."}</Notice>;
  }
  return (
    <>
      <p className="fw-analysis-result"><b>{resultText(run, tz)}</b></p>
      {run.found?.flagsRaised > 0 && <p className="fw-small fw-muted">New flags go to the field supervisors first. You can open one once it is reported.</p>}
      {run.status === "PARTIAL" && <Notice tone="warn" title="Some rules could not be checked">{run.problem?.message || "Their flags are missing. The next analysis reads the same time again."}</Notice>}
    </>
  );
}

/** What the button does now, or why it does nothing. */
function hintText({ mode, busy, waiting, finished, analysedUntil }, tz) {
  if (busy) return "Checking the new records. You can stay on this page.";
  if (mode === "missing") return "The engine cannot run an analysis yet. The numbers below are the ones it has now.";
  if (mode === "auto") {
    return `The engine checks new records by itself now${analysedUntil ? `, and has checked them up to ${formatDateTime(analysedUntil, tz)}` : ""}. The button works once the engine is set to analyse on request.`;
  }
  if (mode !== "button") return null;
  if (waiting) return "The engine is still loading the campaign. The button works as soon as it is ready.";
  if (!analysedUntil) return "Not analysed yet. Press Analyse to check the campaign's records and to see its numbers.";
  return `Analysed until ${formatDateTime(analysedUntil, tz)}. Press Analyse to check what HCM received since then${finished ? "" : " and to see the campaign's numbers"}.`;
}

/** `campaign` is the one of the login; `analysis` is what useAnalysis gives. */
export function CampaignCard({ campaign, analysis, tz }) {
  const { mode, run, busy, error } = analysis;
  const id = useCampaignId(campaign);
  const hintId = useId();
  const hint = hintText(analysis, tz);
  return (
    <Card className="fw-analysis" aria-labelledby="cr-analysis-h">
      <div className="head">
        <div>
          <h2 id="cr-analysis-h" className="fw-section-title">{(campaign?.id && campaign.name) || "This campaign"}</h2>
          {id && (
            <p className="of">
              <span>Campaign ID <b className="fw-num">{id}</b></span>
              {campaign?.day && <span>Day <b className="fw-num">{formatDate(campaign.day)}</b></span>}
            </p>
          )}
          {hint && <p id={hintId} className="fw-small fw-muted">{hint}</p>}
        </div>
        {["button", "missing", "auto"].includes(mode) && (
          <Button variation="primary" className="fw-noprint" label={busy ? "Analysing…" : "Analyse"} disabled={!analysis.mayStart} aria-describedby={hintId} onClick={analysis.start} />
        )}
      </div>
      {busy && <Progress run={run} />}
      <div role="status">{!busy && isOver(run) && <Result run={run} tz={tz} />}</div>
      {!busy && error && (
        <Notice tone="error" title={mode === "failed" ? "The engine did not answer" : "The analysis did not start"}>
          <p>{error.message}</p>
          {mode === "failed" && <Button size="small" label="Try again" onClick={analysis.retry} />}
        </Notice>
      )}
    </Card>
  );
}
