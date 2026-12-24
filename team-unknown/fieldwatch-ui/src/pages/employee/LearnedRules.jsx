// Rules learned from the campaign that is loaded. A campaign manager decides,
// and an accepted rule is a draft for this campaign: it runs once it is
// switched on on the Rules page. Later campaigns of the same kind are offered it.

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
    : o.allAreas === false
      ? `would hide a real problem in some areas, so it can be used only where it does not`
      : `would have avoided ${plural(o.falseAlarmsAvoided, "false alarm")} and kept all ${o.confirmedKept} confirmed`;

/** The same in few words, to compare the limits in the list. */
const inShort = (o) => (o.wouldFlag != null ? plural(o.wouldFlag, "flag") : `${plural(o.falseAlarmsAvoided, "false alarm")} avoided`);

const areaName = (a) => a.name || a.area;
const areaOption = (a, limit) => a.options.find((o) => o.limit === limit);

/** Real problems in red, false alarms in grey, and after the change the false alarms that go away, striped. */
function Bars({ real, falseBefore, removed }) {
  const total = Math.max(real + falseBefore, 1);
  const part = (n, cls, text) => n > 0 && <span className={cls} style={{ flexBasis: `${(100 * n) / total}%` }}>{text ?? n}</span>;
  return (
    <div className="fw-learned-bars" role="img"
      aria-label={`Before: ${real} real problems and ${falseBefore} false alarms. After: ${real} real problems and ${falseBefore - removed} false alarms.`}>
      <span className="fw-small">Before</span>
      <div className="bar" aria-hidden="true">{part(real, "real")}{part(falseBefore, "false")}</div>
      <span className="fw-small">After</span>
      <div className="bar" aria-hidden="true">{part(real, "real")}{part(falseBefore - removed, "false")}{part(removed, "gone", "")}</div>
      <span className="fw-small fw-muted"><i className="key real" /> real problem <i className="key false" /> false alarm <i className="key gone" /> goes away</span>
    </div>
  );
}

/** The share of false alarms the change removes, as a ring. */
function Removed({ removed, of }) {
  const pct = of ? Math.round((100 * removed) / of) : 0;
  const c = 2 * Math.PI * 28;
  return (
    <div className="fw-learned-ring" role="img" aria-label={`Removes ${removed} of ${of} false alarms, ${pct}%`}>
      <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
        <circle cx="36" cy="36" r="28" className="track" />
        <circle cx="36" cy="36" r="28" className={pct >= 50 ? "good" : "some"} strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 36 36)" />
        <text x="36" y="41" textAnchor="middle">{pct}%</text>
      </svg>
      <span className="fw-small">of false alarms gone<br />({removed} of {of})</span>
    </div>
  );
}

/** Who decided about how many flags, as ticks and warnings. */
function Checks({ e, missed }) {
  const items = [
    [true, `${e.confirmed + e.dismissed} alerts checked`],
    [e.supervisors > 1, `${e.supervisors} ${e.supervisors === 1 ? "supervisor" : "supervisors"}`],
    [missed === 0, missed === 0 ? "0 real problems missed" : `${missed} real ${missed === 1 ? "problem" : "problems"} missed`],
    ...(e.unclear ? [[false, `${plural(e.unclear, "unclear answer")}`]] : []),
  ];
  return (
    <ul className="fw-learned-checks">
      {items.map(([ok, text]) => <li key={text} className={ok ? "ok" : "warn"}><b aria-hidden="true">{ok ? "✓" : "!"}</b> {text}</li>)}
    </ul>
  );
}

/** Real problems and false alarms in each area, so a manager sees whether one area is different. */
function ByArea({ areas }) {
  const most = Math.max(1, ...areas.map((a) => a.confirmed + a.dismissed));
  return (
    <div className="fw-learned-areas" role="img" aria-label={areas.map((a) => `${areaName(a)}: ${a.confirmed} real, ${a.dismissed} false`).join("; ")}>
      {areas.map((a) => (
        <div key={a.area} className="col" aria-hidden="true">
          <span className="stack">
            <span className="false" style={{ height: `${(56 * a.dismissed) / most}px` }} />
            <span className="real" style={{ height: `${(56 * a.confirmed) / most}px` }} />
          </span>
          <span className="name" title={areaName(a)}>{areaName(a)}</span>
        </div>
      ))}
    </div>
  );
}

