// Rules learned from the campaign that is loaded. A campaign manager decides,
// and accepted rules run in the next campaign, never in this one.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AiTag, Button, Card, ErrorState, Field, Loader, Modal, Notice, SeverityTag, useToast } from "../../components/ui.jsx";
import { FieldWatchService as S } from "../../services/fieldwatch/FieldWatchService.js";
import { isStatus, notBuilt } from "../../services/errors.js";
import { plural } from "../../utils/format.js";
import "../../styles/learned.css";

const KEY = ["learning"];
const AGENT = "The AI agent chooses and explains. It gets masked totals only: no workers, supervisors, areas, dates, notes or records.";
const NO_AGENT = "No AI agent is connected, so the engine suggests by counting. The rules of today work the same either way.";
const KIND = { NEW_RULE: "New rule", CHANGE_LIMIT: "Change a limit" };

/** What a limit would have done in the campaign it was learned from. */
const effect = (o) =>
  o.wouldFlag != null
    ? `would have raised ${plural(o.wouldFlag, "flag")}`
    : `would have avoided ${plural(o.falseAlarmsAvoided, "false alarm")} and kept all ${o.confirmedKept} confirmed`;

/** The same in few words, to compare the limits in the list. */
const inShort = (o) => (o.wouldFlag != null ? plural(o.wouldFlag, "flag") : `${plural(o.falseAlarmsAvoided, "false alarm")} avoided`);

function Suggestion({ s, onDecide, busy, aiUsed }) {
  const [limit, setLimit] = useState(s.limit);
  const chosen = s.options.find((o) => o.limit === limit);
  return (
    <Card className="fw-learned" aria-labelledby={`fw-learned-${s.id}`}>
      <div className="fw-card-head">
        <h3 id={`fw-learned-${s.id}`}>{s.title}</h3>
        <div className="tags">{s.source === "AI" && <AiTag />} <span className="fw-tag">{KIND[s.kind]}</span> <SeverityTag severity={s.severity} /></div>
      </div>
      <p>{s.reason}</p>
      <p className="fw-small fw-muted">{s.source === "AI" ? "Chosen and explained by AI, which can be wrong. The numbers below are counted by the engine."
        : aiUsed ? "Counted and worded by the engine. The AI did not pick it, or its reason was not usable." : "Counted by the engine, without AI."}</p>
      <Field label={s.kind === "NEW_RULE" ? "Flag above" : `Flag above (now ${s.limitNow})`} required>
        {(props) => (
          <select {...props} className="fw-select" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {s.options.map((o) => <option key={o.limit} value={o.limit}>{o.limit} · {inShort(o)}{o.limit === s.limit ? " (suggested)" : ""}</option>)}
          </select>
        )}
      </Field>
      <p className="fw-small" aria-live="polite">In this campaign, a limit of <b>{limit}</b> {effect(chosen)}.</p>
      <p className="fw-small fw-muted">Possible innocent reason: {s.innocentReason}</p>
      <div className="fw-btn-row">
        <Button variation="primary" label="Accept for the next campaign" disabled={busy} onClick={() => onDecide(s, { action: "ACCEPT", limit })} />
        <Button label="Reject" disabled={busy} onClick={() => onDecide(s, null)} />
      </div>
    </Card>
  );
}

