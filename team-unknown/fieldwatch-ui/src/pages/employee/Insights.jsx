// Insights: patterns across many flags, with one thing to do today. The
// supervisor accepts or rejects each one, and the next analysis learns from
// it. The engine decides who sees which insight; an insight never changes a flag.

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, Choices, ErrorState, Field, Loader, Modal, Notice, useToast } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import { isMissing, useAreas } from "../../hooks/fieldwatch/index.js";
import { useDecideInsight, useInsights, useRunInsights } from "../../hooks/fieldwatch/insights.js";
import { ApiError } from "../../services/errors.js";
import { USE_MOCK } from "../../services/http.js";
import { CONFIDENCE, INSIGHT_TABS, INSIGHT_TYPES, REJECT_REASONS } from "../../utils/insights.js";
import { formatDateTime, plural } from "../../utils/format.js";
import "../../styles/insights.css";

const MAX_LINKS = 12;

function SourceTag({ source }) {
  return source === "CLAUDE" ? (
    <span className="fw-tag ai" title="Written by AI from the flags' facts. Check it before you act.">AI</span>
  ) : (
    <span className="fw-tag" title="Made by simple counting, without AI">Standard check</span>
  );
}

function FlagLinks({ ids }) {
  return (
    <>
      {ids.slice(0, MAX_LINKS).map((id) => (
        <Link key={id} to={`/flags/${id}`} aria-label={`Flag ${id}`}>#{id}</Link>
      ))}
      {ids.length > MAX_LINKS && ` and ${ids.length - MAX_LINKS} more`}
    </>
  );
}

function RejectDialog({ insight, onClose, onReject, saving, error }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const submit = (e) => {
    e.preventDefault();
    if (!reason) setMissing(true);
    else onReject({ reason_code: reason, ...(note.trim() && { note: note.trim() }) });
  };
  return (
    <Modal
      title="Reject this insight"
      description={insight.title}
      onClose={onClose}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <Button variation="primary" type="submit" form="fw-reject" disabled={saving} label={saving ? "Saving…" : "Reject insight"} />
        </>
      }
    >
      <form id="fw-reject" onSubmit={submit} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        <Choices legend="Why?" name="reason" required options={REJECT_REASONS} value={reason} hint="The next analysis learns from your reason."
          onChange={(v) => { setReason(v); setMissing(false); }} error={missing ? "Choose a reason." : undefined} />
        <Field label="Note" hint="Optional. Please leave out names.">
          {(props) => <textarea {...props} className="fw-textarea" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </form>
    </Modal>
  );
}

function InsightCard({ insight: i, areaName, tz }) {
  const decide = useDecideInsight();
  const toast = useToast();
  const [rejecting, setRejecting] = useState(false);
  const type = INSIGHT_TYPES[i.type] || { label: "Worth checking", icon: "•" };
  const headingId = `insight-${i.id}`;

  const save = async (body, message) => {
    try {
      await decide.mutateAsync({ id: i.id, ...body });
      setRejecting(false);
      toast(message, "success");
    } catch (e) {
      const conflict = e instanceof ApiError && e.status === 409;
      if (conflict) setRejecting(false);
      if (conflict || body.decision === "ACCEPT") toast(e.message, "error");
    }
  };

  return (
    <li>
      <Card className="fw-insight" aria-labelledby={headingId}>
        <div className="tags">
          <span className="kind"><span aria-hidden="true">{type.icon}</span> {type.label}</span>
          <SourceTag source={i.source} />
          <span className="fw-tag">{CONFIDENCE[i.confidence] || i.confidence}</span>
        </div>
        <h2 id={headingId}>{i.title}</h2>
        <p>{i.summary}</p>
        <dl className="points">
          <div className="today"><dt>Do today</dt><dd>{i.suggested_action}</dd></div>
          <div><dt>Possible reason</dt><dd>{i.likely_cause}</dd></div>
          <div><dt>What you could say</dt><dd>{i.coaching}</dd></div>
        </dl>
        <p className="meta">
          Area: {areaName(i.area_path)} · {i.about_user && <>Supervisor: {i.about_user} · </>}
          {plural(i.flag_ids.length, "flag")}: <FlagLinks ids={i.flag_ids} />
        </p>
        {i.status === "OPEN" ? (
          <div className="fw-btn-row">
            <Button variation="primary" label="Accept" aria-describedby={headingId} disabled={decide.isPending}
              onClick={() => save({ decision: "ACCEPT" }, "Accepted. The next analysis will know this was useful.")} />
            <Button label="Reject" aria-describedby={headingId} disabled={decide.isPending} onClick={() => setRejecting(true)} />
          </div>
        ) : (
          <p className="fw-small fw-muted">
            {INSIGHT_TABS[i.status]} by {i.decided_by}, {formatDateTime(i.decided_at, tz)}
            {i.reason_code && ` · ${REJECT_REASONS[i.reason_code] || i.reason_code}`}
            {i.note && ` · “${i.note}”`}
          </p>
        )}
      </Card>
      {rejecting && (
        <RejectDialog insight={i} saving={decide.isPending} error={decide.error?.message} onClose={() => setRejecting(false)}
          onReject={(body) => save({ decision: "REJECT", ...body }, "Rejected. The next analysis will take your reason into account.")} />
      )}
    </li>
  );
}