/** A changed limit with what the supervisors' answers show, and where to use it. */
function Evidence({ s, limit, rules, scope, setScope, picked, setPicked }) {
  const e = s.evidence;
  const chosen = s.options.find((o) => o.limit === limit);
  const some = scope === "some";
  const inPicked = e.areas.filter((a) => picked.includes(a.area));
  const removed = some ? inPicked.reduce((n, a) => n + (areaOption(a, limit)?.falseAlarmsAvoided ?? 0), 0) : chosen.falseAlarmsAvoided;
  const missed = some ? inPicked.reduce((n, a) => n + a.confirmed - (areaOption(a, limit)?.confirmedKept ?? 0), 0) : e.confirmed - chosen.confirmedKept;
  const enough = e.areas.filter((a) => a.enough).length;
  const need = rules ? `${rules.minAnswers} answers from ${rules.minSupervisors} supervisors` : "enough answers";
  const toggle = (area) => setPicked(picked.includes(area) ? picked.filter((p) => p !== area) : [...picked, area]);
  return (
    <>
      <div className="fw-learned-evidence">
        <Bars real={e.confirmed} falseBefore={e.dismissed} removed={removed} />
        <Removed removed={removed} of={e.dismissed} />
        <Checks e={e} missed={missed} />
      </div>
      {e.areas.length > 0 && (
        <div className="fw-learned-byarea">
          <span className="fw-small">By area</span>
          <ByArea areas={e.areas} />
          <p className="fw-small fw-muted">{enough === 0
            ? `No area has ${need} yet, so one limit for all areas.`
            : `${plural(enough, "area")} ${enough === 1 ? "has" : "have"} enough answers for a limit of its own.`}</p>
        </div>
      )}
      <fieldset className="fw-learned-where">
        <legend>Where</legend>
        <label className={`pill ${!some ? "on" : ""}`}>
          <input type="radio" name={`where-${s.id}`} checked={!some} disabled={chosen.allAreas === false} onChange={() => setScope("all")} />
          All areas
        </label>
        <label className={`pill ${some ? "on" : ""}`}>
          <input type="radio" name={`where-${s.id}`} checked={some} onChange={() => setScope("some")} />
          Only some areas
        </label>
        {chosen.allAreas === false && <p className="fw-small fw-warn">This limit would hide a real problem somewhere, so it can only be used in some areas.</p>}
      </fieldset>
      {some && (
        <fieldset className="fw-learned-pick">
          <legend>Choose areas for {limit}</legend>
          {e.areas.map((a) => {
            const option = areaOption(a, limit);
            const usable = !!option?.usable;
            const n = a.confirmed + a.dismissed;
            const note = !a.enough ? `needs ${need}, has ${n} from ${a.supervisors}` : usable ? "enough answers" : "would hide a real problem here";
            return (
              <label key={a.area} className={usable ? "" : "off"}>
                <input type="checkbox" disabled={!usable} checked={picked.includes(a.area)} onChange={() => toggle(a.area)} />
                <b>{areaName(a)}</b>
                <span>{plural(n, "answer")}, {plural(a.supervisors, "supervisor")}, {n ? Math.round((100 * a.dismissed) / n) : 0}% false alarms</span>
                <span className={usable ? "fw-ok" : "fw-warn"}>{note}</span>
              </label>
            );
          })}
          <p className="fw-small fw-muted">The other areas keep {s.limitNow}.{rules?.spotCheckEvery > 0 && ` In the chosen areas, 1 in ${rules.spotCheckEvery} of the alerts that ${s.limitNow} would raise is still raised, so they stay checked.`}</p>
        </fieldset>
      )}
    </>
  );
}