function RejectDialog({ s, onClose, onReject }) {
  const [note, setNote] = useState("");
  return (
    <Modal title="Reject this rule?" description={s.title} onClose={onClose} footer={
      <>
        <Button label="Keep it open" onClick={onClose} />
        <Button variation="primary" label="Reject" disabled={!note.trim()} onClick={() => onReject(note.trim())} />
      </>
    }>
      <Field label="Why?" hint="Please leave out people's names." required>
        {(props) => <textarea {...props} className="fw-textarea" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/** rows: { key, title, note, from, limit, state } */
function Decided({ title, rows, empty }) {
  return (
    <Card>
      <div className="fw-card-head"><h2>{title}</h2></div>
      {rows.length === 0 ? <p className="fw-muted">{empty}</p> : (
        <div className="fw-table-wrap" tabIndex={0} role="region" aria-label={title}>
          <table className="fw-table">
            <thead><tr><th scope="col">Rule</th><th scope="col" className="r">Limit</th>{rows[0].from && <th scope="col">Learned from</th>}<th scope="col">Decision</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.title}{r.note && <div className="fw-small fw-muted">{r.note}</div>}</td>
                  <td className="r">{r.limit}</td>
                  {r.from && <td>{r.from}</td>}
                  <td>{r.state}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** The analysis runs in the engine. This only shows how far it is. */
/** The brief as indented JSON. A brief that is not JSON is shown as it is, so the page never breaks on it. */
export function readable(brief) {
  try {
    return JSON.stringify(JSON.parse(brief), null, 2);
  } catch {
    return String(brief);
  }
}

function LastRun({ run }) {
  if (!run) return null;
  const counted = `${plural(run.workerDays, "working day")} of workers on ${plural(run.days, "campaign day")}`;
  return (
    <>
      <div aria-live="polite">
        {run.status === "RUNNING" && <p>Analysing in the background. You can leave this page and come back. Counted so far: {counted}.</p>}
        {run.status === "DONE" && <p>Looked at {counted} and suggested {plural(run.suggested, "rule")}.</p>}
      </div>
      {run.status === "FAILED" && <Notice tone="error" title="The analysis did not finish">{run.problem}. You can start it again.</Notice>}
      {run.status === "DONE" && run.problem && <Notice tone="warn" title="Please note">{run.problem}</Notice>}
      {run.duplicates.length > 0 && (
        <details>
          <summary>{plural(run.duplicates.length, "duplicate")} left out</summary>
          <ul>{run.duplicates.map((d) => <li key={d.rule}>{d.rule}: already covered by &ldquo;{d.coveredBy}&rdquo;</li>)}</ul>
        </details>
      )}
      {run.brief && (
        <details>
          <summary>What the AI was given</summary>
          <pre className="fw-learned-brief" tabIndex={0}>{readable(run.brief)}</pre>
        </details>
      )}
    </>
  );
}

export default function LearnedRules() {
  const qc = useQueryClient();
  const toast = useToast();
  const [rejecting, setRejecting] = useState(null);
  const { data, error, isLoading, refetch } = useQuery({ queryKey: KEY, queryFn: S.learning, retry: false,
    refetchInterval: (q) => (q.state.data?.lastRun?.status === "RUNNING" ? 2000 : false) });
  const run = useMutation({ mutationFn: S.learn, onSuccess: (d) => qc.setQueryData(KEY, d), onError: () => qc.invalidateQueries({ queryKey: KEY }) });
  const decide = useMutation({
    mutationFn: (step) => S.decideLearned(step),
    onSuccess: ({ Suggestion: s }) => toast(s.status === "ACCEPTED" ? "Accepted. It runs in the next campaign." : "Rejected. This limit will not be suggested again.", "success"),
    onError: (e) => toast(e.message, "error"),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const onDecide = (s, body) => (body ? decide.mutate({ id: s.id, ...body }) : setRejecting(s));

  if (isLoading) return <Loader label="Loading learned rules" />;
  if (notBuilt(error)) return <Notice tone="info">This engine cannot learn rules yet.</Notice>;
  if (isStatus(error, 403)) return <Notice tone="info">Only campaign managers can see learned rules.</Notice>;
  if (error) return <ErrorState error={error} onRetry={refetch} />;

  const pending = data.Suggestions.filter((s) => s.status === "PENDING");
  const last = data.lastRun;
  const running = run.isPending || last?.status === "RUNNING";
  return (
    <>
      <div className="fw-page-head"><div>
      <h1>Learned rules</h1>
      <p>At the end of a campaign, FieldWatch looks back at it and suggests rules for the next one. You decide. No rule is removed, and nothing changes in the campaign that is running.</p>
      </div></div>
      <Card>
        <div className="fw-card-head">
          <h2>{data.campaignNumber || "This campaign"}</h2>
          <Button variation="primary" label={running ? "Analysing…" : last ? "Analyse again" : "Analyse this campaign"} disabled={!data.ready || running} onClick={() => run.mutate()} />
        </div>
        {!data.ready && <Notice tone="warn">The campaign data is not loaded yet.</Notice>}
        {run.error && <Notice tone="error">{run.error.message}</Notice>}
        <LastRun run={last} />
        <p className="fw-small fw-muted">{data.aiOn ? AGENT : NO_AGENT}</p>
      </Card>
      {pending.length > 0 && <h2 className="fw-learned-head">To decide</h2>}
      {pending.map((s) => <Suggestion key={s.id} s={s} onDecide={onDecide} busy={decide.isPending || running} aiUsed={last?.source === "AI"} />)}
      <Decided title="Decided in this campaign" empty="Nothing has been decided yet." rows={data.Suggestions.filter((s) => s.status !== "PENDING").map((s) => ({
        key: s.id, title: s.title, note: s.comments,
        limit: s.limitNow != null && s.status === "ACCEPTED" ? `${s.limitNow} → ${s.limit}` : s.limit,
        state: s.status === "ACCEPTED" ? "Accepted, runs in the next campaign" : "Rejected",
      }))} />
      <Decided title="From earlier campaigns" empty="No earlier campaign has decided on a rule." rows={data.Memory.map((m, i) => ({
        key: i, title: m.title, limit: m.limit, from: m.campaignNumber, state: m.accepted ? "Accepted" : "Rejected",
      }))} />
      {rejecting && (
        <RejectDialog s={rejecting} onClose={() => setRejecting(null)} onReject={(comments) => {
          decide.mutate({ id: rejecting.id, action: "REJECT", comments });
          setRejecting(null);
        }} />
      )}
    </>
  );
}