/** Says once how the analysis this user started has ended. Returns the function that notes a start. */
function useRunResult(query, run) {
  const toast = useToast();
  const before = useRef(null); // the last run's id when this user started one
  const { data, dataUpdatedAt, isError } = query;
  const { isPending, isError: notStarted } = run;
  // dataUpdatedAt: an answer equal to the one before keeps the same data object.
  useEffect(() => {
    if (before.current === null || isPending) return; // pending includes loading the list again
    if (notStarted) {
      before.current = null;
      return;
    }
    if (!data || isError || data.running) return;
    const same = (data.last_run?.id ?? 0) === before.current;
    before.current = null;
    if (same) toast("Nothing has changed since the last analysis, so there is nothing new.");
    else if (data.last_run?.status === "FAILED") toast("The analysis did not finish. Please try again.", "error");
    else toast("The analysis is ready.", "success");
  }, [data, dataUpdatedAt, isError, isPending, notStarted, toast]);
  return () => { before.current = data?.last_run?.id ?? 0; };
}

function StateNotice({ data }) {
  if (USE_MOCK) return <Notice tone="info" title="Example insights">These texts are made up for the demo. No AI was asked.</Notice>;
  if (!data.ai_on) return <Notice tone="info" title="AI is switched off">You see standard checks, made by simple counting.</Notice>;
  if (data.last_run?.problem) {
    return <Notice tone="warn" title="The AI could not be used in the last analysis">You see standard checks, made by simple counting, until it works again.</Notice>;
  }
  return null;
}

export default function Insights() {
  const { me, tz } = useSession();
  const [status, setStatus] = useState("OPEN");
  const query = useInsights(status);
  const areas = useAreas();
  const run = useRunInsights();
  const toast = useToast();
  const { data } = query;
  const noteStart = useRunResult(query, run);
  const running = run.isPending || !!data?.running;

  const names = new Map([
    ...me.areas.map((a) => [a.area_path, a.name]),
    ...(areas.data?.features || []).map((f) => [f.properties.area_path, f.properties.name]),
  ]);
  const areaName = (path) => names.get(path) || path;

  const analyse = () => {
    noteStart();
    run.mutate(undefined, { onError: (e) => toast(e.message, "error") });
  };

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Insights</h1>
          <p>Patterns across your flags that are worth checking today. Accept what helps and reject what does not: the next analysis learns from it.</p>
        </div>
        {data?.may_run && <Button variation="primary" label={running ? "Analysing…" : "Analyse now"} disabled={running} onClick={analyse} />}
      </div>
      {isMissing(query) ? (
        <Notice tone="info" title="Not built yet">This engine does not have insights yet.</Notice>
      ) : (
        <>
          {data && <StateNotice data={data} />}
          <div className="fw-insight-bar">
            <div className="fw-segment" role="group" aria-label="Show insights">
              {Object.entries(INSIGHT_TABS).map(([code, label]) => (
                <button key={code} type="button" aria-pressed={status === code} onClick={() => setStatus(code)}>{label}</button>
              ))}
            </div>
            <span className="fw-small fw-muted" role="status">
              {running ? "Looking at the flags. This can take half a minute." : data?.last_run?.finished_at ? `Last analysis: ${formatDateTime(data.last_run.finished_at, tz)} campaign time` : ""}
            </span>
          </div>
          {query.isLoading && <Loader label="Loading insights" />}
          {query.error && <ErrorState error={query.error} onRetry={query.refetch} />}
          {data && data.items.length === 0 && !running && (
            <Card>
              <div className="fw-empty">
                {status !== "OPEN" ? "Nothing here yet."
                  : !data.last_run ? `No analysis has run yet.${data.may_run ? " Choose “Analyse now” to start one." : " Your district supervisor can start one."}`
                    : "Nothing to decide right now."}
              </div>
            </Card>
          )}
          {data && data.items.length > 0 && (
            <ul className="fw-insights" aria-label={INSIGHT_TABS[status]}>
              {data.items.map((i) => <InsightCard key={i.id} insight={i} areaName={areaName} tz={tz} />)}
            </ul>
          )}
        </>
      )}
    </>
  );
}