function Suggestion({ s, onDecide, busy, aiUsed, rules }) {
  const [limit, setLimit] = useState(s.limit);
  const chosen = s.options.find((o) => o.limit === limit);
  const [scopeWanted, setScope] = useState("all");
  const [pickedAll, setPicked] = useState([]);
  const withAreas = s.kind === "CHANGE_LIMIT" && s.evidence;
  const scope = chosen?.allAreas === false ? "some" : scopeWanted;
  // An area that cannot use the chosen limit is never sent.
  const picked = withAreas ? pickedAll.filter((p) => s.evidence.areas.some((a) => a.area === p && areaOption(a, limit)?.usable)) : [];
  const some = withAreas && scope === "some";
  const yes = !withAreas ? "Accept as a draft"
    : some ? (picked.length ? `Yes, use ${limit} in ${plural(picked.length, "area")}` : "Pick an area first") : `Yes, use ${limit} in all areas`;
  return (
    <Card className="fw-learned" aria-labelledby={`fw-learned-${s.id}`}>
      <div className="fw-card-head">
        <h3 id={`fw-learned-${s.id}`}>{s.title}</h3>
        <div className="tags">{s.source === "AI" && <AiTag />}
          {s.source === "EARLIER" && <span className="fw-tag fw-tag-earlier">From an earlier {s.campaignType || ""} campaign</span>}
          <span className="fw-tag">{KIND[s.kind]}</span> <SeverityTag severity={s.severity} /></div>
      </div>
      <p>{s.reason}</p>
      <p className="fw-small fw-muted">{s.source === "EARLIER" ? `Learned in campaign ${s.learnedFrom}. The numbers below are from that campaign. This campaign keeps the default rule until you accept.`
        : s.source === "AI" ? "Chosen and explained by AI, which can be wrong. The numbers below are counted by the engine."
        : aiUsed ? "Counted and worded by the engine. The AI did not pick it, or its reason was not usable." : "Counted by the engine, without AI."}</p>
      <Field label={s.kind === "NEW_RULE" || !s.op || ["GT", "GTE"].includes(s.op) ? (s.kind === "NEW_RULE" ? "Flag above" : `Flag above (now ${s.limitNow})`)
        : `Flag below (now ${s.limitNow})`} required>
        {(props) => (
          <select {...props} className="fw-select" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {s.options.map((o) => <option key={o.limit} value={o.limit}>{o.limit} · {inShort(o)}{o.limit === s.limit ? " (suggested)" : ""}</option>)}
          </select>
        )}
      </Field>
      {withAreas && (
        <p className="fw-learned-change" aria-label={`${s.limitNow} becomes ${limit}`}>
          <s>{s.limitNow}</s> <span aria-hidden="true">→</span> <b>{limit}</b>
          {s.metric && <span className="fw-small fw-muted"> {s.metric.replaceAll("_", " ")}</span>}
        </p>
      )}
      <p className="fw-small" aria-live="polite">In this campaign, a limit of <b>{limit}</b> {effect(chosen)}.</p>
      {withAreas && <Evidence s={s} limit={limit} rules={rules} scope={scope} setScope={setScope} picked={picked} setPicked={setPicked} />}
      <p className="fw-small fw-muted">Possible innocent reason: {s.innocentReason}</p>
      <div className="fw-btn-row">
        <Button variation="primary" label={yes} disabled={busy || (some && picked.length === 0)}
          onClick={() => onDecide(s, some ? { action: "ACCEPT", limit, inAreas: picked } : { action: "ACCEPT", limit })} />
        <Button label={withAreas ? `No, keep ${s.limitNow}` : "Reject"} disabled={busy} onClick={() => onDecide(s, null)} />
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
    onSuccess: ({ Suggestion: s }) => toast(s.status === "ACCEPTED" ? "Accepted as a draft for this campaign." : "Rejected. This limit will not be suggested again.", "success"),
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
      <p>At the end of a campaign, FieldWatch looks back at it and suggests limits. You decide. An accepted rule is a draft for this campaign only. Every new campaign starts with the default rules, and is offered what earlier campaigns of the same kind accepted. No rule is removed.</p>
      </div></div>
      <Card>
        <div className="fw-card-head">
          <h2>{data.campaignNumber || "This campaign"}{data.campaignType ? ` · ${data.campaignType}` : ""}</h2>
          <Button variation="primary" label={running ? "Analysing…" : last ? "Analyse again" : "Analyse this campaign"} disabled={!data.ready || running} onClick={() => run.mutate()} />
        </div>
        {!data.ready && <Notice tone="warn">The campaign data is not loaded yet.</Notice>}
        {run.error && <Notice tone="error">{run.error.message}</Notice>}
        <LastRun run={last} />
        <p className="fw-small fw-muted">{data.aiOn ? AGENT : NO_AGENT}</p>
      </Card>
      {pending.length > 0 && <h2 className="fw-learned-head">To decide</h2>}
      {pending.map((s) => <Suggestion key={s.id} s={s} onDecide={onDecide} busy={decide.isPending || running} aiUsed={last?.source === "AI"} rules={data.areaRules} />)}
      <Decided title="Decided in this campaign" empty="Nothing has been decided yet." rows={data.Suggestions.filter((s) => s.status !== "PENDING").map((s) => ({
        key: s.id, title: s.title, note: s.comments,
        limit: (s.limitNow != null && s.status === "ACCEPTED" ? `${s.limitNow} → ${s.limit}` : s.limit)
          + (s.inAreas?.length ? ` in ${plural(s.inAreas.length, "area")}` : ""),
        state: s.status === "ACCEPTED" ? "Accepted as a draft" : "Rejected",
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
